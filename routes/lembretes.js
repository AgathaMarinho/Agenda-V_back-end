const express = require('express');
const router = express.Router();
const sequelize = require('../db');
const { QueryTypes } = require('sequelize');
const crypto = require('crypto');

const { tarefa } = require('../models');
const { autenticar } = require('../middleware/auth');

router.use(autenticar);

// sem corpo JSON, req.body é undefined; assim a validação responde 400
router.use((req, res, next) => {
  req.body ??= {};
  next();
});

const MAX_ANTECEDENCIA = 525600;

function validarDados(dados) {
  const antecedencia = Number(dados.antecedencia_minutos);

  if (
    !Number.isInteger(antecedencia) ||
    antecedencia < 0 ||
    antecedencia > MAX_ANTECEDENCIA
  ) {
    return 'Antecedência inválida.';
  }

  if (
    typeof dados.enviar_email !== 'boolean' ||
    typeof dados.enviar_push !== 'boolean'
  ) {
    return 'Os canais de envio devem ser booleanos.';
  }

  if (!dados.enviar_email && !dados.enviar_push) {
    return 'Selecione pelo menos um canal de envio.';
  }

  return null;
}

function calcularEnvio(dataTarefa, antecedencia) {
  const data = new Date(dataTarefa);

  if (Number.isNaN(data.getTime())) {
    throw new Error('Data da tarefa inválida.');
  }

  return new Date(
    data.getTime() - Number(antecedencia) * 60000
  );
}

function validarId(id) {
  return /^\d+$/.test(String(id));
}

// Lista os lembretes de uma tarefa.
router.get('/tarefa/:id', async (req, res) => {
  try {
    const { id } = req.params;

    if (!validarId(id)) {
      return res.status(400).json({ erro: 'ID inválido.' });
    }

    const tarefaAtual = await tarefa.findOne({
      where: {
        id,
        usr_id: req.usuario.id,
      },
    });

    if (!tarefaAtual) {
      return res.status(404).json({ erro: 'Tarefa não encontrada.' });
    }

    const lembretes = await sequelize.query(
      `SELECT *
       FROM lembretes
       WHERE tarefa_id = :tarefa_id
         AND usr_id = :usr_id
       ORDER BY agendado_para ASC`,
      {
        replacements: {
          tarefa_id: id,
          usr_id: req.usuario.id,
        },
        type: QueryTypes.SELECT,
      }
    );

    return res.json(lembretes);
  } catch (erro) {
    console.error('Erro ao listar lembretes:', erro);
    return res.status(500).json({
      erro: 'Não foi possível carregar os lembretes.',
    });
  }
});

// Cria um lembrete para uma tarefa.
router.post('/tarefa/:id', async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;

    if (!validarId(id)) {
      await transaction.rollback();
      return res.status(400).json({ erro: 'ID inválido.' });
    }

    const erroValidacao = validarDados(req.body);

    if (erroValidacao) {
      await transaction.rollback();
      return res.status(400).json({ erro: erroValidacao });
    }

    const tarefaAtual = await tarefa.findOne({
      where: {
        id,
        usr_id: req.usuario.id,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!tarefaAtual) {
      await transaction.rollback();
      return res.status(404).json({ erro: 'Tarefa não encontrada.' });
    }

    if (!tarefaAtual.agendado_para) {
      await transaction.rollback();
      return res.status(400).json({
        erro: 'A tarefa precisa ter uma data agendada.',
      });
    }

    const agendadoPara = calcularEnvio(
      tarefaAtual.agendado_para,
      req.body.antecedencia_minutos
    );

    const resultado = await sequelize.query(
      `INSERT INTO lembretes (
         tarefa_id,
         usr_id,
         agendado_para,
         antecedencia_minutos,
         enviar_email,
         enviar_push
       )
       VALUES (
         :tarefa_id,
         :usr_id,
         :agendado_para,
         :antecedencia_minutos,
         :enviar_email,
         :enviar_push
       )
       RETURNING *`,
      {
        replacements: {
          tarefa_id: id,
          usr_id: req.usuario.id,
          agendado_para: agendadoPara,
          antecedencia_minutos: req.body.antecedencia_minutos,
          enviar_email: req.body.enviar_email,
          enviar_push: req.body.enviar_push,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    await transaction.commit();

    return res.status(201).json(resultado[0]);
  } catch (erro) {
    if (!transaction.finished) {
      await transaction.rollback();
    }

    console.error('Erro ao criar lembrete:', erro);

    return res.status(500).json({
      erro: 'Não foi possível criar o lembrete.',
    });
  }
});

// Edita um lembrete.
router.patch('/:id', async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;

    if (!validarId(id)) {
      await transaction.rollback();
      return res.status(400).json({ erro: 'ID inválido.' });
    }

    // Primeiro localiza o lembrete sem bloqueá-lo.
    const lembreteInicial = await sequelize.query(
      `SELECT tarefa_id
       FROM lembretes
       WHERE id = :id
         AND usr_id = :usr_id`,
      {
        replacements: {
          id,
          usr_id: req.usuario.id,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (!lembreteInicial.length) {
      await transaction.rollback();
      return res.status(404).json({
        erro: 'Lembrete não encontrado.',
      });
    }

    // Primeiro bloqueia a tarefa.
    const tarefaAtual = await tarefa.findOne({
      where: {
        id: lembreteInicial[0].tarefa_id,
        usr_id: req.usuario.id,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!tarefaAtual) {
      await transaction.rollback();
      return res.status(404).json({
        erro: 'Tarefa não encontrada.',
      });
    }

    // Depois bloqueia o lembrete.
    const lembretes = await sequelize.query(
      `SELECT *
       FROM lembretes
       WHERE id = :id
         AND usr_id = :usr_id
       FOR UPDATE`,
      {
        replacements: {
          id,
          usr_id: req.usuario.id,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (!lembretes.length) {
      await transaction.rollback();
      return res.status(404).json({
        erro: 'Lembrete não encontrado.',
      });
    }

    const atual = lembretes[0];

    const dados = {
      antecedencia_minutos:
        req.body.antecedencia_minutos !== undefined
          ? req.body.antecedencia_minutos
          : atual.antecedencia_minutos,

      enviar_email:
        req.body.enviar_email !== undefined
          ? req.body.enviar_email
          : atual.enviar_email,

      enviar_push:
        req.body.enviar_push !== undefined
          ? req.body.enviar_push
          : atual.enviar_push,
    };

    const erroValidacao = validarDados(dados);

    if (erroValidacao) {
      await transaction.rollback();
      return res.status(400).json({ erro: erroValidacao });
    }

    if (!tarefaAtual.agendado_para) {
      await transaction.rollback();
      return res.status(400).json({
        erro: 'A tarefa precisa ter uma data agendada.',
      });
    }

    const agendadoPara = calcularEnvio(
      tarefaAtual.agendado_para,
      dados.antecedencia_minutos
    );

    const novoToken = crypto.randomUUID();

    const resultado = await sequelize.query(
      `UPDATE lembretes
       SET antecedencia_minutos = :antecedencia_minutos,
           agendado_para = :agendado_para,
           enviar_email = :enviar_email,
           enviar_push = :enviar_push,
           email_enviado_em = NULL,
           push_enviado_em = NULL,
           tentativas_email = 0,
           tentativas_push = 0,
           email_tentar_em = NULL,
           push_tentar_em = NULL,
           processando_ate = NULL,
           processamento_token = :token
       WHERE id = :id
         AND usr_id = :usr_id
       RETURNING *`,
      {
        replacements: {
          id,
          usr_id: req.usuario.id,
          antecedencia_minutos: dados.antecedencia_minutos,
          agendado_para: agendadoPara,
          enviar_email: dados.enviar_email,
          enviar_push: dados.enviar_push,
          token: novoToken,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    await transaction.commit();

    return res.json(resultado[0]);
  } catch (erro) {
    if (!transaction.finished) {
      await transaction.rollback();
    }

    console.error('Erro ao editar lembrete:', erro);

    return res.status(500).json({
      erro: 'Não foi possível editar o lembrete.',
    });
  }
});

// Exclui um lembrete.
router.delete('/:id', async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;

    if (!validarId(id)) {
      await transaction.rollback();
      return res.status(400).json({ erro: 'ID inválido.' });
    }

    // Localiza a tarefa relacionada.
    const lembreteInicial = await sequelize.query(
      `SELECT tarefa_id
       FROM lembretes
       WHERE id = :id
         AND usr_id = :usr_id`,
      {
        replacements: {
          id,
          usr_id: req.usuario.id,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (!lembreteInicial.length) {
      await transaction.rollback();
      return res.status(404).json({
        erro: 'Lembrete não encontrado.',
      });
    }

    // Bloqueia primeiro a tarefa.
    const tarefaAtual = await tarefa.findOne({
      where: {
        id: lembreteInicial[0].tarefa_id,
        usr_id: req.usuario.id,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!tarefaAtual) {
      await transaction.rollback();
      return res.status(404).json({
        erro: 'Tarefa não encontrada.',
      });
    }

    // Depois bloqueia o lembrete.
    const lembretes = await sequelize.query(
      `SELECT id
       FROM lembretes
       WHERE id = :id
         AND usr_id = :usr_id
       FOR UPDATE`,
      {
        replacements: {
          id,
          usr_id: req.usuario.id,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (!lembretes.length) {
      await transaction.rollback();
      return res.status(404).json({
        erro: 'Lembrete não encontrado.',
      });
    }

    await sequelize.query(
      `DELETE FROM lembretes
       WHERE id = :id
         AND usr_id = :usr_id`,
      {
        replacements: {
          id,
          usr_id: req.usuario.id,
        },
        type: QueryTypes.DELETE,
        transaction,
      }
    );

    await transaction.commit();

    return res.json({
      mensagem: 'Lembrete excluído com sucesso.',
    });
  } catch (erro) {
    if (!transaction.finished) {
      await transaction.rollback();
    }

    console.error('Erro ao excluir lembrete:', erro);

    return res.status(500).json({
      erro: 'Não foi possível excluir o lembrete.',
    });
  }
});

module.exports = router;
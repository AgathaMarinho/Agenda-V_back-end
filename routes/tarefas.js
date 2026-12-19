const { Router } = require('express');
const { QueryTypes } = require('sequelize');
const sequelize = require('../db');
const { tarefa, usuario, QUADRANTES } = require('../models');
const { autenticar } = require('../middleware/auth');
const { lerId } = require('../middleware/util');

const router = Router();

// undefined = não enviado; null = sem quadrante; senão precisa ser um válido.
const quadranteInvalido = (q) =>
  q !== undefined && q !== null && !QUADRANTES.includes(q);

router.use(autenticar);

// GET /tarefas
router.get('/', async (req, res) => {
  const tarefas = await tarefa.findAll({
    where: { usr_id: req.usuario.id },
    order: [['id', 'ASC']],
  });

  return res.json(tarefas);
});

// GET /tarefas/:id
router.get('/:id', async (req, res) => {
  const id = lerId(req.params.id);

  if (!id) {
    return res.status(400).json({ erro: 'id inválido' });
  }

  const t = await tarefa.findOne({
    where: { id, usr_id: req.usuario.id },
  });

  if (!t) {
    return res.status(404).json({
      erro: 'Tarefa não encontrada',
    });
  }

  return res.json(t);
});

// POST /tarefas
router.post('/', async (req, res) => {
  const { titulo, descricao, agendado_para, quadrante } = req.body ?? {};

  if (
    agendado_para != null &&
    Number.isNaN(Date.parse(agendado_para))
  ) {
    return res.status(400).json({
      erro: 'Data inválida',
    });
  }

  if (quadranteInvalido(quadrante)) {
    return res.status(400).json({ erro: 'Quadrante inválido' });
  }

  const nova = await tarefa.create({
    usr_id: req.usuario.id,
    titulo,
    descricao,
    agendado_para,
    quadrante,
  });

  return res.status(201).json(nova);
});

// PATCH /tarefas/:id
router.patch('/:id', async (req, res) => {
  const id = lerId(req.params.id);

  if (!id) {
    return res.status(400).json({ erro: 'id inválido' });
  }

  const { titulo, descricao, agendado_para, quadrante } = req.body ?? {};

  if (quadranteInvalido(quadrante)) {
    return res.status(400).json({ erro: 'Quadrante inválido' });
  }

  if (
    agendado_para !== undefined &&
    agendado_para !== null &&
    Number.isNaN(Date.parse(agendado_para))
  ) {
    return res.status(400).json({
      erro: 'Data inválida',
    });
  }

  const resultado = await sequelize.transaction(async (transaction) => {
    // Bloqueia primeiro a tarefa.
    const t = await tarefa.findOne({
      where: {
        id,
        usr_id: req.usuario.id,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!t) {
      return null;
    }

    const dataAnterior = t.agendado_para;

    const campos = {};

    if (titulo !== undefined) {
      campos.titulo = titulo;
    }

    if (descricao !== undefined) {
      campos.descricao = descricao;
    }

    if (agendado_para !== undefined) {
      campos.agendado_para = agendado_para;
    }

    if (quadrante !== undefined) {
      campos.quadrante = quadrante;
    }

    await t.update(campos, { transaction });

    const dataMudou =
      agendado_para !== undefined &&
      (
        (dataAnterior == null && agendado_para !== null) ||
        (dataAnterior !== null && agendado_para === null) ||
        (
          dataAnterior !== null &&
          agendado_para !== null &&
          new Date(dataAnterior).getTime() !==
            new Date(agendado_para).getTime()
        )
      );

    if (dataMudou) {
      if (agendado_para === null) {
        // Sem data, todos os lembretes da tarefa são removidos.
        await sequelize.query(
          `DELETE FROM lembretes
           WHERE tarefa_id = :tarefa_id
             AND usr_id = :usr_id`,
          {
            replacements: {
              tarefa_id: id,
              usr_id: req.usuario.id,
            },
            type: QueryTypes.DELETE,
            transaction,
          }
        );
      } else {
        // Recalcula somente os canais que ainda não foram enviados.
        // Também invalida reservas e reinicia as tentativas.
        await sequelize.query(
          `UPDATE lembretes
           SET agendado_para =
                 CAST(:nova_data AS TIMESTAMPTZ)
                 - (antecedencia_minutos * INTERVAL '1 minute'),

               processando_ate = NULL,
               processamento_token = NULL,

               email_tentar_em = NULL,
               push_tentar_em = NULL,

               tentativas_email = CASE
                 WHEN enviar_email = TRUE
                   AND email_enviado_em IS NULL
                 THEN 0
                 ELSE tentativas_email
               END,

               tentativas_push = CASE
                 WHEN enviar_push = TRUE
                   AND push_enviado_em IS NULL
                 THEN 0
                 ELSE tentativas_push
               END

           WHERE tarefa_id = :tarefa_id
             AND usr_id = :usr_id
             AND (
               (enviar_email = TRUE AND email_enviado_em IS NULL)
               OR
               (enviar_push = TRUE AND push_enviado_em IS NULL)
             )`,
          {
            replacements: {
              nova_data: agendado_para,
              tarefa_id: id,
              usr_id: req.usuario.id,
            },
            transaction,
          }
        );
      }
    }

    return t;
  });

  if (!resultado) {
    return res.status(404).json({
      erro: 'Tarefa não encontrada',
    });
  }

  return res.json(resultado);
});

// POST /tarefas/:id/concluir
// Exclui a tarefa (e seus lembretes) e soma 1 ao contador de conquistas.
router.post('/:id/concluir', async (req, res) => {
  const id = lerId(req.params.id);

  if (!id) {
    return res.status(400).json({ erro: 'id inválido' });
  }

  const total = await sequelize.transaction(async (transaction) => {
    const t = await tarefa.findOne({
      where: { id, usr_id: req.usuario.id },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    // Se não achou, nada é contado: evita somar duas vezes no mesmo clique.
    if (!t) {
      return null;
    }

    await sequelize.query(
      `DELETE FROM lembretes
       WHERE tarefa_id = :tarefa_id
         AND usr_id = :usr_id`,
      {
        replacements: { tarefa_id: id, usr_id: req.usuario.id },
        type: QueryTypes.DELETE,
        transaction,
      }
    );

    await t.destroy({ transaction });

    // Soma no banco (atômico), sem ler e regravar o valor.
    await usuario.increment('tarefas_concluidas', {
      by: 1,
      where: { id: req.usuario.id },
      transaction,
    });

    const u = await usuario.findByPk(req.usuario.id, { transaction });
    return u.tarefas_concluidas;
  });

  if (total === null) {
    return res.status(404).json({ erro: 'Tarefa não encontrada' });
  }

  return res.json({
    mensagem: 'Tarefa concluída',
    tarefas_concluidas: total,
  });
});

// DELETE /tarefas/:id
router.delete('/:id', async (req, res) => {
  const id = lerId(req.params.id);

  if (!id) {
    return res.status(400).json({ erro: 'id inválido' });
  }

  const excluida = await sequelize.transaction(async (transaction) => {
    // Bloqueia primeiro a tarefa.
    const t = await tarefa.findOne({
      where: {
        id,
        usr_id: req.usuario.id,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!t) {
      return false;
    }

    // Remove os lembretes antes de excluir a tarefa.
    await sequelize.query(
      `DELETE FROM lembretes
       WHERE tarefa_id = :tarefa_id
         AND usr_id = :usr_id`,
      {
        replacements: {
          tarefa_id: id,
          usr_id: req.usuario.id,
        },
        type: QueryTypes.DELETE,
        transaction,
      }
    );

    await t.destroy({ transaction });

    return true;
  });

  if (!excluida) {
    return res.status(404).json({
      erro: 'Tarefa não encontrada',
    });
  }

  return res.json({
    mensagem: 'Tarefa excluída com sucesso',
  });
});

module.exports = router;
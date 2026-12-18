const { Router } = require('express');
const { tarefa } = require('../models');
const { autenticar } = require('../middleware/auth');
const { lerId } = require('../middleware/util');

const router = Router();

router.use(autenticar); // todas as rotas de tarefa exigem login

// GET /tarefas - lista somente as tarefas do usuário logado
router.get('/', async (req, res) => {
  res.json(await tarefa.findAll({
    where: { usr_id: req.usuario.id },
    order: [['id', 'ASC']]
  }));
});

// GET /tarefas/:id - busca uma tarefa minha
router.get('/:id', async (req, res) => {
  const id = lerId(req.params.id);
  if (!id) return res.status(400).json({ erro: 'id inválido' });

  const t = await tarefa.findOne({
    where: { id, usr_id: req.usuario.id }
  });

  if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada' });

  res.json(t);
});

// POST /tarefas - cria uma tarefa
router.post('/', async (req, res) => {
  const { titulo, descricao, agendado_para } = req.body ?? {};

  if (agendado_para != null && Number.isNaN(Date.parse(agendado_para))) {
    return res.status(400).json({ erro: 'Data inválida' });
  }

  // O dono vem do token, nunca do body.
  const nova = await tarefa.create({
    usr_id: req.usuario.id,
    titulo,
    descricao,
    agendado_para
  });

  res.status(201).json(nova);
});

// PATCH /tarefas/:id - edita uma tarefa minha
router.patch('/:id', async (req, res) => {
  const id = lerId(req.params.id);
  if (!id) return res.status(400).json({ erro: 'id inválido' });

  const { titulo, descricao, agendado_para } = req.body ?? {};

  if (agendado_para != null && Number.isNaN(Date.parse(agendado_para))) {
    return res.status(400).json({ erro: 'Data inválida' });
  }

  // Busca já filtrando pelo dono.
  const t = await tarefa.findOne({
    where: { id, usr_id: req.usuario.id }
  });

  if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada' });

  // Só altera os campos enviados.
  const campos = {};
  if (titulo !== undefined) campos.titulo = titulo;
  if (descricao !== undefined) campos.descricao = descricao;
  if (agendado_para !== undefined) campos.agendado_para = agendado_para;

  await t.update(campos);

  res.json(t);
});

// DELETE /tarefas/:id - exclui uma tarefa minha
router.delete('/:id', async (req, res) => {
  const id = lerId(req.params.id);
  if (!id) return res.status(400).json({ erro: 'id inválido' });

  // Só encontra a tarefa se ela pertencer ao usuário logado.
  const t = await tarefa.findOne({
    where: { id, usr_id: req.usuario.id }
  });

  if (!t) {
    return res.status(404).json({ erro: 'Tarefa não encontrada' });
  }

  await t.destroy();

  return res.json({ mensagem: 'Tarefa excluída com sucesso' });
});

module.exports = router;
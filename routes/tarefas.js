const { Router } = require('express');
const { tarefa } = require('../models');
const { autenticar } = require('../middleware/auth');
const { lerId } = require('../middleware/util');

const router = Router();
router.use(autenticar); // todas as rotas de tarefa exigem login

// GET /tarefas - só as minhas
router.get('/', async (req, res) => {
  res.json(await tarefa.findAll({ where: { usr_id: req.usuario.id }, order: [['id', 'ASC']] }));
});

// GET /tarefas/:id
router.get('/:id', async (req, res) => {
  const id = lerId(req.params.id);
  if (!id) return res.status(400).json({ erro: 'id inválido' });

  const t = await tarefa.findOne({ where: { id, usr_id: req.usuario.id } });
  if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada' });
  res.json(t);
});

// POST /tarefas
router.post('/', async (req, res) => {
  const { titulo, descricao, agendado_para } = req.body ?? {};
  if (agendado_para != null && Number.isNaN(Date.parse(agendado_para))) {
    return res.status(400).json({ erro: 'Data inválida' });
  }

  // o dono vem do token, nunca do body
  const nova = await tarefa.create({ usr_id: req.usuario.id, titulo, descricao, agendado_para });
  res.status(201).json(nova);
});

// PATCH /tarefas/:id - editar uma tarefa minha
router.patch('/:id', async (req, res) => {
  const id = lerId(req.params.id);
  if (!id) return res.status(400).json({ erro: 'id inválido' });

  const { titulo, descricao, agendado_para } = req.body ?? {};
  if (agendado_para != null && Number.isNaN(Date.parse(agendado_para))) {
    return res.status(400).json({ erro: 'Data inválida' });
  }

  // busca já filtrando pelo dono: tarefa de outro usuário também dá 404
  const t = await tarefa.findOne({ where: { id, usr_id: req.usuario.id } });
  if (!t) return res.status(404).json({ erro: 'Tarefa não encontrada' });

  // só altera o que veio no body (null limpa descrição ou data)
  const campos = {};
  if (titulo !== undefined) campos.titulo = titulo;
  if (descricao !== undefined) campos.descricao = descricao;
  if (agendado_para !== undefined) campos.agendado_para = agendado_para;

  await t.update(campos);
  res.json(t);
});

module.exports = router;
const { Router } = require('express');
const { tarefa } = require('../models');

const router = Router();

// GET /tarefas?usr_id=[usr_id]
router.get('/', async (req, res) => {
  const usr_id = Number(req.query.usr_id);
  if (!Number.isSafeInteger(usr_id) || usr_id < 1) {
    return res.status(400).json({ erro: 'usr_id inválido' });
  }

  try {
    res.json(await tarefa.findAll({ where: { usr_id } }));
  } catch (erro) {
    console.error(erro.name);
    res.status(500).json({ erro: 'Erro ao consultar o banco' });
  }
});


// GET /tarefas/[id]?usr_id=[usr_id]
router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const usr_id = Number(req.query.usr_id);

  if (![id, usr_id].every((n) => Number.isSafeInteger(n) && n > 0)) {
    return res.status(400).json({ erro: 'id ou usr_id inválido' });
  }

  try {
    const encontrada = await tarefa.findOne({ where: { id, usr_id } });
    if (!encontrada) {
      return res.status(404).json({ erro: 'Tarefa não encontrada' });
    }
    res.json(encontrada);
  } catch (erro) {
    console.error(erro.name);
    res.status(500).json({ erro: 'Erro ao consultar o banco' });
  }
});

// POST /tarefas
router.post('/', async (req, res) => {
  const { usr_id, titulo, descricao, agendado_para } = req.body ?? {};

  try {
    const nova = await tarefa.create({ usr_id, titulo, descricao, agendado_para });
    res.status(201).json(nova);
  } catch (erro) {
    if (['SequelizeValidationError', 'SequelizeForeignKeyConstraintError'].includes(erro.name)) {
      return res.status(400).json({ erro: 'Dados inválidos' });
    }
    console.error(erro.name);
    res.status(500).json({ erro: 'Erro ao criar tarefa' });
  }
});

module.exports = router;
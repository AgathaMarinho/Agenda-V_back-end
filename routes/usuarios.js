const { Router } = require('express');
const { usuario } = require('../models');

const router = Router();

// GET /usuarios
router.get('/', async (req, res) => {
  try {
    res.json(await usuario.findAll({ attributes: ['id', 'nome'] }));
  } catch (erro) {
    console.error(erro.name);
    res.status(500).json({ erro: 'Erro ao consultar o banco' });
  }
});

router.post('/', async (req, res) => {
  const { nome, email, senha } = req.body ?? {};

  if (typeof senha !== 'string' || senha.length < 8 || Buffer.byteLength(senha) > 72) {
    return res.status(400).json({ erro: 'Senha inválida' });
  }

  try {
    const novo = await usuario.create({ nome, email, senha });
    res.status(201).json({ id: novo.id, nome: novo.nome });
  } catch (erro) {
    if (erro.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ erro: 'Email já cadastrado' });
    }
    if (erro.name === 'SequelizeValidationError') {
      return res.status(400).json({ erro: 'Dados inválidos' });
    }
    console.error(erro.name);
    res.status(500).json({ erro: 'Erro ao cadastrar' });
  }
});

module.exports = router;
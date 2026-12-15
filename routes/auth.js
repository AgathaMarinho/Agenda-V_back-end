const { Router } = require('express');
const bcrypt = require('bcrypt');
const { usuario } = require('../models');
const { gerarToken } = require('../middleware/auth');
const { publico, limitar } = require('../middleware/util');

const router = Router();
// Usado quando o email não existe, para a resposta demorar o mesmo tempo
const hashFalso = bcrypt.hashSync('senha-que-nao-existe', 12);

// POST /auth/login
router.post('/login', limitar(), async (req, res) => {
  const { email, senha } = req.body ?? {};
  if (typeof email !== 'string' || typeof senha !== 'string') {
    return res.status(400).json({ erro: 'Informe email e senha' });
  }

  const u = await usuario.findOne({ where: { email: email.trim().toLowerCase() } });
  const confere = await bcrypt.compare(senha, u ? u.senha : hashFalso);
  if (!u || !confere) {
    return res.status(401).json({ erro: 'Email ou senha incorretos' });
  }

  res.json({ token: gerarToken(u), usuario: publico(u) });
});

module.exports = router;
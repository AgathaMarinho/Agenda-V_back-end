const { Router } = require('express');
const bcrypt = require('bcrypt');
const { usuario } = require('../models');
const { gerarToken, autenticar, autenticarOuPlataforma, somenteAdmin } = require('../middleware/auth');
const { lerId, senhaValida, publico, limitar } = require('../middleware/util');

const router = Router();

// POST /usuarios - cadastro (público)
router.post('/', limitar(), async (req, res) => {
  const { nome, email, senha } = req.body ?? {}; // "tipo" nunca vem de quem se cadastra
  if (!senhaValida(senha)) return res.status(400).json({ erro: 'Senha inválida' });

  const novo = await usuario.create({ nome, email, senha });
  res.status(201).json(publico(novo));
});

// GET /usuarios - lista (admin ou plataforma)
router.get('/', autenticarOuPlataforma, somenteAdmin, async (req, res) => {
  const pagina = lerId(req.query.pagina) ?? 1;
  const lista = await usuario.findAll({ order: [['id', 'ASC']], limit: 20, offset: (pagina - 1) * 20 });
  res.json(lista.map(publico));
});

// GET /usuarios/me - meus dados
router.get('/me', autenticar, (req, res) => res.json(publico(req.usuario)));

// PATCH /usuarios/me/senha - trocar a própria senha
router.patch('/me/senha', limitar(), autenticar, async (req, res) => {
  const { senhaAtual, novaSenha } = req.body ?? {};
  if (typeof senhaAtual !== 'string' || !senhaValida(novaSenha)) {
    return res.status(400).json({ erro: 'Dados inválidos' });
  }

  const u = req.usuario;
  if (!(await bcrypt.compare(senhaAtual, u.senha))) {
    return res.status(400).json({ erro: 'Senha atual incorreta' });
  }

  u.senha = novaSenha;   // o hook gera o hash
  u.versao_token += 1;   // derruba os logins antigos
  await u.save();
  res.json({ token: gerarToken(u) });
});

// GET /usuarios/:id - o próprio usuário, admin ou plataforma
router.get('/:id', autenticarOuPlataforma, async (req, res) => {
  const id = lerId(req.params.id);
  if (!id) return res.status(400).json({ erro: 'id inválido' });

  const permitido = req.plataforma
    || req.usuario.tipo === 'admin'
    || Number(req.usuario.id) === id;
  if (!permitido) return res.status(403).json({ erro: 'Sem permissão' });

  const u = await usuario.findByPk(id);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado' });
  res.json(publico(u));
});

// PATCH /usuarios/:id/tipo - mudar o tipo de conta (admin ou plataforma)
router.patch('/:id/tipo', autenticarOuPlataforma, somenteAdmin, async (req, res) => {
  const id = lerId(req.params.id);
  const { tipo } = req.body ?? {};
  if (!id || !['comum', 'admin'].includes(tipo)) {
    return res.status(400).json({ erro: 'Dados inválidos' });
  }

  const u = await usuario.findByPk(id);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado' });
  await u.update({ tipo });
  res.json(publico(u));
});

module.exports = router;
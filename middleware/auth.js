const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { usuario } = require('../models');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('Defina JWT_SECRET com pelo menos 32 caracteres');
}

function gerarToken(u) {
  return jwt.sign({ v: u.versao_token }, process.env.JWT_SECRET, {
    subject: String(u.id),
    expiresIn: '1h',
    algorithm: 'HS256',
  });
}

// A própria plataforma (outro servidor, um agendador) usa o header x-api-key
function ehPlataforma(req) {
  const recebida = Buffer.from(req.get('x-api-key') ?? '');
  const correta = Buffer.from(process.env.API_KEY_PLATAFORMA ?? '');
  return correta.length >= 32
    && recebida.length === correta.length
    && crypto.timingSafeEqual(recebida, correta);
}

// Exige um usuário logado
async function autenticar(req, res, next) {
  const [esquema, token] = (req.get('authorization') ?? '').split(' ');
  if (esquema !== 'Bearer' || !token) {
    return res.status(401).json({ erro: 'Faça login' });
  }

  let dados;
  try {
    dados = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
  }

  // Consulta o banco: mudanças de tipo e de senha valem na hora
  const u = await usuario.findByPk(dados.sub);
  if (!u || u.versao_token !== dados.v) {
    return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
  }

  req.usuario = u;
  next();
}

// Aceita a plataforma OU um usuário logado
function autenticarOuPlataforma(req, res, next) {
  if (ehPlataforma(req)) {
    req.plataforma = true;
    return next();
  }
  return autenticar(req, res, next);
}

function somenteAdmin(req, res, next) {
  if (req.plataforma || req.usuario?.tipo === 'admin') return next();
  return res.status(403).json({ erro: 'Sem permissão' });
}

module.exports = { gerarToken, autenticar, autenticarOuPlataforma, somenteAdmin };
const { rateLimit } = require('express-rate-limit');

const lerId = (valor) => {
  const n = Number(valor);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const senhaValida = (s) =>
  typeof s === 'string' && s.length >= 8 && Buffer.byteLength(s) <= 72;

// Nunca devolve senha nem versao_token
const publico = (u) => ({
  id: Number(u.id),
  nome: u.nome,
  email: u.email,
  tipo: u.tipo,
  tarefas_concluidas: u.tarefas_concluidas ?? 0,
  criado_em: u.criado_em,
});

// Freia tentativas em sequência: 10 a cada 15 minutos por IP
const limitar = () => rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 });

module.exports = { lerId, senhaValida, publico, limitar };
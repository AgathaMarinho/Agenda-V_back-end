require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const app = express();
app.set('trust proxy', 1); // IP correto atrás da Vercel
app.use(helmet());
const origens = (process.env.FRONTEND_URL ?? '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: origens }));
app.use(express.json({ limit: '20kb' }));

app.use('/auth', require('./routes/auth'));
app.use('/usuarios', require('./routes/usuarios'));
app.use('/tarefas', require('./routes/tarefas'));
app.use('/lembretes', require('./routes/lembretes'));
app.use('/cron', require('./routes/cron'));

// Erros de todas as rotas (Express 5 já captura os das funções async)
app.use((erro, req, res, next) => {
  if (erro.name === 'SequelizeUniqueConstraintError') {
    return res.status(409).json({ erro: 'Registro já existe' });
  }
  if (erro.name === 'SequelizeValidationError') {
    return res.status(400).json({ erro: 'Dados inválidos' });
  }
  if (erro.status >= 400 && erro.status < 500) {
    return res.status(erro.status).json({ erro: 'Requisição inválida' });
  }
  // mostra a causa (ex.: coluna inexistente) sem registrar o SQL, que pode conter dados pessoais
  console.error(erro.name, erro.parent?.message ?? erro.message);
  res.status(500).json({ erro: 'Erro interno' });
});

app.listen(process.env.PORT || 3000);
module.exports = app;
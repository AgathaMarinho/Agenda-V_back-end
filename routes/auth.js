
const { Router } = require('express');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const { usuario } = require('../models');
const { gerarToken } = require('../middleware/auth');
const {
  publico,
  limitar,
  senhaValida
} = require('../middleware/util');

const router = Router();

const hashFalso = bcrypt.hashSync(
  'senha-que-nao-existe',
  12
);

function hashCodigo(email, codigo) {
  return crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update(`${email}:${codigo}`)
    .digest();
}

function compararCodigo(email, codigo, hashSalvo) {
  if (
    !hashSalvo ||
    typeof codigo !== 'string' ||
    !/^\d{6}$/.test(codigo)
  ) {
    return false;
  }

  const recebido = hashCodigo(email, codigo);
  const salvo = Buffer.from(hashSalvo, 'hex');

  return (
    salvo.length === recebido.length &&
    crypto.timingSafeEqual(salvo, recebido)
  );
}

function transporteEmail() {
  const {
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USER,
    SMTP_PASS
  } = process.env;

  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASS) {
    throw new Error('Configuração SMTP incompleta');
  }

  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: Number(SMTP_PORT) === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS
    },
  });
}

// POST /auth/login
router.post('/login', limitar(), async (req, res) => {
  const { email, senha } = req.body ?? {};

  if (
    typeof email !== 'string' ||
    typeof senha !== 'string'
  ) {
    return res.status(400).json({
      erro: 'Informe email e senha'
    });
  }

  const u = await usuario.findOne({
    where: {
      email: email.trim().toLowerCase()
    }
  });

  const confere = await bcrypt.compare(
    senha,
    u ? u.senha : hashFalso
  );

  if (!u || !confere) {
    return res.status(401).json({
      erro: 'Email ou senha incorretos'
    });
  }

  res.json({
    token: gerarToken(u),
    usuario: publico(u)
  });
});

// POST /auth/solicitar-recuperacao
router.post(
  '/solicitar-recuperacao',
  limitar(),
  async (req, res) => {
    const emailInformado = req.body?.email;

    if (
      typeof emailInformado !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
        emailInformado.trim()
      )
    ) {
      return res.status(400).json({
        erro: 'Informe um email válido.'
      });
    }

    const email = emailInformado.trim().toLowerCase();

    const u = await usuario.findOne({
      where: { email }
    });

    // Não revela se o email existe na plataforma.
    if (!u) {
      return res.json({
        mensagem:
          'Se o email estiver cadastrado, enviaremos um código de verificação.'
      });
    }

    const codigo = String(
      crypto.randomInt(0, 1000000)
    ).padStart(6, '0');

    u.reset_codigo_hash = hashCodigo(
      email,
      codigo
    ).toString('hex');

    u.reset_expira_em = new Date(
      Date.now() + 10 * 60 * 1000
    );

    u.reset_tentativas = 0;

    await u.save();

    try {
      await transporteEmail().sendMail({
        from:
          process.env.SMTP_FROM ||
          process.env.SMTP_USER,

        to: email,

        subject:
          'Código para redefinir sua senha - Agenda-V',

        text:
          `Seu código de verificação do Agenda-V é: ${codigo}\n\n` +
          'Ele expira em 10 minutos. ' +
          'Se você não solicitou esta alteração, ignore este email.',

        html:
          `<p>Seu código de verificação do <strong>Agenda-V</strong> é:</p>` +
          `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${codigo}</p>` +
          `<p>Ele expira em 10 minutos. Se você não solicitou esta alteração, ignore este email.</p>`,
      });

    } catch (erro) {
      u.reset_codigo_hash = null;
      u.reset_expira_em = null;
      u.reset_tentativas = 0;

      await u.save();

      console.error(
        'Falha ao enviar email de recuperação:',
        erro.message
      );

      return res.status(503).json({
        erro:
          'Não foi possível enviar o email no momento. Tente novamente mais tarde.'
      });
    }

    res.json({
      mensagem:
        'Se o email estiver cadastrado, enviaremos um código de verificação.'
    });
  }
);

// POST /auth/redefinir-senha
router.post(
  '/redefinir-senha',
  limitar(),
  async (req, res) => {
    const {
      email: emailInformado,
      codigo,
      novaSenha
    } = req.body ?? {};

    if (
      typeof emailInformado !== 'string' ||
      !senhaValida(novaSenha) ||
      typeof codigo !== 'string' ||
      !/^\d{6}$/.test(codigo)
    ) {
      return res.status(400).json({
        erro:
          'Confira o email, o código de 6 dígitos e a nova senha (mínimo de 8 caracteres).'
      });
    }

    const email = emailInformado.trim().toLowerCase();

    const u = await usuario.findOne({
      where: { email }
    });

    if (
      !u ||
      !u.reset_codigo_hash ||
      !u.reset_expira_em
    ) {
      return res.status(400).json({
        erro:
          'Código inválido ou expirado. Solicite um novo código.'
      });
    }

    if (
      new Date(u.reset_expira_em).getTime() < Date.now()
    ) {
      u.reset_codigo_hash = null;
      u.reset_expira_em = null;
      u.reset_tentativas = 0;

      await u.save();

      return res.status(400).json({
        erro: 'Código expirado. Solicite um novo código.'
      });
    }

    if (u.reset_tentativas >= 5) {
      u.reset_codigo_hash = null;
      u.reset_expira_em = null;
      u.reset_tentativas = 0;

      await u.save();

      return res.status(429).json({
        erro: 'Muitas tentativas. Solicite um novo código.'
      });
    }

    if (
      !compararCodigo(
        email,
        codigo,
        u.reset_codigo_hash
      )
    ) {
      u.reset_tentativas += 1;

      await u.save();

      return res.status(400).json({
        erro: 'Código inválido ou expirado.'
      });
    }

    // O hook beforeSave do model criptografa a senha.
    u.senha = novaSenha;

    // Invalida tokens de login anteriores.
    u.versao_token += 1;

    // Invalida o código após utilização.
    u.reset_codigo_hash = null;
    u.reset_expira_em = null;
    u.reset_tentativas = 0;

    await u.save();

    res.json({
      mensagem: 'Senha alterada com sucesso.'
    });
  }
);

module.exports = router;

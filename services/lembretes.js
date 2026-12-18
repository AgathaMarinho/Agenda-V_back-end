const sequelize = require('../db');
const { QueryTypes } = require('sequelize');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const { usuario, tarefa } = require('../models');

const MAX_TENTATIVAS = 5;
const LIMITE_PROCESSAMENTO = 20;
const TEMPO_RESERVA_MINUTOS = 15;

const INTERVALOS_RETRY = [1, 5, 15, 60, 180];

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT),
  secure: Number(process.env.SMTP_PORT) === 465,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// O web-push 4 é um módulo ESM puro e este projeto é CommonJS. Um require() dele quebra
// ao carregar o arquivo (ERR_REQUIRE_ESM) em versões do Node sem suporte a require(esm),
// derrubando a API inteira. O import() dinâmico funciona em qualquer versão e só roda
// na hora de enviar um push, então um problema aqui nunca afeta login nem tarefas.
let webpush = null;

async function carregarWebPush() {
  if (webpush) return webpush;

  const { VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;

  if (!VAPID_SUBJECT || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    throw new Error('Notificações push não configuradas (VAPID_*).');
  }

  const lib = await import('web-push');
  lib.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  webpush = lib;
  return webpush;
}

function proximaTentativa(numero) {
  const minutos = INTERVALOS_RETRY[numero - 1] || 180;
  return new Date(Date.now() + minutos * 60000);
}

async function enviarEmail(lembrete, tarefaAtual, usuarioAtual) {
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: usuarioAtual.email,
    subject: `Lembrete: ${tarefaAtual.titulo}`,
    text: [
      `Olá, ${usuarioAtual.nome}!`,
      '',
      `Este é um lembrete da sua tarefa: ${tarefaAtual.titulo}.`,
      '',
      tarefaAtual.descricao || '',
      '',
      `Data da tarefa: ${new Date(
        tarefaAtual.agendado_para
      ).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
      })}`,
    ].join('\n'),
  });
}

async function enviarPush(lembrete, tarefaAtual) {
  const webpush = await carregarWebPush();

  const subscriptions = await sequelize.query(
    `SELECT id, endpoint, p256dh, auth
     FROM push_subscriptions
     WHERE usr_id = :usr_id`,
    {
      replacements: { usr_id: lembrete.usr_id },
      type: QueryTypes.SELECT,
    }
  );

  if (!subscriptions.length) {
    throw new Error('Nenhum dispositivo inscrito para receber notificações.');
  }

  const payload = JSON.stringify({
    title: 'Agenda-V',
    body: `Lembrete: ${tarefaAtual.titulo}`,
    tag: `lembrete-${lembrete.id}`,
    url: '/',
  });

  let enviados = 0;
  let erros = 0;

  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.p256dh,
            auth: sub.auth,
          },
        },
        payload
      );

      enviados++;
    } catch (erro) {
      erros++;

      if (erro.statusCode === 404 || erro.statusCode === 410) {
        await sequelize.query(
          `DELETE FROM push_subscriptions WHERE id = :id`,
          {
            replacements: { id: sub.id },
          }
        );
      } else {
        console.error(
          `Falha no dispositivo ${sub.id}:`,
          erro.message
        );
      }
    }
  }

  if (!enviados) {
    throw new Error(`Falha no envio push (${erros} erros).`);
  }
}

// Reserva um lembrete com um token exclusivo.
async function reservarLembrete() {
  const token = crypto.randomUUID();
  const transaction = await sequelize.transaction();

  try {
    const lembretes = await sequelize.query(
      `UPDATE lembretes
       SET processando_ate =
             NOW() + (:tempo * INTERVAL '1 minute'),
           processamento_token = :token
       WHERE id = (
         SELECT id
         FROM lembretes
         WHERE agendado_para <= NOW()
           AND (
             processando_ate IS NULL
             OR processando_ate < NOW()
           )
           AND (
             (
               enviar_email = TRUE
               AND email_enviado_em IS NULL
               AND tentativas_email < :max
               AND (
                 email_tentar_em IS NULL
                 OR email_tentar_em <= NOW()
               )
             )
             OR
             (
               enviar_push = TRUE
               AND push_enviado_em IS NULL
               AND tentativas_push < :max
               AND (
                 push_tentar_em IS NULL
                 OR push_tentar_em <= NOW()
               )
             )
           )
         ORDER BY agendado_para ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING *`,
      {
        replacements: {
          tempo: TEMPO_RESERVA_MINUTOS,
          token,
          max: MAX_TENTATIVAS,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    await transaction.commit();

    return lembretes[0] || null;
  } catch (erro) {
    await transaction.rollback();
    throw erro;
  }
}

// Verifica se a execução ainda possui uma reserva válida.
async function aindaPossuiReserva(id, token) {
  const resultado = await sequelize.query(
    `SELECT id
     FROM lembretes
     WHERE id = :id
       AND processamento_token = :token
       AND processando_ate > NOW()`,
    {
      replacements: { id, token },
      type: QueryTypes.SELECT,
    }
  );

  return resultado.length > 0;
}

async function registrarSucesso(id, token, canal) {
  const campo = canal === 'email'
    ? 'email_enviado_em'
    : 'push_enviado_em';

  const retry = canal === 'email'
    ? 'email_tentar_em'
    : 'push_tentar_em';

  await sequelize.query(
    `UPDATE lembretes
     SET ${campo} = NOW(),
         ${retry} = NULL
     WHERE id = :id
       AND processamento_token = :token
       AND processando_ate > NOW()`,
    {
      replacements: { id, token },
    }
  );
}

async function registrarFalha(
  id,
  token,
  canal,
  tentativasAtuais,
  erro
) {
  const tentativas = Number(tentativasAtuais || 0) + 1;
  const ativo = tentativas < MAX_TENTATIVAS;

  const campoTentativas = canal === 'email'
    ? 'tentativas_email'
    : 'tentativas_push';

  const campoAtivo = canal === 'email'
    ? 'enviar_email'
    : 'enviar_push';

  const campoRetry = canal === 'email'
    ? 'email_tentar_em'
    : 'push_tentar_em';

  console.error(
    `Erro no envio ${canal} do lembrete ${id}:`,
    erro.message
  );

  await sequelize.query(
    `UPDATE lembretes
     SET ${campoTentativas} = :tentativas,
         ${campoAtivo} = :ativo,
         ${campoRetry} = :tentar_em
     WHERE id = :id
       AND processamento_token = :token
       AND processando_ate > NOW()`,
    {
      replacements: {
        id,
        token,
        tentativas,
        ativo,
        tentar_em: ativo ? proximaTentativa(tentativas) : null,
      },
    }
  );
}

async function liberarReserva(id, token) {
  await sequelize.query(
    `UPDATE lembretes
     SET processando_ate = NULL,
         processamento_token = NULL
     WHERE id = :id
       AND processamento_token = :token`,
    {
      replacements: { id, token },
    }
  );
}

async function processarLembretes() {
  let processados = 0;

  for (let i = 0; i < LIMITE_PROCESSAMENTO; i++) {
    const lembrete = await reservarLembrete();

    if (!lembrete) break;

    const token = lembrete.processamento_token;

    try {
      const tarefaAtual = await tarefa.findByPk(lembrete.tarefa_id);
      const usuarioAtual = await usuario.findByPk(lembrete.usr_id);

      if (!tarefaAtual || !usuarioAtual) {
        await sequelize.query(
          `UPDATE lembretes
           SET enviar_email = FALSE,
               enviar_push = FALSE
           WHERE id = :id
             AND processamento_token = :token
             AND processando_ate > NOW()`,
          {
            replacements: { id: lembrete.id, token },
          }
        );

        processados++;
        continue;
      }

      if (
        lembrete.enviar_email &&
        !lembrete.email_enviado_em &&
        await aindaPossuiReserva(lembrete.id, token)
      ) {
        try {
          await enviarEmail(lembrete, tarefaAtual, usuarioAtual);

          await registrarSucesso(
            lembrete.id,
            token,
            'email'
          );
        } catch (erro) {
          await registrarFalha(
            lembrete.id,
            token,
            'email',
            lembrete.tentativas_email,
            erro
          );
        }
      }

      if (
        lembrete.enviar_push &&
        !lembrete.push_enviado_em &&
        await aindaPossuiReserva(lembrete.id, token)
      ) {
        try {
          await enviarPush(lembrete, tarefaAtual);

          await registrarSucesso(
            lembrete.id,
            token,
            'push'
          );
        } catch (erro) {
          await registrarFalha(
            lembrete.id,
            token,
            'push',
            lembrete.tentativas_push,
            erro
          );
        }
      }

      processados++;
    } catch (erro) {
      console.error(
        `Erro ao processar lembrete ${lembrete.id}:`,
        erro
      );

      throw erro;
    } finally {
      // Libera a reserva mesmo quando ocorre um erro inesperado.
      try {
        await liberarReserva(lembrete.id, token);
      } catch (erroLiberacao) {
        console.error(
          `Erro ao liberar reserva do lembrete ${lembrete.id}:`,
          erroLiberacao.message
        );
      }
    }
  }

  return {
    sucesso: true,
    processados,
  };
}

module.exports = {
  processarLembretes,
};
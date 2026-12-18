
const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const { processarLembretes } = require('../services/lembretes');

router.post('/lembretes', async (req, res) => {
  try {
    const segredo = process.env.CRON_SECRET;

    if (!segredo) {
      return res.status(500).json({
        erro: 'CRON_SECRET não configurado.',
      });
    }

    const autorizacao = req.headers.authorization || '';
    const tokenRecebido = autorizacao.startsWith('Bearer ')
      ? autorizacao.slice(7)
      : '';

    const esperado = Buffer.from(segredo);
    const recebido = Buffer.from(tokenRecebido);

    if (
      esperado.length !== recebido.length ||
      !crypto.timingSafeEqual(esperado, recebido)
    ) {
      return res.status(401).json({
        erro: 'Acesso não autorizado.',
      });
    }

    const resultado = await processarLembretes();

    return res.status(200).json(resultado);
  } catch (erro) {
    console.error('Erro na rota de cron:', erro);

    return res.status(500).json({
      erro: 'Erro ao processar os lembretes.',
    });
  }
});

module.exports = router;

const crypto = require('crypto');

const ALLOWED_ORIGINS = new Set([
  'https://www.fiflow.com.br',
  'https://fiflow.com.br',
  'https://app.fiflow.com.br',
  'http://localhost:8080',
  'http://127.0.0.1:8080'
]);

function applyCors(req, res) {
  const origin = String(req.headers?.origin || '').trim();
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://www.fiflow.com.br');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

module.exports = async (req, res) => {
  applyCors(req, res);

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' });

  const paymentId = String(req.query.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(paymentId)) {
    return res.status(400).json({ error: 'ID de pagamento inválido.' });
  }

  const apiKey = (process.env.ASAAS_API_KEY || '').trim();
  if (!apiKey) return res.status(503).json({ error: 'Serviço de verificação indisponível.' });

  try {
    const env = (process.env.ASAAS_ENVIRONMENT || 'production').toLowerCase();
    const baseUrl = env === 'sandbox' ? 'https://sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
    const headers = {
      'access_token': apiKey,
      'User-Agent': 'FiFlow-Payment-Gateway/2.0'
    };

    const checkRes = await fetch(`${baseUrl}/payments/${encodeURIComponent(paymentId)}`, { headers });
    const checkJson = await checkRes.json();

    if (!checkRes.ok) {
      return res.status(400).json({ error: checkJson.errors?.[0]?.description || 'Erro ao consultar pagamento.' });
    }

    const status = checkJson.status;
    const isPaid = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(status);

    let subscriptionRef = null;
    if (isPaid) {
      const hash = crypto
        .createHash('sha256')
        .update(`${paymentId}:${checkJson.customer}`)
        .digest('hex')
        .slice(0, 8)
        .toUpperCase();
      subscriptionRef = `FIFLOW-SUB-${hash.slice(0, 4)}-${hash.slice(4, 8)}`;
    }

    return res.status(200).json({
      paymentId: checkJson.id,
      status,
      isPaid,
      subscriptionRef,
      externalReference: checkJson.externalReference || null,
      clientPaymentDate: checkJson.clientPaymentDate || checkJson.paymentDate
    });
  } catch (err) {
    console.error('[Asaas check-payment error]:', err?.message || err);
    return res.status(500).json({ error: 'Erro interno ao consultar status do pagamento.' });
  }
};

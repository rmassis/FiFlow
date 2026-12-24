module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const tokenHeader = req.headers['asaas-access-token'];
  const expectedToken = (process.env.ASAAS_WEBHOOK_TOKEN || '').trim();

  if (expectedToken && tokenHeader !== expectedToken) {
    return res.status(401).json({ error: 'Token de webhook inválido.' });
  }

  const event = req.body || {};
  console.log(`[Webhook] Evento: ${event.event} | Cobrança: ${event.payment?.id}`);

  return res.status(200).json({ received: true });
};

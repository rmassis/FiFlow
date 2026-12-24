module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const hasKey = !!(process.env.ASAAS_API_KEY && !process.env.ASAAS_API_KEY.includes('SUA_CHAVE'));
  return res.status(200).json({
    status: 'ok',
    asaasConfigured: hasKey,
    environment: process.env.ASAAS_ENVIRONMENT || 'production',
    productPrice: 99.00
  });
};

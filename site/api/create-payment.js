const PLAN_CATALOG = {
  premium: {
    monthly: {
      value: 14.9,
      label: 'FiFlow Premium — Assinatura Mensal (Lote Fundador)'
    },
    annual: {
      value: 118.8,
      label: 'FiFlow Premium — Assinatura Anual (R$ 9,90/mês — Lote Fundador)'
    }
  },
  pro: {
    monthly: {
      value: 24.9,
      label: 'FiFlow Pro — Assinatura Mensal (Lote Fundador)'
    },
    annual: {
      value: 199.0,
      label: 'FiFlow Pro — Assinatura Anual (R$ 16,58/mês — Lote Fundador)'
    }
  }
};

const ALLOWED_ORIGINS = new Set([
  'https://www.fiflow.com.br',
  'https://fiflow.com.br',
  'https://app.fiflow.com.br',
  'http://localhost:8080',
  'http://127.0.0.1:8080'
]);

function applyCors(req, res, methods) {
  const origin = String(req.headers?.origin || '').trim();
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://www.fiflow.com.br');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, asaas-access-token');
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function isValidCpfCnpj(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (/^(\d)\1+$/.test(digits)) return false;

  if (digits.length === 11) {
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
    let d1 = (sum * 10) % 11;
    if (d1 === 10) d1 = 0;
    if (d1 !== Number(digits[9])) return false;

    sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
    let d2 = (sum * 10) % 11;
    if (d2 === 10) d2 = 0;
    return d2 === Number(digits[10]);
  }

  if (digits.length === 14) {
    const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(digits[i]) * w1[i];
    let r = sum % 11;
    const d1 = r < 2 ? 0 : 11 - r;
    if (d1 !== Number(digits[12])) return false;

    sum = 0;
    for (let i = 0; i < 13; i++) sum += Number(digits[i]) * w2[i];
    r = sum % 11;
    const d2 = r < 2 ? 0 : 11 - r;
    return d2 === Number(digits[13]);
  }

  return false;
}

module.exports = async (req, res) => {
  applyCors(req, res, 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  try {
    const {
      name,
      email,
      cpf,
      phone,
      method,
      plan = 'premium',
      billingCycle = 'annual',
      referralCode = '',
      creditCard,
      creditCardHolderInfo
    } = req.body || {};

    const cleanName = String(name || '').trim().slice(0, 120);
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 160);
    const cleanCpf = String(cpf || '').replace(/\D/g, '');

    if (cleanName.length < 3) {
      return res.status(400).json({ error: 'Informe seu nome completo (mínimo 3 caracteres).' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
    }
    if (!isValidCpfCnpj(cleanCpf)) {
      return res.status(400).json({ error: 'Informe um CPF ou CNPJ válido.' });
    }

    const normalizedMethod = String(method || 'PIX').toUpperCase().trim();
    if (normalizedMethod !== 'PIX' && normalizedMethod !== 'CREDIT_CARD') {
      return res.status(400).json({
        error: 'Forma de pagamento indisponível. Escolha PIX ou Cartão de Crédito.'
      });
    }

    const normalizedPlan = String(plan || '').toLowerCase().trim();
    const normalizedCycle = String(billingCycle || '').toLowerCase().trim() === 'monthly' ? 'monthly' : 'annual';
    const planSpec = PLAN_CATALOG[normalizedPlan]?.[normalizedCycle];

    if (!planSpec) {
      return res.status(400).json({
        error: 'Plano ou ciclo de cobrança inválido. Selecione Premium ou Pro (Mensal ou Anual).'
      });
    }

    const apiKey = (process.env.ASAAS_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(503).json({
        error: 'Gateway de pagamento temporariamente indisponível.',
        isConfigMissing: true
      });
    }

    const env = (process.env.ASAAS_ENVIRONMENT || 'production').toLowerCase();
    const baseUrl = env === 'sandbox' ? 'https://sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
    const headers = {
      'Content-Type': 'application/json',
      'access_token': apiKey,
      'User-Agent': 'FiFlow-Payment-Gateway/2.0'
    };

    let customerId = null;
    try {
      const searchRes = await fetch(`${baseUrl}/customers?cpfCnpj=${cleanCpf}`, { headers });
      if (searchRes.ok) {
        const searchJson = await searchRes.json();
        if (searchJson.data && searchJson.data.length > 0) {
          customerId = searchJson.data[0].id;
        }
      }
    } catch (_) {}

    if (!customerId) {
      const createRes = await fetch(`${baseUrl}/customers`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: cleanName,
          email: cleanEmail,
          cpfCnpj: cleanCpf,
          mobilePhone: String(phone || '').replace(/\D/g, '').slice(0, 15)
        })
      });
      const createJson = await createRes.json();
      if (!createRes.ok) {
        return res.status(400).json({ error: createJson.errors?.[0]?.description || 'Erro ao cadastrar cliente no Asaas.' });
      }
      customerId = createJson.id;
    }

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 3);
    const dueDateStr = dueDate.toISOString().split('T')[0];

    const cleanRef = String(referralCode || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 40);

    const allowedInstallments = normalizedCycle === 'annual' ? 12 : 1;
    const installments = Math.max(1, Math.min(allowedInstallments, parseInt(req.body.installmentCount || '1', 10) || 1));
    const exactValue = Number(planSpec.value.toFixed(2));
    const paymentPayload = {
      customer: customerId,
      billingType: normalizedMethod === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'PIX',
      value: exactValue,
      dueDate: dueDateStr,
      description: cleanRef ? `${planSpec.label} (Indicação: ${cleanRef})` : planSpec.label,
      externalReference: `fiflow:${normalizedPlan}:${normalizedCycle}:${cleanRef || 'direct'}`,
      postalService: false
    };

    if (normalizedMethod === 'CREDIT_CARD' && installments > 1) {
      paymentPayload.installmentCount = installments;
      paymentPayload.totalValue = exactValue;
      delete paymentPayload.value;
    }

    if (normalizedMethod === 'CREDIT_CARD' && creditCard) {
      const cardNum = String(creditCard.number || '').replace(/\D/g, '');
      const ccv = String(creditCard.ccv || '').replace(/\D/g, '');
      if (cardNum.length < 13 || cardNum.length > 19 || ccv.length < 3 || ccv.length > 4) {
        return res.status(400).json({ error: 'Dados do cartão inválidos.' });
      }
      paymentPayload.creditCard = {
        holderName: String(creditCard.holderName || cleanName).trim().slice(0, 100),
        number: cardNum,
        expiryMonth: String(creditCard.expiryMonth || '').replace(/\D/g, '').slice(0, 2),
        expiryYear: String(creditCard.expiryYear || '').replace(/\D/g, '').slice(0, 4),
        ccv
      };
      paymentPayload.creditCardHolderInfo = {
        name: String(creditCardHolderInfo?.name || cleanName).trim().slice(0, 120),
        email: String(creditCardHolderInfo?.email || cleanEmail).trim().slice(0, 160),
        cpfCnpj: String(creditCardHolderInfo?.cpfCnpj || cleanCpf).replace(/\D/g, ''),
        postalCode: String(creditCardHolderInfo?.postalCode || '01310100').replace(/\D/g, '').slice(0, 8) || '01310100',
        addressNumber: String(creditCardHolderInfo?.addressNumber || '100').trim().slice(0, 15) || '100',
        phone: String(creditCardHolderInfo?.phone || phone || '').replace(/\D/g, '').slice(0, 15)
      };
    }

    const payRes = await fetch(`${baseUrl}/payments`, {
      method: 'POST',
      headers,
      body: JSON.stringify(paymentPayload)
    });

    const payJson = await payRes.json();
    if (!payRes.ok) {
      return res.status(400).json({ error: payJson.errors?.[0]?.description || 'Erro ao processar cobrança.' });
    }

    const responseData = {
      success: true,
      paymentId: payJson.id,
      status: payJson.status,
      invoiceUrl: payJson.invoiceUrl,
      value: payJson.value ?? exactValue,
      plan: normalizedPlan,
      billingCycle: normalizedCycle,
      referralCode: cleanRef || null
    };

    if (paymentPayload.billingType === 'PIX') {
      try {
        const pixRes = await fetch(`${baseUrl}/payments/${encodeURIComponent(payJson.id)}/pixQrCode`, { headers });
        if (pixRes.ok) {
          const pixJson = await pixRes.json();
          responseData.pix = {
            encodedImage: pixJson.encodedImage,
            payload: pixJson.payload,
            expirationDate: pixJson.expirationDate
          };
        }
      } catch (_) {}
    }

    return res.status(200).json(responseData);
  } catch (err) {
    console.error('[Asaas create-payment error]:', err?.message || err);
    return res.status(500).json({ error: 'Erro interno ao processar pagamento. Tente novamente em instantes.' });
  }
};

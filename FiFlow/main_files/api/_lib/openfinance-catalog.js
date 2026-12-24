// Catálogo oficial de conectores Open Finance Brasil (Pluggy)
export const OPEN_FINANCE_BR_CATALOG = [
  {
    "id": 601,
    "name": "Itaú",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/201.svg",
    "primaryColor": "#EC7000",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 602,
    "name": "XP Banking",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/202.svg",
    "primaryColor": "#111111",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 603,
    "name": "Bradesco",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/203.svg",
    "primaryColor": "#e5173f",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 605,
    "name": "Rico Investimentos",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/205.svg",
    "primaryColor": "#ff5200",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 606,
    "name": "Mercado Pago",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/206.svg",
    "primaryColor": "#009ee3",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 608,
    "name": "Santander",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/208.svg",
    "primaryColor": "#cc0000",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 609,
    "name": "Bradesco Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/209.svg",
    "primaryColor": "#e5173f",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 611,
    "name": "Banco do Brasil",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/211.svg",
    "primaryColor": "#1194F6",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 612,
    "name": "Nubank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/212.svg",
    "primaryColor": "#8a0fbe",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 614,
    "name": "BTGPactual Investimentos",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/214.svg",
    "primaryColor": "#66768f",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 616,
    "name": "Caixa Econômica Federal Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/616.svg",
    "primaryColor": "#296fa7",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 618,
    "name": "Itaú Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/618.svg",
    "primaryColor": "#0F1941",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 619,
    "name": "Caixa Econômica Federal",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/219.svg",
    "primaryColor": "#296fa7",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 620,
    "name": "Ágora Investimentos",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/620.svg",
    "primaryColor": "#296fa7",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 621,
    "name": "Santander Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/221.svg",
    "primaryColor": "#cc0000",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 623,
    "name": "Clear Corretora",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/623.svg",
    "primaryColor": "#0500F5",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 626,
    "name": "C6 Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/726.svg",
    "primaryColor": "#FFE45C",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 627,
    "name": "Sicredi Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/627.svg",
    "primaryColor": "#3FA110",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 628,
    "name": "Sicoob Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/228.svg",
    "primaryColor": "#00AE9D",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 629,
    "name": "Safra",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/629.svg",
    "primaryColor": "#00003C",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 651,
    "name": "PicPay",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/651.svg",
    "primaryColor": "#238662",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 652,
    "name": "Banco Bmg",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/652.svg",
    "primaryColor": "#fa6300",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 653,
    "name": "Banco Digio",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/653.svg",
    "primaryColor": "#ff6776",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 655,
    "name": "BTGPactual Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/214.svg",
    "primaryColor": "#66768f",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 656,
    "name": "Next",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/656.svg",
    "primaryColor": "#03ff60",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 657,
    "name": "Banco PAN",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/657.svg",
    "primaryColor": "#02afff",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 658,
    "name": "Sicoob",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/228.svg",
    "primaryColor": "#00AE9D",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 659,
    "name": "Banrisul",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/659.svg",
    "primaryColor": "#0B45E4",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 660,
    "name": "Banrisul Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/659.svg",
    "primaryColor": "#0B45E4",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 661,
    "name": "Sicredi",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/661.svg",
    "primaryColor": "#3FA110",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 662,
    "name": "Banco do Brasil Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/662.svg",
    "primaryColor": "#1194F6",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 663,
    "name": "Unicred",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/663.svg",
    "primaryColor": "#1e5c49",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 664,
    "name": "Nubank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/212.svg",
    "primaryColor": "#8a0fbe",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 665,
    "name": "Mercado Pago Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/206.svg",
    "primaryColor": "#009ee3",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 666,
    "name": "Banco Bmg Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/666.svg",
    "primaryColor": "#fa6300",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 670,
    "name": "Unicred Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/670.svg",
    "primaryColor": "#1e5c49",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 671,
    "name": "Banco do Nordeste do Brasil",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/671.svg",
    "primaryColor": "#A6193C",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 672,
    "name": "Banco do Nordeste do Brasil Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/671.svg",
    "primaryColor": "#A6193C",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 673,
    "name": "Investimentos BB",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/673.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 674,
    "name": "Uber Conta by Digio",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/674.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 675,
    "name": "BTGPactual",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/214.svg",
    "primaryColor": "#66768f",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 676,
    "name": "Woop",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/676.svg",
    "primaryColor": "#00EE62",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 677,
    "name": "Íon",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/677.svg",
    "primaryColor": "#0a1b1e",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 680,
    "name": "Banco Master",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/680.svg",
    "primaryColor": "#031C2D",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 688,
    "name": "Midway",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/688.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 689,
    "name": "Neon",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/689.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 692,
    "name": "PagBank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/692.svg",
    "primaryColor": "#1BB99A",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 694,
    "name": "QI SCD",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/694.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 696,
    "name": "Rede Celcoin",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/696.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 697,
    "name": "Safra Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/697.svg",
    "primaryColor": "#00003C",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 702,
    "name": "XP Banking Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/702.svg",
    "primaryColor": "#111111",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 710,
    "name": "Citi Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/710.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 711,
    "name": "Safra Financeira",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/711.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "UNSTABLE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 712,
    "name": "Safra Financeira Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/712.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 713,
    "name": "PicPay Negócios",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/713.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 714,
    "name": "Banco Sofisa",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/714.svg",
    "primaryColor": "#004e46",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 715,
    "name": "Banco Sofisa Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/715.svg",
    "primaryColor": "#004e46",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 716,
    "name": "BV - Pessoa Física - APP",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/716.svg",
    "primaryColor": "#223AD2",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 717,
    "name": "BV - Pessoa Física - Web",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/717.svg",
    "primaryColor": "#223AD2",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 718,
    "name": "BV - Corporate",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/718.svg",
    "primaryColor": "#223AD2",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 719,
    "name": "BV - Private",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/719.svg",
    "primaryColor": "#223AD2",
    "isOpenFinance": true,
    "oauth": true,
    "health": "OFFLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 720,
    "name": "Méliuz",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/720.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 726,
    "name": "C6 Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/726.svg",
    "primaryColor": "#FFE45C",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 741,
    "name": "Banco Guanabara",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/741.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 742,
    "name": "Banco Mercantil",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/742.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 747,
    "name": "Cielo",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/276.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 750,
    "name": "Crefisa",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/750.svg",
    "primaryColor": "#23b9e2",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 765,
    "name": "Player's Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/765.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 767,
    "name": "RecargaPay",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/767.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 768,
    "name": "RecargaPay Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/768.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 775,
    "name": "Bradescard",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/603.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 777,
    "name": "InfinitePay",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/777.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 778,
    "name": "InfinitePay Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/777.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 779,
    "name": "BTGPactual Investimentos Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/214.svg",
    "primaryColor": "#66768f",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 781,
    "name": "Ágora Investimentos Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/620.svg",
    "primaryColor": "#296fa7",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 783,
    "name": "Caixa Tem",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/783.svg",
    "primaryColor": "#296fa7",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 786,
    "name": "Itaú Emps",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/786.svg",
    "primaryColor": "#1130FF",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 787,
    "name": "Stone Pagamentos",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/787.svg",
    "primaryColor": "#00A868",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 788,
    "name": "Stone Pagamentos Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/787.svg",
    "primaryColor": "#00A868",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 793,
    "name": "Necton",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/793.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 794,
    "name": "Itaú BBA",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/218.svg",
    "primaryColor": "#EC7000",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 795,
    "name": "Monte Bravo",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/795.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 796,
    "name": "Toro Investimentos",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/796.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 797,
    "name": "Toro Investimentos Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/796.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 800,
    "name": "Porto Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/800.svg",
    "primaryColor": "#2b56c0",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 801,
    "name": "Next Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/656.svg",
    "primaryColor": "#03ff60",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 802,
    "name": "EQI",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/271.svg",
    "primaryColor": "#03ff60",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 804,
    "name": "99Pay",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/804.png",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 805,
    "name": "Azimut",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/805.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 811,
    "name": "Rede Celcoin Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/696.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 812,
    "name": "Santander Corretora",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/812.svg",
    "primaryColor": "#EC0000",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 813,
    "name": "Santander Corretora Empresas",
    "type": "INVESTMENT",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/813.svg",
    "primaryColor": "#EC0000",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 814,
    "name": "Pague Veloz Serasa",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/814.svg",
    "primaryColor": "#FE8502",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 815,
    "name": "Pague Veloz Serasa Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/815.svg",
    "primaryColor": "#FE8502",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 816,
    "name": "PagBank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/692.svg",
    "primaryColor": "#1BB99A",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 817,
    "name": "Banco BRB",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/682.svg",
    "primaryColor": "#003D7C",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 818,
    "name": "Banco BRB Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/682.svg",
    "primaryColor": "#003D7C",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 819,
    "name": "Banco Mercantil Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/742.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "UNSTABLE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 820,
    "name": "Cartão Sam's Club",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/820.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 821,
    "name": "Cartão Atacadão",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/821.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 822,
    "name": "Cartão Carrefour",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/822.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 823,
    "name": "Inter",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/215.svg",
    "primaryColor": "#fb6910",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 824,
    "name": "Inter Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/225.svg",
    "primaryColor": "#fb6910",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 855,
    "name": "Banco Guanabara Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/741.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 860,
    "name": "Crefisa Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/750.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "UNSTABLE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 864,
    "name": "QI SCD Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/694.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 880,
    "name": "Conta Bemol",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/880.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 882,
    "name": "Porto Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/800.svg",
    "primaryColor": "#2b56c0",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 883,
    "name": "ASA",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/883.svg",
    "primaryColor": "#2b56c0",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 884,
    "name": "ASA Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/883.svg",
    "primaryColor": "#2b56c0",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 890,
    "name": "Won Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/890.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 891,
    "name": "Won Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/890.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 892,
    "name": "Uze",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/892.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 893,
    "name": "Uze Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/892.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 894,
    "name": "Unique",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/894.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 895,
    "name": "Tokpay",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/895.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 896,
    "name": "Suppero",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/896.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 897,
    "name": "Spin",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/897.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 898,
    "name": "Snob Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/898.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 899,
    "name": "Snob Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/898.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 900,
    "name": "Smart",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/900.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 901,
    "name": "Simpbank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/901.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 902,
    "name": "Simpbank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/901.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 903,
    "name": "SEMEC BANK",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/903.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 904,
    "name": "SEMEC BANK Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/903.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 905,
    "name": "Rhiza Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/905.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 906,
    "name": "Rhiza Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/905.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 907,
    "name": "Resolve Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/907.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 908,
    "name": "Resolve Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/907.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 909,
    "name": "RelacionaMais",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/909.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 910,
    "name": "Rapidium Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/910.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 911,
    "name": "Rapidium Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/910.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 912,
    "name": "Pulse",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/912.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 913,
    "name": "Prix",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/913.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 914,
    "name": "POWPAY",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/914.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 915,
    "name": "Pocket",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/915.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 916,
    "name": "PayCard",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/916.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 917,
    "name": "P2x",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/917.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 918,
    "name": "Ovni",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/918.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 919,
    "name": "Ovni Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/918.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 920,
    "name": "Onn Marketing",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/920.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 921,
    "name": "Omnion",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/921.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 922,
    "name": "Nitybank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/922.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 923,
    "name": "Nitybank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/922.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 924,
    "name": "Multipremium",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/924.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 925,
    "name": "MOTTU",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/925.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 926,
    "name": "Moovi",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/926.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 927,
    "name": "Meu Premio 360",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/927.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 928,
    "name": "Meu Premio",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/928.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 929,
    "name": "Meirelles",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/929.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 930,
    "name": "Meirelles Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/929.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 931,
    "name": "Mark Up",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/931.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 932,
    "name": "Mais Todos",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/932.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 933,
    "name": "Mais Todos Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/932.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 934,
    "name": "Lothus",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/934.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 935,
    "name": "Lothus Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/934.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 936,
    "name": "Lemon",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/936.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 937,
    "name": "JoyCard",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/937.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 938,
    "name": "Inova",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/938.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 939,
    "name": "Incentivale",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/939.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 940,
    "name": "IlevaCard",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/940.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 941,
    "name": "iHold",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/941.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 942,
    "name": "Ibanx",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/942.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 943,
    "name": "Hyak Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/943.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 944,
    "name": "Health Cash",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/944.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 945,
    "name": "Health Cash Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/944.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 946,
    "name": "HausBank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/946.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 947,
    "name": "H+ plus",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/947.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 948,
    "name": "Gold Pass",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/948.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 949,
    "name": "GoalBox",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/949.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 950,
    "name": "Glorya",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/950.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 951,
    "name": "Gift Premium",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/951.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 952,
    "name": "Giffty",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/952.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 953,
    "name": "Genius",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/953.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 954,
    "name": "Fixxbank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/954.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 955,
    "name": "Exclusive",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/955.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 956,
    "name": "ESBank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/956.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 957,
    "name": "EMCASH",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/957.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 958,
    "name": "EMCASH Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/957.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 959,
    "name": "Ella Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/959.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 960,
    "name": "Ella Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/959.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 961,
    "name": "Ease Bankly",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/961.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 962,
    "name": "DMX",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/962.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 963,
    "name": "Dezbrazil",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/963.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 964,
    "name": "CRB Money",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/964.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 965,
    "name": "Conta Universal",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/965.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 966,
    "name": "Concept",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/966.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 967,
    "name": "BPO Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/967.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 968,
    "name": "BPO Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/967.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 969,
    "name": "Atlanta",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/969.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 970,
    "name": "Apex",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/970.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 971,
    "name": "Apex Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/970.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 972,
    "name": "Imobi Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/972.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 973,
    "name": "Imobi Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/972.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 974,
    "name": "Axiis Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/974.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 975,
    "name": "Axiis Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/974.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 976,
    "name": "6P Bank",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/976.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 977,
    "name": "6P Bank Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/976.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 978,
    "name": "Hiperbanco",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/978.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 979,
    "name": "Hiperbanco Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/978.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 980,
    "name": "GS3",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/980.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 981,
    "name": "GS3 Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/980.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 982,
    "name": "CEAPE BANK",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/982.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 983,
    "name": "Celcoin Baas",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/983.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 990,
    "name": "CAIXA - clientes sem conta",
    "type": "PERSONAL_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/619.svg",
    "primaryColor": "#296fa7",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      }
    ]
  },
  {
    "id": 991,
    "name": "CAIXA - clientes sem conta Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/619.svg",
    "primaryColor": "#296fa7",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "TRANSACTIONS",
      "IDENTITY",
      "CREDIT_CARDS",
      "PAYMENT_DATA",
      "LOANS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  },
  {
    "id": 992,
    "name": "Necton Empresas",
    "type": "BUSINESS_BANK",
    "imageUrl": "https://cdn.pluggy.ai/assets/connector-icons/793.svg",
    "primaryColor": "#ef294b",
    "isOpenFinance": true,
    "oauth": true,
    "health": "ONLINE",
    "products": [
      "ACCOUNTS",
      "TRANSACTIONS",
      "IDENTITY",
      "PAYMENT_DATA",
      "INVESTMENTS"
    ],
    "credentials": [
      {
        "name": "cpf",
        "label": "CPF",
        "type": "number",
        "placeholder": "",
        "validation": "^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$",
        "validationMessage": "CPF deve ter 11 números.",
        "optional": false
      },
      {
        "name": "cnpj",
        "label": "CNPJ",
        "type": "text",
        "placeholder": "",
        "validation": "^[0-9A-Za-z]{2}\\.?[0-9A-Za-z]{3}\\.?[0-9A-Za-z]{3}/?[0-9A-Za-z]{4}-?\\d{2}$",
        "validationMessage": "CNPJ deve ter 14 caracteres alfanuméricos.",
        "optional": false
      }
    ]
  }
];

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  sanitizePluggyWebhookEventForObservability,
  buildUnregisteredPluggyWebhookErrorMessage,
  recordUnregisteredPluggyWebhookEvent
} from '../api/_lib/pluggy-security.js';

const ITEM_ID = 'd161a74a-8bc8-4093-88de-724312969b0d';

function payloadWithSecrets(overrides = {}) {
  return {
    event: 'item/error',
    eventId: 'd876fd7c-e9bd-4c4c-bd46-cc96c62aac29',
    itemId: ITEM_ID,
    clientUserId: 'usuario-secreto-123',
    error: {
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid credentials cpf 123.456.789-00 senha-super-secreta',
      details: { password: 'senha-super-secreta', accountNumber: '98765-4' }
    },
    credentials: { username: 'pessoa@exemplo.com', password: 'senha-super-secreta' },
    accounts: [{ number: '98765-4', balance: 12345.67, owner: 'Pessoa Exemplo' }],
    rawDescription: 'COMPRA SIGILOSA',
    apiKey: 'chave-api-nao-persistir',
    ...overrides
  };
}

test('1. Sanitizador mantém só itemId, evento, error.code, executionStatus/status e mensagem segura', () => {
  const sanitized = sanitizePluggyWebhookEventForObservability(payloadWithSecrets());

  assert.equal(sanitized.itemId, ITEM_ID);
  assert.equal(sanitized.event, 'item/error');
  assert.equal(sanitized.errorCode, 'INVALID_CREDENTIALS');
  assert.equal(sanitized.executionStatus, 'INVALID_CREDENTIALS');
  assert.equal(sanitized.status, null);
  assert.match(sanitized.safeMessage, /autenticar no banco/i);
  assert.deepEqual(
    Object.keys(sanitized).sort(),
    ['errorCode', 'event', 'executionStatus', 'itemId', 'safeMessage', 'status']
  );

  const serialized = JSON.stringify(sanitized);
  for (const forbidden of [
    'senha-super-secreta',
    '123.456.789-00',
    '98765-4',
    'usuario-secreto-123',
    'COMPRA SIGILOSA',
    'chave-api-nao-persistir',
    'Invalid credentials'
  ]) {
    assert.equal(serialized.includes(forbidden), false, `vazou: ${forbidden}`);
  }
});

test('2. Extração cobre error/status aninhados em data e item sem reter o restante', () => {
  const fromData = sanitizePluggyWebhookEventForObservability({
    event: 'item/error',
    itemId: ITEM_ID,
    data: {
      error: { code: 'USER_INPUT_TIMEOUT', message: 'token 654321' },
      executionStatus: 'USER_INPUT_TIMEOUT',
      status: 'LOGIN_ERROR',
      credentials: { password: 'nao-persistir' }
    }
  });
  assert.equal(fromData.errorCode, 'USER_INPUT_TIMEOUT');
  assert.equal(fromData.executionStatus, 'USER_INPUT_TIMEOUT');
  assert.equal(fromData.status, 'LOGIN_ERROR');
  assert.equal(JSON.stringify(fromData).includes('654321'), false);
  assert.equal(JSON.stringify(fromData).includes('nao-persistir'), false);

  const fromItem = sanitizePluggyWebhookEventForObservability({
    event: 'item/updated',
    itemId: ITEM_ID,
    item: {
      executionStatus: 'SUCCESS',
      status: 'UPDATED',
      error: { code: 'SUCCESS' },
      connector: { name: 'Banco Exemplo' }
    }
  });
  assert.equal(fromItem.executionStatus, 'SUCCESS');
  assert.equal(fromItem.status, 'UPDATED');
  assert.equal(JSON.stringify(fromItem).includes('Banco Exemplo'), false);
});

test('3. error_message gravado contém apenas o resumo sanitizado', () => {
  const message = buildUnregisteredPluggyWebhookErrorMessage(payloadWithSecrets({
    executionStatus: 'INVALID_CREDENTIALS',
    status: 'LOGIN_ERROR'
  }));

  assert.match(message, /item_not_registered/);
  assert.match(message, new RegExp(`item_id=${ITEM_ID}`));
  assert.match(message, /event=item\/error/);
  assert.match(message, /error_code=INVALID_CREDENTIALS/);
  assert.match(message, /execution_status=INVALID_CREDENTIALS/);
  assert.match(message, /status=LOGIN_ERROR/);
  for (const forbidden of ['senha-super-secreta', '123.456.789-00', '98765-4', 'clientUserId', 'rawDescription']) {
    assert.equal(message.includes(forbidden), false, `vazou: ${forbidden}`);
  }
});

test('4. Recorder grava em pluggy_webhook_events sem payload bruto e com user_id nulo', async () => {
  const calls = [];
  const supabaseRequestFn = async (path, options = {}) => {
    calls.push({ path, options });
    if (path.startsWith('/pluggy_webhook_events?')) {
      return { ok: true, json: async () => [] };
    }
    return { ok: true, json: async () => [] };
  };

  const result = await recordUnregisteredPluggyWebhookEvent({
    eventKey: 'd876fd7c-e9bd-4c4c-bd46-cc96c62aac29',
    payload: payloadWithSecrets({ status: 'LOGIN_ERROR' }),
    supabaseRequestFn
  });

  assert.equal(result.recorded, true);
  const post = calls.find((call) => call.options.method === 'POST');
  assert.ok(post, 'deveria inserir em pluggy_webhook_events');
  const body = JSON.parse(post.options.body);
  assert.equal(body.event_type, 'item/error');
  assert.equal(body.item_id, ITEM_ID);
  assert.equal(body.user_id, null);
  assert.equal(body.status, 'ignored_unregistered');
  assert.match(body.error_message, /error_code=INVALID_CREDENTIALS/);
  assert.match(body.error_message, /status=LOGIN_ERROR/);

  const serializedBody = JSON.stringify(body);
  for (const forbidden of [
    'senha-super-secreta',
    '123.456.789-00',
    '98765-4',
    'usuario-secreto-123',
    'COMPRA SIGILOSA',
    'chave-api-nao-persistir',
    'clientUserId',
    'credentials',
    'accounts'
  ]) {
    assert.equal(serializedBody.includes(forbidden), false, `vazou: ${forbidden}`);
  }
});

test('5. Recorder é idempotente: evento já gravado não insere de novo', async () => {
  let posts = 0;
  const supabaseRequestFn = async (path, options = {}) => {
    if (path.startsWith('/pluggy_webhook_events?')) {
      return { ok: true, json: async () => [{ id: 'evt-existente' }] };
    }
    if (options.method === 'POST') posts += 1;
    return { ok: true, json: async () => [] };
  };

  const result = await recordUnregisteredPluggyWebhookEvent({
    eventKey: 'evento-duplicado',
    payload: payloadWithSecrets(),
    supabaseRequestFn
  });

  assert.equal(result.duplicate, true);
  assert.equal(result.recorded, false);
  assert.equal(posts, 0);
});

test('6. Handler grava o evento sanitizado antes do retorno de item não registrado', () => {
  const src = fs.readFileSync(
    new URL('../api/_lib/handlers/webhooks-pluggy.js', import.meta.url),
    'utf8'
  );
  const recordIdx = src.indexOf('recordUnregisteredPluggyWebhookEvent({');
  const returnIdx = src.indexOf("note: 'item not registered yet'");
  assert.ok(recordIdx >= 0, 'handler deveria chamar o recorder');
  assert.ok(returnIdx > recordIdx, 'o recorder precisa rodar antes do retorno');
  assert.match(src, /error_message/);
});

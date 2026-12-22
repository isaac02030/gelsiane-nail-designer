// Usa a base de dados SQLite do Node (22.5 ou mais recente), só em memória.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { timingSafeEqual } from 'node:crypto';

crypto.subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b));
const { default: worker } = await import('../publicar/_worker.js');

const ORIGIN = 'https://gelsiane.pages.dev';
const sqlite = new DatabaseSync(':memory:');
const DB = {
  prepare(sql) {
    let args = [];
    const exec = (method) => {
      const named = {};
      args.forEach((value, i) => {
        if (new RegExp(`\\?${i + 1}(?!\\d)`).test(sql)) named[`?${i + 1}`] = value ?? null;
      });
      return sqlite.prepare(sql)[method](named);
    };
    const stmt = {
      bind: (...values) => ((args = values), stmt),
      run: async () => ({ meta: { changes: Number(exec('run').changes) } }),
      all: async () => ({ results: exec('all') }),
      first: async () => exec('get') || null,
    };
    return stmt;
  },
  async batch(list) {
    const out = [];
    for (const stmt of list) out.push(await stmt.run());
    return out;
  },
};
const env = { DB, ADMIN_PASSWORD: 'test-pass-not-real' };

const call = (path, method = 'GET', body, headers = {}) =>
  worker.fetch(
    new Request(ORIGIN + path, {
      method,
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env
  );
const admin = { Authorization: 'Bearer admingel:test-pass-not-real', 'X-Gelsiane-Admin': '1' };

// Hora fixa: segunda-feira, 11 de janeiro de 2027, 10:00 em Lisboa.
const save = (bookings, settings = {}) => call('/api/state', 'PUT', { settings, bookings }, admin);

test('o link da cliente não leva notas, pagamentos nem contactos', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-11T10:00:00Z') });
  const token = 'abcdef0123456789abcdef01';
  const put = await save([
    { id: 1, manageToken: token, name: 'Teste', phone: '910000000', service: 'Fibra', price: 30, duration: 150, date: '2027-01-14', time: '10:00', status: 'Confirmada', clientNotes: 'PRIVADO', paidAmount: 30, remindedFor: 'x' },
  ]);
  assert.equal(put.status, 200);
  const allowed = ['date', 'duration', 'id', 'manageToken', 'price', 'service', 'status', 'time'];
  const seen = await (await call(`/api/booking?token=${token}`)).json();
  assert.deepEqual(Object.keys(seen.booking).sort(), allowed);
  for (let i = 0; i < 2; i += 1) {
    const cancelled = await (await call('/api/booking/cancel', 'POST', { token })).json();
    assert.equal(cancelled.booking.status, 'cancelada');
    assert.deepEqual(Object.keys(cancelled.booking).sort(), allowed);
  }
  const state = await (await call('/api/state', 'GET', null, admin)).json();
  assert.equal(state.bookings[0].clientNotes, 'PRIVADO');
});

test('o servidor aplica os 30 dias e as 3 horas de antecedência', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-11T10:00:00Z') });
  const book = async (date, time) =>
    (await call('/api/bookings', 'POST', { name: 'Teste', phone: '910000001', service: 'Gelinho', duration: 30, date, time })).status;
  assert.equal(await book('2027-01-11', '12:30'), 409);
  assert.equal(await book('2027-01-11', '13:00'), 201);
  assert.equal(await book('2027-02-10', '10:00'), 201);
  assert.equal(await book('2027-02-11', '10:00'), 409);
});

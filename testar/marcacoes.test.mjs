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
    (await call('/api/bookings', 'POST', { name: 'Teste', phone: '910000001', service: 'Gelinho com blindagem', date, time })).status;
  assert.equal(await book('2027-01-11', '12:30'), 409);
  assert.equal(await book('2027-01-11', '13:00'), 201);
  assert.equal(await book('2027-02-10', '10:00'), 201);
  assert.equal(await book('2027-02-11', '10:00'), 409);
});

const NOW = Date.parse('2027-01-11T10:00:00Z');
const at = (t) => t.mock.timers.enable({ apis: ['Date'], now: NOW });
const ask = (extra = {}, ip = '198.51.100.1') =>
  call('/api/bookings', 'POST', { name: 'Teste', phone: '912345678', service: 'Repor unha', date: '2027-01-20', time: '10:00', ...extra }, { 'CF-Connecting-IP': ip });
const state = async () => (await call('/api/state', 'GET', null, admin)).json();

test('o preço e a duração vêm da lista da Gelsiane, e as observações ficam só na área', async (t) => {
  at(t);
  const made = await ask({ service: ' Repor unha ', price: 0.01, duration: 5, notes: 'Primeira vez <b>' });
  assert.equal(made.status, 201);
  const { booking } = await made.json();
  assert.equal(booking.price, 1);
  assert.equal(booking.duration, 30);
  assert.equal(JSON.stringify(booking).includes('Primeira'), false);
  const full = await state();
  assert.equal(full.bookings.find((b) => b.id === booking.id).clientMessage, 'Primeira vez b');
  assert.equal(full.settings.notifications[0].type, 'new_request');
  const open = JSON.stringify(await (await call('/api/state')).json());
  assert.equal(/Primeira|912345678|notifications|deposit/.test(open), false);
});

test('recusa telemóveis impossíveis, robôs e pedidos a mais', async (t) => {
  at(t);
  for (const phone of ['912345', '000000000', '512345678', '+0912345678']) {
    assert.equal((await ask({ phone, time: '12:00' }, '198.51.100.2')).status, 400, phone);
  }
  assert.equal((await ask({ website: 'x', time: '12:00' }, '198.51.100.2')).status, 400);
  assert.equal((await ask({ phone: '+34 612 345 678', time: '12:00' }, '198.51.100.3')).status, 201);
  // O mesmo telemóvel, escrito de formas diferentes, só pode ter 3 pedidos em aberto.
  const same = ['933333333', '+351 933 333 333', '00351933333333', '933 333 333'];
  const codes = [];
  for (const [i, phone] of same.entries()) codes.push((await ask({ phone, date: '2027-01-21', time: `1${i}:00` }, `198.51.100.1${i}`)).status);
  assert.deepEqual(codes, [201, 201, 201, 429]);
  const flood = await Promise.all(
    Array.from({ length: 14 }, (_, i) => ask({ phone: `9200000${10 + i}`, date: '2027-01-22', time: `${10 + Math.floor(i / 2)}:${i % 2 ? '30' : '00'}` }, '198.51.100.9'))
  );
  assert.equal(flood.filter((r) => r.status === 201).length, 10);
  assert.equal(flood.filter((r) => r.status === 429).length, 4);
});

test('a área avisa antes de gravar uma marcação por cima de outra', async (t) => {
  at(t);
  const row = (id, time, extra = {}) => ({ id, name: `Cliente ${id}`, phone: '910000000', service: 'Fibra', price: 30, duration: 60, date: '2027-01-25', time, status: 'Confirmada', ...extra });
  assert.equal((await save([row(501, '10:00')])).status, 200);
  const clash = await save([row(502, '10:30')]);
  assert.equal(clash.status, 409);
  assert.equal((await clash.json()).overlap, true);
  assert.equal((await save([row(503, '11:00')])).status, 200);
  assert.equal((await call('/api/state', 'PUT', { bookings: [row(502, '10:30')], allowOverlap: true }, admin)).status, 200);
  // Uma sobreposição já aceite não impede concluir a marcação.
  assert.equal((await save([row(502, '10:30', { status: 'Concluída' })])).status, 200);
});

test('dois aparelhos não apagam as alterações um do outro', async (t) => {
  at(t);
  const { stamps } = await state();
  const put = (blocks) => call('/api/state', 'PUT', { settings: { blocks }, stamps }, admin);
  assert.deepEqual((await (await put([{ date: '2027-01-26' }])).json()).settingConflicts, []);
  t.mock.timers.tick(1000);
  assert.deepEqual((await (await put([{ date: '2027-01-27' }])).json()).settingConflicts, ['blocks']);
  assert.deepEqual((await state()).settings.blocks, [{ date: '2027-01-26' }]);
});

test('uma marcação apagada não volta por causa de um aparelho desatualizado', async (t) => {
  at(t);
  await save([{ id: 700, name: 'Apagar', phone: '910000000', service: 'Fibra', duration: 30, date: '2027-01-28', time: '10:00', status: 'Confirmada' }]);
  const old = (await state()).bookings.find((b) => b.id === 700);
  const { version } = await (await call('/api/version')).json();
  t.mock.timers.tick(1000);
  await call('/api/state', 'PUT', { deleted: [700] }, admin);
  assert.ok((await (await call('/api/version')).json()).version > version);
  assert.deepEqual((await (await save([old])).json()).conflicts, [700]);
  assert.equal((await state()).bookings.some((b) => b.id === 700), false);
});

test('as fotografias têm endereço próprio e só a área as muda', async (t) => {
  at(t);
  const src = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal((await call('/api/fotos', 'POST', { name: 'x', src })).status, 401);
  assert.equal((await call('/api/fotos', 'POST', { name: 'x', src: 'data:image/svg+xml;base64,PHN2Zz4=' }, admin)).status, 400);
  const { photo } = await (await call('/api/fotos', 'POST', { name: 'Francesa', src }, admin)).json();
  const file = await call(photo.src);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal((await file.arrayBuffer()).byteLength, 8);
  assert.deepEqual((await (await call('/api/state')).json()).photos, [photo]);
  assert.equal((await call(photo.src, 'DELETE')).status, 401);
  assert.equal((await call(photo.src, 'DELETE', null, admin)).status, 200);
  assert.equal((await call(photo.src)).status, 404);
});

test('muitas tentativas de entrada ao mesmo tempo também são travadas', async () => {
  const tries = await Promise.all(
    Array.from({ length: 30 }, () => call('/api/login', 'POST', null, { Authorization: 'Bearer admingel:errada', 'CF-Connecting-IP': '203.0.113.50' }))
  );
  assert.equal(tries.filter((r) => r.status === 401).length, 5);
});

test('as páginas antigas levam à inicial e todas têm proteção', async () => {
  const site = { ...env, ASSETS: { fetch: async () => new Response('<p>ok</p>', { headers: { 'Content-Type': 'text/html' } }) } };
  const go = (path) => worker.fetch(new Request(ORIGIN + path), site);
  assert.equal((await go('/galeria.html')).headers.get('location'), '/#galeria');
  assert.equal((await go('/marcar?servico=%22%3E%3Cscript%3E')).headers.get('location'), '/?servico=%22%3E%3Cscript%3E#marcar');
  const home = await go('/');
  assert.match(home.headers.get('content-security-policy'), /script-src 'self';/);
  assert.equal((await go('/gerir.html?token=x')).headers.get('referrer-policy'), 'no-referrer');
});

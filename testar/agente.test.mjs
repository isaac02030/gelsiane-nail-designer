// Assistente virtual com uma IA simulada: nenhum teste gasta dinheiro nem usa a internet.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { timingSafeEqual } from 'node:crypto';
import { SYSTEM, TOOLS, checkInput, costOf, runTurn } from '../servidor/agente.js';

crypto.subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b));
const { default: worker } = await import('../publicar/_worker.js');

const ORIGIN = 'https://gelsiane.pages.dev';
const NOW = Date.parse('2027-01-11T10:00:00Z'); // segunda-feira, 10:00 em Lisboa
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

// IA simulada: devolve as respostas pela ordem e guarda o que lhe foi enviado.
const usage = { input_tokens: 1000, output_tokens: 100 };
const say = (text) => ({ stop_reason: 'end_turn', usage, content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text }] });
const use = (name, input) => ({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: `t_${name}`, name, input }] });
function fakeAI(...answers) {
  const sent = [];
  const fetcher = async (url, options) => {
    sent.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    if (next.http) return new Response(next.text || '{}', { status: next.http });
    return Response.json(next);
  };
  return { sent, fetcher };
}
const env = { DB, ADMIN_PASSWORD: 'test-pass-not-real', ANTHROPIC_API_KEY: 'chave-inventada' };
const admin = { Authorization: 'Bearer admingel:test-pass-not-real', 'X-Gelsiane-Admin': '1' };
const call = (path, method = 'GET', body, headers = admin, extra = {}) =>
  worker.fetch(
    new Request(ORIGIN + path, {
      method,
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }),
    { ...env, ...extra }
  );
const talk = async (ai, message, chat) => {
  const r = await call('/api/agente/teste', 'POST', { message, chat }, admin, { AI_FETCH: ai.fetcher });
  return { status: r.status, ...(await r.json()) };
};
const lastResult = (ai) => ai.sent.at(-1).body.messages.at(-1).content[0];
const count = () => sqlite.prepare('SELECT COUNT(*) AS n FROM bookings').get().n;
const good = { servico: 'Fibra', data: '2027-01-14', hora: '14:00', nome: 'Rita Exemplo', telemovel: '912 000 000', observacoes: '' };

test('só quem tem sessão no painel pode usar a assistente, e sem chave está desligada', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const ai = fakeAI(say('olá'));
  for (const method of ['GET', 'POST']) {
    const r = await call('/api/agente/teste', method, method === 'POST' ? { message: 'Olá' } : null, {}, { AI_FETCH: ai.fetcher });
    assert.equal(r.status, 401);
  }
  const off = await call('/api/agente/teste', 'POST', { message: 'Olá' }, admin, { ANTHROPIC_API_KEY: '', AI_FETCH: ai.fetcher });
  assert.equal(off.status, 503);
  assert.equal(ai.sent.length, 0);
  const status = await (await call('/api/agente/teste')).json();
  assert.equal(status.ready, true);
  assert.ok(!JSON.stringify(status).includes('chave-inventada'));
});

test('as horas livres respeitam horário, folgas, marcações e antecedência', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  await call('/api/state', 'PUT', {
    settings: { blocks: [{ date: '2027-01-12' }] },
    bookings: [{ id: 1, name: 'Ana Privada', phone: '910000000', service: 'Fibra', price: 30, duration: 150, date: '2027-01-13', time: '12:00', status: 'Confirmada' }],
  });
  const ai = fakeAI(use('ver_horas_livres', { servico: 'Fibra', data_inicio: '2027-01-11', dias: 7 }), say('Tenho estas horas.'));
  const r = await talk(ai, 'Tens vaga esta semana?');
  assert.equal(r.reply, 'Tenho estas horas.');
  const raw = lastResult(ai).content;
  assert.ok(!raw.includes('Ana') && !raw.includes('910000000'));
  const days = Object.fromEntries(JSON.parse(raw).dias.map((d) => [d.data, d.horas_livres]));
  assert.equal(days['2027-01-11'][0], '13:00');
  assert.equal(days['2027-01-11'].at(-1), '16:30');
  assert.deepEqual(days['2027-01-12'], []);
  assert.deepEqual(days['2027-01-13'], ['14:30', '15:00', '15:30', '16:00', '16:30']);
  assert.deepEqual(days['2027-01-16'], ['10:00', '10:30', '11:00', '11:30']);
  assert.deepEqual(days['2027-01-17'], []);
});

test('toda a hora proposta seria aceite pela agenda, e o teste não grava nada', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const before = count();
  const look = fakeAI(use('ver_horas_livres', { servico: 'Gelinho com blindagem', data_inicio: '2027-01-13', dias: 2 }), say('ok'));
  await talk(look, 'horas?');
  for (const d of JSON.parse(lastResult(look).content).dias) {
    for (const hora of d.horas_livres) {
      const ai = fakeAI(use('criar_pedido', { ...good, servico: 'Gelinho com blindagem', data: d.data, hora }), say('ok'));
      const r = await talk(ai, 'sim');
      assert.equal(r.events[0].ok, true, `${d.data} ${hora}`);
      assert.equal(r.events[0].result.price, 15);
      assert.equal(r.events[0].result.manageToken, undefined);
    }
  }
  assert.equal(count(), before);
  const state = await (await call('/api/state')).json();
  assert.equal((state.settings.notifications || []).length, 0);
});

test('a agenda recusa hora ocupada, dia fechado, serviço inventado e telemóvel errado', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const bad = [{ data: '2027-01-13', hora: '12:30' }, { data: '2027-01-17' }, { servico: 'Massagem' }, { telemovel: '123' }, { data: '2027-06-01' }, { data: 'sexta' }];
  for (const change of bad) {
    const ai = fakeAI(use('criar_pedido', { ...good, ...change }), say('Não deu.'));
    const r = await talk(ai, 'sim');
    assert.equal(r.events[0].ok, false, JSON.stringify(change));
    assert.equal(lastResult(ai).is_error, true);
  }
});

test('a conversa continua sem mexer no que já foi dito e não se mistura com outras', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const ai = fakeAI(say('Olá! Sou a assistente virtual.'), say('A fibra custa 30 €.'));
  const one = await talk(ai, 'Olá');
  const two = await talk(ai, 'Quanto custa?', one.chat);
  assert.equal(two.reply, 'A fibra custa 30\u00a0€.');
  assert.equal(two.chat, one.chat);
  const [first, second] = ai.sent.map((x) => x.body.messages);
  assert.deepEqual(second.slice(0, first.length), first);
  assert.equal(second[first.length].content[0].type, 'thinking');
  assert.match(first[1].content, /segunda-feira, 11 de janeiro = 2027-01-11/);
  assert.equal((await talk(fakeAI(say('x')), 'Olá', 'a'.repeat(36))).status, 404);
});

test('o pedido à IA leva a chave só no cabeçalho e as regras certas', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const ai = fakeAI(say('olá'));
  await talk(ai, 'Olá');
  const { url, headers, body } = ai.sent[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(headers['x-api-key'], 'chave-inventada');
  assert.ok(!JSON.stringify(body).includes('chave-inventada'));
  assert.equal(body.system[0].text, SYSTEM);
  assert.equal(body.tool_choice.disable_parallel_tool_use, true);
  assert.deepEqual(body.tools.map((x) => x.name), ['ver_servicos', 'ver_horas_livres', 'criar_pedido', 'chamar_gelsiane']);
  for (const tool of TOOLS) assert.equal(tool.input_schema.additionalProperties, false);
  assert.ok(!('temperature' in body));
});

test('falhas da IA dão um aviso claro e não estragam a conversa', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const again = await talk(fakeAI({ http: 529 }, say('voltei')), 'Olá');
  assert.equal(again.reply, 'voltei');
  const cases = [
    [{ http: 401 }, /chave/],
    [{ http: 400, text: 'Your credit balance is too low' }, /crédito/],
    [{ stop_reason: 'refusal', usage, content: [] }, /preferiu não responder/],
    [{ stop_reason: 'max_tokens', usage, content: [] }, /não conseguiu/],
    [new Error('rede'), /demorou/],
  ];
  for (const [answer, text] of cases) {
    const r = await talk(fakeAI(answer), 'Olá', again.chat);
    assert.equal(r.status, 502);
    assert.match(r.error, text);
  }
  assert.equal((await talk(fakeAI(say('continuo')), 'Olá', again.chat)).reply, 'continuo');
});

test('se a IA falhar depois de registar o pedido, a cliente fica a saber', async () => {
  const ai = fakeAI(use('criar_pedido', good), { http: 400 });
  const r = await runTurn({ apiKey: 'x', history: [], message: 'sim', context: 'c', fetcher: ai.fetcher, retryMs: 0, runTool: async () => ({ data: {}, event: {} }) });
  assert.match(r.reply, /ficou registado/);
  const stuck = fakeAI(...Array.from({ length: 20 }, () => use('ver_servicos', {})));
  await assert.rejects(runTurn({ apiKey: 'x', history: [], message: 'a', context: 'c', fetcher: stuck.fetcher, runTool: async () => ({ data: {} }) }), { code: 'voltas' });
  assert.equal(stuck.sent.length, 8);
});

test('dados mal formados da IA nunca chegam à agenda', () => {
  assert.equal(checkInput('criar_pedido', good), null);
  assert.ok(checkInput('criar_pedido', { ...good, hora: 14 }));
  assert.ok(checkInput('criar_pedido', { ...good, telemovel: undefined }));
  assert.ok(checkInput('chamar_gelsiane', { motivo: 'inventado', resumo: '' }));
  assert.ok(checkInput('apagar_tudo', {}));
  assert.ok(Math.abs(costOf('claude-haiku-5-5', { input_tokens: 1e6, output_tokens: 1e6 }) - 0.6) < 1e-9);
});

test('os limites por conversa e por dia travam o gasto', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const ai = { fetcher: fakeAI(...Array.from({ length: 400 }, () => say('ok'))).fetcher };
  let chat;
  for (let i = 0; i < 40; i += 1) chat = (await talk(ai, 'Olá', chat)).chat;
  assert.equal((await talk(ai, 'Olá', chat)).status, 409);
  let r;
  for (let i = 0; i < 151 && (!r || r.status === 200); i += 1) r = await talk(ai, 'Olá');
  assert.equal(r.status, 429);
  const status = await (await call('/api/agente/teste')).json();
  assert.ok(status.monthCost > 0 && status.used >= 150);
});

// ---------- Conversa do site ----------
const client = async (ai, message, chat, ip = '9.9.9.1', extra = {}) => {
  const r = await call('/api/agente/conversa', 'POST', { message, chat }, { 'CF-Connecting-IP': ip }, { AI_FETCH: ai.fetcher, ...extra });
  return { status: r.status, ...(await r.json()) };
};
const turnOn = (on) => call('/api/agente/ligar', 'POST', { on });
const freshDay = () => sqlite.exec('DELETE FROM agent_usage; DELETE FROM booking_limits');

test('no site está desligada de origem e só a Gelsiane a liga', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  freshDay();
  const ai = fakeAI(say('olá'));
  assert.equal((await (await call('/api/state', 'GET', null, {})).json()).assistant, false);
  assert.equal((await client(ai, 'Olá')).status, 503);
  assert.equal((await call('/api/agente/ligar', 'POST', { on: true }, {})).status, 401);
  assert.equal((await call('/api/agente/ligar', 'POST', { on: 'sim' })).status, 400);
  assert.equal((await call('/api/agente/ligar', 'POST', { on: true }, admin, { ANTHROPIC_API_KEY: '' })).status, 503);
  await call('/api/state', 'PUT', { settings: { assistant: true }, bookings: [] });
  assert.equal((await client(ai, 'Olá')).status, 503);
  assert.equal(ai.sent.length, 0);
  assert.equal((await (await turnOn(true)).json()).open, true);
  assert.equal((await (await call('/api/state', 'GET', null, {})).json()).assistant, true);
  assert.equal((await client(ai, 'Olá')).reply, 'olá');
  assert.equal((await client(ai, 'Olá', null, '9.9.9.1', { ANTHROPIC_API_KEY: '' })).status, 503);
  const other = await worker.fetch(new Request(`${ORIGIN}/api/agente/conversa`, { method: 'POST', headers: { Origin: 'https://outro.example' }, body: '{"message":"a"}' }), env);
  assert.equal(other.status, 403);
});

test('a cliente faz um pedido verdadeiro, por confirmar, e não vê o que a IA consultou', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  freshDay();
  const before = count();
  const ai = fakeAI(use('ver_servicos', {}), use('criar_pedido', good), say('Pedido registado.'));
  const r = await client(ai, 'sim');
  assert.equal(count(), before + 1);
  assert.deepEqual(Object.keys(r).sort(), ['booking', 'chat', 'reply', 'status', 'whatsapp']);
  assert.match(r.booking.link, /^https:\/\/gelsiane\.pages\.dev\/gerir\?token=[a-f0-9]+$/);
  assert.ok(!JSON.stringify(ai.sent.at(-1).body).includes('token='));
  const { bookings, settings } = await (await call('/api/state')).json();
  const mine = bookings.find((b) => b.name === 'Rita Exemplo');
  assert.equal(mine.status, 'Pendente');
  assert.equal(mine.source, 'assistente_site');
  assert.equal(settings.notifications[0].type, 'new_request');
  const twice = await client(fakeAI(use('criar_pedido', good), say('Já não dá.')), 'sim');
  assert.equal(twice.booking, undefined);
  assert.equal(count(), before + 1);
  assert.equal((await client(fakeAI(use('chamar_gelsiane', { motivo: 'saude', resumo: 'x' }), say('Fala com ela.')), 'dói')).whatsapp, true);
  assert.equal((await talk(fakeAI(say('x')), 'Olá', r.chat)).status, 404);
  assert.equal((await client(fakeAI(say('x')), 'Olá', (await talk(fakeAI(say('x')), 'Olá')).chat)).status, 404);
});

test('duas mensagens ao mesmo tempo na mesma conversa: só uma é tratada', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  freshDay();
  const { chat } = await client(fakeAI(say('olá')), 'Olá');
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const slow = { fetcher: async () => (await gate, Response.json(say('primeira'))) };
  const first = client(slow, 'um', chat);
  await new Promise((resolve) => setTimeout(resolve, 30));
  const second = await client(fakeAI(say('segunda')), 'dois', chat);
  assert.equal(second.status, 409);
  release();
  assert.equal((await first).reply, 'primeira');
  assert.equal((await client(fakeAI({ http: 400 }), 'x', chat)).status, 502);
  assert.equal((await client(fakeAI(say('continuo')), 'y', chat)).reply, 'continuo');
  sqlite.prepare('UPDATE agent_chats SET turns = -turns, updated_at = ? WHERE id = ?').run(NOW - 4 * 60 * 1000, chat);
  assert.equal((await client(fakeAI(say('voltei')), 'z', chat)).reply, 'voltei');
});

test('limite por pessoa, aviso à Gelsiane sem crédito e conversas antigas apagadas', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  freshDay();
  const ai = fakeAI(...Array.from({ length: 60 }, () => say('ok')));
  for (let i = 0; i < 20; i += 1) assert.equal((await client(ai, 'Olá', null, '9.9.9.7')).status, 200);
  assert.equal((await client(ai, 'Olá', null, '9.9.9.7')).status, 429);
  assert.equal((await client(ai, 'Olá', null, '9.9.9.8')).status, 200);
  for (let i = 0; i < 2; i += 1) {
    const r = await client(fakeAI({ http: 400, text: 'Your credit balance is too low' }), 'Olá');
    assert.equal(r.status, 502);
    assert.ok(!/crédito|chave/i.test(r.error));
  }
  const { settings } = await (await call('/api/state')).json();
  assert.equal(settings.notifications.filter((n) => n.type === 'agent_problem').length, 1);
  sqlite.prepare('UPDATE agent_chats SET updated_at = ?').run(NOW - 31 * 24 * 60 * 60 * 1000);
  await call('/api/state');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM agent_chats').get().n, 0);
  await turnOn(false);
  assert.equal((await client(ai, 'Olá', null, '9.9.9.9')).status, 503);
});

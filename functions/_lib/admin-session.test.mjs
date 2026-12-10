import assert from 'node:assert/strict';
import test from 'node:test';
import {
  onRequest,
  onRequestDelete,
  onRequestPost,
  prepareAdminRequest,
  readCookie,
  sessionCookie,
} from './admin-session.mjs';

const PASSWORD = 'test-pass-not-real';
const USER = 'gelsiane';

function memoryDb() {
  const rows = [];
  const calls = [];
  return {
    rows,
    calls,
    prepare(sql) {
      const text = sql.replace(/\s+/g, ' ').trim();
      calls.push(text);
      return {
        bind(...args) {
          return {
            async run() {
              if (text.startsWith('CREATE')) return { success: true };
              if (text.startsWith('INSERT')) {
                rows.push({
                  token_hash: args[0],
                  username: args[1],
                  expires_at: args[2],
                  created_at: args[3],
                });
                return { success: true };
              }
              if (text.startsWith('DELETE FROM admin_sessions WHERE expires_at')) {
                for (let i = rows.length - 1; i >= 0; i -= 1) {
                  if (rows[i].expires_at <= args[0]) rows.splice(i, 1);
                }
                return { success: true };
              }
              if (text.startsWith('DELETE')) {
                const before = rows.length;
                for (let i = rows.length - 1; i >= 0; i -= 1) {
                  if (rows[i].token_hash === args[0]) rows.splice(i, 1);
                }
                return { success: true, deleted: before - rows.length };
              }
              if (text.startsWith('UPDATE')) {
                const row = rows.find((item) => item.token_hash === args[1]);
                if (row) row.expires_at = args[0];
                return { success: true };
              }
              throw new Error('SQL inesperado: ' + text);
            },
            async first() {
              if (text.startsWith('SELECT username')) {
                return rows.find((item) => item.token_hash === args[0]) || null;
              }
              throw new Error('SQL inesperado: ' + text);
            },
            async all() {
              if (text.startsWith('SELECT token_hash')) {
                return {
                  results: rows
                    .filter((item) => item.username === args[0])
                    .sort((a, b) => b.created_at - a.created_at)
                    .map((item) => ({ token_hash: item.token_hash })),
                };
              }
              throw new Error('SQL inesperado: ' + text);
            },
          };
        },
      };
    },
  };
}

function cookieValue(header) {
  const match = String(header || '').match(/__Host-gelsiane_session=([^;]*)/);
  return match ? match[1] : '';
}

test('o cookie é HttpOnly, Secure, SameSite=Lax e dura 30 dias', () => {
  const header = sessionCookie('abc', 2592000);
  assert.match(header, /^__Host-gelsiane_session=abc;/);
  assert.match(header, /HttpOnly/);
  assert.match(header, /Secure/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Path=\//);
  assert.match(header, /Max-Age=2592000/);
  assert.equal(header.includes('Domain='), false);
  assert.equal(readCookie(header, '__Host-gelsiane_session'), 'abc');
});

test('terminar sessão apaga o cookie', () => {
  const header = sessionCookie('', 0);
  assert.match(header, /Max-Age=0/);
  assert.equal(readCookie('a=1; __Host-gelsiane_session=zzz; b=2', '__Host-gelsiane_session'), 'zzz');
});

test('sem o pedido explícito da agenda, o cookie não abre a sessão de administradora', async () => {
  const db = memoryDb();
  const now = Date.now();
  db.rows.push({
    token_hash: 'nao-importa',
    username: USER,
    expires_at: now + 1000,
    created_at: now,
  });
  const request = new Request('https://gelsiane.pages.dev/api/state', {
    headers: { Cookie: '__Host-gelsiane_session=ab'.repeat(16) },
  });
  const prepared = await prepareAdminRequest(request, { ADMIN_PASSWORD: PASSWORD, DB: db }, db, now);
  assert.equal(prepared.request.headers.get('Authorization'), null);
  assert.equal(prepared.cookie, undefined);
});

test('a sessão válida autoriza a agenda sem a palavra-passe ir no cookie', async () => {
  const db = memoryDb();
  const created = await onRequestPost({
    request: new Request('https://gelsiane.pages.dev/api/session', {
      method: 'POST',
      headers: {
        Origin: 'https://gelsiane.pages.dev',
        Authorization: `Bearer ${USER}:${PASSWORD}`,
      },
    }),
    env: { ADMIN_PASSWORD: PASSWORD, DB: db },
    fetchImpl: async (_url, init) => {
      const ok = init.headers.Authorization === `Bearer ${USER}:${PASSWORD}`;
      return new Response(JSON.stringify({ admin: ok }), { status: 200 });
    },
  });
  assert.equal(created.status, 200);
  const body = await created.json();
  assert.deepEqual(body, { ok: true });
  const token = cookieValue(created.headers.get('set-cookie'));
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(db.rows).includes(PASSWORD), false);
  assert.equal(JSON.stringify(db.rows).includes(token), false);
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].username, USER);

  const request = new Request('https://gelsiane.pages.dev/api/state', {
    headers: {
      Cookie: `__Host-gelsiane_session=${token}`,
      'X-Gelsiane-Admin': '1',
    },
  });
  const prepared = await prepareAdminRequest(request, { ADMIN_PASSWORD: PASSWORD, DB: db }, db);
  assert.equal(prepared.request.headers.get('Authorization'), `Bearer ${USER}:${PASSWORD}`);

  const sentinel = await prepareAdminRequest(
    new Request('https://gelsiane.pages.dev/api/state', {
      headers: {
        Authorization: 'Bearer cookie-session',
        Cookie: `__Host-gelsiane_session=${token}`,
        'X-Gelsiane-Admin': '1',
      },
    }),
    { ADMIN_PASSWORD: PASSWORD, DB: db },
    db
  );
  assert.equal(sentinel.request.headers.get('Authorization'), `Bearer ${USER}:${PASSWORD}`);
});

test('um login já autenticado não é substituído e a palavra-passe errada não cria sessão', async () => {
  const db = memoryDb();
  const request = new Request('https://gelsiane.pages.dev/api/state', {
    headers: {
      Authorization: `Bearer ${USER}:${PASSWORD}`,
      'X-Gelsiane-Admin': '1',
    },
  });
  const prepared = await prepareAdminRequest(request, { ADMIN_PASSWORD: PASSWORD, DB: db }, db);
  assert.equal(prepared.request.headers.get('Authorization'), `Bearer ${USER}:${PASSWORD}`);

  const denied = await onRequestPost({
    request: new Request('https://gelsiane.pages.dev/api/session', {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        Authorization: `Bearer ${USER}:${PASSWORD}`,
      },
    }),
    env: { ADMIN_PASSWORD: PASSWORD, DB: db },
    fetchImpl: async () => new Response(JSON.stringify({ admin: true }), { status: 200 }),
  });
  assert.equal(denied.status, 403);
  assert.equal(db.rows.length, 0);

  const wrong = await onRequestPost({
    request: new Request('https://gelsiane.pages.dev/api/session', {
      method: 'POST',
      headers: {
        Origin: 'https://gelsiane.pages.dev',
        Authorization: `Bearer ${USER}:errada`,
      },
    }),
    env: { ADMIN_PASSWORD: PASSWORD, DB: db },
    fetchImpl: async () => new Response(JSON.stringify({ admin: false }), { status: 200 }),
  });
  assert.equal(wrong.status, 401);
  assert.equal(db.rows.length, 0);
});

test('se a palavra-passe do segredo não for a que ela escreve, não guardamos a palavra-passe', async () => {
  const db = memoryDb();
  const response = await onRequestPost({
    request: new Request('https://gelsiane.pages.dev/api/session', {
      method: 'POST',
      headers: {
        Origin: 'https://gelsiane.pages.dev',
        Authorization: `Bearer ${USER}:frase-da-gelsiane`,
      },
    }),
    env: { ADMIN_PASSWORD: 'hash-diferente', DB: db },
    fetchImpl: async (_url, init) => {
      const header = init.headers.Authorization;
      const admin = header === 'Bearer gelsiane:frase-da-gelsiane';
      return new Response(JSON.stringify({ admin }), { status: 200 });
    },
  });
  assert.equal(response.status, 401);
  assert.equal(db.rows.length, 0);
  assert.equal(JSON.stringify(db.calls).includes('INSERT'), false);
});

test('terminar sessão apaga só esse token e o middleware renova o prazo depois de um dia', async () => {
  const db = memoryDb();
  let token = '';
  const created = await onRequestPost({
    request: new Request('https://gelsiane.pages.dev/api/session', {
      method: 'POST',
      headers: { Origin: 'https://gelsiane.pages.dev', Authorization: `Bearer ${USER}:${PASSWORD}` },
    }),
    env: { ADMIN_PASSWORD: PASSWORD, DB: db },
    fetchImpl: async () => new Response(JSON.stringify({ admin: true }), { status: 200 }),
  });
  token = cookieValue(created.headers.get('set-cookie'));
  const originalExpiry = db.rows[0].expires_at;

  const later = db.rows[0].created_at + 25 * 60 * 60 * 1000;
  const renewed = await prepareAdminRequest(
    new Request('https://gelsiane.pages.dev/api/state', {
      headers: { Cookie: `__Host-gelsiane_session=${token}`, 'X-Gelsiane-Admin': '1' },
    }),
    { ADMIN_PASSWORD: PASSWORD, DB: db },
    db,
    later
  );
  assert.equal(cookieValue(renewed.cookie), token);
  assert.ok(db.rows[0].expires_at > originalExpiry);

  let seen = null;
  const passed = await onRequest({
    request: new Request('https://gelsiane.pages.dev/api/state', {
      headers: { Cookie: `__Host-gelsiane_session=${token}`, 'X-Gelsiane-Admin': '1' },
    }),
    env: { ADMIN_PASSWORD: PASSWORD, DB: db },
    async next(request) {
      seen = request.headers.get('Authorization');
      return new Response('{"admin":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  assert.equal(seen, `Bearer ${USER}:${PASSWORD}`);
  assert.equal(passed.headers.get('content-type'), 'application/json');

  const goodbye = await onRequestDelete({
    request: new Request('https://gelsiane.pages.dev/api/session', {
      method: 'DELETE',
      headers: { Origin: 'https://gelsiane.pages.dev', Cookie: `__Host-gelsiane_session=${token}` },
    }),
    env: { DB: db },
  });
  assert.equal(goodbye.status, 200);
  assert.match(goodbye.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal(db.rows.length, 0);
});

test('uma falha da base de dados não impede o pedido de seguir', async () => {
  const db = {
    prepare() {
      throw new Error('d1 em baixo');
    },
  };
  let calls = 0;
  const response = await onRequest({
    request: new Request('https://gelsiane.pages.dev/api/bookings', { method: 'POST' }),
    env: { ADMIN_PASSWORD: PASSWORD, DB: db },
    async next(request) {
      calls += 1;
      assert.equal(request.headers.get('Authorization'), null);
      return new Response('ok', { status: 200 });
    },
  });
  assert.equal(calls, 1);
  assert.equal(await response.text(), 'ok');
});

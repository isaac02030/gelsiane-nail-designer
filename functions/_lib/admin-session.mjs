// Sessão da agenda. A palavra-passe fica só no segredo ADMIN_PASSWORD.
// No telemóvel guardamos um token aleatório, num cookie HttpOnly, durante 30 dias.
// O token em claro nunca é gravado na base de dados: só o hash.

const COOKIE = '__Host-gelsiane_session';
const MAX_AGE_SEC = 30 * 24 * 60 * 60;
const MAX_AGE_MS = MAX_AGE_SEC * 1000;
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 3;
const TOKEN_RE = /^[a-f0-9]{64}$/;

const schemas = new WeakMap();

export function readCookie(header, name) {
  if (!header) return '';
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

export function sessionCookie(token, maxAgeSec) {
  const value = token ? `${COOKIE}=${token}` : `${COOKIE}=`;
  const age = token ? maxAgeSec : 0;
  return `${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${age}`;
}

function json(body, status, cookie) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  };
  if (cookie) headers['set-cookie'] = cookie;
  return new Response(JSON.stringify(body), { status, headers });
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function ensureSchema(db) {
  let pending = schemas.get(db);
  if (!pending) {
    pending = db
      .prepare(
        `CREATE TABLE IF NOT EXISTS admin_sessions (
          token_hash TEXT PRIMARY KEY,
          username TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        )`
      )
      .bind()
      .run()
      .catch((error) => {
        schemas.delete(db);
        throw error;
      });
    schemas.set(db, pending);
  }
  return pending;
}

async function findSession(db, token, now) {
  if (!TOKEN_RE.test(token || '')) return null;
  await ensureSchema(db);
  const hash = await sha256Hex(token);
  const row = await db
    .prepare('SELECT username, expires_at FROM admin_sessions WHERE token_hash = ?')
    .bind(hash)
    .first();
  if (!row) return null;
  if (Number(row.expires_at) <= now) {
    await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(hash).run();
    return null;
  }
  return { hash, username: String(row.username), expiresAt: Number(row.expires_at) };
}

function sameSite(request) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      return new URL(origin).host === url.host;
    } catch {
      return false;
    }
  }
  const site = request.headers.get('Sec-Fetch-Site');
  return site === 'same-origin' || site === 'none';
}

function safeEqual(left, right) {
  const encoder = new TextEncoder();
  const a = encoder.encode(String(left));
  const b = encoder.encode(String(right));
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}

function bearerParts(request) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7);
  const split = token.indexOf(':');
  if (split <= 0) return null;
  const username = token.slice(0, split);
  const password = token.slice(split + 1);
  if (!username || username.length > 80 || /[\u0000-\u001F\u007F]/.test(username)) return null;
  if (!password || password.length > 200) return null;
  return { username, password };
}

async function prune(db, username) {
  const listed = await db
    .prepare('SELECT token_hash FROM admin_sessions WHERE username = ? ORDER BY created_at DESC')
    .bind(username)
    .all();
  const extra = (listed && listed.results ? listed.results : []).slice(MAX_SESSIONS);
  for (const row of extra) {
    await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(row.token_hash).run();
  }
}

export async function prepareAdminRequest(request, env, db, now = Date.now()) {
  const url = new URL(request.url);
  if (url.pathname === '/api/session') return { request };
  if (request.headers.get('X-Gelsiane-Admin') !== '1') return { request };
  if (!env || !env.ADMIN_PASSWORD || !db) return { request };

  const token = readCookie(request.headers.get('Cookie'), COOKIE);
  const session = await findSession(db, token, now);
  if (!session) return { request };

  const existing = request.headers.get('Authorization') || '';
  const tokenPart = existing.startsWith('Bearer ') ? existing.slice(7) : '';
  const split = tokenPart.indexOf(':');
  const hasRealLogin = split > 0 && tokenPart.slice(split + 1).length > 0;
  let nextRequest = request;
  if (!hasRealLogin) {
    const headers = new Headers(request.headers);
    headers.set('Authorization', `Bearer ${session.username}:${env.ADMIN_PASSWORD}`);
    nextRequest = new Request(request, { headers });
  }

  let cookie = null;
  if (now - (session.expiresAt - MAX_AGE_MS) >= REFRESH_AFTER_MS) {
    const expiresAt = now + MAX_AGE_MS;
    await db.prepare('UPDATE admin_sessions SET expires_at = ? WHERE token_hash = ?').bind(expiresAt, session.hash).run();
    cookie = sessionCookie(token, MAX_AGE_SEC);
  }
  return { request: nextRequest, cookie };
}

export async function onRequest(context) {
  const db = context.env && context.env.DB;
  let nextRequest = context.request;
  let cookie = null;
  if (db) {
    try {
      const prepared = await prepareAdminRequest(context.request, context.env, db);
      nextRequest = prepared.request;
      cookie = prepared.cookie || null;
    } catch {
      nextRequest = context.request;
      cookie = null;
    }
  }
  const response = await context.next(nextRequest);
  if (!cookie) return response;
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', cookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function onRequestPost(context) {
  if (!sameSite(context.request)) return json({ error: 'Pedido recusado.' }, 403);
  const parts = bearerParts(context.request);
  const db = context.env && context.env.DB;
  if (!parts || !db || !context.env.ADMIN_PASSWORD) {
    return json({ error: 'Utilizador ou palavra-passe incorretos.' }, 401);
  }

  if (!safeEqual(parts.password, context.env.ADMIN_PASSWORD)) {
    return json({ error: 'Utilizador ou palavra-passe incorretos.' }, 401);
  }

  try {
    await ensureSchema(db);
    await db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(Date.now()).run();
    const token = randomToken();
    const now = Date.now();
    await db
      .prepare('INSERT INTO admin_sessions (token_hash, username, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256Hex(token), parts.username, now + MAX_AGE_MS, now)
      .run();
    await prune(db, parts.username);
    return json({ ok: true }, 200, sessionCookie(token, MAX_AGE_SEC));
  } catch {
    return json({ error: 'Não foi possível guardar a sessão.' }, 503);
  }
}

export async function onRequestDelete(context) {
  if (!sameSite(context.request)) return json({ error: 'Pedido recusado.' }, 403);
  const db = context.env && context.env.DB;
  const token = readCookie(context.request.headers.get('Cookie'), COOKIE);
  if (db && TOKEN_RE.test(token || '')) {
    try {
      await ensureSchema(db);
      await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
    } catch {
      // A cookie é apagada na mesma, para o telemóvel sair da sessão.
    }
  }
  return json({ ok: true }, 200, sessionCookie('', 0));
}

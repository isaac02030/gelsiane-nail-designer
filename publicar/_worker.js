// Servidor da agenda da Gelsiane (Cloudflare Pages, modo avançado com _worker.js).
// Guarda serviços, horários, bloqueios, fotos e marcações numa base de dados D1
// ligada ao projeto com o nome DB. A senha da área fica na variável secreta ADMIN_PASSWORD.

const SETTINGS_KEYS = ['services', 'hours', 'blocks', 'exceptions', 'gallery', 'custom_photos', 'notifications'];
const PUBLIC_SETTINGS = ['services', 'hours', 'blocks', 'exceptions', 'gallery', 'custom_photos'];
const MAX_SETTING_CHARS = 900000;
const MAX_BODY_CHARS = 4000000;
const MAX_BOOKINGS_PER_SAVE = 5000;
const CANCEL_LIMIT_MINUTES = 240;
const SAME_DAY_NOTICE_MINUTES = 120;
const TOKEN_RE = /^[a-f0-9]{16,64}$/;
// Nome de utilizador da área. A senha fica na variável secreta ADMIN_PASSWORD,
// em texto simples: o servidor compara SHA-256("admingel:" + ADMIN_PASSWORD)
// com SHA-256 do cabeçalho "Bearer admingel:palavra-passe".
const ADMIN_USER = 'admingel';
const SESSION_COOKIE = '__Host-gelsiane_session';
// Sessão da área: 2 meses. Max-Age do cookie e expires_at na D1 usam este prazo.
const SESSION_SECONDS = 60 * 24 * 60 * 60;
const SESSION_MS = SESSION_SECONDS * 1000;
// Depois de um dia de uso, o prazo volta a contar 60 dias a partir dessa visita.
const SESSION_REFRESH_MS = 24 * 60 * 60 * 1000;
const ADMIN_MARK = 'X-Gelsiane-Admin';
// Igual ao horário padrão do site (WEEK no app.js), usado enquanto a Gelsiane não gravar outro.
const DEFAULT_HOURS = {
  0: null,
  1: ['10:00', '19:00'],
  2: ['10:00', '19:00'],
  3: ['10:00', '19:00'],
  4: ['10:00', '19:00'],
  5: ['10:00', '19:00'],
  6: ['10:00', '14:00'],
};
const CORE_FIELDS = new Set(['id', 'manageToken', 'name', 'phone', 'service', 'price', 'duration', 'date', 'time', 'status', 'updatedAt']);
const PRIVATE_PATHS = [
  /^\/server\.js$/i,
  /^\/iniciar-demo\.bat$/i,
  /^\/README\.md$/i,
  /^\/gelsiane-site(\/|$)/i,
  /^\/\.git(\/|$)/i,
  /^\/_worker\.js$/i,
  /^\/wrangler\.toml$/i,
];

let schemaReady = null;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url);
      } catch (error) {
        console.error(error);
        return json({ error: 'Erro interno no servidor. Tenta outra vez daqui a pouco.' }, 500);
      }
    }
    if (PRIVATE_PATHS.some((re) => re.test(url.pathname))) {
      return new Response('Não encontrado', { status: 404 });
    }
    return env.ASSETS.fetch(request).then((response) => withAbsoluteOg(response, url));
  },
};

async function handleApi(request, env, url) {
  if (!env.DB) {
    return json({ error: 'A base de dados D1 ainda não está ligada ao projeto (nome da ligação: DB).' }, 500);
  }
  if (request.method !== 'GET' && !sameOrigin(request, url)) {
    return json({ error: 'Origem não permitida.' }, 403);
  }
  await ensureSchema(env.DB);

  const route = `${request.method} ${url.pathname.replace(/\/+$/, '')}`;
  switch (route) {
    case 'GET /api/state':
      return getState(request, env);
    case 'PUT /api/state':
      return putState(request, env);
    case 'GET /api/version':
      return json({ version: await getVersion(env.DB) });
    case 'POST /api/login':
      if (!env.ADMIN_PASSWORD) {
        return json({ error: 'A senha da área ainda não foi configurada no servidor (ADMIN_PASSWORD).' }, 500);
      }
      return finishAdmin(request, env, await adminAuth(request, env), json({ ok: true }), 'Senha incorreta.');
    case 'DELETE /api/session':
      return deleteSession(request, env);
    case 'POST /api/bookings':
      return createBooking(request, env);
    case 'GET /api/booking':
      return getBooking(env, url);
    case 'POST /api/booking/cancel':
      return cancelBooking(request, env);
    default:
      return json({ error: 'Rota não encontrada.' }, 404);
  }
}

function ensureSchema(db) {
  if (!schemaReady) {
    schemaReady = db
      .batch([
        db.prepare(
          'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)'
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY,
            token TEXT UNIQUE,
            name TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            service TEXT NOT NULL DEFAULT '',
            price REAL,
            duration INTEGER NOT NULL,
            date TEXT NOT NULL,
            time TEXT NOT NULL,
            start_min INTEGER NOT NULL,
            end_min INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'Pendente',
            data TEXT NOT NULL DEFAULT '{}',
            updated_at INTEGER NOT NULL
          )`
        ),
        db.prepare('CREATE INDEX IF NOT EXISTS bookings_date ON bookings(date)'),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS admin_sessions (
            token_hash TEXT PRIMARY KEY,
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL
          )`
        ),
      ])
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  return schemaReady;
}

// ---------- Estado geral (site e área) ----------

async function getState(request, env) {
  const auth = await adminAuth(request, env);
  const admin = auth.ok;
  const settings = await loadSettings(env.DB, admin ? SETTINGS_KEYS : PUBLIC_SETTINGS);
  let bookings;
  if (admin) {
    const { results } = await env.DB.prepare('SELECT * FROM bookings ORDER BY date, start_min').all();
    bookings = (results || []).map(fullBooking);
  } else {
    // O site público só recebe os horários ocupados, sem nomes nem contactos.
    const { results } = await env.DB
      .prepare("SELECT id, date, time, duration, status FROM bookings WHERE date >= ?1 AND LOWER(status) <> 'cancelada' ORDER BY date, start_min")
      .bind(lisbonNow().date)
      .all();
    bookings = (results || []).map(publicBooking);
  }
  return finishAdmin(
    request,
    env,
    auth,
    json({ admin, settings, bookings, version: await getVersion(env.DB), serverTime: Date.now() })
  );
}

async function putState(request, env) {
  const auth = await adminAuth(request, env);
  if (!auth.ok) {
    return json({ error: 'Sessão inválida. Entra outra vez na área.' }, 401);
  }
  const body = await readJson(request, MAX_BODY_CHARS);
  if (!body || typeof body !== 'object') return json({ error: 'Pedido inválido.' }, 400);

  const db = env.DB;
  const now = Date.now();
  const statements = [];

  const settings = body.settings && typeof body.settings === 'object' ? body.settings : {};
  let notesMerged = false;
  if (Array.isArray(settings.notifications)) {
    const incomingNotes = settings.notifications;
    settings.notifications = await mergeNotifications(db, incomingNotes, Number(body.loadedAt));
    notesMerged = settings.notifications !== incomingNotes;
  }
  for (const key of SETTINGS_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(settings, key)) continue;
    const value = JSON.stringify(settings[key] ?? null);
    if (value.length > MAX_SETTING_CHARS) {
      return json(
        {
          error:
            key === 'custom_photos'
              ? 'As fotos adicionadas ocupam demasiado espaço. Remove alguma ou usa imagens mais pequenas.'
              : 'Dados demasiado grandes para guardar.',
        },
        413
      );
    }
    statements.push(
      db
        .prepare(
          'INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
        )
        .bind(key, value, now)
    );
  }

  const list = Array.isArray(body.bookings) ? body.bookings : [];
  if (list.length > MAX_BOOKINGS_PER_SAVE) return json({ error: 'Demasiadas marcações num só pedido.' }, 413);
  const bookingStatements = [];
  for (const raw of list) {
    const b = normalizeBooking(raw);
    if (!b) return json({ error: 'Há uma marcação com dados inválidos. Revê a data, a hora e a duração.' }, 400);
    bookingStatements.push({ index: statements.length, id: b.id });
    statements.push(
      db
        .prepare(
          `INSERT INTO bookings (id, token, name, phone, service, price, duration, date, time, start_min, end_min, status, data, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
           ON CONFLICT(id) DO UPDATE SET
             token = COALESCE(excluded.token, bookings.token),
             name = excluded.name,
             phone = excluded.phone,
             service = excluded.service,
             price = excluded.price,
             duration = excluded.duration,
             date = excluded.date,
             time = excluded.time,
             start_min = excluded.start_min,
             end_min = excluded.end_min,
             status = excluded.status,
             data = excluded.data,
             updated_at = excluded.updated_at
           WHERE ?15 IS NULL OR bookings.updated_at = ?15`
        )
        .bind(b.id, b.token, b.name, b.phone, b.service, b.price, b.duration, b.date, b.time, b.start, b.end, b.status, b.data, now, b.base)
    );
  }

  const deleted = Array.isArray(body.deleted) ? body.deleted : [];
  for (const rawId of deleted) {
    const id = Number(rawId);
    if (Number.isSafeInteger(id) && id > 0) {
      statements.push(db.prepare('DELETE FROM bookings WHERE id = ?1').bind(id));
    }
  }

  let results = [];
  if (statements.length) {
    try {
      results = await db.batch(statements);
    } catch (error) {
      if (String(error && error.message).includes('UNIQUE')) {
        return json({ error: 'Duas marcações ficaram com o mesmo link de gestão. Recarrega a página e tenta outra vez.' }, 409);
      }
      throw error;
    }
  }

  // Uma marcação que mudou no servidor desde que a área a carregou (por exemplo,
  // a cliente cancelou pelo link) não é gravada por cima. A área recarrega a lista.
  const saved = {};
  const conflicts = [];
  for (const { index, id } of bookingStatements) {
    const result = results[index];
    const changes = result && result.meta && typeof result.meta.changes === 'number' ? result.meta.changes : 1;
    if (changes === 0) conflicts.push(id);
    else saved[id] = now;
  }
  return finishAdmin(
    request,
    env,
    auth,
    json({ ok: true, version: await getVersion(db), saved, conflicts, reload: notesMerged })
  );
}

// Avisos criados no servidor (por exemplo, "A cliente cancelou") depois de a área
// carregar os dados não podem ser apagados quando a área grava a sua lista de avisos.
async function mergeNotifications(db, incoming, loadedAt) {
  if (!Number.isFinite(loadedAt) || loadedAt <= 0) return incoming;
  const current = await loadSettings(db, ['notifications']);
  const list = Array.isArray(current.notifications) ? current.notifications : [];
  const known = new Set(incoming.map((n) => String(n && n.id)));
  const missed = list.filter((n) => {
    if (!n || known.has(String(n.id))) return false;
    const created = Date.parse(n.createdAt);
    // Margem de 5 segundos para avisos gravados quase no mesmo instante do carregamento.
    return Number.isFinite(created) && created >= loadedAt - 5000;
  });
  return missed.length ? [...missed, ...incoming].slice(0, 40) : incoming;
}

// ---------- Marcações feitas pelas clientes ----------

async function createBooking(request, env) {
  const body = await readJson(request, 5000);
  if (!body || typeof body !== 'object') return json({ error: 'Pedido inválido.' }, 400);

  const name = cleanText(body.name, 80);
  const phone = text(body.phone, 30).trim();
  const date = String(body.date || '');
  const time = String(body.time || '');
  if (name.length < 2) return json({ error: 'Indica o teu nome.' }, 400);
  if (!/^[+\d][\d\s().-]{5,24}$/.test(phone)) return json({ error: 'Indica um número de telemóvel válido.' }, 400);
  if (!isDate(date) || !isTime(time)) return json({ error: 'Data ou hora inválida.' }, 400);

  const settings = await loadSettings(env.DB, ['services', 'hours', 'blocks', 'exceptions']);
  const service = findService(settings.services, body.service);
  if (Array.isArray(settings.services) && !service) {
    return json({ error: 'Este serviço já não está disponível. Atualiza a página.' }, 409);
  }
  const serviceName = service ? service.name : cleanText(body.service, 120);
  if (!serviceName) return json({ error: 'Escolhe um serviço.' }, 400);
  const duration = service ? service.duration : clampInt(body.duration, 5, 720, 60);
  const price = service ? service.price : toNumberOrNull(body.price);

  const start = toMinutes(time);
  const end = start + duration;
  const problem = scheduleProblem(date, start, end, settings);
  if (problem) return json({ error: problem }, 409);

  const id = Date.now() * 100 + Math.floor(Math.random() * 100);
  const token = randomToken();
  // A verificação de horário livre e a gravação acontecem na mesma instrução,
  // por isso duas clientes não conseguem ficar com o mesmo horário.
  const result = await env.DB
    .prepare(
      `INSERT INTO bookings (id, token, name, phone, service, price, duration, date, time, start_min, end_min, status, data, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'Pendente', '{}', ?12
       WHERE NOT EXISTS (
         SELECT 1 FROM bookings
         WHERE date = ?8 AND LOWER(status) <> 'cancelada' AND start_min < ?11 AND end_min > ?10
       )`
    )
    .bind(id, token, name, phone, serviceName, price, duration, date, time, start, end, Date.now())
    .run();

  if (!result.meta || result.meta.changes !== 1) {
    return json({ error: 'Este horário acabou de ficar indisponível. Volta ao passo anterior para escolher outro.' }, 409);
  }
  return json(
    { booking: { id, manageToken: token, name, phone, service: serviceName, price, duration, date, time, status: 'Pendente' } },
    201
  );
}

async function getBooking(env, url) {
  const token = url.searchParams.get('token') || '';
  if (!TOKEN_RE.test(token)) return json({ error: 'Link inválido.' }, 404);
  const row = await env.DB.prepare('SELECT * FROM bookings WHERE token = ?1').bind(token).first();
  if (!row) return json({ error: 'Marcação não encontrada.' }, 404);
  return json({ booking: fullBooking(row) });
}

async function cancelBooking(request, env) {
  const body = await readJson(request, 500);
  const token = body && typeof body.token === 'string' ? body.token : '';
  if (!TOKEN_RE.test(token)) return json({ error: 'Link inválido.' }, 404);
  const row = await env.DB.prepare('SELECT * FROM bookings WHERE token = ?1').bind(token).first();
  if (!row) return json({ error: 'Marcação não encontrada.' }, 404);
  if (String(row.status).toLowerCase() === 'cancelada') return json({ booking: fullBooking(row) });
  if (minutesUntil(row.date, row.time) < CANCEL_LIMIT_MINUTES) {
    return json({ error: 'Faltam menos de 4 horas. Fala diretamente com a Gelsiane pelo WhatsApp.' }, 409);
  }
  await env.DB
    .prepare("UPDATE bookings SET status = 'cancelada', updated_at = ?2 WHERE token = ?1")
    .bind(token, Date.now())
    .run();
  await addNotification(env.DB, {
    id: String(Date.now()),
    type: 'client_cancelled',
    title: 'A cliente cancelou',
    message: `${row.name} cancelou ${row.service} · ${dayLabel(row.date)} às ${row.time}.`,
    bookingId: row.id,
    createdAt: new Date().toISOString(),
    read: false,
  });
  return json({ booking: { ...fullBooking(row), status: 'cancelada' } });
}

async function addNotification(db, note) {
  const current = await loadSettings(db, ['notifications']);
  const list = Array.isArray(current.notifications) ? current.notifications : [];
  list.unshift(note);
  await db
    .prepare(
      'INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    )
    .bind('notifications', JSON.stringify(list.slice(0, 40)), Date.now())
    .run();
}

function dayLabel(date) {
  return new Intl.DateTimeFormat('pt-PT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`)
  );
}

// ---------- Regras de horário ----------

function scheduleProblem(date, start, end, settings) {
  const today = lisbonNow();
  if (date < today.date) return 'Esta data já passou.';
  if (date === today.date && start < today.minutes + SAME_DAY_NOTICE_MINUTES) {
    return 'Para hoje, escolhe um horário com mais antecedência.';
  }
  if (end > 24 * 60) return 'Este horário está fora do horário de atendimento.';

  const exceptions = settings.exceptions && typeof settings.exceptions === 'object' ? settings.exceptions : {};
  let range;
  if (Object.prototype.hasOwnProperty.call(exceptions, date)) {
    range = exceptions[date];
  } else {
    const hours = settings.hours && typeof settings.hours === 'object' ? settings.hours : DEFAULT_HOURS;
    range = hours[new Date(`${date}T12:00:00Z`).getUTCDay()];
  }
  if (!Array.isArray(range) || !isTime(range[0]) || !isTime(range[1])) return 'A Gelsiane não atende neste dia.';
  if (start < toMinutes(range[0]) || end > toMinutes(range[1])) {
    return 'Este horário está fora do horário de atendimento.';
  }

  const blocks = Array.isArray(settings.blocks) ? settings.blocks : [];
  const blocked = blocks.some(
    (b) =>
      b &&
      b.date === date &&
      (!b.start || (isTime(b.start) && isTime(b.end) && start < toMinutes(b.end) && end > toMinutes(b.start)))
  );
  if (blocked) return 'Este horário está bloqueado.';
  return null;
}

function findService(services, wanted) {
  if (!Array.isArray(services)) return null;
  const target = text(wanted, 120).trim();
  for (const s of services) {
    const item = Array.isArray(s)
      ? { name: s[0], price: s[1], duration: s[2] }
      : s && typeof s === 'object'
        ? { name: s.name, price: s.price, duration: s.duration }
        : null;
    if (item && String(item.name) === target) {
      return {
        name: String(item.name),
        price: toNumberOrNull(item.price),
        duration: clampInt(item.duration, 1, 720, 60),
      };
    }
  }
  return null;
}

// ---------- Utilitários ----------

async function bearerIsAdmin(request, env) {
  const expected = env.ADMIN_PASSWORD;
  if (!expected) return false;
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return false;
  const encoder = new TextEncoder();
  const [given, wanted] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(header.slice(7))),
    crypto.subtle.digest('SHA-256', encoder.encode(`${ADMIN_USER}:${expected}`)),
  ]);
  return crypto.subtle.timingSafeEqual(given, wanted);
}

// O cookie só conta na área (cabeçalho X-Gelsiane-Admin). O site público
// também chama /api/state e não deve receber nomes nem telemóveis.
async function adminAuth(request, env) {
  const bearer = await bearerIsAdmin(request, env);
  let session = null;
  if (request.headers.get(ADMIN_MARK) === '1') {
    session = await loadSession(env.DB, request);
  }
  return { ok: bearer || Boolean(session), bearer, session };
}

async function finishAdmin(request, env, auth, response, denyMessage) {
  if (!auth.ok) {
    return denyMessage ? json({ error: denyMessage }, 401) : response;
  }
  try {
    const now = Date.now();
    if (auth.bearer && !auth.session) {
      return withCookie(response, await issueSession(env.DB, now));
    }
    if (auth.session && now - (auth.session.expiresAt - SESSION_MS) >= SESSION_REFRESH_MS) {
      return withCookie(response, await touchSession(env.DB, auth.session, now));
    }
  } catch (error) {
    console.error(error);
  }
  return response;
}

function readCookie(header, name) {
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

function sessionSetCookie(token, maxAge) {
  const value = token ? `${SESSION_COOKIE}=${token}` : `${SESSION_COOKIE}=`;
  const expires =
    maxAge > 0
      ? new Date(Date.now() + maxAge * 1000).toUTCString()
      : 'Thu, 01 Jan 1970 00:00:00 GMT';
  return `${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}; Expires=${expires}`;
}

function withCookie(response, cookie) {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', cookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function loadSession(db, request, now = Date.now()) {
  const raw = readCookie(request.headers.get('Cookie'), SESSION_COOKIE);
  if (!/^[a-f0-9]{64}$/.test(raw)) return null;
  const hash = await sha256Hex(raw);
  const row = await db.prepare('SELECT expires_at FROM admin_sessions WHERE token_hash = ?1').bind(hash).first();
  if (!row) return null;
  const expiresAt = Number(row.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?1').bind(hash).run();
    return null;
  }
  return { hash, raw, expiresAt };
}

async function issueSession(db, now = Date.now()) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const raw = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  const hash = await sha256Hex(raw);
  await db
    .prepare('INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?1, ?2, ?3)')
    .bind(hash, now + SESSION_MS, now)
    .run();
  await db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?1').bind(now).run();
  return sessionSetCookie(raw, SESSION_SECONDS);
}

async function touchSession(db, session, now = Date.now()) {
  await db
    .prepare('UPDATE admin_sessions SET expires_at = ?1 WHERE token_hash = ?2')
    .bind(now + SESSION_MS, session.hash)
    .run();
  return sessionSetCookie(session.raw, SESSION_SECONDS);
}

async function deleteSession(request, env) {
  const raw = readCookie(request.headers.get('Cookie'), SESSION_COOKIE);
  if (/^[a-f0-9]{64}$/.test(raw)) {
    try {
      await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?1').bind(await sha256Hex(raw)).run();
    } catch (error) {
      console.error(error);
    }
  }
  return withCookie(json({ ok: true }), sessionSetCookie('', 0));
}

async function loadSettings(db, keys) {
  const placeholders = keys.map((_, i) => `?${i + 1}`).join(', ');
  const { results } = await db
    .prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`)
    .bind(...keys)
    .all();
  const out = {};
  for (const row of results || []) out[row.key] = safeParse(row.value, null);
  return out;
}

// O WhatsApp e as redes sociais só mostram a imagem do preview com um endereço completo.
// Completa og:image e og:url com o domínio real (pages.dev ou domínio próprio).
function withAbsoluteOg(response, url) {
  const type = response.headers.get('Content-Type') || '';
  if (!type.includes('text/html') || typeof HTMLRewriter === 'undefined') return response;
  return new HTMLRewriter()
    .on('meta[property="og:image"]', {
      element(el) {
        const value = el.getAttribute('content');
        if (value && !/^https?:\/\//i.test(value)) el.setAttribute('content', new URL(value, url.origin + '/').href);
      },
    })
    .on('meta[property="og:url"]', {
      element(el) {
        el.setAttribute('content', url.origin + url.pathname);
      },
    })
    .transform(response);
}

async function getVersion(db) {
  const row = await db
    .prepare(
      'SELECT MAX(v) AS v FROM (SELECT MAX(updated_at) AS v FROM bookings UNION ALL SELECT MAX(updated_at) AS v FROM settings)'
    )
    .first();
  return Number(row && row.v) || 0;
}

function normalizeBooking(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const date = String(raw.date || '');
  const time = String(raw.time || '');
  if (!isDate(date) || !isTime(time)) return null;
  const duration = clampInt(raw.duration, 1, 720, 60);
  const start = toMinutes(time);
  const token = typeof raw.manageToken === 'string' && TOKEN_RE.test(raw.manageToken) ? raw.manageToken : null;
  const extra = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!CORE_FIELDS.has(key)) extra[key] = value;
  }
  const data = JSON.stringify(extra);
  if (data.length > 20000) return null;
  const base = Number(raw.updatedAt);
  return {
    id,
    base: Number.isSafeInteger(base) && base > 0 ? base : null,
    token,
    name: text(raw.name, 120),
    phone: text(raw.phone, 40),
    service: text(raw.service, 120),
    price: toNumberOrNull(raw.price),
    duration,
    date,
    time,
    start,
    end: start + duration,
    status: text(raw.status || 'Pendente', 30),
    data,
  };
}

function fullBooking(row) {
  return {
    ...safeParse(row.data, {}),
    id: row.id,
    manageToken: row.token || undefined,
    name: row.name,
    phone: row.phone,
    service: row.service,
    price: row.price,
    duration: row.duration,
    date: row.date,
    time: row.time,
    status: row.status,
    updatedAt: row.updated_at,
  };
}

function publicBooking(row) {
  return { id: row.id, date: row.date, time: row.time, duration: row.duration, status: row.status };
}

function lisbonNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Lisbon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type) => (parts.find((p) => p.type === type) || {}).value || '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

function minutesUntil(date, time) {
  const now = lisbonNow();
  const [y, m, d] = date.split('-').map(Number);
  const [ny, nm, nd] = now.date.split('-').map(Number);
  const days = (Date.UTC(y, m - 1, d) - Date.UTC(ny, nm - 1, nd)) / 86400000;
  return days * 1440 + toMinutes(time) - now.minutes;
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function isTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function toMinutes(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

function toNumberOrNull(value) {
  const n = Number(value);
  return value !== null && value !== '' && Number.isFinite(n) ? n : null;
}

function text(value, max) {
  if (value === null || value === undefined) return '';
  return String(value).slice(0, max);
}

// Texto escrito pelas clientes: tira os caracteres que permitiriam injetar HTML na área.
function cleanText(value, max) {
  return text(value, max).replace(/[<>"`&]/g, '').replace(/'/g, '’').trim();
}

function safeParse(value, fallback) {
  try {
    const parsed = JSON.parse(value);
    return parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sameOrigin(request, url) {
  const origin = request.headers.get('Origin');
  return !origin || origin === url.origin;
}

async function readJson(request, limit) {
  const raw = await request.text();
  if (raw.length > limit) return null;
  return safeParse(raw, null);
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
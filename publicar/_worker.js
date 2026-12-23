// Servidor da agenda da Gelsiane (Cloudflare Pages, modo avançado com _worker.js).
// Guarda serviços, horários, bloqueios, fotos e marcações numa base de dados D1
// ligada ao projeto com o nome DB. A senha da área fica na variável secreta ADMIN_PASSWORD.

import { AgentError, DEFAULT_MODEL, runTurn } from '../servidor/agente.js';

const SETTINGS_KEYS = ['services', 'hours', 'blocks', 'exceptions', 'gallery_home', 'deposit', 'notifications'];
const PUBLIC_SETTINGS = ['services', 'hours', 'blocks', 'exceptions', 'gallery_home'];
// Com dois aparelhos abertos, nenhum grava por cima do que o outro mudou.
const VERSIONED_SETTINGS = ['services', 'hours', 'blocks', 'exceptions', 'gallery_home', 'deposit'];
const MAX_PHOTO_CHARS = 1500000;
const MAX_PHOTOS = 60;
const PHOTO_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
// Pedidos de marcação: por ligação à internet, numa hora, e por telemóvel, em aberto.
const BOOKING_WINDOW_MS = 60 * 60 * 1000;
const BOOKING_MAX_PER_IP = 10;
const BOOKING_MAX_PENDING = 3;
const MAX_SETTING_CHARS = 900000;
const MAX_BODY_CHARS = 4000000;
const MAX_BOOKINGS_PER_SAVE = 5000;
const CANCEL_LIMIT_MINUTES = 240;
// O site só mostra horas a 3 horas ou mais. O servidor dá 15 minutos de folga,
// para quem escolheu a hora a tempo e demorou a preencher o pedido.
const SAME_DAY_NOTICE_MINUTES = 165;
const MAX_DAYS_AHEAD = 30;
// Horas propostas às clientes: de meia em meia hora e com 3 horas de antecedência, como no site.
const SLOT_STEP_MINUTES = 30;
const SLOT_NOTICE_MINUTES = 180;
// Travões do assistente, para o gasto com a IA nunca fugir.
const AGENT_MAX_PER_DAY = 150;
const AGENT_MAX_PER_CHAT = 40;
const AGENT_MAX_CHARS = 1000;
// Mensagens por hora de cada ligação à internet, na conversa do site.
const AGENT_MAX_PER_IP = 20;
// Uma resposta que ficou a meio há mais tempo do que isto deixa de prender a conversa.
const AGENT_STUCK_MS = 3 * 60 * 1000;
const AGENT_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const TOKEN_RE = /^[a-f0-9]{16,64}$/;
// Utilizador fixo. ADMIN_PASSWORD é a palavra-passe em texto, não um hash.
// O cliente manda Authorization: Bearer admingel:<palavra-passe>.
// Compara-se o SHA-256 do texto depois de "Bearer " (admingel:<palavra-passe>)
// com o SHA-256 de "admingel:" + ADMIN_PASSWORD. A palavra "Bearer" não entra no hash.
const ADMIN_USER = 'admingel';
const SESSION_COOKIE = '__Host-gelsiane_session';
// Janela deslizante: 60 dias desde a última visita. Teto absoluto: 180 dias desde o login.
const SESSION_SECONDS = 60 * 24 * 60 * 60;
const SESSION_MS = SESSION_SECONDS * 1000;
const ABSOLUTE_MS = 180 * 24 * 60 * 60 * 1000;
const SESSION_REFRESH_MS = 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const ADMIN_MARK = 'X-Gelsiane-Admin';
// Igual ao horário padrão do site (OPENING_HOURS no site.js), usado enquanto a Gelsiane não gravar outro.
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

// Serviços usados enquanto a Gelsiane não gravar a lista no painel.
const DEFAULT_SERVICES = [
  { name: 'Fibra', price: 30, duration: 150, note: 'Construção e extensão' },
  { name: 'Manutenção fibra', price: 28, duration: 120, note: 'Manutenção do alongamento' },
  { name: 'Banho de gel', price: 25, duration: 120, note: 'Reforço e acabamento' },
  { name: 'Manutenção banho de gel', price: 25, duration: 105, note: 'Manutenção do banho de gel' },
  { name: 'Gelinho com blindagem', price: 15, duration: 90, note: 'Cor e proteção' },
  { name: 'Unha normal', price: 24, duration: 120, note: 'Serviço clássico' },
  { name: 'Mão ou pé', price: 12, duration: 60, note: 'Valor por serviço' },
  { name: 'Troca de esmalte', price: 10, duration: 60, note: 'Nova cor' },
  { name: 'Remoção de unhas', price: 10, duration: 60, note: 'Remoção cuidada' },
  { name: 'Mudança de formato', price: 10, duration: 45, note: 'Extra ao serviço' },
  { name: 'Encapsulada (2 unhas)', price: 5, duration: 30, note: 'Desenho por baixo do gel' },
  { name: 'Repor unha', price: 1, duration: 30, note: 'Valor por unha' },
];
// As páginas antigas passaram a secções da página inicial.
const OLD_PAGES = { servicos: 'servicos', galeria: 'galeria', contacto: 'contacto', marcar: 'marcar' };
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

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
    const old = /^\/(servicos|galeria|contacto|marcar)(?:\.html)?\/?$/i.exec(url.pathname);
    if (old) {
      const service = url.searchParams.get('servico');
      const query = service ? `?servico=${encodeURIComponent(service.slice(0, 120))}` : '';
      return new Response(null, { status: 302, headers: { Location: `/${query}#${OLD_PAGES[old[1].toLowerCase()]}` } });
    }
    return env.ASSETS.fetch(request).then((response) => withSecurity(withAbsoluteOg(response, url), url));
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

  const photo = /^\/api\/fotos\/([a-z0-9-]{1,40})$/.exec(url.pathname);
  if (photo && request.method === 'GET') return getPhoto(env.DB, photo[1]);
  if (photo && request.method === 'DELETE') return deletePhoto(request, env, photo[1]);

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
      return answerLogin(request, env);
    case 'DELETE /api/session':
      return deleteSession(request, env);
    case 'POST /api/fotos':
      return addPhoto(request, env);
    case 'GET /api/agente/teste':
      return requireAdmin(request, env, () => agentStatus(env));
    case 'POST /api/agente/teste':
      return requireAdmin(request, env, () => testAgent(request, env, url));
    case 'POST /api/agente/ligar':
      return requireAdmin(request, env, () => switchAgent(request, env));
    case 'POST /api/agente/conversa':
      return siteAgent(request, env, url);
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
            created_at INTEGER NOT NULL,
            password_hash TEXT NOT NULL DEFAULT ''
          )`
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS photos (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL DEFAULT '',
            data TEXT NOT NULL,
            created_at INTEGER NOT NULL
          )`
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS booking_limits (
            key TEXT PRIMARY KEY,
            count INTEGER NOT NULL,
            window_start INTEGER NOT NULL
          )`
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS agent_chats (
            id TEXT PRIMARY KEY,
            channel TEXT NOT NULL,
            messages TEXT NOT NULL,
            turns INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          )`
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS agent_usage (
            day TEXT PRIMARY KEY,
            messages INTEGER NOT NULL,
            cost REAL NOT NULL DEFAULT 0
          )`
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS admin_login_limits (
            ip TEXT PRIMARY KEY,
            failures INTEGER NOT NULL,
            window_start INTEGER NOT NULL
          )`
        ),
      ])
      .then(async () => {
        try {
          await db.prepare('ALTER TABLE admin_sessions ADD COLUMN password_hash TEXT').run();
        } catch {
          // A coluna já existe quando a tabela foi criada com ela.
        }
      })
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
  if (auth.limited) return tooMany();
  const admin = auth.ok;
  const stamps = {};
  const settings = await loadSettings(env.DB, admin ? SETTINGS_KEYS : PUBLIC_SETTINGS, stamps);
  if (!Array.isArray(settings.services)) settings.services = DEFAULT_SERVICES;
  const { results: photoRows } = await env.DB.prepare('SELECT id, name FROM photos ORDER BY created_at').all();
  const photos = (photoRows || []).map((p) => ({ id: p.id, name: p.name, src: `/api/fotos/${p.id}` }));
  let bookings;
  if (admin) {
    const { results } = await env.DB.prepare('SELECT * FROM bookings ORDER BY date, start_min').all();
    bookings = (results || []).map(fullBooking);
    await forgetOldChats(env.DB);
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
    json({
      admin,
      settings,
      photos,
      bookings,
      version: await getVersion(env.DB),
      serverTime: Date.now(),
      assistant: await agentIsOpen(env),
      ...(admin ? { stamps } : {}),
    })
  );
}

async function putState(request, env) {
  const auth = await adminAuth(request, env);
  if (auth.limited) return tooMany();
  if (!auth.ok) {
    return finishAdmin(request, env, auth, null, 'Sessão inválida. Entra outra vez na área.');
  }
  const body = await readJson(request, MAX_BODY_CHARS);
  if (!body || typeof body !== 'object') return json({ error: 'Pedido inválido.' }, 400);

  const db = env.DB;
  const now = Date.now();
  const statements = [];

  const settings = body.settings && typeof body.settings === 'object' ? body.settings : {};
  const stamps = body.stamps && typeof body.stamps === 'object' ? body.stamps : {};
  const settingStatements = [];
  let notesMerged = false;
  if (Array.isArray(settings.notifications)) {
    const incomingNotes = settings.notifications;
    settings.notifications = await mergeNotifications(db, incomingNotes, Number(body.loadedAt));
    notesMerged = settings.notifications !== incomingNotes;
  }
  for (const key of SETTINGS_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(settings, key)) continue;
    if (key === 'services') settings.services = cleanServices(settings.services);
    const value = JSON.stringify(settings[key] ?? null);
    if (value.length > MAX_SETTING_CHARS) return json({ error: 'Dados demasiado grandes para guardar.' }, 413);
    // stamps diz que versão a área tinha: 0 é «ainda não havia nada gravado».
    const base = VERSIONED_SETTINGS.includes(key) && Number.isSafeInteger(stamps[key]) ? stamps[key] : null;
    settingStatements.push({ index: statements.length, key });
    statements.push(
      db
        .prepare(
          'INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE ?4 IS NULL OR settings.updated_at = ?4'
        )
        .bind(key, value, now, base)
    );
  }

  const list = Array.isArray(body.bookings) ? body.bookings : [];
  if (list.length > MAX_BOOKINGS_PER_SAVE) return json({ error: 'Demasiadas marcações num só pedido.' }, 413);
  const deleted = (Array.isArray(body.deleted) ? body.deleted : []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
  const normalized = list.map(normalizeBooking);
  if (normalized.includes(null)) {
    return json({ error: 'Há uma marcação com dados inválidos. Revê a data, a hora e a duração.' }, 400);
  }
  if (body.allowOverlap !== true) {
    const overlap = await findOverlap(db, normalized, deleted);
    if (overlap) return json({ error: overlap, overlap: true }, 409);
  }
  const bookingStatements = [];
  for (const b of normalized) {
    bookingStatements.push({ index: statements.length, id: b.id });
    statements.push(
      db
        .prepare(
          `INSERT INTO bookings (id, token, name, phone, service, price, duration, date, time, start_min, end_min, status, data, updated_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14
           WHERE ?15 IS NULL OR EXISTS (SELECT 1 FROM bookings WHERE id = ?1)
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

  for (const id of deleted) statements.push(db.prepare('DELETE FROM bookings WHERE id = ?1').bind(id));
  if (deleted.length) statements.push(touch(db, now));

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
  const settingConflicts = [];
  const newStamps = {};
  const changed = (index) => {
    const result = results[index];
    return result && result.meta && typeof result.meta.changes === 'number' ? result.meta.changes : 1;
  };
  for (const { index, key } of settingStatements) {
    if (changed(index) === 0) settingConflicts.push(key);
    else newStamps[key] = now;
  }
  for (const { index, id } of bookingStatements) {
    if (changed(index) === 0) conflicts.push(id);
    else saved[id] = now;
  }
  return finishAdmin(
    request,
    env,
    auth,
    json({ ok: true, version: await getVersion(db), saved, conflicts, settingConflicts, stamps: newStamps, reload: notesMerged })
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

// Muda a versão geral, para os outros aparelhos recarregarem mesmo quando só se apagou.
function touch(db, now) {
  return db
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('last_change', '1', ?1) ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at"
    )
    .bind(now);
}

const isActive = (status) => !['cancelada', 'faltou'].includes(String(status || '').toLowerCase());

// Procura marcações novas, ou com a hora mudada, por cima de outra. As que já se
// cruzavam antes não contam: a Gelsiane tem de as poder confirmar ou concluir.
async function findOverlap(db, list, deleted) {
  const active = list.filter((b) => isActive(b.status));
  if (!active.length) return null;
  const incoming = new Set(list.map((b) => b.id));
  const gone = new Set(deleted);
  const byDay = new Map();
  for (const date of new Set(active.map((b) => b.date))) {
    const { results } = await db
      .prepare('SELECT id, name, date, time, start_min, end_min, status FROM bookings WHERE date = ?1')
      .bind(date)
      .all();
    byDay.set(date, results || []);
  }
  for (const b of active) {
    const rows = byDay.get(b.date);
    const before = rows.find((x) => Number(x.id) === b.id);
    if (before && isActive(before.status) && Number(before.start_min) === b.start && Number(before.end_min) === b.end) continue;
    const others = [
      ...rows
        .filter((x) => !incoming.has(Number(x.id)) && !gone.has(Number(x.id)) && isActive(x.status))
        .map((x) => ({ name: x.name, time: x.time, start: Number(x.start_min), end: Number(x.end_min) })),
      ...active.filter((x) => x.id !== b.id && x.date === b.date),
    ];
    const hit = others.find((x) => b.start < x.end && x.start < b.end);
    if (hit) return `${b.name || 'Esta marcação'} (${dayLabel(b.date)}, ${b.time}) fica por cima de ${hit.name || 'outra marcação'} (${hit.time}).`;
  }
  return null;
}

function cleanServices(value) {
  if (!Array.isArray(value)) return value;
  return value.map((s) => (s && typeof s === 'object' && !Array.isArray(s) ? { ...s, name: text(s.name, 120).trim() } : s));
}

// ---------- Fotografias ----------

async function getPhoto(db, id) {
  const row = await db.prepare('SELECT data FROM photos WHERE id = ?1').bind(id).first();
  const match = row ? PHOTO_RE.exec(row.data) : null;
  if (!match) return json({ error: 'Fotografia não encontrada.' }, 404);
  const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    headers: {
      'Content-Type': match[1],
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function requireAdmin(request, env, action) {
  const auth = await adminAuth(request, env);
  if (auth.limited) return tooMany();
  if (!auth.ok) return finishAdmin(request, env, auth, null, 'Sessão inválida. Entra outra vez na área.');
  return finishAdmin(request, env, auth, await action());
}

async function addPhoto(request, env) {
  return requireAdmin(request, env, async () => {
    const body = await readJson(request, MAX_PHOTO_CHARS + 1000);
    if (!body || typeof body.src !== 'string' || !PHOTO_RE.test(body.src)) {
      return json({ error: 'Esta fotografia não pode ser usada. Experimenta outra ou uma mais pequena.' }, 400);
    }
    const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM photos').first();
    if (Number(total && total.n) >= MAX_PHOTOS) {
      return json({ error: `Já há ${MAX_PHOTOS} fotografias. Remove alguma antes de adicionar outra.` }, 409);
    }
    const now = Date.now();
    const photo = { id: `foto-${randomToken().slice(0, 16)}`, name: cleanText(body.name, 60) };
    await env.DB.batch([
      env.DB.prepare('INSERT INTO photos (id, name, data, created_at) VALUES (?1, ?2, ?3, ?4)').bind(photo.id, photo.name, body.src, now),
      touch(env.DB, now),
    ]);
    return json({ photo: { ...photo, src: `/api/fotos/${photo.id}` } }, 201);
  });
}

async function deletePhoto(request, env, id) {
  return requireAdmin(request, env, async () => {
    await env.DB.batch([env.DB.prepare('DELETE FROM photos WHERE id = ?1').bind(id), touch(env.DB, Date.now())]);
    return json({ ok: true });
  });
}

// ---------- Marcações feitas pelas clientes ----------

// Conta e devolve o total numa só instrução, para pedidos simultâneos não passarem o limite.
async function countAttempt(db, table, column, key, counter, windowMs, now) {
  const row = await db
    .prepare(
      `INSERT INTO ${table} (${column}, ${counter}, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT(${column}) DO UPDATE SET
         ${counter} = CASE WHEN window_start < ?3 THEN 1 ELSE ${counter} + 1 END,
         window_start = CASE WHEN window_start < ?3 THEN ?2 ELSE window_start END
       RETURNING ${counter} AS n`
    )
    .bind(key, now, now - windowMs)
    .first();
  return Number(row && row.n) || 1;
}

// Devolve só os algarismos com indicativo, ou null se não puder ser um número verdadeiro.
function phoneKey(value) {
  const raw = String(value || '').trim();
  if (!/^[+\d][\d\s().-]{5,24}$/.test(raw)) return null;
  let digits = raw.replace(/\D/g, '');
  const international = raw.startsWith('+') || digits.startsWith('00');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!international && digits.length === 9) digits = `351${digits}`;
  if (digits.startsWith('351')) return /^351[29]\d{8}$/.test(digits) ? digits : null;
  return international && /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

async function createBooking(request, env) {
  const body = await readJson(request, 5000);
  if (!body || typeof body !== 'object') return json({ error: 'Pedido inválido.' }, 400);
  // Campo escondido: só os programas automáticos o preenchem.
  if (body.website) return json({ error: 'Pedido inválido.' }, 400);
  const limitKey = await sha256Hex(`${clientIp(request)}|${env.ADMIN_PASSWORD || ''}`);
  const done = await placeBooking(env, body, { source: 'site', limitKey });
  return done.error ? json({ error: done.error }, done.status) : json({ booking: done.booking }, 201);
}

// Único caminho para um pedido entrar na agenda, venha do site ou do assistente.
// Com dryRun faz todas as verificações e não grava nada.
async function placeBooking(env, body, { source, limitKey = null, dryRun = false }) {
  const fail = (error, status) => ({ error, status });
  const name = cleanText(body.name, 80);
  const phone = text(body.phone, 30).trim();
  const date = String(body.date || '');
  const time = String(body.time || '');
  if (name.length < 2) return fail('Indica o teu nome.', 400);
  const contact = phoneKey(phone);
  if (!contact) return fail('Confirma o telemóvel: 9 algarismos, ou o indicativo com + se for de outro país.', 400);
  const notes = cleanText(body.notes, 300);
  if (!isDate(date) || !isTime(time)) return fail('Data ou hora inválida.', 400);

  const settings = await loadSettings(env.DB, ['services', 'hours', 'blocks', 'exceptions']);
  if (!text(body.service, 120).trim()) return fail('Escolhe um serviço.', 400);
  // O preço e a duração vêm sempre da lista da Gelsiane, nunca do pedido.
  const service = findService(Array.isArray(settings.services) ? settings.services : DEFAULT_SERVICES, body.service);
  if (!service) return fail('Este serviço já não está disponível. Atualiza a página.', 409);
  const { name: serviceName, duration, price } = service;

  const start = toMinutes(time);
  const end = start + duration;
  const problem = scheduleProblem(date, start, end, settings);
  if (problem) return fail(problem, 409);
  const taken = 'Este horário acabou de ficar indisponível. Volta ao passo anterior para escolher outro.';
  const summary = { name, phone, service: serviceName, price, duration, date, time, status: 'Pendente' };
  if (dryRun) {
    const busy = await busyTimes(env.DB, date, date);
    return busy.some((b) => b.start_min < end && b.end_min > start) ? fail(taken, 409) : { booking: summary };
  }

  const now = Date.now();
  if (limitKey && (await countAttempt(env.DB, 'booking_limits', 'key', limitKey, 'count', BOOKING_WINDOW_MS, now)) > BOOKING_MAX_PER_IP) {
    return fail('Demasiados pedidos seguidos. Espera um pouco ou fala com a Gelsiane pelo WhatsApp.', 429);
  }
  await env.DB.prepare('DELETE FROM booking_limits WHERE window_start < ?1').bind(now - BOOKING_WINDOW_MS).run();
  const { results: pending } = await env.DB
    .prepare("SELECT phone FROM bookings WHERE date >= ?1 AND status = 'Pendente'")
    .bind(lisbonNow().date)
    .all();
  if ((pending || []).filter((x) => phoneKey(x.phone) === contact).length >= BOOKING_MAX_PENDING) {
    return fail('Já tens pedidos à espera de confirmação. Fala com a Gelsiane pelo WhatsApp.', 429);
  }

  let id = now * 100 + Math.floor(Math.random() * 100);
  const token = randomToken();
  const data = JSON.stringify({ source, createdAt: new Date(now).toISOString(), ...(notes ? { clientMessage: notes } : {}) });
  // A verificação de horário livre e a gravação acontecem na mesma instrução,
  // por isso duas clientes não conseguem ficar com o mesmo horário.
  const insert = () => env.DB
    .prepare(
      `INSERT INTO bookings (id, token, name, phone, service, price, duration, date, time, start_min, end_min, status, data, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'Pendente', ?13, ?12
       WHERE NOT EXISTS (
         SELECT 1 FROM bookings
         WHERE date = ?8 AND LOWER(status) <> 'cancelada' AND start_min < ?11 AND end_min > ?10
       )`
    )
    .bind(id, token, name, phone, serviceName, price, duration, date, time, start, end, now, data)
    .run();
  let result;
  for (let tries = 0; !result; tries += 1) {
    try {
      result = await insert();
    } catch (error) {
      // Dois pedidos no mesmo milésimo podem sortear o mesmo número: tenta o seguinte.
      if (tries >= 20 || !/UNIQUE|PRIMARY/i.test(String(error && error.message))) throw error;
      id += 1;
    }
  }

  if (!result.meta || result.meta.changes !== 1) {
    return fail(taken, 409);
  }
  await addNotification(env.DB, {
    id: String(id),
    type: 'new_request',
    title: 'Novo pedido de marcação',
    message: `${name} pediu ${serviceName} · ${dayLabel(date)} às ${time}.`,
    bookingId: id,
    createdAt: new Date(now).toISOString(),
    read: false,
  });
  return { booking: { id, manageToken: token, ...summary } };
}

async function busyTimes(db, from, to) {
  const { results } = await db
    .prepare("SELECT date, start_min, end_min FROM bookings WHERE date >= ?1 AND date <= ?2 AND LOWER(status) <> 'cancelada'")
    .bind(from, to)
    .all();
  return results || [];
}

async function getBooking(env, url) {
  const token = url.searchParams.get('token') || '';
  if (!TOKEN_RE.test(token)) return json({ error: 'Link inválido.' }, 404);
  const row = await env.DB.prepare('SELECT * FROM bookings WHERE token = ?1').bind(token).first();
  if (!row) return json({ error: 'Marcação não encontrada.' }, 404);
  return json({ booking: linkBooking(row) });
}

async function cancelBooking(request, env) {
  const body = await readJson(request, 500);
  const token = body && typeof body.token === 'string' ? body.token : '';
  if (!TOKEN_RE.test(token)) return json({ error: 'Link inválido.' }, 404);
  const row = await env.DB.prepare('SELECT * FROM bookings WHERE token = ?1').bind(token).first();
  if (!row) return json({ error: 'Marcação não encontrada.' }, 404);
  if (String(row.status).toLowerCase() === 'cancelada') return json({ booking: linkBooking(row) });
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
  return json({ booking: { ...linkBooking(row), status: 'cancelada' } });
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

// ---------- Assistente virtual ----------
// Há duas conversas: a de teste, no painel, que nunca grava marcações, e a do site,
// que só responde enquanto a Gelsiane a tiver ligada. Desligada é o estado de origem.

const AGENT_PROBLEMS = {
  chave: 'A chave da IA não foi aceite. Confirma-a no Cloudflare.',
  credito: 'O crédito da IA acabou. É preciso carregar a conta.',
  ocupado: 'A IA está ocupada. Espera um minuto e tenta outra vez.',
  sem_resposta: 'A IA demorou demasiado. Tenta outra vez.',
  recusa: 'A IA preferiu não responder a esta mensagem. Com uma cliente, a conversa passaria para a Gelsiane.',
};

function addDays(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const agentModel = (env) => env.AI_MODEL || DEFAULT_MODEL;

// Os dias vão escritos por extenso, para a IA não ter de fazer contas ao calendário.
function agentContext(channel) {
  const now = lisbonNow();
  const days = Array.from({ length: 14 }, (_, i) => addDays(now.date, i));
  return `Agora são ${clock(now.minutes)} de ${dayLabel(now.date)} de ${now.date.slice(0, 4)}, hora de Portugal. Próximos dias: ${days
    .map((d, i) => `${i === 0 ? 'hoje, ' : i === 1 ? 'amanhã, ' : ''}${dayLabel(d)} = ${d}`)
    .join('; ')}. Só há marcações até ${addDays(now.date, MAX_DAYS_AHEAD)}.${
    channel === 'assistente_site' ? ' O site já te apresentou como assistente virtual: não repitas a apresentação.' : ''
  }`;
}

async function freeSlots(db, wanted, from, days) {
  const settings = await loadSettings(db, ['services', 'hours', 'blocks', 'exceptions']);
  const services = Array.isArray(settings.services) ? settings.services : DEFAULT_SERVICES;
  const service = findService(services, wanted);
  if (!service) return { error: 'Não existe um serviço com esse nome. Vê os nomes em ver_servicos.' };
  if (!isDate(from)) return { error: 'Data inválida. Usa AAAA-MM-DD.' };
  const now = lisbonNow();
  const first = from < now.date ? now.date : from;
  const total = Math.min(7, Math.max(1, days));
  const busy = await busyTimes(db, first, addDays(first, total - 1));
  const out = [];
  for (let i = 0; i < total; i += 1) {
    const date = addDays(first, i);
    const horas = [];
    for (let start = 0; start + service.duration <= 24 * 60; start += SLOT_STEP_MINUTES) {
      const end = start + service.duration;
      if (date === now.date && start < now.minutes + SLOT_NOTICE_MINUTES) continue;
      if (scheduleProblem(date, start, end, settings, now)) continue;
      if (busy.some((b) => b.date === date && b.start_min < end && b.end_min > start)) continue;
      horas.push(clock(start));
    }
    out.push({ dia: dayLabel(date), data: date, horas_livres: horas });
  }
  return { data: { servico: service.name, duracao_minutos: service.duration, dias: out } };
}

async function agentServices(db) {
  const settings = await loadSettings(db, ['services', 'hours']);
  const services = Array.isArray(settings.services) ? settings.services : DEFAULT_SERVICES;
  const hours = settings.hours && typeof settings.hours === 'object' ? settings.hours : DEFAULT_HOURS;
  const names = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  return {
    data: {
      servicos: services
        .map((s) => (Array.isArray(s) ? { name: s[0], price: s[1], duration: s[2] } : s))
        .filter((s) => s && text(s.name, 120).trim())
        .map((s) => ({ nome: text(s.name, 120).trim(), preco_euros: toNumberOrNull(s.price), duracao_minutos: clampInt(s.duration, 1, 720, 60), nota: text(s.note, 200) })),
      horario_habitual: Object.fromEntries([1, 2, 3, 4, 5, 6, 0].map((d) => [names[d], Array.isArray(hours[d]) ? hours[d].join(' às ') : 'fechado'])),
      morada: 'Av. Vitorino Nemésio, 20, 1.º B, 7300-011 Portalegre',
      pagamento: 'MB WAY ou Multibanco, no local',
      regras: 'Marcações até 30 dias antes; para o próprio dia, com 3 horas de antecedência. Cancelar ou alterar com 4 horas ou mais.',
    },
  };
}

function agentTools(env, { channel, origin, dryRun, limitKey = null }) {
  return async (name, input) => {
    if (name === 'ver_servicos') return agentServices(env.DB);
    if (name === 'ver_horas_livres') return freeSlots(env.DB, input.servico, input.data_inicio, input.dias);
    if (name === 'criar_pedido') {
      const done = await placeBooking(
        env,
        { name: input.nome, phone: input.telemovel, service: input.servico, date: input.data, time: input.hora, notes: input.observacoes },
        { source: channel, dryRun, limitKey }
      );
      if (done.error) return { error: done.error };
      const { manageToken, ...booking } = done.booking;
      return {
        event: { ...booking, ...(manageToken ? { link: `${origin}/gerir?token=${manageToken}` } : {}) },
        data: {
          estado: 'pedido registado, por confirmar pela Gelsiane',
          servico: booking.service,
          dia: dayLabel(booking.date),
          hora: booking.time,
          nota: 'Por baixo da tua resposta aparece um botão para a cliente ver ou cancelar o pedido.',
        },
      };
    }
    // No site ninguém sabe o contacto de quem escreve: é a cliente que tem de falar com a Gelsiane.
    return {
      data: {
        estado: 'A Gelsiane não vê esta conversa. Diz à cliente que fale com ela pelo WhatsApp, no botão que aparece por baixo da tua resposta.',
      },
    };
  };
}

async function agentIsOpen(env) {
  return Boolean(env.ANTHROPIC_API_KEY) && (await loadSettings(env.DB, ['assistant'])).assistant === true;
}

// Fica fora do gravar geral do painel, para um telemóvel com dados antigos não a voltar a ligar.
async function switchAgent(request, env) {
  const body = await readJson(request, 200);
  if (!body || typeof body.on !== 'boolean') return json({ error: 'Pedido inválido.' }, 400);
  if (body.on && !env.ANTHROPIC_API_KEY) return json({ error: 'Falta guardar a chave da IA no Cloudflare.' }, 503);
  await env.DB
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('assistant', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
    )
    .bind(JSON.stringify(body.on), Date.now())
    .run();
  return agentStatus(env);
}

function forgetOldChats(db) {
  return db.prepare('DELETE FROM agent_chats WHERE updated_at < ?1').bind(Date.now() - AGENT_KEEP_MS).run();
}

async function agentStatus(env) {
  const today = lisbonNow().date;
  const { results } = await env.DB
    .prepare('SELECT day, messages, cost FROM agent_usage WHERE day >= ?1')
    .bind(`${today.slice(0, 7)}-01`)
    .all();
  const rows = results || [];
  return json({
    ready: Boolean(env.ANTHROPIC_API_KEY),
    open: await agentIsOpen(env),
    used: Number((rows.find((x) => x.day === today) || {}).messages) || 0,
    limit: AGENT_MAX_PER_DAY,
    monthCost: rows.reduce((sum, x) => sum + (Number(x.cost) || 0), 0),
  });
}

async function testAgent(request, env, url) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Falta guardar a chave da IA no Cloudflare.' }, 503);
  const done = await agentTurn(request, env, url, { channel: 'teste', dryRun: true });
  if (done.error) return json({ error: AGENT_PROBLEMS[done.code] || done.error }, done.status);
  return json({ chat: done.chat, reply: done.reply, events: done.events });
}

async function siteAgent(request, env, url) {
  if (!(await agentIsOpen(env))) return json({ error: 'A assistente está desligada. Podes marcar no formulário ou falar com a Gelsiane pelo WhatsApp.', closed: true }, 503);
  const ip = `${clientIp(request)}|${env.ADMIN_PASSWORD || ''}`;
  const n = await countAttempt(env.DB, 'booking_limits', 'key', await sha256Hex(`assistente|${ip}`), 'count', BOOKING_WINDOW_MS, Date.now());
  if (n > AGENT_MAX_PER_IP) return json({ error: 'Já trocámos muitas mensagens nesta hora. Podes marcar no formulário ou falar com a Gelsiane pelo WhatsApp.' }, 429);
  const done = await agentTurn(request, env, url, { channel: 'assistente_site', dryRun: false, limitKey: await sha256Hex(ip) });
  if (done.error) {
    if (done.code === 'chave' || done.code === 'credito') await warnOnce(env.DB, done.code);
    return json({ error: done.error }, done.status);
  }
  // A cliente só recebe a resposta e o que precisa para continuar, nunca o que a IA consultou.
  const booked = done.events.filter((e) => e.tool === 'criar_pedido' && e.ok).pop();
  return json({
    chat: done.chat,
    reply: done.reply,
    ...(booked ? { booking: { service: booked.result.service, day: dayLabel(booked.result.date), time: booked.result.time, link: booked.result.link } } : {}),
    whatsapp: done.events.some((e) => e.tool === 'chamar_gelsiane'),
  });
}

// Sem chave ou sem crédito a assistente cala-se: a Gelsiane fica a saber, uma vez por dia.
async function warnOnce(db, code) {
  const id = `assistente-${code}-${lisbonNow().date}`;
  const { notifications } = await loadSettings(db, ['notifications']);
  if (Array.isArray(notifications) && notifications.some((n) => n && n.id === id)) return;
  await addNotification(db, { id, type: 'agent_problem', title: 'A assistente não está a responder', message: AGENT_PROBLEMS[code], createdAt: new Date().toISOString(), read: false });
}

// Uma mensagem, igual para o teste e para o site. Enquanto a IA responde, turns fica negativo:
// assim duas mensagens ao mesmo tempo não fazem dois pedidos nem apagam parte da conversa.
async function agentTurn(request, env, url, { channel, dryRun, limitKey }) {
  const fail = (error, status, code) => ({ error, status, code });
  const body = await readJson(request, 5000);
  const message = body && typeof body.message === 'string' ? body.message.trim() : '';
  if (!message || message.length > AGENT_MAX_CHARS) return fail(`Escreve uma mensagem até ${AGENT_MAX_CHARS} letras.`, 400);

  const db = env.DB;
  let chat = null;
  let turns = 0;
  if (body.chat) {
    chat = TOKEN_RE.test(String(body.chat)) ? await db.prepare('SELECT * FROM agent_chats WHERE id = ?1 AND channel = ?2').bind(body.chat, channel).first() : null;
    if (!chat) return fail('Esta conversa já não existe. Começa outra.', 404);
    turns = Math.abs(chat.turns);
    if (turns >= AGENT_MAX_PER_CHAT) return fail('Esta conversa já é longa. Começa outra.', 409);
    const wait = 'Espera pela resposta antes de mandar outra mensagem.';
    if (chat.turns < 0 && chat.updated_at > Date.now() - AGENT_STUCK_MS) return fail(wait, 409);
    const lock = await db
      .prepare('UPDATE agent_chats SET turns = ?2, updated_at = ?3 WHERE id = ?1 AND turns = ?4 AND updated_at = ?5')
      .bind(chat.id, -turns, Date.now(), chat.turns, chat.updated_at)
      .run();
    if (!lock.meta || lock.meta.changes !== 1) return fail(wait, 409);
  }
  const unlock = () => (chat ? db.prepare('UPDATE agent_chats SET turns = ?2 WHERE id = ?1').bind(chat.id, turns).run() : null);

  try {
    const day = lisbonNow().date;
    const used = await db
      .prepare('INSERT INTO agent_usage (day, messages) VALUES (?1, 1) ON CONFLICT(day) DO UPDATE SET messages = messages + 1 RETURNING messages AS n')
      .bind(day)
      .first();
    if (Number(used && used.n) > AGENT_MAX_PER_DAY) {
      await unlock();
      return fail(dryRun ? 'O limite de mensagens de hoje acabou. Continua amanhã.' : 'A assistente já não responde mais hoje. Podes marcar no formulário ou falar com a Gelsiane pelo WhatsApp.', 429);
    }
    const spend = (cost) => db.prepare('UPDATE agent_usage SET cost = cost + ?2 WHERE day = ?1').bind(day, cost || 0).run();

    let turn;
    try {
      turn = await runTurn({
        apiKey: env.ANTHROPIC_API_KEY,
        model: agentModel(env),
        history: chat ? safeParse(chat.messages, []) : [],
        message,
        context: agentContext(channel),
        runTool: agentTools(env, { channel, origin: url.origin, dryRun, limitKey }),
        ...(env.AI_FETCH ? { fetcher: env.AI_FETCH, retryMs: 0 } : {}),
      });
    } catch (error) {
      if (!(error instanceof AgentError)) throw error;
      console.error('assistente', error.code, error.message);
      await spend(error.cost);
      await unlock();
      return fail(
        dryRun ? 'A IA não conseguiu responder. Tenta escrever de outra forma.' : 'Não consegui responder agora. Tenta outra vez, marca no formulário ou fala com a Gelsiane pelo WhatsApp.',
        502,
        error.code
      );
    }

    const id = chat ? chat.id : randomToken();
    const messages = JSON.stringify(turn.messages);
    await (chat
      ? db.prepare('UPDATE agent_chats SET messages = ?2, turns = ?4, updated_at = ?3 WHERE id = ?1').bind(id, messages, Date.now(), turns + 1)
      : db.prepare('INSERT INTO agent_chats (id, channel, messages, turns, updated_at) VALUES (?1, ?4, ?2, 1, ?3)').bind(id, messages, Date.now(), channel)
    ).run();
    await spend(turn.cost);
    await forgetOldChats(db);
    return { chat: id, reply: turn.reply, events: turn.events };
  } catch (error) {
    await unlock();
    throw error;
  }
}

// ---------- Regras de horário ----------

function scheduleProblem(date, start, end, settings, today = lisbonNow()) {
  if (date < today.date) return 'Esta data já passou.';
  const lastDay = new Date(`${today.date}T12:00:00Z`);
  lastDay.setUTCDate(lastDay.getUTCDate() + MAX_DAYS_AHEAD);
  if (date > lastDay.toISOString().slice(0, 10)) return `Só é possível marcar até ${MAX_DAYS_AHEAD} dias de antecedência.`;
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
  if (!target) return null;
  for (const s of services) {
    const item = Array.isArray(s)
      ? { name: s[0], price: s[1], duration: s[2] }
      : s && typeof s === 'object'
        ? { name: s.name, price: s.price, duration: s.duration }
        : null;
    if (item && text(item.name, 120).trim() === target) {
      return {
        name: target,
        price: toNumberOrNull(item.price),
        duration: clampInt(item.duration, 1, 720, 60),
      };
    }
  }
  return null;
}

// ---------- Utilitários ----------

function clientIp(request) {
  const cf = request.headers.get('CF-Connecting-IP');
  if (cf) return cf.trim().slice(0, 80);
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded) return forwarded.split(',')[0].trim().slice(0, 80) || 'local';
  return 'local';
}

function tooMany() {
  return json({ error: 'Demasiadas tentativas. Espera 15 minutos e tenta outra vez.' }, 429);
}

// Conta a tentativa antes de verificar a palavra-passe: assim muitas tentativas
// ao mesmo tempo também batem no limite. Uma entrada certa limpa a contagem.
async function tooManyLogins(db, ip, now = Date.now()) {
  const n = await countAttempt(db, 'admin_login_limits', 'ip', ip, 'failures', LOGIN_WINDOW_MS, now);
  return n > LOGIN_MAX_FAILURES;
}

async function clearFailures(db, ip) {
  await db.prepare('DELETE FROM admin_login_limits WHERE ip = ?1').bind(ip).run();
}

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
  const ip = clientIp(request);
  const hasBearer = (request.headers.get('Authorization') || '').startsWith('Bearer ');
  if (hasBearer && (await tooManyLogins(env.DB, ip))) {
    return { ok: false, limited: true, bearer: false, session: null, clearCookie: false };
  }
  const bearer = hasBearer ? await bearerIsAdmin(request, env) : false;
  if (bearer) await clearFailures(env.DB, ip);

  let session = null;
  let clearCookie = false;
  if (request.headers.get(ADMIN_MARK) === '1') {
    const loaded = await loadSession(env, request);
    if (loaded && loaded.reject) clearCookie = true;
    else session = loaded;
  }
  return { ok: bearer || Boolean(session), limited: false, bearer, session, clearCookie };
}

async function answerLogin(request, env) {
  const auth = await adminAuth(request, env);
  if (auth.limited) return tooMany();
  if (!auth.ok && !(request.headers.get('Authorization') || '').startsWith('Bearer ')) {
    if (await tooManyLogins(env.DB, clientIp(request))) return tooMany();
  }
  return finishAdmin(request, env, auth, json({ ok: true }), 'Senha incorreta.');
}

async function finishAdmin(request, env, auth, response, denyMessage) {
  if (auth.limited) return tooMany();
  if (!auth.ok) {
    const base = denyMessage ? json({ error: denyMessage }, 401) : response;
    return auth.clearCookie ? withCookie(base, sessionSetCookie('', 0)) : base;
  }
  try {
    const now = Date.now();
    if (auth.bearer && !auth.session) {
      return withCookie(response, await issueSession(env.DB, env, now));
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

function sessionEnd(createdAt, now) {
  return Math.min(now + SESSION_MS, createdAt + ABSOLUTE_MS);
}

function sessionMaxAge(createdAt, now) {
  return Math.max(0, Math.floor((sessionEnd(createdAt, now) - now) / 1000));
}

async function passwordsMatch(stored, current) {
  if (typeof stored !== 'string' || typeof current !== 'string' || stored.length !== current.length || !stored) {
    return false;
  }
  const encoder = new TextEncoder();
  return crypto.subtle.timingSafeEqual(encoder.encode(stored), encoder.encode(current));
}

async function loadSession(env, request, now = Date.now()) {
  const db = env.DB;
  const raw = readCookie(request.headers.get('Cookie'), SESSION_COOKIE);
  if (!/^[a-f0-9]{64}$/.test(raw)) return null;
  const hash = await sha256Hex(raw);
  const row = await db
    .prepare('SELECT expires_at, created_at, password_hash FROM admin_sessions WHERE token_hash = ?1')
    .bind(hash)
    .first();
  if (!row) return null;
  const expiresAt = Number(row.expires_at);
  const createdAt = Number(row.created_at);
  const fingerprint = await sha256Hex(String(env.ADMIN_PASSWORD || ''));
  const expired = !Number.isFinite(expiresAt) || expiresAt <= now;
  const tooOld = !Number.isFinite(createdAt) || now >= createdAt + ABSOLUTE_MS;
  const samePassword = await passwordsMatch(row.password_hash, fingerprint);
  if (expired || tooOld || !samePassword) {
    await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?1').bind(hash).run();
    return { reject: true };
  }
  return { hash, raw, expiresAt, createdAt };
}

async function issueSession(db, env, now = Date.now()) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const raw = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  const hash = await sha256Hex(raw);
  const passwordHash = await sha256Hex(String(env.ADMIN_PASSWORD || ''));
  await db
    .prepare(
      'INSERT INTO admin_sessions (token_hash, expires_at, created_at, password_hash) VALUES (?1, ?2, ?3, ?4)'
    )
    .bind(hash, sessionEnd(now, now), now, passwordHash)
    .run();
  await db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?1').bind(now).run();
  return sessionSetCookie(raw, sessionMaxAge(now, now));
}

async function touchSession(db, session, now = Date.now()) {
  const expiresAt = sessionEnd(session.createdAt, now);
  if (expiresAt <= now) {
    await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?1').bind(session.hash).run();
    return sessionSetCookie('', 0);
  }
  await db
    .prepare('UPDATE admin_sessions SET expires_at = ?1 WHERE token_hash = ?2')
    .bind(expiresAt, session.hash)
    .run();
  return sessionSetCookie(session.raw, sessionMaxAge(session.createdAt, now));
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

async function loadSettings(db, keys, stamps = {}) {
  const placeholders = keys.map((_, i) => `?${i + 1}`).join(', ');
  const { results } = await db
    .prepare(`SELECT key, value, updated_at FROM settings WHERE key IN (${placeholders})`)
    .bind(...keys)
    .all();
  const out = {};
  for (const key of keys) stamps[key] = 0;
  for (const row of results || []) {
    out[row.key] = safeParse(row.value, null);
    stamps[row.key] = Number(row.updated_at) || 0;
  }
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

function withSecurity(response, url) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  // O link de gestão leva um código secreto: não pode seguir para outros sites.
  if (/^\/gerir(\.html)?$/.test(url.pathname)) headers.set('Referrer-Policy', 'no-referrer');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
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

// O que a cliente recebe pelo link de gestão. Só estes campos: as notas da Gelsiane,
// os pagamentos e qualquer campo novo guardado em data nunca saem por aqui.
function linkBooking(row) {
  return {
    id: row.id,
    manageToken: row.token || undefined,
    service: row.service,
    price: row.price,
    duration: row.duration,
    date: row.date,
    time: row.time,
    status: row.status,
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
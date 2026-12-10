import assert from 'node:assert/strict';
import test from 'node:test';
import { timingSafeEqual } from 'node:crypto';

if (typeof crypto.subtle.timingSafeEqual !== 'function') {
  Object.defineProperty(crypto.subtle, 'timingSafeEqual', {
    value(a, b) {
      const left = Buffer.from(a);
      const right = Buffer.from(b);
      if (left.length !== right.length) return false;
      return timingSafeEqual(left, right);
    },
  });
}

const { default: worker } = await import('../publicar/_worker.js');

const PASSWORD = 'test-pass-not-real';

function createDb() {
  const sessions = [];
  const limits = [];
  const bookings = [
    {
      id: 1,
      token: 'abc123abc123abcd',
      name: 'Maria <script>',
      phone: '910000001',
      service: 'Fibra',
      price: 30,
      duration: 60,
      date: '2099-01-02',
      time: '10:00',
      start_min: 600,
      end_min: 660,
      status: 'Pendente',
      data: '{}',
      updated_at: 10,
    },
  ];

  function execRun(text, args) {
    if (text.startsWith('CREATE') || text.startsWith('INSERT INTO settings')) return { meta: { changes: 1 } };
    if (text.startsWith('INSERT INTO admin_sessions')) {
      sessions.push({
        token_hash: args[0],
        expires_at: args[1],
        created_at: args[2],
        password_hash: args[3],
      });
      return { meta: { changes: 1 } };
    }
    if (text.startsWith('INSERT INTO admin_login_limits')) {
      const row = limits.find((item) => item.ip === args[0]);
      if (row) {
        row.failures = 1;
        row.window_start = args[1];
      } else limits.push({ ip: args[0], failures: 1, window_start: args[1] });
      return { meta: { changes: 1 } };
    }
    if (text.startsWith('UPDATE admin_login_limits SET failures = failures + 1')) {
      const row = limits.find((item) => item.ip === args[0]);
      if (row) row.failures += 1;
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (text.startsWith('DELETE FROM admin_login_limits')) {
      for (let i = limits.length - 1; i >= 0; i -= 1) {
        if (limits[i].ip === args[0]) limits.splice(i, 1);
      }
      return { meta: { changes: 1 } };
    }
    if (text.startsWith('DELETE FROM admin_sessions WHERE expires_at')) {
      for (let i = sessions.length - 1; i >= 0; i -= 1) {
        if (sessions[i].expires_at <= args[0]) sessions.splice(i, 1);
      }
      return { meta: { changes: 1 } };
    }
    if (text.startsWith('DELETE FROM admin_sessions')) {
      for (let i = sessions.length - 1; i >= 0; i -= 1) {
        if (sessions[i].token_hash === args[0]) sessions.splice(i, 1);
      }
      return { meta: { changes: 1 } };
    }
    if (text.startsWith('UPDATE admin_sessions')) {
      const row = sessions.find((item) => item.token_hash === args[1]);
      if (row) row.expires_at = args[0];
      return { meta: { changes: row ? 1 : 0 } };
    }
    return { meta: { changes: 0 } };
  }

  function execAll(text, args) {
    if (text.includes('FROM settings')) return [];
    if (text.includes('FROM admin_sessions WHERE token_hash')) {
      const row = sessions.find((item) => item.token_hash === args[0]);
      return row ? [row] : [];
    }
    if (text.startsWith('SELECT failures, window_start FROM admin_login_limits')) {
      const row = limits.find((item) => item.ip === args[0]);
      return row ? [row] : [];
    }
    if (text.startsWith('SELECT id, date, time, duration, status')) {
      return bookings
        .filter((b) => b.date >= args[0] && String(b.status).toLowerCase() !== 'cancelada')
        .map((b) => ({
          id: b.id,
          date: b.date,
          time: b.time,
          duration: b.duration,
          status: b.status,
          name: b.name,
          phone: b.phone,
          token: b.token,
        }));
    }
    if (text.startsWith('SELECT * FROM bookings')) return bookings;
    return [];
  }

  return {
    sessions,
    prepare(sql) {
      const text = sql.replace(/\s+/g, ' ').trim();
      const stmt = {
        args: [],
        bind(...args) {
          stmt.args = args;
          return stmt;
        },
        run() {
          return Promise.resolve(execRun(text, stmt.args));
        },
        all() {
          return Promise.resolve({ results: execAll(text, stmt.args) });
        },
        first() {
          if (text.includes('MAX(updated_at)')) return Promise.resolve({ v: 10 });
          return Promise.resolve(execAll(text, stmt.args)[0] || null);
        },
      };
      return stmt;
    },
    batch(stmts) {
      return Promise.all(stmts.map((stmt) => stmt.run()));
    },
  };
}

const db = createDb();
const env = { DB: db, ADMIN_PASSWORD: PASSWORD };

function cookieToken(response) {
  const header = response.headers.get('set-cookie') || '';
  const match = header.match(/__Host-gelsiane_session=([^;]*)/);
  return { header, token: match ? match[1] : '' };
}

test('o site público não recebe nome, telemóvel nem token, mesmo com o cookie da área', async () => {
  const open = await worker.fetch(new Request('https://gelsiane.pages.dev/api/state'), env);
  const body = await open.json();
  assert.equal(body.admin, false);
  assert.equal(body.bookings.length, 1);
  assert.deepEqual(Object.keys(body.bookings[0]).sort(), ['date', 'duration', 'id', 'status', 'time']);
  assert.equal(JSON.stringify(body).includes('Maria'), false);
  assert.equal(JSON.stringify(body).includes('910000001'), false);

  const login = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/state', {
      headers: { Authorization: `Bearer admingel:${PASSWORD}`, 'X-Gelsiane-Admin': '1' },
    }),
    env
  );
  const logged = await login.json();
  assert.equal(logged.admin, true);
  assert.equal(logged.bookings[0].name, 'Maria <script>');
  assert.equal(logged.bookings[0].phone, '910000001');
  const session = cookieToken(login);
  assert.match(session.header, /HttpOnly/);
  assert.match(session.header, /Secure/);
  assert.match(session.header, /SameSite=Lax/);
  assert.match(session.header, /Path=\//);
  assert.match(session.header, /Max-Age=5184000/);
  assert.ok(Math.abs(db.sessions[0].expires_at - (Date.now() + 60 * 24 * 60 * 60 * 1000)) < 5000);
  const expiresAt = Date.parse((session.header.match(/Expires=([^;]+)/) || [])[1] || '');
  assert.ok(Math.abs(expiresAt - (Date.now() + 60 * 24 * 60 * 60 * 1000)) < 5000);
  assert.equal(session.header.includes('Domain='), false);
  assert.match(session.token, /^[a-f0-9]{64}$/);
  assert.equal(session.header.includes(PASSWORD), false);
  assert.equal(JSON.stringify(db.sessions).includes(session.token), false);
  assert.equal(JSON.stringify(db.sessions).includes(PASSWORD), false);

  const withCookieOnly = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/state', {
      headers: { Cookie: `__Host-gelsiane_session=${session.token}` },
    }),
    env
  );
  const hidden = await withCookieOnly.json();
  assert.equal(hidden.admin, false);
  assert.equal(JSON.stringify(hidden).includes('Maria'), false);
  assert.equal(withCookieOnly.headers.get('set-cookie'), null);

  const restored = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/state', {
      headers: {
        Cookie: `__Host-gelsiane_session=${session.token}`,
        'X-Gelsiane-Admin': '1',
      },
    }),
    env
  );
  const again = await restored.json();
  assert.equal(again.admin, true);
  assert.equal(again.bookings[0].manageToken, 'abc123abc123abcd');

  const before = db.sessions.length;
  const wrong = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/login', {
      method: 'POST',
      headers: { Authorization: 'Bearer admingel:errada', Origin: 'https://gelsiane.pages.dev' },
    }),
    env
  );
  assert.equal(wrong.status, 401);
  assert.equal(db.sessions.length, before);

  db.sessions[0].expires_at = Date.now() + 60 * 24 * 60 * 60 * 1000 - 25 * 60 * 60 * 1000;
  const renewed = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/state', {
      headers: {
        Cookie: `__Host-gelsiane_session=${session.token}`,
        'X-Gelsiane-Admin': '1',
      },
    }),
    env
  );
  const next = cookieToken(renewed);
  assert.equal(next.token, session.token);
  assert.match(next.header, /Max-Age=5184000/);
  assert.ok(Math.abs(db.sessions[0].expires_at - (Date.now() + 60 * 24 * 60 * 60 * 1000)) < 5000);

  const goodbye = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/session', {
      method: 'DELETE',
      headers: {
        Origin: 'https://gelsiane.pages.dev',
        Cookie: `__Host-gelsiane_session=${session.token}`,
      },
    }),
    env
  );
  assert.equal(goodbye.status, 200);
  assert.match(cookieToken(goodbye).header, /Max-Age=0/);
  assert.equal(db.sessions.length, 0);

  const openPut = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: 'https://gelsiane.pages.dev' },
      body: '{}',
    }),
    env
  );
  assert.equal(openPut.status, 401);

  const fresh = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/login', {
      method: 'POST',
      headers: {
        Authorization: `Bearer admingel:${PASSWORD}`,
        Origin: 'https://gelsiane.pages.dev',
        'CF-Connecting-IP': '203.0.113.8',
      },
    }),
    env
  );
  assert.equal(fresh.status, 200);
  const held = cookieToken(fresh).token;
  env.ADMIN_PASSWORD = 'outra-palavra';
  const afterChange = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/state', {
      headers: {
        Cookie: `__Host-gelsiane_session=${held}`,
        'X-Gelsiane-Admin': '1',
        'CF-Connecting-IP': '203.0.113.8',
      },
    }),
    env
  );
  const hiddenAfter = await afterChange.json();
  assert.equal(hiddenAfter.admin, false);
  assert.equal(afterChange.headers.get('set-cookie').includes('Max-Age=0'), true);
  assert.equal(db.sessions.some((item) => item.token_hash && item.password_hash), false);
  env.ADMIN_PASSWORD = PASSWORD;

  const ip = '203.0.113.9';
  for (let i = 0; i < 5; i += 1) {
    const fail = await worker.fetch(
      new Request('https://gelsiane.pages.dev/api/login', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admingel:errada',
          Origin: 'https://gelsiane.pages.dev',
          'CF-Connecting-IP': ip,
        },
      }),
      env
    );
    assert.equal(fail.status, 401);
  }
  const blocked = await worker.fetch(
    new Request('https://gelsiane.pages.dev/api/state', {
      headers: { Authorization: `Bearer admingel:${PASSWORD}`, 'X-Gelsiane-Admin': '1', 'CF-Connecting-IP': ip },
    }),
    env
  );
  assert.equal(blocked.status, 429);
});

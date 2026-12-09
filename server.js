require('dotenv').config();

const path = require('node:path');
const bcrypt = require('bcryptjs');
const express = require('express');
const rateLimit = require('express-rate-limit');
const session = require('express-session');
const helmet = require('helmet');
const pool = require('./db');
const { createAdminRouter, createBridgeRouter } = require('./roblox-admin');
const { createRobloxOAuth } = require('./roblox-oauth');
const { createAdminAccess } = require('./admin-access');
const { createWebBoardRouter } = require('./web-board-router');

const app = express();
const sessionSecret = process.env.SESSION_SECRET;
const isProduction = process.env.NODE_ENV === 'production';
const sessionLifetimeMs = 8 * 60 * 60 * 1000;

if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must contain at least 32 characters.');
}

app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '64kb' }));

function loadAdminUsernames() {
  try {
    const names = JSON.parse(process.env.ADMIN_USERNAMES || '[]');
    if (Array.isArray(names) && names.every((name) => typeof name === 'string' && name.length > 0)) {
      return new Set(names);
    }
  } catch {
  }
  console.error('ADMIN_USERNAMES must be a JSON array of website usernames.');
  return new Set();
}

const adminUsernames = loadAdminUsernames();
const robloxOAuth = createRobloxOAuth(process.env);
const adminAccess = createAdminAccess({
  usernames: adminUsernames,
  mode: process.env.ADMIN_AUTH_MODE || 'password',
  oauthUsernameFor: robloxOAuth.usernameFor,
  robloxUserIds: process.env.ADMIN_ROBLOX_USER_IDS || '{}'
});
const isAdmin = adminAccess.isAdmin;
const clientUser = (currentSession) => currentSession.user
  ? { username: currentSession.user.username, isAdmin: isAdmin(currentSession) } : null;

app.use('/bridge', createBridgeRouter(pool, {
  token: process.env.ROBLOX_BRIDGE_TOKEN,
  placeIds: process.env.ROBLOX_PLACE_IDS,
  requireHttps: isProduction,
  redactions: [process.env.SESSION_SECRET, process.env.DB_PASSWORD, process.env.ROBLOX_OAUTH_CLIENT_SECRET]
}));

class MariaDbSessionStore extends session.Store {
  constructor() {
    super();
    this.cleanupTimer = setInterval(() => {
      pool.query('DELETE FROM user_sessions WHERE expires_at <= CURRENT_TIMESTAMP')
        .catch((error) => console.error('Unable to clean expired sessions.', error));
      pool.query('DELETE FROM roblox_server_output WHERE received_at < ?', [Math.floor(Date.now() / 1000) - 86400])
        .catch((error) => console.error('Unable to clean expired Roblox output.', error));
    }, 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  get(sessionId, callback) {
    pool.query(
      'SELECT session_data, expires_at FROM user_sessions WHERE session_id = ?',
      [sessionId]
    ).then(async (rows) => {
      if (rows.length === 0) {
        callback(null, null);
        return;
      }

      if (new Date(rows[0].expires_at).getTime() <= Date.now()) {
        await this.destroy(sessionId, callback);
        return;
      }

      callback(null, JSON.parse(rows[0].session_data));
    }).catch(callback);
  }

  set(sessionId, sessionData, callback) {
    const expiresAt = sessionData.cookie.expires
      ? new Date(sessionData.cookie.expires)
      : new Date(Date.now() + sessionLifetimeMs);
    pool.query(
      `INSERT INTO user_sessions (session_id, session_data, expires_at)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         session_data = VALUES(session_data),
         expires_at = VALUES(expires_at)`,
      [sessionId, JSON.stringify(sessionData), expiresAt]
    ).then(() => callback && callback(null)).catch(callback);
  }

  touch(sessionId, sessionData, callback) {
    const expiresAt = sessionData.cookie.expires
      ? new Date(sessionData.cookie.expires)
      : new Date(Date.now() + sessionLifetimeMs);
    pool.query(
      'UPDATE user_sessions SET expires_at = ? WHERE session_id = ?',
      [expiresAt, sessionId]
    ).then(() => callback && callback(null)).catch(callback);
  }

  destroy(sessionId, callback) {
    pool.query('DELETE FROM user_sessions WHERE session_id = ?', [sessionId])
      .then(() => callback && callback(null))
      .catch(callback);
  }
}

const sessionStore = new MariaDbSessionStore();
app.use(session({
  name: 'project-pestilence.sid',
  secret: sessionSecret,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    maxAge: sessionLifetimeMs
  }
}));

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.get('origin');
    const expectedOrigin = `${req.protocol}://${req.get('host')}`;
    if (origin !== expectedOrigin) {
      res.status(403).json({ error: '요청 출처를 확인할 수 없습니다.' });
      return;
    }
  }
  next();
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' }
});

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function requireLogin(req, res, next) {
  if (!req.session.user) {
    res.status(401).json({ error: '로그인이 필요합니다.' });
    return;
  }
  next();
}

async function establishSession(req, user, robloxAdmin) {
  await new Promise((resolve, reject) => {
    req.session.regenerate((error) => error ? reject(error) : resolve());
  });
  req.session.user = { username: user.username };
  if (robloxAdmin) req.session.robloxAdmin = robloxAdmin;
  await new Promise((resolve, reject) => {
    req.session.save((error) => error ? reject(error) : resolve());
  });
}


app.get('/api/session', (req, res) => {
  res.json({ user: clientUser(req.session) });
});

app.get('/api/admin-login-options', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ mode: adminAccess.mode });
});

app.post('/api/login', loginLimiter, asyncRoute(async (req, res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!username || username.length > 50 || !password || Buffer.byteLength(password, 'utf8') > 72) {
    throw httpError(400, '이름 또는 비밀번호를 확인해 주세요.');
  }

  const rows = await pool.query(
    'SELECT username, password_hash FROM users WHERE username = ?',
    [username]
  );
  const validPassword = rows.length > 0 && await bcrypt.compare(password, rows[0].password_hash);
  if (!validPassword) {
    throw httpError(401, '이름 또는 비밀번호가 올바르지 않습니다.');
  }

  await establishSession(req, rows[0]);
  res.json({ user: clientUser(req.session) });
}));

app.post('/api/logout', requireLogin, asyncRoute(async (req, res) => {
  await new Promise((resolve, reject) => {
    req.session.destroy((error) => error ? reject(error) : resolve());
  });
  res.clearCookie('project-pestilence.sid', {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax'
  });
  res.status(204).end();
}));

app.use('/api', createWebBoardRouter(pool, { requireLogin, isAdmin }));


app.get('/healthz', asyncRoute(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
}));

app.use('/api/admin', requireLogin, (req, res, next) => {
  if (!isAdmin(req.session)) return res.status(403).json({ error: 'An approved administrator account is required.' });
  next();
}, createAdminRouter(pool, { actorFor: adminAccess.actorFor }));

function adminPage(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  next();
}

app.get(['/admin', '/admin.html'], adminPage, (req, res) => {
  if (!isAdmin(req.session)) return res.redirect('/admin/login');
  res.sendFile(path.join(__dirname, 'admin.html'));
});
app.get('/admin/login', adminPage, (req, res) => {
  if (isAdmin(req.session)) return res.redirect('/admin');
  res.sendFile(path.join(__dirname, 'admin-login.html'));
});
const oauthStartLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, legacyHeaders: false });
app.get(robloxOAuth.startPath, adminPage, oauthStartLimiter, asyncRoute(robloxOAuth.start));
app.get(robloxOAuth.callbackPath, adminPage, asyncRoute((req, res) => robloxOAuth.finish(req, res, async (username) => {
  if (!adminUsernames.has(username)) return null;
  const [account] = await pool.query('SELECT username FROM users WHERE username = ?', [username]);
  return account?.username === username ? account : null;
}, establishSession)));
app.get('/admin.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin.js')));
app.get('/admin-login.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin-login.js')));
app.get('/admin.css', (_req, res) => res.sendFile(path.join(__dirname, 'admin.css')));

app.use('/api', (_req, res) => {
  res.status(404).json({ error: '요청한 API를 찾을 수 없습니다.' });
});

app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get(['/index.html', '/board.html', '/codex.html', '/section.html', '/saveus.html'], (req, res) => {
  res.sendFile(path.join(__dirname, path.basename(req.path)));
});
app.get('/style.css', (_req, res) => res.sendFile(path.join(__dirname, 'style.css')));
app.get('/media-page.css', (_req, res) => res.sendFile(path.join(__dirname, 'media-page.css')));
app.get(['/site.js', '/home.js', '/codex.js', '/board-ui.js', '/media-page.js'], (req, res) => {
  res.sendFile(path.join(__dirname, path.basename(req.path)));
});
app.use('/images', express.static(path.join(__dirname, 'images')));
app.use('/mp3', express.static(path.join(__dirname, 'mp3')));
app.use('/videos', express.static(path.join(__dirname, 'videos')));

app.use((error, _req, res, _next) => {
  console.error(error);
  const status = Number.isInteger(error.status) ? error.status : 500;
  const message = status >= 500 ? '서버 오류가 발생했습니다.' : error.message;
  res.status(status).json({ error: message });
});

async function start() {
  await pool.query('SELECT 1');
  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, () => {
    console.log(`Project: Pestilence is listening on port ${port}.`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(async () => {
        clearInterval(sessionStore.cleanupTimer);
        await pool.end();
        process.exit(0);
      });
    });
  }
}

if (require.main === module) {
  start().catch(async (error) => {
    console.error('Unable to start the application.', error);
    clearInterval(sessionStore.cleanupTimer);
    await pool.end();
    process.exitCode = 1;
  });
}

module.exports = app;

const { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } = require('node:crypto');

const issuer = 'https://apis.roblox.com/oauth/';
const startPath = '/admin/auth/roblox';
const callbackPath = `${startPath}/callback`;
const attemptLifetimeMs = 10 * 60 * 1000;
const adminLifetimeMs = 60 * 60 * 1000;
const idPattern = /^[1-9]\d{0,19}$/;
const random = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest();
const same = (a, b) => typeof a === 'string' && typeof b === 'string'
  && a.length === b.length && timingSafeEqual(hash(a), hash(b));
const save = (session) => new Promise((resolve, reject) => {
  session.save((error) => error ? reject(error) : resolve());
});

function readConfig(env) {
  const { ROBLOX_OAUTH_CLIENT_ID: clientId, ROBLOX_OAUTH_CLIENT_SECRET: clientSecret } = env;
  try {
    const redirect = new URL(env.ROBLOX_OAUTH_REDIRECT_URI);
    const accounts = JSON.parse(env.ROBLOX_OAUTH_ADMIN_ACCOUNTS || '{}');
    if (!clientId || !/^\d{1,40}$/.test(clientId) || !clientSecret) return null;
    const local = env.NODE_ENV !== 'production' && redirect.protocol === 'http:'
      && ['localhost', '127.0.0.1'].includes(redirect.hostname);
    if ((!local && redirect.protocol !== 'https:') || redirect.pathname !== callbackPath
      || redirect.search || redirect.hash || redirect.username || redirect.password) return null;
    if (!accounts || typeof accounts !== 'object' || Array.isArray(accounts)) return null;
    const entries = Object.entries(accounts);
    if (!entries.length || entries.some(([id, name]) => !idPattern.test(id)
      || typeof name !== 'string' || !name.trim() || name.length > 50)
      || new Set(entries.map(([, name]) => name)).size !== entries.length) return null;
    return { clientId, clientSecret, redirect, accounts: new Map(entries) };
  } catch {
    return null;
  }
}

function decodeToken(token) {
  if (typeof token !== 'string' || token.length > 20000) throw new Error('Invalid ID token.');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) throw new Error('Invalid ID token.');
  const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  return {
    header: decode(parts[0]), claims: decode(parts[1]),
    signed: Buffer.from(`${parts[0]}.${parts[1]}`),
    signature: Buffer.from(parts[2], 'base64url')
  };
}

function createRobloxOAuth(env, fetchRequest = fetch) {
  const config = readConfig(env);
  const usernameFor = (id) => config?.accounts.get(id);
  let keys = [];
  let keysExpire = 0;
  let loadingKeys;

  async function providerRequest(path, options = {}) {
    const response = await fetchRequest(new URL(path, issuer), {
      ...options, signal: AbortSignal.timeout(8000), redirect: 'error'
    });
    if (!response.ok) throw new Error('Roblox sign-in request failed.');
    return response.json();
  }

  async function signingKey(kid) {
    let key = keys.find((candidate) => candidate.kid === kid);
    if (Date.now() >= keysExpire || !key) {
      if (!loadingKeys) {
        loadingKeys = providerRequest('v1/certs').then((body) => {
          if (!Array.isArray(body.keys)) throw new Error('Invalid Roblox signing keys.');
          keys = body.keys.filter((entry) => entry && entry.kty === 'EC' && entry.crv === 'P-256'
            && (!entry.use || entry.use === 'sig') && (!entry.alg || entry.alg === 'ES256'));
          keysExpire = Date.now() + 5 * 60 * 1000;
        }).finally(() => { loadingKeys = null; });
      }
      await loadingKeys;
      key = keys.find((candidate) => candidate.kid === kid);
    }
    if (!key) throw new Error('Roblox signing key unavailable.');
    return createPublicKey({ key, format: 'jwk' });
  }

  async function verifiedSubject(token, nonce) {
    const { header, claims, signed, signature } = decodeToken(token);
    if (header?.alg !== 'ES256' || typeof header.kid !== 'string' || !header.kid
      || header.crit !== undefined || signature.length !== 64) throw new Error('Unsupported ID token.');
    const key = await signingKey(header.kid);
    if (!verify('sha256', signed, { key, dsaEncoding: 'ieee-p1363' }, signature)) {
      throw new Error('Invalid ID token signature.');
    }
    const now = Math.floor(Date.now() / 1000);
    const audiences = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud];
    if (claims?.iss !== issuer || audiences.length !== 1 || audiences[0] !== config.clientId
      || (claims.azp !== undefined && claims.azp !== config.clientId)
      || !Number.isSafeInteger(claims.exp) || claims.exp <= now
      || !Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || claims.iat <= now - 660
      || (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now + 60))
      || !same(claims.nonce, nonce) || typeof claims.sub !== 'string' || !idPattern.test(claims.sub)) {
      throw new Error('Invalid ID token claims.');
    }
    return claims.sub;
  }

  const requestOrigin = (req) => `${req.protocol}://${req.get('host')}`.toLowerCase();
  const backToLogin = (res, error) => res.redirect(303, `/admin/login?error=${error}`);

  async function start(req, res) {
    if (!config) return backToLogin(res, 'unavailable');
    if (requestOrigin(req) !== config.redirect.origin) {
      return res.redirect(new URL(startPath, config.redirect.origin).href);
    }
    const attempt = { state: random(), nonce: random(), verifier: random(), expiresAt: Date.now() + attemptLifetimeMs };
    req.session.robloxOAuthAttempt = attempt;
    await save(req.session);
    const url = new URL('v1/authorize', issuer);
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirect.href,
      scope: 'openid',
      response_type: 'code',
      prompt: 'select_account',
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: hash(attempt.verifier).toString('base64url'),
      code_challenge_method: 'S256'
    });
    return res.redirect(url.href);
  }

  async function finish(req, res, resolveAccount, establishSession) {
    if (!config) return backToLogin(res, 'unavailable');
    const attempt = req.session.robloxOAuthAttempt;
    if (requestOrigin(req) !== config.redirect.origin || !attempt || attempt.expiresAt <= Date.now()
      || !same(req.query.state, attempt.state)) return backToLogin(res, 'invalid');

    delete req.session.robloxOAuthAttempt;
    await save(req.session);
    if (req.query.error) return backToLogin(res, 'cancelled');
    const { code } = req.query;
    if (typeof code !== 'string' || !code || code.length > 2048) return backToLogin(res, 'invalid');

    let userId;
    try {
      const tokens = await providerRequest('v1/token', {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code_verifier: attempt.verifier,
          redirect_uri: config.redirect.href
        })
      });
      userId = await verifiedSubject(tokens.id_token, attempt.nonce);
    } catch {
      return backToLogin(res, 'provider');
    }
    const linkedUsername = usernameFor(userId);
    const account = linkedUsername && await resolveAccount(linkedUsername);
    if (!account) return backToLogin(res, 'denied');
    await establishSession(req, account, { userId, expiresAt: Date.now() + adminLifetimeMs });
    return res.redirect(303, '/admin');
  }

  return { callbackPath, startPath, start, finish, usernameFor };
}

module.exports = { createRobloxOAuth };

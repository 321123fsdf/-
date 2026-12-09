const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createAdminAccess } = require('../admin-access');

function loadRouters() {
  const sandbox = { module: { exports: {} }, Buffer, Set, Date, JSON, Boolean, Number };
  sandbox.require = (name) => {
    if (name === 'express') return { Router: () => {
      const routes = {};
      return { routes, get: (p, ...f) => { routes[`GET ${p}`] = f.at(-1); },
        post: (p, ...f) => { routes[`POST ${p}`] = f.at(-1); }, use() {} };
    } };
    if (name === 'express-rate-limit') return { rateLimit: () => () => {} };
    if (name === './shared-board') return { createGameBoardRouter: () => ({}) };
    return require(name);
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../roblox-admin.js'), 'utf8'), sandbox);
  return sandbox.module.exports;
}
function response() {
  return { code: 200, status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; } };
}
function request(body) {
  return { body, session: { user: { username: 'admin' }, robloxAdmin: { userId: '1234' } } };
}
test('command and multiline script payloads are stored with the verified actor', async () => {
  for (const [action, commandText] of [['adonisCommand', ':setstat all MeleeDamage 25'], ['runScript', 'print("hello")\nreturn 42']]) {
    const calls = [];
    const pool = { async query(sql, args) { calls.push({ sql, args }); return { affectedRows: 1 }; } };
    const router = loadRouters().createAdminRouter(pool, { actorFor: (req) => req.session.robloxAdmin.userId });
    const res = response();
    await router.routes['POST /command'](request({ id: randomUUID(), serverId: 'server-a', action, commandText }), res);
    assert.equal(res.code, 202);
    assert.equal(calls[0].args[6], commandText);
    assert.equal(calls[0].args[7], '1234');
  }
});
test('invalid source and oversized scripts do not reach DB', async () => {
  const router = loadRouters().createAdminRouter({ query() { throw Error('Unexpected DB access'); } });
  for (const payload of [
    { action: 'adonisCommand', commandText: ':heal all\n:kick all' },
    { action: 'runScript', commandText: 'x'.repeat(12001) },
    { action: 'runScript', commandText: 'print("\0")' }
  ]) {
    const req = request({ id: randomUUID(), serverId: 'server-a', ...payload });
    if (payload.noActor) delete req.session.robloxAdmin;
    const res = response();
    await router.routes['POST /command'](req, res);
    assert.equal(res.code, 400);
    assert.ok(res.body.code);
    assert.equal(res.body.consoleVersion, 'execution-4.1');
  }
});
test('retrying an ID with different source is rejected', async () => {
  const pool = { async query(sql) {
    if (sql.includes('INSERT')) throw Object.assign(Error(), { code: 'ER_DUP_ENTRY' });
    return [{ server_id: 'server-a', action: 'runScript', target_user_id: null,
      issued_by: 'admin', command_text: 'return 1', actor_user_id: '1234', status: 'QUEUED' }];
  } };
  const res = response();
  await loadRouters().createAdminRouter(pool, { actorFor: () => '1234' }).routes['POST /command'](
    request({ id: randomUUID(), serverId: 'server-a', action: 'runScript', commandText: 'return 2' }), res);
  assert.equal(res.code, 409);
});

test('password admin can queue a command without OAuth or a Roblox player', async () => {
  const access = createAdminAccess({ usernames: new Set(['admin']), oauthUsernameFor: () => undefined });
  const req = request({ id: randomUUID(), serverId: 'server-a', action: 'adonisCommand', commandText: ':givescrap all 10', actorUserId: '9999' });
  delete req.session.robloxAdmin;
  assert.equal(access.isAdmin(req.session), true);
  let stored;
  const pool = { async query(_sql, args) { stored = args; return { affectedRows: 1 }; } };
  const res = response();
  await loadRouters().createAdminRouter(pool, { actorFor: access.actorFor }).routes['POST /command'](req, res);
  assert.equal(res.code, 202);
  assert.equal(stored[7], null);
});

test('only allowlisted website accounts have password admin access', () => {
  const access = createAdminAccess({ usernames: new Set(['admin']), oauthUsernameFor: () => undefined,
    robloxUserIds: '{"admin":"3143445861"}' });
  assert.equal(access.isAdmin({}), false);
  assert.equal(access.isAdmin({ user: { username: 'ordinary' } }), false);
  assert.equal(access.actorFor({ session: { user: { username: 'ordinary' } } }), null);
  assert.equal(access.isAdmin({ user: { username: 'admin' } }), true);
  assert.equal(access.actorFor({ session: { user: { username: 'admin' } } }), '3143445861');
  assert.throws(() => createAdminAccess({ usernames: new Set(), mode: 'unknown' }));
  assert.throws(() => createAdminAccess({ usernames: new Set(), robloxUserIds: '{"admin":"bad-id"}' }));
});

test('optional Roblox-only mode still requires an unexpired mapped OAuth identity', () => {
  const access = createAdminAccess({ usernames: new Set(['admin']), mode: 'roblox', oauthUsernameFor: (id) => id === '1234' ? 'admin' : null });
  assert.equal(access.isAdmin({ user: { username: 'admin' } }), false);
  assert.equal(access.isAdmin({ user: { username: 'admin' }, robloxAdmin: { userId: '1234', expiresAt: Date.now() - 1 } }), false);
  assert.equal(access.isAdmin({ user: { username: 'admin' }, robloxAdmin: { userId: '1234', expiresAt: Date.now() + 60000 } }), true);
});
test('only protocol 4 polls can claim executable jobs; source and actor are delivered', async () => {
  for (const protocol of [2, 3, 4]) {
    const calls = [];
    const pool = { async query(sql, args) {
      calls.push({ sql, args });
      if (sql.includes('SELECT id,')) return [{ id: randomUUID(), commandText: 'return 42', actorUserId: '1234', expiresAt: '123' }];
      return { affectedRows: 1 };
    } };
    const router = loadRouters().createBridgeRouter(pool, { token: 'x'.repeat(32), placeIds: '123', requireHttps: false });
    const res = response();
    await router.routes['POST /poll']({ body: { protocol, serverId: 'server-a', placeId: '123', playerCount: 0, maxPlayers: 10, roster: [] } }, res);
    const claim = calls.find(({ sql }) => sql.includes("status = 'STARTED'"));
    assert.equal(claim.args.at(-1), protocol === 4);
    assert.match(claim.sql, /action NOT IN \('adonisCommand', 'runScript'\)/);
    assert.equal(res.body.command.commandText, 'return 42');
    assert.equal(res.body.command.actorUserId, '1234');
  }
});

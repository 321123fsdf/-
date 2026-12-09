function createAdminAccess({ usernames, mode = 'password', oauthUsernameFor, robloxUserIds = '{}' }) {
  if (!['password', 'roblox'].includes(mode)) throw new Error('ADMIN_AUTH_MODE must be password or roblox.');
  let configuredIds;
  try {
    configuredIds = JSON.parse(robloxUserIds);
    if (!configuredIds || Array.isArray(configuredIds) || typeof configuredIds !== 'object'
        || Object.entries(configuredIds).some(([name, id]) => !name || typeof id !== 'string'
          || !/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id)))) throw Error();
  } catch {
    throw new Error('ADMIN_ROBLOX_USER_IDS must map website usernames to numeric Roblox ID strings.');
  }
  function verifiedRoblox(session) {
    const identity = session.robloxAdmin;
    return Boolean(identity && identity.expiresAt > Date.now()
      && oauthUsernameFor(identity.userId) === session.user?.username);
  }
  function isAdmin(session) {
    return Boolean(session?.user && usernames.has(session.user.username)
      && (mode === 'password' || verifiedRoblox(session)));
  }
  function actorFor(req) {
    if (!isAdmin(req.session)) return null;
    if (verifiedRoblox(req.session)) return req.session.robloxAdmin.userId;
    return Object.hasOwn(configuredIds, req.session.user.username)
      ? configuredIds[req.session.user.username] : null;
  }
  return { isAdmin, actorFor, mode };
}

module.exports = { createAdminAccess };

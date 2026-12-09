const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { createGameBoardRouter } = require('./shared-board');

const liveSeconds = 60;
const advancedActions = new Set(['adonisCommand', 'runScript']);
const commandLifetime = 45;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const digest = (value) => createHash('sha256').update(value).digest();
const validServer = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const validId = (value) => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const validUserId = (value) => typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value)
  && Number.isSafeInteger(Number(value));
const resultStatuses = new Set(['COMPLETED', 'DISPATCHED', 'REJECTED', 'ERROR']);
const playerActions = new Set(['kickPlayer', 'respawnPlayer', 'healPlayer', 'freezePlayer', 'thawPlayer']);
const logLevels = new Set(['Output', 'Info', 'Warning', 'Error']);
const fail = (res, status, error) => res.status(status).json({ error });

function createAdminRouter(pool, { actorFor = () => null } = {}) {
  const router = Router();
  const commandLimit = rateLimit({
    windowMs: 60_000,
    limit: 12,
    keyGenerator: (req) => req.session.user.username,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many commands. Try again in a minute.' }
  });

  router.get('/servers', async (_req, res) => {
    const rows = await pool.query(
      `SELECT server_id AS serverId, CAST(place_id AS CHAR) AS placeId, player_count AS playerCount,
              max_players AS maxPlayers, CAST(last_seen AS CHAR) AS lastSeen
       FROM roblox_servers WHERE last_seen >= ? ORDER BY last_seen DESC, server_id LIMIT 100`,
      [nowSeconds() - liveSeconds]
    );
    res.json({ servers: rows });
  });

  router.get('/history', async (req, res) => {
    const { serverId } = req.query;
    if (!validServer(serverId)) return fail(res, 400, 'Invalid server.');
    const now = nowSeconds();
    const rows = await pool.query(
      `SELECT id, action, target_user_id AS targetUserId, issued_by AS issuedBy,
              CASE WHEN status = 'QUEUED' AND expires_at <= ? THEN 'EXPIRED'
                   WHEN status = 'STARTED' AND started_at <= ? THEN 'UNKNOWN'
                   ELSE status END AS status,
              result_message AS message, command_text AS commandText, CAST(created_at AS CHAR) AS createdAt
       FROM roblox_commands WHERE server_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`,
      [now, now - liveSeconds, serverId]
    );
    res.json({ commands: rows });
  });

  router.get('/players', async (req, res) => {
    const { serverId } = req.query;
    if (!validServer(serverId)) return fail(res, 400, 'Invalid server.');
    const [server] = await pool.query(
      'SELECT roster_json FROM roblox_servers WHERE server_id = ? AND last_seen >= ?',
      [serverId, nowSeconds() - liveSeconds]
    );
    res.json({
      players: server?.roster_json
        ? JSON.parse(server.roster_json).map(([userId, username]) => ({ userId, username }))
        : null
    });
  });

  router.get('/output', async (req, res) => {
    const { serverId } = req.query;
    if (!validServer(serverId)) return fail(res, 400, 'Invalid server.');
    const entries = await pool.query(
      `SELECT entry_id AS id, level, message, CAST(received_at AS CHAR) AS receivedAt
       FROM roblox_server_output WHERE server_id = ? AND received_at >= ?
       ORDER BY received_at DESC, sequence_no DESC LIMIT 120`,
      [serverId, nowSeconds() - 86400]
    );
    res.json({ entries: entries.reverse() });
  });

  router.post('/command', commandLimit, async (req, res) => {
    const { id, serverId, action, targetUserId = null, commandText = null } = req.body || {};
    const advanced = advancedActions.has(action);
    const actor = advanced ? actorFor(req) : null;
    const actorUserId = actor == null ? null : String(actor);
    const rejectCommand = (status, code, error) => res.status(status).json({
      error, code, consoleVersion: 'execution-4.1'
    });
    if (!validId(id)) return rejectCommand(400, 'INVALID_REQUEST_ID', 'Missing or invalid command request ID. Reload the console and retry.');
    if (!validServer(serverId)) return rejectCommand(400, 'INVALID_SERVER', 'Missing or invalid server ID. Select a live server again.');
    if (!advanced && action !== 'serverStatus' && !playerActions.has(action)) {
      return rejectCommand(400, 'UNSUPPORTED_ACTION', 'Unsupported console action. Refresh the page to load the current admin.js.');
    }
    if (advanced) {
      if (actorUserId !== null && !validUserId(actorUserId)) {
        return rejectCommand(500, 'INVALID_ADMIN_MAPPING', 'The configured administrator Roblox User ID is invalid.');
      }
      if (targetUserId !== null) {
        return rejectCommand(400, 'UNEXPECTED_TARGET', 'Full Adonis commands must put the target in commandText, not targetUserId. Refresh the console.');
      }
      if (typeof commandText !== 'string' || !commandText.trim()) {
        return rejectCommand(400, 'MISSING_COMMAND_TEXT', 'Command text was not received. Refresh the console to load the current admin.js.');
      }
      const limit = action === 'runScript' ? 12000 : 4000;
      if (Buffer.byteLength(commandText, 'utf8') > limit) {
        return rejectCommand(400, 'COMMAND_TOO_LARGE', `Command text exceeds ${limit} UTF-8 bytes.`);
      }
      if ((action === 'runScript' ? /\x00/ : /[\x00-\x1f\x7f]/).test(commandText)) {
        return rejectCommand(400, 'INVALID_COMMAND_CHARACTERS', 'Command text contains invalid control characters. Adonis commands must be on one line.');
      }
    } else if (commandText !== null || (action === 'serverStatus' ? targetUserId !== null : !validUserId(targetUserId))) {
      return rejectCommand(400, 'INVALID_SHORTCUT', 'Player shortcuts require a numeric User ID. For full Adonis syntax, refresh the current admin.js.');
    }
    const username = req.session.user.username;
    const now = nowSeconds();
    try {
      const result = await pool.query(
        `INSERT INTO roblox_commands (id, server_id, place_id, action, target_user_id, issued_by,
                                    status, created_at, expires_at, command_text, actor_user_id)
         SELECT ?, server_id, place_id, ?, ?, ?, 'QUEUED', ?, ?, ?, ?
         FROM roblox_servers WHERE server_id = ? AND last_seen >= ?`,
        [id, action, targetUserId, username, now, now + commandLifetime, commandText, actorUserId, serverId, now - liveSeconds]
      );
      if (result.affectedRows === 1) return res.status(202).json({ id, status: 'QUEUED' });
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
    }
    const [previous] = await pool.query(
      'SELECT server_id, action, target_user_id, issued_by, status, command_text, actor_user_id FROM roblox_commands WHERE id = ?', [id]
    );
    if (!previous) return fail(res, 409, 'The selected server is offline.');
    if (previous.server_id !== serverId || previous.action !== action
        || previous.target_user_id !== targetUserId || previous.issued_by !== username
        || previous.command_text !== commandText || previous.actor_user_id !== actorUserId) {
      return fail(res, 409, 'This request ID is already in use.');
    }
    res.json({ id, status: previous.status });
  });

  return router;
}

function createBridgeRouter(pool, { token, placeIds, requireHttps, redactions = [] }) {
  const router = Router();
  const expectedToken = typeof token === 'string' && token.length >= 32 ? digest(`Bearer ${token}`) : null;
  const allowedPlaces = new Set((placeIds || '').split(',').map((id) => id.trim()).filter(validUserId));

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (requireHttps && !req.secure) return fail(res, 403, 'HTTPS is required.');
    if (!expectedToken || allowedPlaces.size === 0) return fail(res, 503, 'Bridge is disabled.');
    if (!timingSafeEqual(digest(req.get('authorization') || ''), expectedToken)) {
      return fail(res, 401, 'Invalid bridge credential.');
    }
    next();
  });

  router.use('/posts', createGameBoardRouter(pool, allowedPlaces));

  const hiddenValues = [token, ...redactions].filter((value) => typeof value === 'string' && value.length > 0);
  function redact(message) {
    for (const value of hiddenValues) message = message.replaceAll(value, '[redacted]');
    return message.replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
      .replace(/\b(password|token|secret|api[_-]?key|authorization)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi, '$1=[redacted]')
      .replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]')
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
      .slice(0, 1500);
  }

  router.post('/logs', async (req, res) => {
    const { protocol, serverId, placeId, entries } = req.body || {};
    if (![2, 3, 4].includes(protocol) || !validServer(serverId) || !allowedPlaces.has(placeId)
        || !Array.isArray(entries) || entries.length < 1 || entries.length > 8
        || !entries.every((entry) => entry && validId(entry.id) && logLevels.has(entry.level)
          && Number.isSafeInteger(entry.sequence) && entry.sequence > 0
          && typeof entry.message === 'string' && Buffer.byteLength(entry.message, 'utf8') <= 6000)) {
      return fail(res, 400, 'Invalid server output.');
    }
    const now = nowSeconds();
    const [server] = await pool.query(
      'SELECT server_id FROM roblox_servers WHERE server_id = ? AND place_id = ? AND last_seen >= ?',
      [serverId, placeId, now - liveSeconds]
    );
    if (!server) return fail(res, 409, 'Server heartbeat has expired.');
    const placeholders = entries.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
    await pool.query(
      `INSERT INTO roblox_server_output (server_id, entry_id, level, message, sequence_no, received_at)
       VALUES ${placeholders} ON DUPLICATE KEY UPDATE entry_id = VALUES(entry_id)`,
      entries.flatMap((entry) => [serverId, entry.id, entry.level, redact(entry.message), entry.sequence, now])
    );
    res.json({ ok: true });
  });

  router.post('/poll', async (req, res) => {
    const { protocol, serverId, placeId, playerCount, maxPlayers, roster: suppliedRoster } = req.body || {};
    const roster = playerCount === 0 && suppliedRoster && !Array.isArray(suppliedRoster)
      && typeof suppliedRoster === 'object' && Object.keys(suppliedRoster).length === 0 ? [] : suppliedRoster;
    if (![2, 3, 4].includes(protocol) || !validServer(serverId) || typeof placeId !== 'string' || !allowedPlaces.has(placeId)
        || !Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 1000
        || !Number.isInteger(playerCount) || playerCount < 0 || playerCount > maxPlayers
        || (roster !== undefined && (!Array.isArray(roster) || roster.length !== playerCount
          || !roster.every((player) => Array.isArray(player) && player.length === 2 && validUserId(player[0])
            && typeof player[1] === 'string' && /^[^\x00-\x1f\x7f]{1,50}$/u.test(player[1]))))) {
      return fail(res, 400, 'Invalid server heartbeat.');
    }

    const now = nowSeconds();
    await pool.query(
      `INSERT INTO roblox_servers (server_id, place_id, player_count, max_players, last_seen, roster_json)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE place_id = VALUES(place_id), player_count = VALUES(player_count),
         max_players = VALUES(max_players), last_seen = VALUES(last_seen), roster_json = VALUES(roster_json)`,
      [serverId, placeId, playerCount, maxPlayers, now, roster ? JSON.stringify(roster) : null]
    );

    const receipt = randomUUID();
    const result = await pool.query(
      `UPDATE roblox_commands SET status = 'STARTED', receipt = ?, started_at = ?
       WHERE server_id = ? AND place_id = ? AND status = 'QUEUED' AND expires_at > ?
         AND ((action IN ('serverStatus', 'kickPlayer') OR (? = 1 AND action = 'respawnPlayer') OR ? = 1)
           AND (action NOT IN ('adonisCommand', 'runScript') OR ? = 1))
       ORDER BY created_at, id LIMIT 1`,
      [receipt, now, serverId, placeId, now, Boolean(roster), protocol >= 3, protocol === 4]
    );
    if (result.affectedRows !== 1) return res.json({ command: null });

    const [command] = await pool.query(
      `SELECT id, server_id AS serverId, CAST(place_id AS CHAR) AS placeId, action,
              target_user_id AS targetUserId, CAST(expires_at AS CHAR) AS expiresAt, receipt,
              command_text AS commandText, actor_user_id AS actorUserId
       FROM roblox_commands WHERE server_id = ? AND receipt = ?`,
      [serverId, receipt]
    );
    res.json({ command: { ...command, expiresAt: Number(command.expiresAt) } });
  });

  router.post('/result', async (req, res) => {
    const { protocol, serverId, id, receipt, status, message } = req.body || {};
    if (![2, 3, 4].includes(protocol) || !validServer(serverId) || !validId(id) || !validId(receipt)
        || !resultStatuses.has(status) || typeof message !== 'string' || message.length > 255
        || /[\x00-\x1f\x7f]/.test(message)) {
      return fail(res, 400, 'Invalid result.');
    }
    const result = await pool.query(
      `UPDATE roblox_commands SET status = ?, result_message = ?, finished_at = ?
       WHERE id = ? AND server_id = ? AND receipt = ? AND status = 'STARTED'`,
      [status, message, nowSeconds(), id, serverId, receipt]
    );
    if (result.affectedRows === 1) return res.json({ ok: true });

    const [previous] = await pool.query(
      'SELECT status, result_message FROM roblox_commands WHERE id = ? AND server_id = ? AND receipt = ?',
      [id, serverId, receipt]
    );
    if (previous?.status === status && previous.result_message === message) return res.json({ ok: true });
    return fail(res, 409, 'Invalid command receipt.');
  });

  return router;
}

module.exports = { createAdminRouter, createBridgeRouter };

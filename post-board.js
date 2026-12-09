const { Router } = require('express');
const { createHash } = require('node:crypto');
const maxPostId = 18446744073709551615n;
const numericId = (v) => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v) && BigInt(v) <= maxPostId;
const playerId = (v) => numericId(v) && Number.isSafeInteger(Number(v));
const uuid = (v) => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const categories = Object.freeze({
  announcement: { name: 'Announcement', color: '#ff6868', adminOnly: true },
  'off-topic': { name: 'Off Topic', color: '#ffffff' },
  help: { name: 'Question/Help', color: '#ffad55' },
  information: { name: 'Information', color: '#ba8cff' }
});
const validCategory = (v) => typeof v === 'string' && Object.hasOwn(categories, v);
const failure = (status, message) => Object.assign(new Error(message), { status });
const validText = (v, max, controls) => typeof v === 'string' && v.trim().length > 0
  && Array.from(v).length <= max && !controls.test(v);
const validComment = (v) => validText(v, 1000, /[\x00-\x09\x0b-\x1f\x7f]/);
const canPublishAnnouncement = (title, content) => validText(title, 80, /[\x00-\x1f\x7f]/)
  && validText(content, 2000, /[\x00-\x09\x0b-\x1f\x7f]/);
function postKey(value) {
  if (typeof value !== 'string') return null;
  const source = value[0] === 'r' ? 'roblox' : 'website';
  const id = /^[rw]/.test(value) ? value.slice(1) : value;
  return numericId(id) ? { source, id } : null;
}
function publicPost(row) {
  return { post_id: row.source === 'roblox' ? `r${row.post_id}` : String(row.post_id),
    username: row.username, title: row.title, content: row.content, created_at: row.created_at,
    updated_at: row.updated_at, source: row.source, category: row.category,
    show_in_roblox: Number(row.show_in_roblox) === 1 };
}
function gamePost(row) {
  return { id: `${Number(row.game_order) === 1 ? 'r' : 'w'}${row.post_id}`,
    authorUserId: Number(row.author_id || 0), authorName: Number(row.game_order) === 1 ? row.username : 'Staff',
    title: row.title, content: row.content, category: row.category,
    createdAt: new Date(row.created_at).toISOString(), updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null };
}
function parseCursor(cursor) {
  const p = typeof cursor === 'string' && /^(\d{1,15}):([01]):([1-9]\d{0,19})$/.exec(cursor);
  return p && numericId(p[3]) && Number(p[1]) <= 253402300799999
    ? { time: Number(p[1]), source: Number(p[2]), id: p[3] } : null;
}
async function listPosts(pool, limit, gameOnly = false, before = null, category = null) {
  const args = [];
  function where(source, date, initial) {
    let sql = initial;
    if (category) { sql += ' AND category = ?'; args.push(category); }
    if (before) {
      sql += ` AND (${date} < FROM_UNIXTIME(? / 1000) OR (${date} = FROM_UNIXTIME(? / 1000)
        AND (${source} < ? OR (${source} = ? AND post_id < ?))))`;
      args.push(before.time, before.time, before.source, before.source, before.id);
    }
    args.push(limit);
    return sql;
  }
  const date = gameOnly ? 'roblox_published_at' : 'created_at';
  const web = where(0, date, gameOnly ? 'show_in_roblox = 1 AND roblox_published_at IS NOT NULL' : '1=1');
  const game = where(1, 'created_at', '1=1');
  args.push(limit);
  return pool.query(`SELECT feed.*, IF(game_order=1,'roblox','website') AS source,
    CAST(UNIX_TIMESTAMP(created_at)*1000 AS UNSIGNED) AS created_millis FROM (
    (SELECT post_id,username,title,content,${date} AS created_at,show_in_roblox,
      0 AS game_order,NULL AS author_id,category,updated_at FROM posts WHERE ${web}
      ORDER BY ${date} DESC,post_id DESC LIMIT ?)
    UNION ALL
    (SELECT post_id,author_name AS username,title,content,created_at,1 AS show_in_roblox,
      1 AS game_order,author_id,category,updated_at FROM roblox_posts WHERE ${game}
      ORDER BY created_at DESC,post_id DESC LIMIT ?)
    ) AS feed ORDER BY created_at DESC,game_order DESC,post_id DESC LIMIT ?`, args);
}
async function findPost(db, key, gameOnly = false) {
  const table = key.source === 'roblox' ? 'roblox_posts' : 'posts';
  const [row] = await db.query(`SELECT * FROM ${table} WHERE post_id = ?${gameOnly && key.source === 'website' ? ' AND show_in_roblox = 1' : ''} FOR UPDATE`, [key.id]);
  if (!row) throw failure(404, 'Post not found.');
  return row;
}
async function gameWrite(pool, body, kind, values, write) {
  if (!playerId(body.authorUserId) || !uuid(body.requestId)) throw failure(400, 'Invalid author or publication request.');
  const db = await pool.getConnection();
  const signature = createHash('sha256').update(JSON.stringify([kind, ...values])).digest('hex');
  const actor = `r:${body.authorUserId}`;
  try {
    await db.beginTransaction();
    await db.query('INSERT IGNORE INTO roblox_post_cooldowns (author_id) VALUES (?)', [body.authorUserId]);
    const [gate] = await db.query('SELECT next_post_at FROM roblox_post_cooldowns WHERE author_id = ? FOR UPDATE', [body.authorUserId]);
    const [prior] = await db.query('SELECT actor_key,signature,result_json FROM board_write_requests WHERE request_id = ?', [body.requestId]);
    if (prior) {
      if (prior.actor_key !== actor || prior.signature !== signature) throw failure(409, 'Request ID already used.');
      await db.commit(); return JSON.parse(prior.result_json);
    }
    const now = Math.floor(Date.now() / 1000);
    if (Number(gate.next_post_at) > now) throw failure(429, 'Wait one minute between posts, edits or comments.');
    const result = await write(db);
    await db.query('UPDATE roblox_post_cooldowns SET next_post_at = ? WHERE author_id = ?', [now + 60, body.authorUserId]);
    await db.query('INSERT INTO board_write_requests (request_id,actor_key,signature,result_json) VALUES (?,?,?,?)',
      [body.requestId, actor, signature, JSON.stringify(result)]);
    await db.commit(); return result;
  } catch (error) { await db.rollback(); throw error; } finally { db.release(); }
}
function publicComment(row) {
  return { id: String(row.comment_id), authorName: row.author_name, authorSource: row.author_source,
    authorUserId: Number(row.author_id || 0), content: row.content, createdAt: row.created_at,
    moderation: row.moderation, robloxFiltered: Number(row.roblox_filtered) === 1 };
}
async function listComments(db, key, { game = false, admin = false, username = '', before = null } = {}) {
  let visibility = "moderation = 'approved'";
  const args = [key.source, key.id];
  if (game) visibility += ' AND roblox_filtered = 1';
  else if (admin) visibility = "moderation != 'rejected'";
  else { visibility = `(${visibility} OR (author_source='website' AND author_name=? AND moderation='pending'))`; args.push(username); }
  if (before) args.push(before);
  const rows = await db.query(`SELECT * FROM board_comments WHERE post_source=? AND post_id=? AND (${visibility})
    ${before ? 'AND comment_id < ?' : ''} ORDER BY comment_id DESC LIMIT 31`, args);
  return { comments: rows.slice(0, 30).reverse().map(publicComment),
    nextCursor: rows.length > 30 ? String(rows[29].comment_id) : null };
}
function createGameBoardRouter(pool, allowedPlaces) {
  const router = Router();
  router.use((req, res, next) => allowedPlaces.has(req.body?.placeId) ? next()
    : res.status(403).json({ok:false,message:'This place is not enabled.'}));
  function route(path, fn) {
    router.post(path, async (req, res, next) => {
      try { res.json({ok:true,...await fn(req.body)}); }
      catch (error) { if (!error.status) return next(error); res.status(error.status).json({ok:false,message:error.message}); }
    });
  }
  route('/list', async (body) => {
    const before = body.cursor == null ? null : parseCursor(body.cursor);
    if (body.cursor != null && !before || body.category != null && !validCategory(body.category)) throw failure(400,'Invalid page or category.');
    const rows = await listPosts(pool,16,true,before,body.category);
    const page = rows.slice(0,15), last = page.at(-1);
    return {rows:page.map(gamePost),nextCursor:rows.length>15 ? `${last.created_millis}:${last.game_order}:${last.post_id}` : null};
  });
  for (const edit of [false, true]) route(edit ? '/update' : '/create', async (body) => {
    const {title,content,authorName,category='off-topic',postId} = body;
    if (!canPublishAnnouncement(title,content) || !validText(authorName,50,/[\x00-\x1f\x7f]/) || !validCategory(category)) throw failure(400,'Invalid filtered post.');
    if (category === 'announcement' && body.isAdmin !== true) throw failure(403,'Only administrators can post announcements.');
    const key = edit && postKey(postId);
    if (edit && (!key || key.source !== 'roblox')) throw failure(400,'Invalid post.');
    return gameWrite(pool, body, edit?'edit':'create', [postId || null,title,content,category,authorName], async (db) => {
      let id;
      if (edit) {
        const post = await findPost(db,key);
        if (String(post.author_id) !== body.authorUserId) throw failure(403,'You can only edit your own posts.');
        if (post.category === 'announcement' && body.isAdmin !== true) throw failure(403,'Only administrators can edit announcements.');
        await db.query('UPDATE roblox_posts SET title=?,content=?,category=?,updated_at=CURRENT_TIMESTAMP(3) WHERE post_id=? AND author_id=?',
          [title,content,category,key.id,body.authorUserId]); id=key.id;
      } else {
        const result = await db.query('INSERT INTO roblox_posts (request_id,author_id,author_name,title,content,category) VALUES (?,?,?,?,?,?)',
          [body.requestId,body.authorUserId,authorName,title,content,category]); id=String(result.insertId);
      }
      const [row] = await db.query('SELECT *,author_name AS username,1 AS game_order FROM roblox_posts WHERE post_id=?',[id]);
      return {post:gamePost(row)};
    });
  });
  route('/comments', async (body) => {
    const key=postKey(body.postId);
    if (!key || body.cursor != null && !numericId(body.cursor)) throw failure(400,'Invalid post or page.');
    await findPost(pool,key,true); return listComments(pool,key,{game:true,before:body.cursor});
  });
  route('/comment', async (body) => {
    const key=postKey(body.postId);
    if (!key || !validComment(body.content) || !validText(body.authorName,50,/[\x00-\x1f\x7f]/)) throw failure(400,'Invalid filtered comment.');
    return gameWrite(pool,body,'comment',[body.postId,body.content,body.authorName],async (db) => {
      await findPost(db,key,true);
      await db.query(`INSERT INTO board_comments (post_source,post_id,author_source,author_id,author_name,content,moderation,roblox_filtered)
        VALUES (?,?,'roblox',?,?,?,'approved',1)`,[key.source,key.id,body.authorUserId,body.authorName,body.content]);
      return {saved:true};
    });
  });
  route('/delete', async (body) => {
    const key=postKey(body.postId);
    if (!key || key.source!=='roblox' || !playerId(body.authorUserId)) throw failure(400,'Invalid post.');
    const db=await pool.getConnection();
    try {
      await db.beginTransaction(); const post=await findPost(db,key);
      if (String(post.author_id)!==body.authorUserId) throw failure(403,'You can only delete your own posts.');
      await db.query('DELETE FROM board_comments WHERE post_source=? AND post_id=?',[key.source,key.id]);
      await db.query('DELETE FROM roblox_posts WHERE post_id=?',[key.id]);
      await db.commit(); return {};
    } catch(error) { await db.rollback(); throw error; } finally { db.release(); }
  });
  return router;
}
module.exports = { categories, validCategory, validComment, canPublishAnnouncement, createGameBoardRouter,
  listPosts, numericId, publicPost, postKey, listComments, publicComment, findPost, failure };

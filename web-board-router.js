const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { createHash } = require('node:crypto');
const { categories, validCategory, validComment, canPublishAnnouncement, listPosts,
  numericId, publicPost, postKey, listComments, findPost, failure } = require('./post-board');

function createWebBoardRouter(pool, { requireLogin, isAdmin }) {
  const router = Router();
  const writes = rateLimit({ windowMs:60000,limit:12,keyGenerator:req=>req.session.user.username,
    standardHeaders:'draft-8',legacyHeaders:false,message:{error:'요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'} });
  const wrap = (fn) => async (req,res,next) => { try { await fn(req,res); } catch(error) { next(error); } };
  function parse(value) { const key=postKey(value); if (!key) throw failure(400,'올바르지 않은 게시물입니다.'); return key; }
  function validate(req) {
    const title=typeof req.body?.title==='string' ? req.body.title.trim() : '';
    const content=typeof req.body?.content==='string' ? req.body.content.trim() : '';
    const category=req.body?.category ?? (req.body?.showInRoblox===true?'announcement':'off-topic');
    if (!title || Array.from(title).length>200 || !content || Buffer.byteLength(content,'utf8')>50000
      || /[\x00-\x1f\x7f]/.test(title) || /[\x00-\x08\x0b-\x1f\x7f]/.test(content) || !validCategory(category)) throw failure(400,'제목, 내용 또는 분류를 확인해 주세요.');
    if (category==='announcement' && !isAdmin(req.session)) throw failure(403,'공지사항은 관리자만 작성할 수 있습니다.');
    if (category==='announcement' && !canPublishAnnouncement(title,content)) throw failure(400,'공지사항 제목은 80자, 본문은 2,000자까지 작성할 수 있습니다.');
    return {title,content,category,show:category==='announcement'};
  }
  router.get('/posts',wrap(async(req,res)=>{
    const limit=Number(req.query.limit || 50), category=req.query.category || null;
    if (!Number.isInteger(limit) || limit<1 || limit>50 || category && !validCategory(category)) throw failure(400,'조회 개수 또는 분류가 올바르지 않습니다.');
    res.json({posts:(await listPosts(pool,limit,false,null,category)).map(publicPost),categories});
  }));
  router.post('/posts',requireLogin,writes,wrap(async(req,res)=>{
    const p=validate(req);
    const result=await pool.query(`INSERT INTO posts (username,title,content,category,show_in_roblox,roblox_published_at)
      VALUES (?,?,?,?,?,IF(?=1,CURRENT_TIMESTAMP(3),NULL))`,[req.session.user.username,p.title,p.content,p.category,p.show,p.show]);
    res.status(201).json({id:String(result.insertId)});
  }));
  router.patch('/posts/:postId',requireLogin,writes,wrap(async(req,res)=>{
    const key=parse(req.params.postId), p=validate(req), admin=isAdmin(req.session);
    if (key.source!=='website') throw failure(403,'게임에서 작성한 게시물은 게임에서 수정해 주세요.');
    const db=await pool.getConnection();
    try {
      await db.beginTransaction(); const post=await findPost(db,key);
      if (!admin && (post.username!==req.session.user.username || post.category==='announcement')) throw failure(403,'본인이 작성한 일반 게시물만 수정할 수 있습니다.');
      await db.query(`UPDATE posts SET title=?,content=?,category=?,updated_at=CURRENT_TIMESTAMP(3),
        roblox_published_at=IF(?=1,COALESCE(roblox_published_at,CURRENT_TIMESTAMP(3)),NULL),show_in_roblox=? WHERE post_id=?`,
        [p.title,p.content,p.category,p.show,p.show,key.id]);
      await db.commit(); res.json({ok:true});
    } catch(error) { await db.rollback(); throw error; } finally { db.release(); }
  }));
  router.delete('/posts/:postId',requireLogin,writes,wrap(async(req,res)=>{
    const key=parse(req.params.postId), db=await pool.getConnection();
    try {
      await db.beginTransaction(); const post=await findPost(db,key);
      if (!isAdmin(req.session) && (key.source!=='website' || post.username!==req.session.user.username || post.category==='announcement')) throw failure(403,'본인이 작성한 일반 게시물만 삭제할 수 있습니다.');
      await db.query('DELETE FROM board_comments WHERE post_source=? AND post_id=?',[key.source,key.id]);
      await db.query(`DELETE FROM ${key.source==='website'?'posts':'roblox_posts'} WHERE post_id=?`,[key.id]);
      await db.commit(); res.status(204).end();
    } catch(error) { await db.rollback(); throw error; } finally { db.release(); }
  }));
  router.get('/posts/:postId/comments',wrap(async(req,res)=>{
    const key=parse(req.params.postId);
    if (req.query.cursor!=null && !numericId(req.query.cursor)) throw failure(400,'페이지 정보가 올바르지 않습니다.');
    await findPost(pool,key);
    res.json(await listComments(pool,key,{admin:isAdmin(req.session),username:req.session.user?.username,before:req.query.cursor}));
  }));
  router.post('/posts/:postId/comments',requireLogin,writes,wrap(async(req,res)=>{
    const key=parse(req.params.postId), content=typeof req.body?.content==='string'?req.body.content.trim():'';
    const requestId=req.body?.requestId, username=req.session.user.username;
    if (!validComment(content) || typeof requestId!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId)) throw failure(400,'댓글은 1~1,000자로 작성해 주세요. 요청 정보가 올바르지 않으면 새로고침 후 다시 시도해 주세요.');
    const signature=createHash('sha256').update(JSON.stringify([key,content])).digest('hex');
    const db=await pool.getConnection();
    try {
      await db.beginTransaction();
      await db.query('INSERT IGNORE INTO board_web_cooldowns (username) VALUES (?)',[username]);
      const [gate]=await db.query('SELECT next_post_at FROM board_web_cooldowns WHERE username=? FOR UPDATE',[username]);
      const [prior]=await db.query('SELECT actor_key,signature,result_json FROM board_write_requests WHERE request_id=?',[requestId]);
      if (prior) {
        if (prior.actor_key!==`w:${username}` || prior.signature!==signature) throw failure(409,'이미 사용된 요청입니다. 새로고침 후 다시 시도해 주세요.');
        await db.commit(); return res.json(JSON.parse(prior.result_json));
      }
      const now=Math.floor(Date.now()/1000);
      if (Number(gate.next_post_at)>now) throw failure(429,'댓글은 1분에 한 번 작성할 수 있습니다.');
      await findPost(db,key);
      const result=await db.query(`INSERT INTO board_comments (post_source,post_id,author_source,author_name,content)
        VALUES (?,?,'website',?,?)`,[key.source,key.id,username,content]);
      const response={id:String(result.insertId),pending:true,message:'댓글이 등록되었습니다. 관리자 승인 후 웹사이트에만 표시됩니다.'};
      await db.query('UPDATE board_web_cooldowns SET next_post_at=? WHERE username=?',[now+60,username]);
      await db.query('INSERT INTO board_write_requests (request_id,actor_key,signature,result_json) VALUES (?,?,?,?)',
        [requestId,`w:${username}`,signature,JSON.stringify(response)]);
      await db.commit(); res.status(201).json(response);
    } catch(error) { await db.rollback(); throw error; } finally { db.release(); }
  }));
  router.patch('/posts/:postId/comments/:commentId',requireLogin,writes,wrap(async(req,res)=>{
    if (!isAdmin(req.session)) throw failure(403,'댓글은 관리자만 승인하거나 삭제할 수 있습니다.');
    const key=parse(req.params.postId), id=req.params.commentId, state=req.body?.moderation;
    if (!numericId(id) || !['approved','rejected'].includes(state)) throw failure(400,'댓글 관리 요청이 올바르지 않습니다.');
    const result=await pool.query(`UPDATE board_comments SET moderation=?,reviewed_by=?
      WHERE comment_id=? AND post_source=? AND post_id=?`,[state,req.session.user.username,id,key.source,key.id]);
    if (Number(result.affectedRows)!==1) throw failure(404,'댓글을 찾을 수 없습니다.');
    res.json({ok:true});
  }));
  return router;
}
module.exports={createWebBoardRouter};

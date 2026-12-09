const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');
function load(name) {
  const sandbox={module:{exports:{}},Buffer,Date,console};
  sandbox.require=(n)=>{
    if(n==='express') return {Router:()=>{
      const routes={};
      const router={routes,use(){}};
      for(const method of ['get','post','patch','delete']) router[method]=(p,...handlers)=>{routes[`${method} ${p}`]=handlers.at(-1);};
      return router;
    }};
    if(n==='express-rate-limit') return {rateLimit:()=>()=>{}};
    if(n==='./post-board') return load('post-board.js');
    return require(n);
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..',name),'utf8'),sandbox);
  return sandbox.module.exports;
}
const board=load('post-board.js');
const web=load('web-board-router.js');
const response=()=>({code:200,status(v){this.code=v;return this;},json(v){this.body=v;return this;},end(){return this;}});
const req=(body={},params={})=>({body,params,query:{},session:{user:{username:'alice'}}});
const options={requireLogin(){},isAdmin:(s)=>s.user?.username==='admin'};
const gameRouter=(pool)=>board.createGameBoardRouter(pool,new Set(['123']));
const badDB={query(){throw Error('Unexpected DB access');},getConnection(){throw Error('Unexpected DB access');}};
function dbForPost(post) {
  const calls=[];
  const db={calls,async beginTransaction(){calls.push('begin');},async commit(){calls.push('commit');},async rollback(){calls.push('rollback');},release(){calls.push('release');},async query(sql,args){
    calls.push({sql,args});
    if(sql.includes('next_post_at')&&sql.startsWith('SELECT'))return [{next_post_at:0}];
    if(sql.includes('SELECT actor_key'))return [];
    if(sql.startsWith('SELECT * FROM posts')||sql.startsWith('SELECT * FROM roblox_posts'))return post?[post]:[];
    if(sql.startsWith('SELECT *,author_name'))return [{...post,post_id:'1',username:'Player',game_order:1,created_at:new Date(),category:'help'}];
    return {affectedRows:1,insertId:1n};
  }};
  return {db,pool:{getConnection:async()=>db,query:db.query.bind(db)}};
}
test('categories, IDs, Unicode limits, control characters',()=>{
  assert.equal(Object.keys(board.categories).length,4);
  assert.equal(board.categories.announcement.adminOnly,true);
  assert.equal(board.validCategory('__proto__'),false);
  assert.equal(board.validCategory('help'),true);
  assert.equal(board.numericId('18446744073709551616'),false);
  assert.equal(board.postKey('r0'),null);
  assert.equal(board.postKey('w123').source,'website');
  assert.equal(board.validComment('hello\nworld'),true);
  assert.equal(board.validComment('😀'.repeat(1000)),true);
  assert.equal(board.validComment('a'.repeat(1001)),false);
  assert.equal(board.validComment('<script>alert(1)</script>'),true);
  assert.equal(board.validComment('bad\x00text'),false);
});
test('category feed filters both sources using parameters, including announcement-only polling',async()=>{
  let call;
  await board.listPosts({query:async(sql,args)=>{call={sql,args};return [];}},16,true,null,'announcement');
  assert.equal(call.args.filter(v=>v==='announcement').length,2);
  assert.equal(call.sql.includes('show_in_roblox = 1'),true);
  assert.equal(call.sql.includes("category = 'announcement'"),false);
});
test('game create/update reject non-admin announcements before database access',async()=>{
  for(const route of ['/create','/update']){
    const res=response();
    await gameRouter(badDB).routes['post '+route](req({title:'title',content:'safe',authorName:'Player',category:'announcement'}),res,e=>{throw e;});
    assert.equal(res.code,403);
  }
});
test('game edit cannot change another author, even if issuer is an admin',async()=>{
  const {db,pool}=dbForPost({author_id:'999',category:'help'}),res=response();
  await gameRouter(pool).routes['post /update'](req({title:'t',content:'c',authorName:'Player',category:'help',postId:'r1',authorUserId:'123',requestId:randomUUID(),isAdmin:true}),res,e=>{throw e;});
  assert.equal(res.code,403);
  assert.equal(db.calls.includes('rollback'),true);
  assert.equal(db.calls.some(c=>c.sql?.startsWith('UPDATE roblox_posts')),false);
});
test('game comments are stored approved only on the filtered bridge path',async()=>{
  const {db,pool}=dbForPost({author_id:'123'}),res=response();
  await gameRouter(pool).routes['post /comment'](req({content:'safe',authorName:'Player',postId:'r1',authorUserId:'123',requestId:randomUUID()}),res,e=>{throw e;});
  assert.equal(res.body.ok,true);
  const insert=db.calls.find(c=>c.sql?.includes('INSERT INTO board_comments'));
  assert.match(insert.sql,/'approved',1/);
  assert.equal(db.calls.includes('commit'),true);
});
test('game comment listing cannot leak pending or unfiltered website comments',async()=>{
  let call;
  await board.listComments({query:async(sql,args)=>{call={sql,args};return [];}},{source:'roblox',id:'1'},{game:true});
  assert.match(call.sql,/moderation = 'approved' AND roblox_filtered = 1/);
  assert.equal(call.args.length,2);
});
test('a retried game write returns its receipt without publishing twice',async()=>{
  const {db,pool}=dbForPost({author_id:'123'}), original=db.query.bind(db);
  let storedReceipt;
  db.query=async(sql,args)=>{
    if(sql.includes('SELECT actor_key'))return storedReceipt?[storedReceipt]:[];
    if(sql.includes('INSERT INTO board_write_requests'))storedReceipt={actor_key:args[1],signature:args[2],result_json:args[3]};
    return original(sql,args);
  };
  const body={content:'safe',authorName:'Player',postId:'r1',authorUserId:'123',requestId:randomUUID()};
  const router=gameRouter(pool);
  for(let i=0;i<2;i++){
    const res=response();await router.routes['post /comment'](req(body),res,e=>{throw e;});
    assert.equal(res.body.ok,true);
  }
  assert.equal(db.calls.filter(c=>c.sql?.includes('INSERT INTO board_comments')).length,1);
  const res=response();
  await router.routes['post /comment'](req({...body,content:'changed'}),res,e=>{throw e;});
  assert.equal(res.code,409);
});
test('durable author cooldown stops posts after a comment across servers',async()=>{
  const {db,pool}=dbForPost({author_id:'123'}), original=db.query.bind(db);
  db.query=async(sql,args)=>sql.startsWith('SELECT next_post_at')?[{next_post_at:Math.floor(Date.now()/1000)+60}]:original(sql,args);
  const res=response();
  await gameRouter(pool).routes['post /create'](req({content:'safe',title:'t',category:'help',authorName:'Player',authorUserId:'123',requestId:randomUUID()}),res,e=>{throw e;});
  assert.equal(res.code,429);
  assert.equal(db.calls.some(c=>c.sql?.startsWith('INSERT INTO roblox_posts')),false);
});
test('website create enforces Announcement admin-only on server',async()=>{
  const res=response();let error;
  await web.createWebBoardRouter(badDB,options).routes['post /posts'](req({title:'t',content:'c',category:'announcement'}),res,e=>{error=e;});
  assert.equal(error.status,403);
});
test('website edit/delete enforce author ownership, not just logged-in status',async()=>{
  for(const method of ['patch','delete']){
    const {db,pool}=dbForPost({username:'bob',category:'off-topic'});let error;
    await web.createWebBoardRouter(pool,options).routes[method+' /posts/:postId'](req({title:'t',content:'c',category:'help'},{postId:'1'}),response(),e=>{error=e;});
    assert.equal(error.status,403);
    assert.equal(db.calls.includes('rollback'),true);
    assert.equal(db.calls.some(c=>c.sql?.startsWith('UPDATE posts')||c.sql?.startsWith('DELETE')),false);
  }
});
test('website comments wait for moderation, with no false Roblox-filtered flag',async()=>{
  const {db,pool}=dbForPost({username:'bob'}),res=response();
  await web.createWebBoardRouter(pool,options).routes['post /posts/:postId/comments'](req({content:'hello',requestId:randomUUID()},{postId:'r1'}),res,e=>{throw e;});
  assert.equal(res.body.pending,true);
  const insert=db.calls.find(c=>c.sql?.includes('INSERT INTO board_comments'));
  assert.equal(insert.sql.includes('roblox_filtered'),false);
  assert.equal(insert.sql.includes("'approved'"),false);
});
test('ordinary website users cannot approve their own comment',async()=>{
  let error;
  await web.createWebBoardRouter(badDB,options).routes['patch /posts/:postId/comments/:commentId'](req({moderation:'approved'},{postId:'1',commentId:'1'}),response(),e=>{error=e;});
  assert.equal(error.status,403);
});
test('board scripts parse and comments use textContent, never innerHTML',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../board.html'),'utf8');
  let scripts='';
  for(const match of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)){
    const source=match[1].match(/\bsrc="([^"]+)"/);
    const code=source?fs.readFileSync(path.join(__dirname,'..',source[1].split('?')[0]),'utf8'):match[2];
    new vm.Script(code);
    scripts+=code;
  }
  assert.match(scripts,/body\.textContent = comment\.content/);
  assert.doesNotMatch(scripts,/body\.innerHTML\s*=/);
  assert.equal(html.includes('post-show-in-roblox'),false);
});

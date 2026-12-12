import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, withTx, closePool } from '../src/db.js';
import { candidateSql } from '../src/candidates.js';
after(closePool);

test('goals apply per request and private queues never write feed or decision logs', async () => {
  const reg = await request(app).post('/api/auth/register').send({
    username:'Goals Test',email:randomUUID()+'@example.com',password:'goals-test-1234'
  }).expect(201);
  const u = reg.body.user.user_id;
  const auth = { Authorization:'Bearer '+reg.body.token };
  const post = (path,body) => request(app).post('/api/'+path).set(auth).send(body);
  const feed = params => request(app).get('/api/feed').set(auth).query({limit:2,...params});
  try {
    await post('checkins',{mood:'happy',goal:'invalid'}).expect(400);
    await post('next',{goal:'invalid'}).expect(400);
    await feed({goal:'invalid'}).expect(400);
    for (const goal of ['match','settle','lift','focus']) {
      const result = await post('checkins',{mood:'calm',energy:3,goal}).expect(201);
      assert.equal(result.body.goal,goal);
      const reasons = await query('SELECT reason_text FROM suggestion_reasons JOIN suggestions USING(suggestion_id) WHERE batch_id=@b',{b:result.body.batch_id});
      assert.ok(reasons.some(r=>r.reason_text==='Listening goal: '+goal));
      const next = await post('next',{goal}).expect(200);
      assert.equal(next.body.goal,goal);
      assert.equal(next.body.decision_id,null);
    }
    const first = (await feed({goal:'settle'}).expect(200)).body;
    assert.ok(first.next_cursor);
    const more = (await feed({goal:'settle',cursor:first.next_cursor}).expect(200)).body;
    assert.equal(more.session_id,first.session_id);
    const changed = (await feed({goal:'lift',cursor:first.next_cursor}).expect(200)).body;
    assert.notEqual(changed.session_id,first.session_id);
    assert.equal(changed.goal,'lift');
    const cleared = (await feed({cursor:changed.next_cursor}).expect(200)).body;
    assert.equal(cleared.goal,null);
    assert.notEqual(cleared.session_id,changed.session_id);
    for (const table of ['feed_sessions','next_decisions','user_intent_log','user_explore_rate']) {
      assert.deepEqual(await query('SELECT 1 FROM '+table+' WHERE user_id=@u',{u}),[],table);
    }
    await request(app).put('/api/me/habits').set(auth).send({enabled:true}).expect(200);
    await feed({}).expect(200);
    assert.equal((await query('SELECT 1 FROM feed_sessions WHERE user_id=@u',{u})).length,1);
    await request(app).put('/api/privacy/settings').set(auth).send({history_paused:true}).expect(200);
    await feed({}).expect(200);
    assert.equal((await query('SELECT 1 FROM feed_sessions WHERE user_id=@u',{u})).length,1);
  } finally { await query('DELETE FROM users WHERE user_id=@u',{u}); }
});

test('bounded candidate union finds a niche artist and never relaxes hard filters',async()=>{
  const u=randomUUID(), artist=randomUUID(), song=randomUUID();
  const rollback=new Error('fixture rollback');
  await assert.rejects(withTx(async tx=>{
    const run=(sql,extra={})=>query(sql,{u,artist,song,...extra},tx);
    await run("INSERT INTO users(user_id,role_id,username,email,password_hash) VALUES(@u,'rol_2',@u,@u,'fixture')");
    await run('INSERT INTO artists(artist_id,name) VALUES(@artist,@artist)');
    await run("INSERT INTO songs(song_id,artist_id,title,duration_sec,popularity,source,external_id) VALUES(@song,@artist,@song,180,0,'youtube','video-fixture')");
    await run("INSERT INTO songs(song_id,artist_id,title,duration_sec,popularity) SELECT @u||i,'dev_ar_1','mainstream',180,99 FROM generate_series(1,205) i");
    await run('INSERT INTO user_artist_affinity(user_id,artist_id,score) VALUES(@u,@artist,5)');
    const select=async(extra={})=>(await run(candidateSql,{ct:'music',excluded:[],states:[],target:0.5,mood:'calm',libOnly:false,...extra})).map(r=>r.song_id);
    const ids=await select();
    assert.ok(ids.includes(song));
    assert.ok(ids.length<=290);
    assert.equal(new Set(ids).size,ids.length);
    assert.ok(!(await select({excluded:[song]})).includes(song));
    assert.deepEqual(await select({libOnly:true}),[]);
    await run("INSERT INTO ratings(rating_id,user_id,song_id,stars,rated_at) VALUES(@u,@u,@song,5,now()-interval '1 hour')");
    assert.deepEqual(await select({libOnly:true}),[song]);
    await run("INSERT INTO ratings(rating_id,user_id,song_id,stars) VALUES(@artist,@u,@song,1)");
    assert.ok(!(await select()).includes(song));
    await run('DELETE FROM ratings WHERE user_id=@u');
    await run('UPDATE songs SET external_id=NULL WHERE song_id=@song');
    assert.ok(!(await select()).includes(song));
    throw rollback;
  }),e=>e===rollback);
});

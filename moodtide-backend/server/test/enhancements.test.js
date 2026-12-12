import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';
import { setTestAIProvider } from '../src/ai-provider.js';

after(closePool);
test('consent, urgent bypass, safe provider fallback, goal queue and retry attribution',async()=>{
  const registration = await request(app).post('/api/auth/register').send({username:'Test Listener',email:randomUUID()+'@example.com',password:'fixture-pass-1234'}).expect(201);
  const u = registration.body.user.user_id;
  const post = (path,body) => request(app).post('/api/'+path).set('Authorization','Bearer '+registration.body.token).send(body);
  let calls=0;
  setTestAIProvider(async()=>{ calls++; return {activity:'UNSAFE',url:'untrusted'}; });
  try {
    process.env.SUPPORT_CHAT='true';
    process.env.SUPPORT_EXTERNAL='true';
    await post('support/chat',{message:'a quiet break'}).expect(403);
    await post('wellbeing/consent',{age_18_confirmed:true,external_processing:true,use_for_calmer_music:true}).expect(201);
    for (const [safety,route] of [['unsafe','URGENT_SUPPORT'],['unsure','CLARIFY_SAFETY']]) {
      const result=await post('support/chat',{message:'hello',safety}).expect(200);
      assert.equal(result.body.route,route);
    }
    assert.equal(calls,0);
    for (const [preference,route] of [['self','SELF_CARE'],['friend','TALK_TO_FRIEND'],['professional','PROFESSIONAL_SUPPORT']]) {
      assert.equal((await post('wellbeing/assess',{safety:'safe',preference}).expect(200)).body.route,route);
    }
    const fallback=await post('support/chat',{message:'a quiet break'}).expect(200);
    assert.equal(fallback.body.activity_id,'PAUSE');
    assert.equal(calls,1);
    await query('INSERT INTO user_profile(user_id,habit_learning_enabled) VALUES(@u,true) ON CONFLICT(user_id) DO UPDATE SET habit_learning_enabled=true',{u});
    process.env.REPLAY_SNAPSHOTS='true';
    const next=await post('next',{goal:'settle',support_handoff:true,current_song_id:'dev_s_01',exclude_song_ids:['dev_s_02']}).expect(200);
    assert.equal(next.body.goal,'settle');
    const [logged] = await query('SELECT replay_candidates FROM next_decisions WHERE decision_id=@id',{id:next.body.decision_id});
    assert.ok(logged.replay_candidates.some(c=>c.id===next.body.next_song.song_id && Number.isFinite(c.baseline)));
    assert.ok(!['dev_s_01','dev_s_02'].includes(next.body.next_song.song_id));
    const event={client_event_id:randomUUID(),decision_id:next.body.decision_id,song_id:next.body.next_song.song_id,event_type:'playback_error'};
    for (let i=0;i<2;i++) assert.ok((await post('events',[event])).status<300);
    assert.equal((await query('SELECT * FROM events WHERE user_id=@u',{u})).length,1);
    const result=await post('next/'+event.decision_id+'/outcome',{listened_sec:2}).expect(200);
    assert.equal(result.body.playback_failed,true);
    assert.equal(result.body.outcome,'pending');
    process.env.GOAL_RANKING='false';
    assert.equal((await post('next',{goal:'lift'}).expect(200)).body.goal,null);
    for (let i=0;i<5;i++) await post('support/chat',{message:'pause'}).expect(200);
    await post('support/chat',{message:'pause'}).expect(429);
    const urgent = await post('support/chat',{message:'hello',safety:'unsafe'}).expect(200);
    assert.equal(urgent.body.route,'URGENT_SUPPORT');
    process.env.SUPPORT_CHAT='false';
    await post('support/chat',{message:'hello'}).expect(503);
  } finally {
    setTestAIProvider(null);
    await query('DELETE FROM users WHERE user_id=@u',{u});
  }
});

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { query, withTx, closePool } from '../src/db.js';
import { exportPersonalData, deletePersonalData } from '../src/privacy-data.js';
import { recordPlay } from '../src/engine.js';
import { insertEvents } from '../src/events.js';
after(closePool);
test('paused account exports all history without secrets and deletes derived records', async () => {
  const u = randomUUID();
  await withTx(async tx => {
    const run = sql => query(sql,{u},tx);
    await run("INSERT INTO users(user_id,role_id,username,email,password_hash) SELECT @u,role_id,@u,@u,'private-hash' FROM roles LIMIT 1");
    await run("INSERT INTO user_profile(user_id,history_paused,habit_learning_enabled) VALUES(@u,true,true)");
    await recordPlay(tx,u,{songId:'dev_s_01',completed:true});
    assert.equal(await insertEvents(u,[{event_type:'play_start',song_id:'dev_s_01'}],tx),0);
    await run("INSERT INTO listening_history(history_id,user_id,song_id,played_at,listened_sec,completed,source) SELECT @u||i,@u,'dev_s_01',now(),90,true,'search' FROM generate_series(1,1001) i");
    const data=await exportPersonalData(u,tx);
    assert.equal(data.listening_history.length,1001);
    assert.equal(data.implicit_signals.length,0);
    assert.equal(JSON.stringify(data).includes('private-hash'),false);
    await deletePersonalData(u,tx);
    assert.deepEqual(await run('SELECT 1 FROM listening_history WHERE user_id=@u'),[]);
  });
});

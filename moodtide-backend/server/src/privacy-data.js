import { query } from './db.js';

// Credentials are never part of a personal-data download.
const SECRET_COLUMNS = ['password_hash', 'token_hash', 'token', 'secret', 'api_key', 'reset_token', 'code'];
export async function exportPersonalData(userId, tx) {
  const tables = await query(`SELECT t.table_name FROM information_schema.tables t
    JOIN information_schema.columns c USING (table_catalog, table_schema, table_name)
    WHERE t.table_schema='public' AND t.table_type='BASE TABLE' AND c.column_name='user_id'
    ORDER BY t.table_name`, {}, tx);
  const data = {};
  for (const { table_name: table } of tables) {
    if (!/^[a-z][a-z0-9_]*$/.test(table)) throw new Error('Unexpected export table identifier');
    data[table] = (await query(`SELECT to_jsonb(t) - @secrets::text[] AS row FROM "${table}" t WHERE user_id=@u`,
      { u: userId, secrets: SECRET_COLUMNS }, tx)).map(r => r.row);
  }
  const indirect = {
    playlist_songs: 'playlist_id IN (SELECT playlist_id FROM playlists WHERE user_id=@u)',
    suggestions: 'batch_id IN (SELECT batch_id FROM suggestion_batches WHERE user_id=@u)',
    suggestion_reasons: 'suggestion_id IN (SELECT suggestion_id FROM suggestions s JOIN suggestion_batches b USING(batch_id) WHERE b.user_id=@u)',
    transition_counts: 'scope=@u',
    user_similarity: 'user_id_a=@u OR user_id_b=@u',
    friendships: 'requester_id=@u OR addressee_id=@u',
    user_blocks: 'blocker_id=@u',
    inbox_items: 'sender_id=@u OR recipient_id=@u',
    mood_buddies: 'user_a=@u OR user_b=@u',
    listening_rooms: 'host_user_id=@u',
    social_reports: 'reporter_id=@u',
    uploads: 'creator_id IN (SELECT creator_id FROM creators WHERE user_id=@u)',
    beta_bugs: 'created_by=@u',
    invites: 'created_by=@u',
  };
  for (const [table, where] of Object.entries(indirect)) {
    data[table] = (await query(`SELECT to_jsonb(t) - @secrets::text[] AS row FROM "${table}" t WHERE ${where}`,
      { u: userId, secrets: SECRET_COLUMNS }, tx)).map(r => r.row);
  }
  return data;
}

export async function deletePersonalData(userId, tx) {
  // F06: Deactivate approved creator songs & scrub creator artist attribution before deleting the user/creator
  await query(
    `UPDATE songs SET is_active = false, attribution_text = NULL
     WHERE source = 'creator'
       AND (external_id IN (SELECT u.upload_id FROM uploads u JOIN creators c ON c.creator_id = u.creator_id WHERE c.user_id = @u)
            OR artist_id IN (SELECT a.artist_id FROM artists a WHERE a.source = 'creator' AND a.external_id IN (SELECT creator_id FROM creators WHERE user_id = @u)))`,
    { u: userId }, tx
  );
  await query(
    `UPDATE artists SET name = 'Deleted creator'
     WHERE source = 'creator' AND external_id IN (SELECT creator_id FROM creators WHERE user_id = @u)`,
    { u: userId }, tx
  );
  // These tables have no cascading user foreign key or deliberately use SET NULL.
  await query('DELETE FROM audit_log WHERE user_id=@u', { u: userId }, tx);
  await query('DELETE FROM transition_counts WHERE scope=@u', { u: userId }, tx);
  await query('DELETE FROM beta_bugs WHERE created_by=@u', { u: userId }, tx);
  await query('DELETE FROM invites WHERE created_by=@u', { u: userId }, tx);
  await query('DELETE FROM users WHERE user_id=@u', { u: userId }, tx);
  // A materialized view does not participate in foreign-key cascades.
  await query('REFRESH MATERIALIZED VIEW mv_user_music_profile', {}, tx);
}

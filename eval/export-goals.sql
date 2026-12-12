-- psql -XAt -v ON_ERROR_STOP=1 -f eval/export-goals.sql > replay.json
SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',d.decision_id,'at',d.created_at,'song',d.chosen_song_id,'outcome',d.outcome,
  'impressed',true,'playback_failed',d.playback_failed,'simulated',false,
  'version',d.model_version,'candidates',d.replay_candidates) ORDER BY d.created_at,d.decision_id),'[]'::jsonb)
FROM next_decisions d JOIN user_profile p USING(user_id)
WHERE p.habit_learning_enabled AND NOT p.history_paused AND d.replay_candidates IS NOT NULL
AND EXISTS (SELECT FROM events e WHERE e.user_id=d.user_id AND e.decision_id=d.decision_id
  AND e.event_type='impression' AND e.position IS NOT NULL AND e.created_at >= d.created_at
  AND e.created_at <= d.resolved_at);

-- Run only in a disposable database populated from db/init.
\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_database() <> 'moodtide_cleanup_fixture' THEN
    RAISE EXCEPTION 'Use a separate moodtide_cleanup_fixture database';
  END IF;
END $$;
INSERT INTO users(user_id,role_id,username,email,password_hash)
VALUES ('cleanup_fixture','rol_2','cleanup','cleanup@example.invalid','disabled');
INSERT INTO wellbeing_consent(user_id,age_18_confirmed,keep_raw_answers,use_for_calmer_music)
VALUES ('cleanup_fixture',true,true,true);
INSERT INTO question_sessions(session_id,user_id) VALUES ('cleanup_session','cleanup_fixture');
INSERT INTO question_answers(answer_id,session_id,user_id,question_id,answer_value,skipped)
SELECT 'cleanup_'||n,'cleanup_session','cleanup_fixture',
       (SELECT question_id FROM question_bank WHERE (answer_type='text')=(n=1) ORDER BY question_id LIMIT 1),
       '{"value":"synthetic"}',n=2 FROM generate_series(1,3) n;
INSERT INTO audit_log(log_id,user_id,table_name,record_id,action,new_data)
VALUES ('cleanup_sensitive','cleanup_fixture','Mood_Checkins','sample','INSERT','{"energy":3}'),
       ('cleanup_control','cleanup_fixture','Users','sample','UPDATE','{"region":"all"}');
\unset apply_cleanup
\ir privacy-cleanup.sql
DO $$
BEGIN
  IF (SELECT count(*) FROM question_answers WHERE user_id='cleanup_fixture' AND answer_value <> '{}') <> 3
     OR (SELECT new_data FROM audit_log WHERE log_id='cleanup_sensitive') IS NULL
  THEN RAISE EXCEPTION 'Dry run mutated data'; END IF;
END $$;
\set apply_cleanup 1
\ir privacy-cleanup.sql
\ir privacy-cleanup.sql
DO $$
BEGIN
  IF (SELECT count(*) FROM question_answers WHERE user_id='cleanup_fixture' AND answer_value='{}') <> 2
     OR (SELECT answer_value FROM question_answers WHERE answer_id='cleanup_3') IS DISTINCT FROM '{"value":"synthetic"}'::jsonb
     OR (SELECT new_data FROM audit_log WHERE log_id='cleanup_sensitive') IS NOT NULL
     OR (SELECT new_data FROM audit_log WHERE log_id='cleanup_control') IS NULL
     OR NOT EXISTS (SELECT FROM wellbeing_consent WHERE user_id='cleanup_fixture' AND keep_raw_answers AND use_for_calmer_music)
  THEN RAISE EXCEPTION 'Redaction or consent preservation failed'; END IF;
END $$;
DELETE FROM audit_log WHERE user_id='cleanup_fixture';
DELETE FROM users WHERE user_id='cleanup_fixture';

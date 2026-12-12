-- Run with psql. Default is a dry run. Use -v apply_cleanup=1 after reviewing counts.
BEGIN;
SELECT count(*) AS raw_notes FROM question_answers a JOIN question_bank b USING(question_id)
WHERE (b.answer_type='text' OR a.skipped) AND a.answer_value <> '{}'::jsonb;
SELECT count(*) AS sensitive_audits FROM audit_log WHERE table_name ~* 'mood|wellbeing|question|journal|playlist'
AND (old_data IS NOT NULL OR new_data IS NOT NULL);
\if :{?apply_cleanup}
\if :apply_cleanup
UPDATE question_answers a SET answer_value='{}' FROM question_bank b
WHERE a.question_id=b.question_id AND (b.answer_type='text' OR a.skipped) AND a.answer_value <> '{}'::jsonb;
UPDATE audit_log SET old_data=NULL,new_data=NULL WHERE table_name ~* 'mood|wellbeing|question|journal|playlist'
AND (old_data IS NOT NULL OR new_data IS NOT NULL);
COMMIT;
\else
ROLLBACK;
\endif
\else
ROLLBACK;
\endif

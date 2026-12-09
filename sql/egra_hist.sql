-- The learning assessment's three rates as a spread of whole numbers, for the page's medians - TOTALS ONLY.
-- Same tests, filters and scoring as egra.sql (read its header: rules v0.43.1, learning-assessment-rules.md §1-§5;
-- no child id, no per-test listing, no computed text leaves BigQuery). m = 1 Urdu passage words a minute,
-- 2 English passage words a minute, 3 maths number fluency a minute; v = the rate rounded to a whole number; n = tests.
-- Medians from it are exact to the nearest whole number. Keys: school_id, day, g (grade or -1), cnt (counted 1/0),
-- r (round 28 1/0), m, v.
WITH sp AS (
  SELECT school_id, LOGICAL_OR(COALESCE(is_programme_school, FALSE)) AS is_programme_school
  FROM `taleemabad_governance.school_programme` GROUP BY school_id
),
t AS (
  SELECT t.id, t.student_id, t.school_id, t.grade, t.status,
         DATE_DIFF(DATE(SAFE_CAST(t.created_at AS TIMESTAMP), 'Asia/Karachi'), DATE '2026-08-01', DAY) AS day,
         SAFE_CAST(t.created_at AS TIMESTAMP) >= TIMESTAMP('2026-11-19 19:50:00', 'Asia/Karachi') AS r28,
         (sp.is_programme_school IS TRUE AND u.is_test_user IS NOT TRUE) AS counted
  FROM `Niete_Rumi_db.child_test_sessions` t
  LEFT JOIN sp ON sp.school_id = t.school_id
  LEFT JOIN `Niete_Rumi_db.users` u ON u.id = t.coach_user_id
  WHERE t.item_bank_version = 'sa-battery'
    AND EXISTS (SELECT 1 FROM `Niete_Rumi_db.child_test_blocks` b WHERE b.session_id = t.id)
),
ids AS (SELECT id, o, ofx FROM UNNEST([
  STRUCT('ur.letter_names5' AS id, 0 AS o, 5.0 AS ofx), ('ur.letter_sounds5', 1, 5), ('ur.words4', 2, 5), ('ur.story_w3', 3, NULL), ('ur.story_comp_w3', 4, 4), ('ur.story_mcq_w3', 4, 6),
  ('en.letter_names5', 5, 5), ('en.letter_sounds5', 6, 5), ('en.words4', 7, 5), ('en.story_w3', 8, NULL), ('en.story_comp_w3', 9, 3), ('en.story_mcq_w3', 9, 6),
  ('ma.number_id8', 10, 8), ('ma.discrimination2', 11, 2), ('ma.missing4', 12, 4), ('ma.add2i', 13, 2), ('ma.sub2i', 14, 2), ('ma.mul2i', 15, 2),
  ('ma.fluency1m', 16, NULL)])),
task AS (
  SELECT b.session_id, ids.o, ids.ofx,
    CASE WHEN b.response_mode = 'tap' THEN SAFE_CAST(JSON_VALUE(b.ai_marks, '$.tap_correct') AS FLOAT64)
         WHEN b.response_mode IN ('keypad', 'keyboard') THEN SAFE_CAST(JSON_VALUE(b.ai_marks, '$.keypad_correct') AS FLOAT64)
         WHEN b.ai_status = 'scored' THEN SAFE_CAST(JSON_VALUE(b.ai_marks, '$.correct') AS FLOAT64) END AS correct,
    IF(b.ai_status = 'scored', SAFE_CAST(JSON_VALUE(b.ai_marks, '$.detail.correct_base') AS FLOAT64), NULL) AS base_correct,
    SAFE_CAST(JSON_VALUE(b.ai_marks, '$.detail.of_base') AS FLOAT64) AS base_of,
    IF(b.ai_status = 'scored', SAFE_CAST(JSON_VALUE(b.ai_marks, '$.per_minute') AS FLOAT64), NULL) AS per_minute,
    SAFE_CAST(JSON_VALUE(b.ai_marks, '$.of') AS FLOAT64) AS of_items,
    JSON_VALUE(b.ai_marks, '$.detail.second_voice') = 'true' AS second_voice
  FROM `Niete_Rumi_db.child_test_blocks` b
  JOIN ids ON ids.id = b.block
  WHERE b.session_id IN (SELECT id FROM t)
),
cell AS (   -- one value per test and subtask slot: a rate for 3 / 8 / 16, else right / out of
  SELECT session_id, o,
    IF(o IN (3, 8, 16), COALESCE(per_minute, correct), COALESCE(base_correct, correct)) AS v,
    IF(o IN (3, 8, 16), NULL, COALESCE(base_of, IF(o IN (4, 9), NULLIF(of_items, 0), NULL), ofx)) AS of_items
  FROM task
),
slot AS (SELECT session_id, o, ANY_VALUE(v) AS v, ANY_VALUE(of_items) AS of_items FROM cell WHERE v IS NOT NULL GROUP BY session_id, o),
voice AS (
  SELECT session_id, LOGICAL_OR(JSON_VALUE(ai_marks, '$.detail.second_voice') = 'true') AS v
  FROM `Niete_Rumi_db.child_test_blocks` WHERE session_id IN (SELECT id FROM t) GROUP BY session_id
),
per AS (
  SELECT t.id, t.student_id, t.school_id, t.grade, t.status, t.day, t.r28, t.counted, IFNULL(vo.v, FALSE) AS voice,
    MAX(IF(s.o = 3, s.v, NULL)) AS ur, MAX(IF(s.o = 8, s.v, NULL)) AS en, MAX(IF(s.o = 16, s.v, NULL)) AS flu,
    MAX(IF(s.o = 4, s.v / NULLIF(s.of_items, 0), NULL)) AS ur_c, MAX(IF(s.o = 9, s.v / NULLIF(s.of_items, 0), NULL)) AS en_c,
    COUNTIF(s.o BETWEEN 10 AND 15) AS ma_n, COUNTIF(s.o BETWEEN 10 AND 15 AND s.v / NULLIF(s.of_items, 0) < 0.75) AS ma_below,
    ARRAY_AGG(STRUCT(s.o AS o, IF(s.o IN (3, 8, 16), NULL, s.v / NULLIF(s.of_items, 1)) AS r) IGNORE NULLS) AS rs
  FROM t LEFT JOIN slot s ON s.session_id = t.id LEFT JOIN voice vo ON vo.session_id = t.id
  GROUP BY t.id, t.student_id, t.school_id, t.grade, t.status, t.day, t.r28, t.counted, vo.v
),
rates AS (
  SELECT school_id, day, IFNULL(grade, -1) AS g, IF(counted, 1, 0) AS cnt, IF(r28, 1, 0) AS r, m, CAST(ROUND(v) AS INT64) AS v
  FROM per, UNNEST([STRUCT(1 AS m, ur AS v), (2, en), (3, flu)])
  WHERE v IS NOT NULL
)
SELECT school_id, day, g, cnt, r, m, v, COUNT(*) AS n
FROM rates
GROUP BY school_id, day, g, cnt, r, m, v
ORDER BY school_id, day, g, cnt, r, m, v
LIMIT {{LIMIT}} OFFSET {{OFFSET}}

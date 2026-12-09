-- The learning assessment (EGRA / EGMA child test), ICT, from 2026-10-22 - TOTALS ONLY. Governed (rules v0.43.1):
-- learning-assessment-rules.md §1-§5. Since 2026-12-07 the serving gate treats child_test_* as child-record tables:
-- no child id (not even a hash), no per-test listing ("each test's scores, even under a unique id" is the data
-- owner's call) and no computed text leaves BigQuery. So the counting happens here, in one row per
-- day x school x grade x counted x round-28 cell, every column a number (school_id and grade are raw columns).
-- A test counts once a subtask is on record (child_test_blocks), completed beside it; coaches' own accounts and
-- programme schools only - the rest are kept with counted = false so a zero can be explained, never shown.
-- children = COUNT(DISTINCT student_id) within the cell; a group over several cells adds cells up (a child tested on
-- two days in a range counts twice - rules §1: at most once new and once returning per cycle).
-- Scores as the results page reads them (tap_correct / keypad_correct on the phone, ai_marks.correct / per_minute once
-- the AI scorer is done - a recording not yet scored is empty, never 0). Round 28 (2026-11-19 19:50 PKT, §1b): timed
-- grids are judged on their base items (detail.correct_base of detail.of_base); comprehension is a tapped multiple
-- choice (ur/en.story_mcq_w3, of `of` or 6) in the comprehension slots; letter-sound pick (letter_pick10) has no
-- benchmark and is left out. r28 = 1 from round 28, so the page never pools the two comprehension instruments.
-- Benchmarks are the results page's proposed ones, AI-scored, no coach check.
-- Never selected: transcript, responses, heard, audio/photo keys, names, notes.
-- Columns (keys school_id, day, g = grade or -1, cnt = counted 1/0, r = round 28 1/0): tests, children, completed, voice; ur_s, ur_b0..ur_b3 (passage bands
-- 0 | <20 | 20-<40 | 40+), ur_cs, ur_cm (comprehension scored / >= 80%); the same for en_; ma_s, ma_m (maths scored /
-- every maths task >= 75%); s0..s16 = tests with subtask k scored, x0..x16 = sum of right/out-of for item subtasks
-- (rate subtasks 3, 8, 16 have their medians in egra_hist.sql).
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
)
SELECT school_id, day, IFNULL(grade, -1) AS g, IF(counted, 1, 0) AS cnt, IF(r28, 1, 0) AS r,
  COUNT(*) AS tests, COUNT(DISTINCT student_id) AS children, COUNT(DISTINCT IF(status = 'completed', student_id, NULL)) AS completed,
  COUNTIF(voice) AS voice,
  COUNTIF(ur IS NOT NULL) AS ur_s, COUNTIF(ur = 0) AS ur_b0, COUNTIF(ur > 0 AND ur < 20) AS ur_b1, COUNTIF(ur >= 20 AND ur < 40) AS ur_b2, COUNTIF(ur >= 40) AS ur_b3,
  COUNTIF(ur_c IS NOT NULL) AS ur_cs, COUNTIF(ur_c >= 0.8) AS ur_cm,
  COUNTIF(en IS NOT NULL) AS en_s, COUNTIF(en = 0) AS en_b0, COUNTIF(en > 0 AND en < 20) AS en_b1, COUNTIF(en >= 20 AND en < 40) AS en_b2, COUNTIF(en >= 40) AS en_b3,
  COUNTIF(en_c IS NOT NULL) AS en_cs, COUNTIF(en_c >= 0.8) AS en_cm,
  COUNTIF(ma_n > 0) AS ma_s, COUNTIF(ma_n > 0 AND ma_below = 0) AS ma_m,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 0)) AS s0, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 0)) AS x0,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 1)) AS s1, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 1)) AS x1,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 2)) AS s2, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 2)) AS x2,
  COUNTIF(ur IS NOT NULL) AS s3,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 4)) AS s4, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 4)) AS x4,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 5)) AS s5, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 5)) AS x5,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 6)) AS s6, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 6)) AS x6,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 7)) AS s7, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 7)) AS x7,
  COUNTIF(en IS NOT NULL) AS s8,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 9)) AS s9, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 9)) AS x9,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 10)) AS s10, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 10)) AS x10,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 11)) AS s11, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 11)) AS x11,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 12)) AS s12, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 12)) AS x12,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 13)) AS s13, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 13)) AS x13,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 14)) AS s14, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 14)) AS x14,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 15)) AS s15, SUM((SELECT SUM(r) FROM UNNEST(rs) WHERE o = 15)) AS x15,
  SUM((SELECT COUNT(*) FROM UNNEST(rs) WHERE o = 16)) AS s16
FROM per
GROUP BY school_id, day, g, cnt, r
ORDER BY school_id, day, g, cnt, r
LIMIT {{LIMIT}} OFFSET {{OFFSET}}

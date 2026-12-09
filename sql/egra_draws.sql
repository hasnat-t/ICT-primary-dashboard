-- The learning assessment's random sample (child_test_draws) per programme school, for the sampling progress line.
-- Governed (rules v0.43.1): learning-assessment-rules.md §1/§5 - draws answer sampling questions (drawn, absent, refused),
-- not "tested"; programme schools only. Counts only; outcome_note is never selected. Since 2026-12-07 the serving gate
-- withholds cycle_id (and any text computed from child_test_*), so the cycle - a calendar quarter, 'ICT-2026-Q4' - is
-- given as its year and quarter from the draw's date; status is a raw column the gate serves.
-- One row per school x year x quarter x status. Keys: school_id, y, q, status.
WITH sp AS (
  SELECT school_id, LOGICAL_OR(COALESCE(is_programme_school, FALSE)) AS is_programme_school
  FROM `taleemabad_governance.school_programme` GROUP BY school_id
)
SELECT d.school_id, EXTRACT(YEAR FROM DATE(SAFE_CAST(d.created_at AS TIMESTAMP), 'Asia/Karachi')) AS y,
       EXTRACT(QUARTER FROM DATE(SAFE_CAST(d.created_at AS TIMESTAMP), 'Asia/Karachi')) AS q, d.status, COUNT(*) AS k
FROM `Niete_Rumi_db.child_test_draws` d
JOIN sp ON sp.school_id = d.school_id AND sp.is_programme_school
GROUP BY 1, 2, 3, 4
ORDER BY 1, 2, 3, 4
LIMIT {{LIMIT}} OFFSET {{OFFSET}}

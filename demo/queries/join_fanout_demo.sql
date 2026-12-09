-- Diagnostic query: join_fanout_demo.sql
-- Compares an unsafe unfiltered LEFT JOIN against the role-scoped audited join
-- to demonstrate why separate `findings` and `evidence_spans` tables require
-- explicit span_role scoping to prevent row expansion and double-counted sums.

WITH naive_join AS (
    SELECT
        f.case_id,
        f.field_name,
        f.value_num
    FROM findings AS f
    LEFT JOIN evidence_spans AS sp
        ON f.case_id = sp.case_id
),
safe_join AS (
    SELECT
        f.case_id,
        f.field_name,
        f.value_num
    FROM findings AS f
    LEFT JOIN evidence_spans AS sp
        ON f.case_id = sp.case_id
        AND sp.span_role = 'primary'
)
SELECT
    'unsafe_unfiltered_left_join' AS join_strategy,
    COUNT(*) AS total_rows,
    ROUND(SUM(CASE WHEN field_name = 'total_debt' THEN value_num ELSE 0 END), 2) AS sum_total_debt_usd_m
FROM naive_join
UNION ALL
SELECT
    'role_scoped_primary_join' AS join_strategy,
    COUNT(*) AS total_rows,
    ROUND(SUM(CASE WHEN field_name = 'total_debt' THEN value_num ELSE 0 END), 2) AS sum_total_debt_usd_m
FROM safe_join;

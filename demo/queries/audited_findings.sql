-- Saved DuckDB query: audited_findings.sql
-- Joins normalized `findings` (18 rows: 3 filings x 6 fields) back to the exact submitted
-- `sources` text and role-scoped `evidence_spans` WITHOUT SQL join expansion.
--
-- Invariants demonstrated:
--   1. Row count stays strictly equal to COUNT(*) FROM findings (18 rows, zero fan-out).
--   2. Every nonempty finding joins to a primary span verified directly in SQL via
--      DuckDB's 1-based Unicode code-point substr(full_text, char_start + 1, char_end - char_start).
--   3. Absent fields stay SQL NULL (never coerced to 0).
--   4. Reported debt appears beside any stale/comparative duplicate note on the same row.

SELECT
    f.row_order,
    f.case_id,
    f.source_id,
    s.issuer,
    f.field_name,
    f.status,
    f.value_num,
    f.value_text,
    f.value_unit,
    s.path AS source_path,
    s.version AS source_version,
    s.sha256_digest AS source_digest,
    CASE
        WHEN p.span_id IS NULL THEN NULL
        ELSE s.path
            || ':L' || CAST(p.line_start AS VARCHAR)
            || '-L' || CAST(p.line_end AS VARCHAR)
            || ' [' || CAST(p.char_start AS VARCHAR)
            || ':' || CAST(p.char_end AS VARCHAR) || ']'
    END AS evidence_path,
    p.quoted_text AS exact_quote,
    CASE
        WHEN p.span_id IS NULL THEN NULL
        ELSE (
            p.submitted_text_digest = s.sha256_digest
            AND p.char_start >= 0
            AND p.char_start < p.char_end
            AND p.char_end <= length(s.full_text)
            AND substr(s.full_text, p.char_start + 1, p.char_end - p.char_start) = p.quoted_text
        )
    END AS sql_slice_verified,
    CASE
        WHEN d.span_id IS NULL THEN NULL
        ELSE s.path
            || ':L' || CAST(d.line_start AS VARCHAR)
            || '-L' || CAST(d.line_end AS VARCHAR)
            || ' [' || CAST(d.char_start AS VARCHAR)
            || ':' || CAST(d.char_end AS VARCHAR) || ']'
    END AS stale_duplicate_path,
    d.quoted_text AS stale_duplicate_quote
FROM findings AS f
INNER JOIN sources AS s
    ON f.source_id = s.source_id
LEFT JOIN evidence_spans AS p
    ON f.case_id = p.case_id
    AND p.span_role = 'primary'
LEFT JOIN evidence_spans AS d
    ON f.case_id = d.case_id
    AND d.span_role = 'stale_duplicate'
ORDER BY f.row_order ASC;

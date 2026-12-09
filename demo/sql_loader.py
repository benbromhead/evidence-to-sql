"""DuckDB loader and saved-SQL query runner for evidence-backed filings."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import duckdb

from demo.receipts import FindingRecord, SourceDocument

QUERIES_DIR = Path(__file__).resolve().parent / "queries"
AUDITED_FINDINGS_SQL_PATH = QUERIES_DIR / "audited_findings.sql"
JOIN_FANOUT_SQL_PATH = QUERIES_DIR / "join_fanout_demo.sql"


@dataclass(frozen=True)
class AuditedFindingRow:
    row_order: int
    case_id: str
    source_id: str
    issuer: str
    field_name: str
    status: str
    value_num: float | None
    value_text: str | None
    value_unit: str
    source_path: str
    source_version: str
    source_digest: str
    evidence_path: str | None
    exact_quote: str | None
    sql_slice_verified: bool | None
    stale_duplicate_path: str | None
    stale_duplicate_quote: str | None


def create_schema(con: duckdb.DuckDBPyConnection) -> None:
    """Create normalized `sources`, `findings`, `evidence_spans`, and `baseline_findings` tables."""
    con.execute(
        """
        CREATE TABLE sources (
            source_id VARCHAR PRIMARY KEY,
            issuer VARCHAR NOT NULL,
            fiscal_year INTEGER NOT NULL,
            version VARCHAR NOT NULL,
            path VARCHAR NOT NULL,
            sha256_digest VARCHAR NOT NULL,
            char_len INTEGER NOT NULL,
            full_text VARCHAR NOT NULL
        );
        """
    )
    con.execute(
        """
        CREATE TABLE findings (
            row_order INTEGER NOT NULL UNIQUE,
            case_id VARCHAR PRIMARY KEY,
            source_id VARCHAR NOT NULL REFERENCES sources(source_id),
            field_name VARCHAR NOT NULL,
            question VARCHAR NOT NULL,
            status VARCHAR NOT NULL,
            value_num DOUBLE,
            value_text VARCHAR,
            value_unit VARCHAR NOT NULL
        );
        """
    )
    con.execute(
        """
        CREATE TABLE evidence_spans (
            span_id VARCHAR PRIMARY KEY,
            case_id VARCHAR NOT NULL REFERENCES findings(case_id),
            source_id VARCHAR NOT NULL REFERENCES sources(source_id),
            span_role VARCHAR NOT NULL,
            submitted_text_digest VARCHAR NOT NULL,
            char_start INTEGER NOT NULL,
            char_end INTEGER NOT NULL,
            line_start INTEGER,
            line_end INTEGER,
            quoted_text VARCHAR NOT NULL,
            is_valid_slice BOOLEAN NOT NULL,
            validation_error VARCHAR,
            UNIQUE (case_id, span_role)
        );
        """
    )
    con.execute(
        """
        CREATE TABLE baseline_findings (
            row_order INTEGER NOT NULL UNIQUE,
            case_id VARCHAR PRIMARY KEY,
            source_id VARCHAR NOT NULL REFERENCES sources(source_id),
            field_name VARCHAR NOT NULL,
            status VARCHAR NOT NULL,
            value_num DOUBLE,
            value_text VARCHAR,
            value_unit VARCHAR NOT NULL
        );
        """
    )


def load_into_duckdb(
    sources: dict[str, SourceDocument],
    findings: list[FindingRecord],
    baseline_findings: list[FindingRecord] | None = None,
    db_path: str = ":memory:",
) -> duckdb.DuckDBPyConnection:
    """Load sources, normalized findings, evidence spans, and optional baseline into DuckDB."""
    con = duckdb.connect(db_path)
    create_schema(con)

    con.executemany(
        """
        INSERT INTO sources (
            source_id, issuer, fiscal_year, version, path, sha256_digest, char_len, full_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                s.source_id,
                s.issuer,
                s.fiscal_year,
                s.version,
                s.path,
                s.sha256_digest,
                s.char_len,
                s.full_text,
            )
            for s in sources.values()
        ],
    )

    con.executemany(
        """
        INSERT INTO findings (
            row_order, case_id, source_id, field_name, question,
            status, value_num, value_text, value_unit
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                idx,
                f.case_id,
                f.source_id,
                f.field_name,
                f.question,
                f.status,
                f.value_num,
                f.value_text,
                f.value_unit,
            )
            for idx, f in enumerate(findings, start=1)
        ],
    )

    span_rows = [
        (
            sp.span_id,
            sp.case_id,
            sp.source_id,
            sp.span_role,
            sp.submitted_text_digest,
            sp.char_start,
            sp.char_end,
            sp.line_start,
            sp.line_end,
            sp.quoted_text,
            sp.is_valid_slice,
            sp.validation_error,
        )
        for f in findings
        for sp in f.spans
    ]
    if span_rows:
        con.executemany(
            """
            INSERT INTO evidence_spans (
                span_id, case_id, source_id, span_role, submitted_text_digest,
                char_start, char_end, line_start, line_end, quoted_text,
                is_valid_slice, validation_error
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            span_rows,
        )

    if baseline_findings is not None:
        con.executemany(
            """
            INSERT INTO baseline_findings (
                row_order, case_id, source_id, field_name, status,
                value_num, value_text, value_unit
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    idx,
                    b.case_id,
                    b.source_id,
                    b.field_name,
                    b.status,
                    b.value_num,
                    b.value_text,
                    b.value_unit,
                )
                for idx, b in enumerate(baseline_findings, start=1)
            ],
        )

    return con


def run_audited_findings_query(con: duckdb.DuckDBPyConnection) -> list[AuditedFindingRow]:
    """Execute the saved `audited_findings.sql` query and return typed rows."""
    sql = AUDITED_FINDINGS_SQL_PATH.read_text(encoding="utf-8")
    raw_rows = con.execute(sql).fetchall()
    return [AuditedFindingRow(*row) for row in raw_rows]


def run_join_fanout_check(con: duckdb.DuckDBPyConnection) -> list[dict[str, Any]]:
    """Execute `join_fanout_demo.sql` to quantify naive join expansion vs role-scoped join."""
    sql = JOIN_FANOUT_SQL_PATH.read_text(encoding="utf-8")
    rows = con.execute(sql).fetchall()
    return [
        {
            "join_strategy": r[0],
            "total_rows": int(r[1]),
            "sum_total_debt_usd_m": float(r[2]) if r[2] is not None else None,
        }
        for r in rows
    ]


def run_aggregate_comparison(con: duckdb.DuckDBPyConnection) -> list[dict[str, Any]]:
    """Compare SQL aggregates between regex naive baseline (with 0-coercion) and receipt stream."""
    sql = """
    WITH field_stats AS (
        SELECT
            f.field_name,
            f.value_unit,
            COUNT(f.value_num) AS receipt_non_null_n,
            ROUND(SUM(f.value_num), 2) AS receipt_sum,
            ROUND(AVG(f.value_num), 2) AS receipt_avg,
            COUNT(b.value_num) AS baseline_non_null_n,
            ROUND(SUM(b.value_num), 2) AS baseline_sum,
            ROUND(AVG(b.value_num), 2) AS baseline_avg
        FROM findings AS f
        INNER JOIN baseline_findings AS b
            ON f.case_id = b.case_id
        GROUP BY f.field_name, f.value_unit
    )
    SELECT * FROM field_stats ORDER BY field_name ASC;
    """
    rows = con.execute(sql).fetchall()
    return [
        {
            "field_name": r[0],
            "unit": r[1],
            "receipt_non_null_n": int(r[2]),
            "receipt_sum": float(r[3]) if r[3] is not None else None,
            "receipt_avg": float(r[4]) if r[4] is not None else None,
            "baseline_non_null_n": int(r[5]),
            "baseline_sum": float(r[6]) if r[6] is not None else None,
            "baseline_avg": float(r[7]) if r[7] is not None else None,
        }
        for r in rows
    ]


def assert_sql_invariants(
    con: duckdb.DuckDBPyConnection,
    rows: list[AuditedFindingRow],
    expected_row_count: int = 18,
) -> None:
    """Assert core acceptance invariants on the DuckDB query result."""
    findings_count = int(con.execute("SELECT COUNT(*) FROM findings").fetchone()[0])
    if findings_count != expected_row_count:
        raise AssertionError(f"Expected {expected_row_count} findings rows, got {findings_count}")
    if len(rows) != findings_count:
        raise AssertionError(
            f"SQL join expansion detected: {findings_count} findings became {len(rows)} rows"
        )
    for row in rows:
        has_value = row.value_num is not None or row.value_text is not None
        if has_value:
            if row.exact_quote is None or row.sql_slice_verified is not True:
                raise AssertionError(
                    f"Nonempty finding {row.case_id} lacks a SQL-verified exact span"
                )
        if row.status == "abstained":
            if row.value_num is not None or row.value_text is not None:
                raise AssertionError(
                    f"Abstained finding {row.case_id} must stay NULL, got {row.value_num!r}"
                )

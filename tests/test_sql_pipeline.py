"""Tests for the DuckDB loader, saved SQL queries, join cardinality, and NULL invariants."""

from __future__ import annotations

from demo.baseline import run_regex_naive_baseline
from demo.receipts import load_manifest, load_synthetic_fixture_receipts
from demo.sql_loader import (
    assert_sql_invariants,
    load_into_duckdb,
    run_aggregate_comparison,
    run_audited_findings_query,
    run_join_fanout_check,
)


def test_duckdb_audited_query_invariants_and_stale_duplicate_column() -> None:
    _, sources, cases = load_manifest()
    _, findings = load_synthetic_fixture_receipts(sources, cases)
    baseline = run_regex_naive_baseline(sources, cases)

    con = load_into_duckdb(sources, findings, baseline_findings=baseline)
    try:
        rows = run_audited_findings_query(con)
        assert_sql_invariants(con, rows, expected_row_count=18)

        # 1. Exact 18 expected question rows (zero SQL join expansion).
        assert len(rows) == 18

        # 2. Every nonempty result joins back to a SQL-verified exact span.
        supported_rows = [r for r in rows if r.status == "supported"]
        abstained_rows = [r for r in rows if r.status == "abstained"]
        assert len(supported_rows) == 14
        assert len(abstained_rows) == 4

        for row in supported_rows:
            assert row.value_num is not None
            assert row.value_text is not None
            assert row.exact_quote is not None
            assert row.evidence_path is not None
            assert row.sql_slice_verified is True

        # 3. Absence stays SQL NULL, never 0.
        for row in abstained_rows:
            assert row.value_num is None
            assert row.value_text is None
            assert row.exact_quote is None
            assert row.sql_slice_verified is None

        # 4. Reported debt appears beside stale duplicate note on the same single SELECT row.
        aurora_debt = next(r for r in rows if r.case_id == "aurora_fy2025::total_debt")
        assert aurora_debt.value_num == 118.5
        assert "$118.5 million" in (aurora_debt.exact_quote or "")
        assert aurora_debt.stale_duplicate_quote is not None
        assert "$134.0 million" in aurora_debt.stale_duplicate_quote
        assert aurora_debt.stale_duplicate_path is not None

        meridian_debt = next(r for r in rows if r.case_id == "meridian_fy2025::total_debt")
        assert meridian_debt.value_num == 94.0
        assert "$102.8 million" in (meridian_debt.stale_duplicate_quote or "")

        # 5. Join fan-out diagnostic proves unfiltered LEFT JOIN expands rows & inflates debt sum.
        fanout = {r["join_strategy"]: r for r in run_join_fanout_check(con)}
        assert fanout["unsafe_unfiltered_left_join"]["total_rows"] == 20
        assert fanout["unsafe_unfiltered_left_join"]["sum_total_debt_usd_m"] == 488.2
        assert fanout["role_scoped_primary_join"]["total_rows"] == 18
        assert fanout["role_scoped_primary_join"]["sum_total_debt_usd_m"] == 275.7

        # 6. Downstream SQL aggregate comparison shows NULL preservation vs 0-coercion damage.
        aggs = {r["field_name"]: r for r in run_aggregate_comparison(con)}
        assert aggs["scope3_emissions_tco2e"]["receipt_non_null_n"] == 1
        assert aggs["scope3_emissions_tco2e"]["receipt_avg"] == 41200.0
        assert aggs["scope3_emissions_tco2e"]["baseline_non_null_n"] == 3
        assert aggs["scope3_emissions_tco2e"]["baseline_avg"] == 13733.33

        assert aggs["total_debt"]["receipt_sum"] == 275.7
        assert aggs["total_debt"]["baseline_sum"] == 300.0  # Stale duplicates inflated debt
    finally:
        con.close()

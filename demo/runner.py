"""End-to-end runner for the DuckDB evidence-to-SQL workflow."""

from __future__ import annotations

import json
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any

from demo.baseline import run_regex_naive_baseline
from demo.evaluate import ArmSummary, CaseMetricRow, evaluate_arm
from demo.live_client import DEFAULT_MAX_CALLS, LiveRunResult, run_live_extraction
from demo.receipts import (
    FindingRecord,
    default_repo_root,
    load_gold_labels,
    load_manifest,
    load_synthetic_fixture_receipts,
)
from demo.sql_loader import (
    AuditedFindingRow,
    assert_sql_invariants,
    load_into_duckdb,
    run_aggregate_comparison,
    run_audited_findings_query,
    run_join_fanout_check,
)


def execute_duckdb_demo(
    *,
    mode: str = "fixture",
    max_calls: int = DEFAULT_MAX_CALLS,
    repo_root: Path | None = None,
    db_path: str = ":memory:",
) -> dict[str, Any]:
    """Run the 3-filing x 6-field DuckDB evidence pipeline and baseline comparison."""
    if mode not in ("fixture", "live"):
        raise ValueError(f"Unsupported mode: {mode!r}. Expected 'fixture' or 'live'.")

    root = repo_root or default_repo_root()
    manifest, sources, cases = load_manifest(root)
    gold_labels = load_gold_labels(root)

    # Baseline arm: realistic first-match regex + naive missing->0 coercion (local, offline).
    t_base_0 = time.perf_counter()
    baseline_findings = run_regex_naive_baseline(sources, cases)
    baseline_local_ms = round((time.perf_counter() - t_base_0) * 1000.0, 2)

    live_result: LiveRunResult | None = None
    if mode == "fixture":
        t_rec_0 = time.perf_counter()
        fixture_payload, receipt_findings = load_synthetic_fixture_receipts(sources, cases, root)
        receipt_local_ms = round((time.perf_counter() - t_rec_0) * 1000.0, 2)
        run_label = "SYNTHETIC FIXTURE REPLAY (offline; live not run)"
        model_name = fixture_payload.get("model")
        arm_version = str(fixture_payload.get("version", "fixture-v1"))
    else:
        t_rec_0 = time.perf_counter()
        live_result = run_live_extraction(sources, cases, max_calls=max_calls)
        receipt_local_ms = round((time.perf_counter() - t_rec_0) * 1000.0, 2)
        receipt_findings = live_result.findings
        run_label = f"LIVE LANIUS API RUN (model={live_result.model}, calls={live_result.total_calls})"
        model_name = live_result.model
        arm_version = "live-extract-batch-v1"

    # Load into DuckDB with separate `sources`, `findings`, and `evidence_spans` tables.
    con = load_into_duckdb(
        sources=sources,
        findings=receipt_findings,
        baseline_findings=baseline_findings,
        db_path=db_path,
    )
    try:
        audited_rows = run_audited_findings_query(con)
        assert_sql_invariants(con, audited_rows, expected_row_count=len(cases))
        fanout_rows = run_join_fanout_check(con)
        aggregate_rows = run_aggregate_comparison(con)
    finally:
        con.close()

    baseline_metrics, baseline_summary = evaluate_arm(
        baseline_findings,
        gold_labels,
        arm="regex_naive_baseline",
        mode="offline_baseline",
        model=None,
        version="regex-v1",
        end_to_end_ms=baseline_local_ms,
        tool_calls=0,
    )
    receipt_metrics, receipt_summary = evaluate_arm(
        receipt_findings,
        gold_labels,
        arm="normalized_receipt_stream",
        mode="synthetic_fixture_replay" if mode == "fixture" else "live",
        model=model_name,
        version=arm_version,
        end_to_end_ms=receipt_local_ms,
        tool_calls=live_result.total_calls if live_result else 0,
    )

    # Explicit negative-control demonstration: well-formed slice citing stale Note 7 duplicate.
    stale_control_case = _build_stale_duplicate_control_check(
        receipt_findings, gold_labels
    )

    return {
        "fixture_id": manifest["fixture_id"],
        "mode": mode,
        "run_label": run_label,
        "live_run_executed": mode == "live",
        "normalization": manifest["normalization"],
        "timings": {
            "baseline_local_ms": baseline_local_ms,
            "receipt_pipeline_ms": receipt_local_ms,
        },
        "live_billing": (
            {
                "model": live_result.model,
                "total_calls": live_result.total_calls,
                "total_input_tokens": live_result.total_input_tokens,
                "total_measured_cost_usd": live_result.total_measured_cost_usd,
                "batches": [asdict(b) for b in live_result.batches],
            }
            if live_result is not None
            else None
        ),
        "audited_rows": [asdict(r) for r in audited_rows],
        "join_fanout_check": fanout_rows,
        "aggregate_comparison": aggregate_rows,
        "baseline_summary": asdict(baseline_summary),
        "receipt_summary": asdict(receipt_summary),
        "stale_duplicate_control": stale_control_case,
        "case_metrics": [m.to_dict() for m in baseline_metrics + receipt_metrics],
    }


def _build_stale_duplicate_control_check(
    receipt_findings: list[FindingRecord],
    gold_labels: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Show that a well-formed span citing a superseded note is valid_span=True, right_evidence=False."""
    aurora_debt = next(
        (f for f in receipt_findings if f.case_id == "aurora_fy2025::total_debt"), None
    )
    if aurora_debt is None:
        return {}
    stale_span = next((s for s in aurora_debt.spans if s.span_role == "stale_duplicate"), None)
    if stale_span is None:
        return {}
    promoted_as_primary = type(stale_span)(
        span_id="control_stale_promoted_primary",
        case_id=stale_span.case_id,
        source_id=stale_span.source_id,
        span_role="primary",
        submitted_text_digest=stale_span.submitted_text_digest,
        char_start=stale_span.char_start,
        char_end=stale_span.char_end,
        quoted_text=stale_span.quoted_text,
        line_start=stale_span.line_start,
        line_end=stale_span.line_end,
        is_valid_slice=stale_span.is_valid_slice,
        validation_error=stale_span.validation_error,
    )
    bad_record = FindingRecord(
        case_id="aurora_fy2025::total_debt",
        source_id="aurora_fy2025",
        field_name="total_debt",
        question=aurora_debt.question,
        status="supported",
        value_num=134.0,
        value_text="$134.0 million",
        value_unit="USD_M",
        spans=(promoted_as_primary,),
    )
    metrics, _ = evaluate_arm(
        [bad_record],
        gold_labels,
        arm="negative_control_stale_quote",
        mode="synthetic_fixture_replay",
        model=None,
        version="control-v1",
    )
    m: CaseMetricRow = metrics[0]
    return {
        "case_id": m.case_id,
        "cited_quote": stale_span.quoted_text,
        "valid_span": m.valid_span,
        "right_evidence": m.right_evidence,
        "outcome": m.outcome,
    }


def format_terminal_report(result: dict[str, Any]) -> str:
    """Render a concise, readable terminal report suitable for README transcripts & examples/."""
    lines: list[str] = []
    lines.append("=" * 88)
    lines.append(f"evidence-to-sql | duckdb | {result['run_label']}")
    lines.append(f"Fixture: {result['fixture_id']} (3 fictional FY2025 filings x 6 fields = 18 rows)")
    if not result["live_run_executed"]:
        lines.append("Status: SYNTHETIC FIXTURE REPLAY — live not run (no network or API calls made).")
    lines.append("=" * 88)
    lines.append("")

    # 1. Audited DuckDB SELECT output (18 rows, no join expansion).
    lines.append("1. SAVED DUCKDB QUERY (`demo/queries/audited_findings.sql`) — 18 ROWS, ZERO FAN-OUT")
    lines.append("-" * 88)
    header = (
        f"{'#':>2}  {'Source':<15} {'Field':<28} {'Status':<10} "
        f"{'Value':<15} {'SQL OK':<6} {'Evidence Path'}"
    )
    lines.append(header)
    lines.append("-" * 88)
    for row in result["audited_rows"]:
        val = row["value_text"] if row["value_text"] is not None else "NULL"
        sql_ok = (
            "TRUE"
            if row["sql_slice_verified"] is True
            else ("NULL" if row["sql_slice_verified"] is None else "FALSE")
        )
        ev_path = row["evidence_path"] if row["evidence_path"] is not None else "NULL (abstained)"
        lines.append(
            f"{row['row_order']:>2}  {row['source_id']:<15} {row['field_name']:<28} "
            f"{row['status']:<10} {val:<15} {sql_ok:<6} {ev_path}"
        )
    lines.append("")

    # 2. Reported debt beside stale duplicate note (from the exact same SELECT).
    lines.append("2. REPORTED DEBT BESIDE STALE DUPLICATE NOTE (SAME SINGLE SELECT, NO ROW EXPANSION)")
    lines.append("-" * 88)
    for row in result["audited_rows"]:
        if row["stale_duplicate_quote"]:
            lines.append(f"Case: {row['case_id']} ({row['issuer']})")
            lines.append(f"  Reported Value  : {row['value_text']}  [{row['evidence_path']}]")
            lines.append(f"  Exact Quote     : \"{row['exact_quote']}\"")
            lines.append(f"  Stale Duplicate : [{row['stale_duplicate_path']}]")
            lines.append(f"  Stale Note Quote: \"{row['stale_duplicate_quote']}\"")
    lines.append("")

    # 3. Join fan-out check (why separate findings & spans tables need role-scoped joins).
    lines.append("3. SQL JOIN CARDINALITY CHECK (`demo/queries/join_fanout_demo.sql`)")
    lines.append("-" * 88)
    for jf in result["join_fanout_check"]:
        lines.append(
            f"  {jf['join_strategy']:<30} -> rows={jf['total_rows']:>2}  "
            f"SUM(total_debt)=${jf['sum_total_debt_usd_m']:.1f}M"
        )
    lines.append("")

    # 4. Comparison: Regex + naive value-only baseline vs Normalized receipt stream in DuckDB.
    b = result["baseline_summary"]
    r = result["receipt_summary"]
    lines.append("4. BASELINE COMPARISON: REGEX + VALUE-ONLY vs NORMALIZED RECEIPT STREAM")
    lines.append("-" * 88)
    lines.append(
        f"{'Metric':<38} {'Regex Naive Baseline':>22} {'Receipt Stream (DuckDB)':>24}"
    )
    lines.append("-" * 88)
    lines.append(
        f"{'Valid verified span slices':<38} "
        f"{str(b['valid_span_count']) + '/' + str(b['emitted_non_null']):>22} "
        f"{str(r['valid_span_count']) + '/' + str(r['emitted_non_null']):>24}"
    )
    lines.append(
        f"{'Correct value on supported (n=14)':<38} "
        f"{str(b['value_match_supported_count']) + '/' + str(b['expected_supported']):>22} "
        f"{str(r['value_match_supported_count']) + '/' + str(r['expected_supported']):>24}"
    )
    lines.append(
        f"{'Right evidence (value + gold span)':<38} "
        f"{str(b['right_evidence_count']) + '/' + str(b['expected_supported']):>22} "
        f"{str(r['right_evidence_count']) + '/' + str(r['expected_supported']):>24}"
    )
    lines.append(
        f"{'Correct abstention (NULL, n=4)':<38} "
        f"{str(b['correct_abstention_count']) + '/' + str(b['expected_abstained']):>22} "
        f"{str(r['correct_abstention_count']) + '/' + str(r['expected_abstained']):>24}"
    )
    lines.append(
        f"{'Evidence recall (supported)':<38} "
        f"{b['evidence_recall'] * 100:>21.1f}% "
        f"{r['evidence_recall'] * 100:>23.1f}%"
    )
    lines.append(
        f"{'Errors / invalid spans':<38} "
        f"{b['error_or_invalid_count']:>22} "
        f"{r['error_or_invalid_count']:>24}"
    )
    lines.append("")

    # 5. Downstream SQL aggregate impact (NULL vs 0 coercion + stale debt/legacy traps).
    lines.append("5. DOWNSTREAM SQL AGGREGATE IMPACT (NULL PRESERVATION vs 0-COERCION & TRAPS)")
    lines.append("-" * 88)
    lines.append(
        f"{'Field':<29} {'Unit':<6} {'Receipt N/SUM/AVG':<30} {'Baseline N/SUM/AVG'}"
    )
    lines.append("-" * 88)
    for agg in result["aggregate_comparison"]:
        r_str = f"n={agg['receipt_non_null_n']} sum={agg['receipt_sum']} avg={agg['receipt_avg']}"
        b_str = f"n={agg['baseline_non_null_n']} sum={agg['baseline_sum']} avg={agg['baseline_avg']}"
        lines.append(f"{agg['field_name']:<29} {agg['unit']:<6} {r_str:<30} {b_str}")
    lines.append("")

    # 6. Failure-condition proof: valid slice != right evidence.
    ctrl = result.get("stale_duplicate_control") or {}
    if ctrl:
        lines.append("6. FAILURE CONDITION CHECK: VALID SLICE != RIGHT EVIDENCE")
        lines.append("-" * 88)
        lines.append(f"  Case         : {ctrl['case_id']}")
        lines.append(f"  Cited quote  : \"{ctrl['cited_quote']}\"")
        lines.append(
            f"  Evaluation   : valid_span={ctrl['valid_span']} | "
            f"right_evidence={ctrl['right_evidence']} | outcome={ctrl['outcome']}"
        )
        lines.append("")

    if result["live_billing"] is not None:
        lb = result["live_billing"]
        lines.append("7. MEASURED LIVE LANIUS API TELEMETRY")
        lines.append("-" * 88)
        lines.append(
            f"  Model={lb['model']} | Calls={lb['total_calls']} | "
            f"Billed input tokens={lb['total_input_tokens']} | "
            f"Measured cost=${lb['total_measured_cost_usd']}"
        )
        lines.append("")

    return "\n".join(lines).rstrip("\n")


def write_json_report(result: dict[str, Any], out_path: Path) -> None:
    """Serialize full structured output (including per-case evaluation metric rows) to JSON."""
    out_path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

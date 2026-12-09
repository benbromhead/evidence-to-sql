"""Tests proving separation of valid slice, right evidence, and correct abstention."""

from __future__ import annotations

from demo.baseline import run_regex_naive_baseline
from demo.evaluate import evaluate_arm
from demo.receipts import (
    EvidenceSpan,
    FindingRecord,
    load_gold_labels,
    load_manifest,
    load_synthetic_fixture_receipts,
    verify_span,
)


def test_valid_slice_of_stale_duplicate_is_not_right_evidence() -> None:
    """A well-formed span citing a superseded note must be valid_span=True, right_evidence=False."""
    _, sources, cases = load_manifest()
    gold = load_gold_labels()
    aurora = sources["aurora_fy2025"]
    stale_quote = "preliminary Q3 schedules listed a superseded total debt figure of $134.0 million"
    start = aurora.full_text.index(stale_quote)
    end = start + len(stale_quote)

    verified = verify_span(
        aurora.full_text,
        aurora.sha256_digest,
        EvidenceSpan(
            span_id="stale_as_primary",
            case_id="aurora_fy2025::total_debt",
            source_id="aurora_fy2025",
            span_role="primary",
            submitted_text_digest=aurora.sha256_digest,
            char_start=start,
            char_end=end,
            quoted_text=stale_quote,
        ),
    )
    assert verified.is_valid_slice is True

    rec = FindingRecord(
        case_id="aurora_fy2025::total_debt",
        source_id="aurora_fy2025",
        field_name="total_debt",
        question=next(c.question for c in cases if c.case_id == "aurora_fy2025::total_debt"),
        status="supported",
        value_num=134.0,
        value_text="$134.0 million",
        value_unit="USD_M",
        spans=(verified,),
    )
    rows, summary = evaluate_arm(
        [rec],
        gold,
        arm="stale_quote_test",
        mode="synthetic_fixture_replay",
        model=None,
        version="test",
    )
    assert rows[0].valid_span is True
    assert rows[0].right_evidence is False
    assert rows[0].outcome == "wrong_evidence_valid_span"
    assert summary.valid_span_count == 1
    assert summary.right_evidence_count == 0
    assert summary.wrong_evidence_valid_span_count == 1


def test_abstaining_on_everything_scores_zero_recall_and_zero_coverage() -> None:
    """Never count abstaining on everything as success."""
    _, _, cases = load_manifest()
    gold = load_gold_labels()
    all_abstain = [
        FindingRecord(
            case_id=c.case_id,
            source_id=c.source_id,
            field_name=c.field_name,
            question=c.question,
            status="abstained",
            value_num=None,
            value_text=None,
            value_unit=c.unit,
            spans=(),
        )
        for c in cases
    ]
    _, summary = evaluate_arm(
        all_abstain,
        gold,
        arm="always_abstain",
        mode="synthetic_fixture_replay",
        model=None,
        version="test",
    )
    assert summary.correct_abstention_count == 4
    assert summary.false_abstention_count == 14
    assert summary.right_evidence_count == 0
    assert summary.evidence_recall == 0.0
    assert summary.supported_coverage == 0.0


def test_baseline_vs_fixture_replay_metrics_and_null_schema_fields() -> None:
    _, sources, cases = load_manifest()
    gold = load_gold_labels()
    baseline = run_regex_naive_baseline(sources, cases)
    _, receipts = load_synthetic_fixture_receipts(sources, cases)

    b_rows, b_sum = evaluate_arm(
        baseline, gold, arm="regex_naive_baseline", mode="offline_baseline", model=None, version="v1"
    )
    r_rows, r_sum = evaluate_arm(
        receipts,
        gold,
        arm="normalized_receipt_stream",
        mode="synthetic_fixture_replay",
        model=None,
        version="v1",
    )

    # Baseline gets 10/14 values right, 0/14 verified evidence, 0/4 correct abstentions.
    assert b_sum.value_match_supported_count == 10
    assert b_sum.right_evidence_count == 0
    assert b_sum.valid_span_count == 0
    assert b_sum.correct_abstention_count == 0

    # Fixture replay gets 14/14 valid spans, 14/14 right evidence, 4/4 correct abstentions.
    assert r_sum.valid_span_count == 14
    assert r_sum.right_evidence_count == 14
    assert r_sum.correct_abstention_count == 4
    assert r_sum.evidence_recall == 1.0
    assert r_sum.abstention_accuracy == 1.0
    assert r_sum.supported_coverage == 1.0
    assert r_sum.error_or_invalid_count == 0

    # Verify per-case evaluation metric schema fields exist and unmeasured fields stay None.
    required_keys = {
        "case_id",
        "arm",
        "mode",
        "model",
        "version",
        "outcome",
        "valid_span",
        "right_evidence",
        "abstained",
        "end_to_end_ms",
        "tool_calls",
        "input_uncached_tokens",
        "input_cached_tokens",
        "output_tokens",
        "selector_tokens",
        "measured_cost",
    }
    sample = r_rows[0].to_dict()
    assert required_keys.issubset(sample.keys())
    assert sample["input_uncached_tokens"] is None
    assert sample["measured_cost"] is None
    assert len(b_rows) == 18
    assert len(r_rows) == 18

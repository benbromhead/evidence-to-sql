"""Evaluation rubric separating valid slice, right evidence, and correct abstention.

Follows the shared evaluation contract:
- A well-formed but superseded or irrelevant quote is valid_span=True, right_evidence=False.
- Missing disclosures must stay NULL (abstained); coercing to 0 or citing a legacy facility fails.
- Preserves recall and coverage so abstaining on everything cannot score as success.
- Emits structured metric rows with null (None) for unmeasured fields.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from demo.receipts import EvidenceSpan, FindingRecord


@dataclass(frozen=True)
class CaseMetricRow:
    case_id: str
    arm: str
    mode: str
    model: str | None
    version: str
    outcome: str
    valid_span: bool | None
    right_evidence: bool | None
    abstained: bool
    correct_abstention: bool | None
    value_matched: bool | None
    end_to_end_ms: float | None
    tool_calls: int | None
    input_uncached_tokens: int | None
    input_cached_tokens: int | None
    output_tokens: int | None
    selector_tokens: int | None
    measured_cost: float | None

    def to_dict(self) -> dict[str, Any]:
        return {
            "case_id": self.case_id,
            "arm": self.arm,
            "mode": self.mode,
            "model": self.model,
            "version": self.version,
            "outcome": self.outcome,
            "valid_span": self.valid_span,
            "right_evidence": self.right_evidence,
            "abstained": self.abstained,
            "correct_abstention": self.correct_abstention,
            "value_matched": self.value_matched,
            "end_to_end_ms": self.end_to_end_ms,
            "tool_calls": self.tool_calls,
            "input_uncached_tokens": self.input_uncached_tokens,
            "input_cached_tokens": self.input_cached_tokens,
            "output_tokens": self.output_tokens,
            "selector_tokens": self.selector_tokens,
            "measured_cost": self.measured_cost,
        }


@dataclass(frozen=True)
class ArmSummary:
    arm: str
    mode: str
    total_cases: int
    expected_supported: int
    expected_abstained: int
    emitted_non_null: int
    valid_span_count: int
    right_evidence_count: int
    value_match_supported_count: int
    correct_abstention_count: int
    false_abstention_count: int
    wrong_evidence_valid_span_count: int
    unverified_value_count: int
    error_or_invalid_count: int
    evidence_recall: float
    abstention_accuracy: float
    supported_coverage: float


def _primary_span(record: FindingRecord) -> EvidenceSpan | None:
    for sp in record.spans:
        if sp.span_role == "primary":
            return sp
    return None


def _spans_overlap(a_start: int, a_end: int, b_start: int, b_end: int) -> bool:
    return max(a_start, b_start) < min(a_end, b_end)


def evaluate_arm(
    findings: list[FindingRecord],
    gold_labels: dict[str, dict[str, Any]],
    *,
    arm: str,
    mode: str,
    model: str | None,
    version: str,
    end_to_end_ms: float | None = None,
    tool_calls: int | None = None,
) -> tuple[list[CaseMetricRow], ArmSummary]:
    """Evaluate an extraction arm against hand-labelled gold truth."""
    rows: list[CaseMetricRow] = []

    expected_supported = 0
    expected_abstained = 0
    emitted_non_null = 0
    valid_span_count = 0
    right_evidence_count = 0
    value_match_supported_count = 0
    correct_abstention_count = 0
    false_abstention_count = 0
    wrong_evidence_valid_span_count = 0
    unverified_value_count = 0
    error_or_invalid_count = 0

    for rec in findings:
        gold = gold_labels[rec.case_id]
        exp_status = gold["expected_status"]
        primary = _primary_span(rec)
        abstained = rec.status == "abstained" and rec.value_num is None and rec.value_text is None
        has_value = rec.value_num is not None or rec.value_text is not None

        if has_value:
            emitted_non_null += 1

        # 1. Valid slice check (independent of semantic correctness).
        if primary is not None:
            valid_span: bool | None = bool(primary.is_valid_slice)
        elif has_value:
            valid_span = False  # Value emitted without any verifiable evidence span.
        else:
            valid_span = None  # Abstained with no span.

        if valid_span is True:
            valid_span_count += 1

        # 2. Expected abstention vs expected supported evaluation.
        if exp_status == "abstained":
            expected_abstained += 1
            if abstained:
                outcome = "correct_abstention"
                correct_abstention: bool | None = True
                right_evidence: bool | None = None
                value_matched: bool | None = True
                correct_abstention_count += 1
            elif rec.status == "coerced_zero":
                outcome = "coerced_zero_on_missing"
                correct_abstention = False
                right_evidence = False
                value_matched = False
                unverified_value_count += 1
            elif rec.status in ("error", "invalid_span"):
                outcome = rec.status
                correct_abstention = False
                right_evidence = False
                value_matched = False
                error_or_invalid_count += 1
            else:
                outcome = "false_positive_on_missing"
                correct_abstention = False
                right_evidence = False
                value_matched = False
                if valid_span is False:
                    unverified_value_count += 1
        else:
            expected_supported += 1
            exp_num = float(gold["expected_value_num"])
            val_ok = rec.value_num is not None and abs(rec.value_num - exp_num) <= 1e-6
            value_matched = val_ok
            if val_ok:
                value_match_supported_count += 1

            if rec.status in ("error", "invalid_span"):
                outcome = rec.status
                right_evidence = False
                correct_abstention = None
                error_or_invalid_count += 1
            elif abstained:
                outcome = "false_abstention"
                right_evidence = False
                correct_abstention = False
                false_abstention_count += 1
            else:
                correct_abstention = None
                req_sub = gold["required_span_substring"]
                gold_start = int(gold["expected_char_start"])
                gold_end = int(gold["expected_char_end"])

                if valid_span is True and primary is not None:
                    span_hits_gold = (
                        _spans_overlap(primary.char_start, primary.char_end, gold_start, gold_end)
                        and req_sub in primary.quoted_text
                    )
                    if val_ok and span_hits_gold:
                        outcome = "correct_evidence"
                        right_evidence = True
                        right_evidence_count += 1
                    else:
                        outcome = "wrong_evidence_valid_span"
                        right_evidence = False
                        wrong_evidence_valid_span_count += 1
                else:
                    outcome = (
                        "value_only_no_receipt" if val_ok else "wrong_value_no_receipt"
                    )
                    right_evidence = False
                    unverified_value_count += 1

        rows.append(
            CaseMetricRow(
                case_id=rec.case_id,
                arm=arm,
                mode=mode,
                model=model,
                version=version,
                outcome=outcome,
                valid_span=valid_span,
                right_evidence=right_evidence,
                abstained=abstained,
                correct_abstention=correct_abstention,
                value_matched=value_matched,
                end_to_end_ms=None,
                tool_calls=None,
                input_uncached_tokens=None,
                input_cached_tokens=None,
                output_tokens=None,
                selector_tokens=None,
                measured_cost=None,
            )
        )

    evidence_recall = (
        right_evidence_count / expected_supported if expected_supported > 0 else 0.0
    )
    abstention_accuracy = (
        correct_abstention_count / expected_abstained if expected_abstained > 0 else 0.0
    )
    supported_answered = sum(
        1
        for rec in findings
        if gold_labels[rec.case_id]["expected_status"] == "supported"
        and (rec.value_num is not None or rec.value_text is not None)
    )
    supported_coverage = (
        supported_answered / expected_supported if expected_supported > 0 else 0.0
    )

    summary = ArmSummary(
        arm=arm,
        mode=mode,
        total_cases=len(findings),
        expected_supported=expected_supported,
        expected_abstained=expected_abstained,
        emitted_non_null=emitted_non_null,
        valid_span_count=valid_span_count,
        right_evidence_count=right_evidence_count,
        value_match_supported_count=value_match_supported_count,
        correct_abstention_count=correct_abstention_count,
        false_abstention_count=false_abstention_count,
        wrong_evidence_valid_span_count=wrong_evidence_valid_span_count,
        unverified_value_count=unverified_value_count,
        error_or_invalid_count=error_or_invalid_count,
        evidence_recall=round(evidence_recall, 4),
        abstention_accuracy=round(abstention_accuracy, 4),
        supported_coverage=round(supported_coverage, 4),
    )
    return rows, summary

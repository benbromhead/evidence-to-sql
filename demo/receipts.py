"""Normalization, SHA-256 digests, Unicode code-point span receipts, and manifest loading."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


def normalize_text(raw: str) -> str:
    """Normalize CRLF and lone CR line endings to LF (\\n) before hashing or indexing.

    All offsets are half-open Python Unicode code-point indices [start, end)
    computed against this exact LF-normalized text — never UTF-8 byte offsets
    and never UTF-16 code units.
    """
    return raw.replace("\r\n", "\n").replace("\r", "\n")


def sha256_digest(normalized_text: str) -> str:
    """Return the prefixed SHA-256 hex digest of UTF-8 encoded normalized text."""
    return "sha256:" + hashlib.sha256(normalized_text.encode("utf-8")).hexdigest()


def derive_line_range(normalized_text: str, start: int, end: int) -> tuple[int, int]:
    """Derive 1-based inclusive (line_start, line_end) from half-open code-point offsets."""
    if not (isinstance(start, int) and isinstance(end, int)):
        raise ValueError("start and end must be integers")
    if not (0 <= start < end <= len(normalized_text)):
        raise ValueError(
            f"Invalid half-open span [{start}, {end}) for text length {len(normalized_text)}"
        )
    line_start = normalized_text[:start].count("\n") + 1
    line_end = normalized_text[: end - 1].count("\n") + 1
    return line_start, line_end


@dataclass(frozen=True)
class SourceDocument:
    source_id: str
    issuer: str
    fiscal_year: int
    version: str
    path: str
    sha256_digest: str
    char_len: int
    full_text: str


@dataclass(frozen=True)
class QuestionCase:
    case_id: str
    source_id: str
    field_name: str
    unit: str
    question: str


@dataclass(frozen=True)
class EvidenceSpan:
    span_id: str
    case_id: str
    source_id: str
    span_role: str  # "primary" | "stale_duplicate"
    submitted_text_digest: str
    char_start: int
    char_end: int
    quoted_text: str
    line_start: int | None = None
    line_end: int | None = None
    is_valid_slice: bool = False
    validation_error: str | None = None


@dataclass(frozen=True)
class FindingRecord:
    case_id: str
    source_id: str
    field_name: str
    question: str
    status: str  # "supported" | "abstained" | "invalid_span" | "error"
    value_num: float | None
    value_text: str | None
    value_unit: str
    spans: tuple[EvidenceSpan, ...] = field(default_factory=tuple)
    error_detail: str | None = None


def verify_span(
    normalized_text: str,
    expected_digest: str,
    span: EvidenceSpan,
) -> EvidenceSpan:
    """Validate digest, code-point bounds, exact slice match, and derive 1-based line range.

    Checks:
      1. submitted_text_digest == expected_digest
      2. 0 <= char_start < char_end <= len(normalized_text)
      3. normalized_text[char_start:char_end] == span.quoted_text
    """
    if span.submitted_text_digest != expected_digest:
        return EvidenceSpan(
            span_id=span.span_id,
            case_id=span.case_id,
            source_id=span.source_id,
            span_role=span.span_role,
            submitted_text_digest=span.submitted_text_digest,
            char_start=span.char_start,
            char_end=span.char_end,
            quoted_text=span.quoted_text,
            line_start=None,
            line_end=None,
            is_valid_slice=False,
            validation_error="digest_mismatch",
        )

    if (
        isinstance(span.char_start, bool)
        or isinstance(span.char_end, bool)
        or not isinstance(span.char_start, int)
        or not isinstance(span.char_end, int)
        or not (0 <= span.char_start < span.char_end <= len(normalized_text))
    ):
        return EvidenceSpan(
            span_id=span.span_id,
            case_id=span.case_id,
            source_id=span.source_id,
            span_role=span.span_role,
            submitted_text_digest=span.submitted_text_digest,
            char_start=span.char_start,
            char_end=span.char_end,
            quoted_text=span.quoted_text,
            line_start=None,
            line_end=None,
            is_valid_slice=False,
            validation_error="offsets_out_of_bounds",
        )

    actual_slice = normalized_text[span.char_start : span.char_end]
    if actual_slice != span.quoted_text:
        return EvidenceSpan(
            span_id=span.span_id,
            case_id=span.case_id,
            source_id=span.source_id,
            span_role=span.span_role,
            submitted_text_digest=span.submitted_text_digest,
            char_start=span.char_start,
            char_end=span.char_end,
            quoted_text=span.quoted_text,
            line_start=None,
            line_end=None,
            is_valid_slice=False,
            validation_error="slice_text_mismatch",
        )

    line_start, line_end = derive_line_range(
        normalized_text, span.char_start, span.char_end
    )
    return EvidenceSpan(
        span_id=span.span_id,
        case_id=span.case_id,
        source_id=span.source_id,
        span_role=span.span_role,
        submitted_text_digest=span.submitted_text_digest,
        char_start=span.char_start,
        char_end=span.char_end,
        quoted_text=span.quoted_text,
        line_start=line_start,
        line_end=line_end,
        is_valid_slice=True,
        validation_error=None,
    )


def parse_numeric_value(text: str, unit: str) -> tuple[float | None, str | None]:
    """Parse a numeric figure and formatted value text from an extracted quote."""
    if unit == "USD_M":
        match = re.search(r"\$([0-9,]+(?:\.[0-9]+)?)\s*million", text, re.IGNORECASE)
        if match:
            raw_num = match.group(1).replace(",", "")
            return float(raw_num), f"${match.group(1)} million"
    elif unit == "tCO2e":
        match = re.search(r"([0-9,]+(?:\.[0-9]+)?)\s*tCO2e", text, re.IGNORECASE)
        if match:
            raw_num = match.group(1).replace(",", "")
            return float(raw_num), f"{match.group(1)} tCO2e"
    return None, None


def default_repo_root() -> Path:
    """Locate the repository root containing fixtures/ (supports editable and wheel installs)."""
    package_parent = Path(__file__).resolve().parent.parent
    if (package_parent / "fixtures").is_dir():
        return package_parent
    cwd = Path.cwd()
    if (cwd / "fixtures").is_dir():
        return cwd
    for parent in cwd.parents:
        if (parent / "fixtures").is_dir():
            return parent
    return package_parent


def load_manifest(
    repo_root: Path | None = None,
) -> tuple[dict[str, Any], dict[str, SourceDocument], list[QuestionCase]]:
    """Load fixtures/manifest.json and verify immutable source digests & lengths."""
    root = repo_root or default_repo_root()
    manifest_path = root / "fixtures" / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    sources: dict[str, SourceDocument] = {}
    for entry in manifest["sources"]:
        file_path = root / entry["path"]
        normalized = normalize_text(file_path.read_text(encoding="utf-8"))
        computed_digest = sha256_digest(normalized)
        if computed_digest != entry["sha256_digest"]:
            raise ValueError(
                f"Source digest mismatch for {entry['source_id']}: "
                f"expected {entry['sha256_digest']}, got {computed_digest}"
            )
        if len(normalized) != entry["char_len"]:
            raise ValueError(
                f"Source char_len mismatch for {entry['source_id']}: "
                f"expected {entry['char_len']}, got {len(normalized)}"
            )
        sources[entry["source_id"]] = SourceDocument(
            source_id=entry["source_id"],
            issuer=entry["issuer"],
            fiscal_year=int(entry["fiscal_year"]),
            version=entry["version"],
            path=entry["path"],
            sha256_digest=computed_digest,
            char_len=len(normalized),
            full_text=normalized,
        )

    cases = [
        QuestionCase(
            case_id=c["case_id"],
            source_id=c["source_id"],
            field_name=c["field_name"],
            unit=c["unit"],
            question=c["question"],
        )
        for c in manifest["cases"]
    ]
    return manifest, sources, cases


def load_gold_labels(repo_root: Path | None = None) -> dict[str, dict[str, Any]]:
    """Load hand-labelled ground truth (kept separate from model inputs)."""
    root = repo_root or default_repo_root()
    gold_path = root / "fixtures" / "gold_labels.json"
    data = json.loads(gold_path.read_text(encoding="utf-8"))
    return dict(data["labels"])


def load_synthetic_fixture_receipts(
    sources: dict[str, SourceDocument],
    cases: list[QuestionCase],
    repo_root: Path | None = None,
) -> tuple[dict[str, Any], list[FindingRecord]]:
    """Load and cryptographically/slice-verify the offline synthetic fixture replay stream."""
    root = repo_root or default_repo_root()
    receipts_path = root / "fixtures" / "synthetic_receipts.json"
    payload = json.loads(receipts_path.read_text(encoding="utf-8"))

    case_by_id = {c.case_id: c for c in cases}
    records_by_id = {r["case_id"]: r for r in payload["records"]}

    findings: list[FindingRecord] = []
    for case in cases:
        raw_rec = records_by_id.get(case.case_id)
        if raw_rec is None:
            findings.append(
                FindingRecord(
                    case_id=case.case_id,
                    source_id=case.source_id,
                    field_name=case.field_name,
                    question=case.question,
                    status="error",
                    value_num=None,
                    value_text=None,
                    value_unit=case.unit,
                    spans=(),
                    error_detail="missing_fixture_record",
                )
            )
            continue

        src = sources[case.source_id]
        verified_spans: list[EvidenceSpan] = []
        for sp in raw_rec.get("spans", []):
            candidate = EvidenceSpan(
                span_id=sp["span_id"],
                case_id=case.case_id,
                source_id=sp["source_id"],
                span_role=sp["span_role"],
                submitted_text_digest=sp["submitted_text_digest"],
                char_start=sp["char_start"],
                char_end=sp["char_end"],
                quoted_text=sp["quoted_text"],
            )
            verified_spans.append(verify_span(src.full_text, src.sha256_digest, candidate))

        status = raw_rec["status"]
        primary_spans = [s for s in verified_spans if s.span_role == "primary"]
        if status == "supported" and (not primary_spans or not primary_spans[0].is_valid_slice):
            status = "invalid_span"

        findings.append(
            FindingRecord(
                case_id=case.case_id,
                source_id=case.source_id,
                field_name=case.field_name,
                question=case_by_id[case.case_id].question,
                status=status,
                value_num=raw_rec["value_num"],
                value_text=raw_rec["value_text"],
                value_unit=raw_rec["value_unit"],
                spans=tuple(verified_spans),
            )
        )

    return payload, findings

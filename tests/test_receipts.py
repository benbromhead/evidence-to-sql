"""Tests for text normalization, SHA-256 digests, and Unicode code-point span invariants."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from demo.receipts import (
    EvidenceSpan,
    default_repo_root,
    derive_line_range,
    load_manifest,
    load_synthetic_fixture_receipts,
    normalize_text,
    sha256_digest,
    verify_span,
)


def test_normalize_text_converts_crlf_and_cr_to_lf() -> None:
    raw = "Line 1\r\nLine 2\rLine 3\n"
    assert normalize_text(raw) == "Line 1\nLine 2\nLine 3\n"


def test_unicode_code_point_offsets_reject_utf8_byte_offsets() -> None:
    # Contains multi-byte UTF-8 chars (é, —, €, 📊) before the target quote.
    text = "Québec — €12.4M 📊\nTotal debt: $118.5 million.\n"
    digest = sha256_digest(text)
    quote = "Total debt: $118.5 million."

    cp_start = text.index(quote)
    cp_end = cp_start + len(quote)
    byte_start = len(text[:cp_start].encode("utf-8"))
    byte_end = byte_start + len(quote.encode("utf-8"))
    assert byte_start != cp_start  # Multi-byte prefix guarantees divergence.

    good = verify_span(
        text,
        digest,
        EvidenceSpan(
            span_id="good",
            case_id="c1",
            source_id="s1",
            span_role="primary",
            submitted_text_digest=digest,
            char_start=cp_start,
            char_end=cp_end,
            quoted_text=quote,
        ),
    )
    assert good.is_valid_slice is True
    assert (good.line_start, good.line_end) == (2, 2)

    # Passing UTF-8 byte offsets must fail exact slice verification.
    wrong_units = verify_span(
        text,
        digest,
        EvidenceSpan(
            span_id="bad_bytes",
            case_id="c1",
            source_id="s1",
            span_role="primary",
            submitted_text_digest=digest,
            char_start=byte_start,
            char_end=byte_end,
            quoted_text=quote,
        ),
    )
    assert wrong_units.is_valid_slice is False
    assert wrong_units.validation_error in ("offsets_out_of_bounds", "slice_text_mismatch")


def test_verify_span_edge_cases() -> None:
    text = "Alpha\nBeta\nGamma"
    digest = sha256_digest(text)

    # Multi-line span
    multi = verify_span(
        text,
        digest,
        EvidenceSpan(
            span_id="m1",
            case_id="c1",
            source_id="s1",
            span_role="primary",
            submitted_text_digest=digest,
            char_start=0,
            char_end=10,
            quoted_text="Alpha\nBeta",
        ),
    )
    assert multi.is_valid_slice is True
    assert (multi.line_start, multi.line_end) == (1, 2)

    # Empty slice (start == end) must fail: 0 <= start < end <= len(text)
    empty = verify_span(
        text,
        digest,
        EvidenceSpan("e1", "c1", "s1", "primary", digest, 2, 2, ""),
    )
    assert empty.is_valid_slice is False
    assert empty.validation_error == "offsets_out_of_bounds"

    # Negative start must fail
    neg = verify_span(
        text,
        digest,
        EvidenceSpan("n1", "c1", "s1", "primary", digest, -1, 3, "Alp"),
    )
    assert neg.is_valid_slice is False
    assert neg.validation_error == "offsets_out_of_bounds"

    # Digest mismatch must fail even if slice matches
    bad_digest = verify_span(
        text,
        digest,
        EvidenceSpan("d1", "c1", "s1", "primary", "sha256:0000", 0, 5, "Alpha"),
    )
    assert bad_digest.is_valid_slice is False
    assert bad_digest.validation_error == "digest_mismatch"


def test_derive_line_range_rejects_out_of_bounds() -> None:
    with pytest.raises(ValueError):
        derive_line_range("abc", 0, 4)


def test_manifest_digests_and_separation_from_gold_labels() -> None:
    root = default_repo_root()
    manifest, sources, cases = load_manifest(root)
    assert len(sources) == 3
    assert len(cases) == 18

    # Manifest must not leak expected gold answers into model inputs.
    manifest_text = (root / "fixtures" / "manifest.json").read_text(encoding="utf-8")
    raw_manifest = json.loads(manifest_text)
    for case in raw_manifest["cases"]:
        assert "expected_value_num" not in case
        assert "expected_status" not in case

    # Every synthetic fixture span must pass verification and demonstrate byte!=char offset.
    _, findings = load_synthetic_fixture_receipts(sources, cases, root)
    verified_count = 0
    for f in findings:
        src = sources[f.source_id]
        for sp in f.spans:
            assert sp.is_valid_slice is True
            assert src.full_text[sp.char_start : sp.char_end] == sp.quoted_text
            assert len(src.full_text[: sp.char_start].encode("utf-8")) > sp.char_start
            verified_count += 1
    assert verified_count == 16  # 14 primary + 2 stale_duplicate

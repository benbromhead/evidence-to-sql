"""Tests for CLI offline fixture mode and strict --mode live guardrails."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from demo.__main__ import main
from demo.live_client import LiveModeError, run_live_extraction
from demo.receipts import load_manifest


def test_cli_fixture_mode_succeeds_offline_and_writes_json(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out_json = tmp_path / "report.json"
    code = main(["duckdb", "--mode", "fixture", "--json-out", str(out_json)])
    captured = capsys.readouterr()

    assert code == 0
    assert "SYNTHETIC FIXTURE REPLAY" in captured.out
    assert "live not run" in captured.out
    assert "$118.5 million" in captured.out
    assert "$134.0 million" in captured.out

    payload = json.loads(out_json.read_text(encoding="utf-8"))
    assert payload["live_run_executed"] is False
    assert len(payload["audited_rows"]) == 18


def test_cli_live_mode_fails_cleanly_without_api_key_and_no_fallback(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("LANIUS_API_KEY", raising=False)
    code = main(["duckdb", "--mode", "live"])
    captured = capsys.readouterr()

    assert code == 2
    assert captured.out == ""  # Never falls back to fixture mode output.
    assert "LANIUS_API_KEY" in captured.err
    assert "never falls back" in captured.err.lower()


def test_live_mode_enforces_max_calls_cap_and_never_leaks_key(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    secret = "lanius_sk_test_do_not_leak_987654321"
    monkeypatch.setenv("LANIUS_API_KEY", secret)
    code = main(["duckdb", "--mode", "live", "--max-calls", "2"])
    captured = capsys.readouterr()

    assert code == 2
    assert captured.out == ""
    assert "exceeds --max-calls=2" in captured.err
    assert secret not in captured.err
    assert secret not in captured.out


def test_live_client_parses_verified_batch_response_and_rejects_corrupted_span(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret = "lanius_sk_test_mock_only_12345"
    monkeypatch.setenv("LANIUS_API_KEY", secret)
    _, sources, cases = load_manifest()

    seen_requests: list[dict[str, Any]] = []

    def fake_http_post(
        url: str, headers: dict[str, str], body: bytes, timeout: float
    ) -> tuple[int, bytes]:
        assert url == "https://api.lanius.ai/v1/extract_batch"
        assert headers["Authorization"] == f"Bearer {secret}"
        req = json.loads(body.decode("utf-8"))
        seen_requests.append(req)

        src_id = req["sources"][0]["source_id"]
        src_text = req["sources"][0]["text"]
        assert len(req["questions"]) == 6

        results = []
        for idx, _q in enumerate(req["questions"]):
            if src_id == "aurora_fy2025" and idx == 0:
                quote = "Reported FY2025 total consolidated revenue: $482.6 million."
                start = src_text.index(quote)
                results.append(
                    {
                        "status": "answered",
                        "uncertain": False,
                        "confidence": 0.99,
                        "spans": [
                            {
                                "source_id": src_id,
                                "start": start,
                                "end": start + len(quote),
                                "text": quote,
                                "score": 0.99,
                            }
                        ],
                        "diagnostics": {"latency_ms": 42.5},
                    }
                )
            elif src_id == "aurora_fy2025" and idx == 1:
                # Simulate a corrupted span offset from server: must be caught client-side!
                results.append(
                    {
                        "status": "answered",
                        "uncertain": False,
                        "confidence": 0.80,
                        "spans": [
                            {
                                "source_id": src_id,
                                "start": 0,
                                "end": 10,
                                "text": "$118.5 million",
                                "score": 0.80,
                            }
                        ],
                        "diagnostics": {"latency_ms": 40.0},
                    }
                )
            else:
                results.append(
                    {
                        "status": "empty",
                        "uncertain": False,
                        "confidence": 0.95,
                        "spans": [],
                        "diagnostics": {"latency_ms": 20.0},
                    }
                )

        response_obj = {
            "request_id": f"req_mock_{src_id}",
            "model": "osp-gen1",
            "lane": "short",
            "results": results,
            "billing": {
                "input_tokens": 500,
                "nano_usd_per_token": 30,
                "amount_nano_usd": 15000,
                "price_version": "osp-gen1-v1",
                "status": "settled",
            },
        }
        return 200, json.dumps(response_obj).encode("utf-8")

    live = run_live_extraction(sources, cases, max_calls=5, http_post=fake_http_post)
    assert live.total_calls == 3
    assert len(seen_requests) == 3
    assert live.total_input_tokens == 1500
    assert live.total_measured_cost_usd == pytest.approx(45000 / 1e9)

    by_id = {f.case_id: f for f in live.findings}
    # Valid span parsed cleanly
    rev = by_id["aurora_fy2025::total_revenue"]
    assert rev.status == "supported"
    assert rev.value_num == 482.6
    assert rev.spans[0].is_valid_slice is True
    assert rev.spans[0].line_start == 11

    # Corrupted span rejected client-side and NOT treated as supported
    debt = by_id["aurora_fy2025::total_debt"]
    assert debt.status == "invalid_span"
    assert debt.value_num is None
    assert debt.spans[0].is_valid_slice is False
    assert debt.spans[0].validation_error == "slice_text_mismatch"

    # Empty status stays abstained (NULL)
    conv = by_id["aurora_fy2025::convertible_notes_principal"]
    assert conv.status == "abstained"
    assert conv.value_num is None


def test_live_client_401_error_never_leaks_api_key_even_if_echoed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret = "lanius_sk_super_secret_never_print"
    monkeypatch.setenv("LANIUS_API_KEY", secret)
    _, sources, cases = load_manifest()

    def fake_401(
        url: str, headers: dict[str, str], body: bytes, timeout: float
    ) -> tuple[int, bytes]:
        err_payload = {
            "request_id": "req_401_test",
            "error": {
                "code": "unauthorized",
                "message": f"Invalid API key: {secret}",
                "details": {},
            },
        }
        return 401, json.dumps(err_payload).encode("utf-8")

    with pytest.raises(LiveModeError) as exc_info:
        run_live_extraction(sources, cases, max_calls=5, http_post=fake_401)

    msg = str(exc_info.value)
    assert "401" in msg
    assert "unauthorized" in msg
    assert "req_401_test" in msg
    assert "[REDACTED]" in msg
    assert secret not in msg


def test_live_client_does_not_conflate_errors_or_missing_spans_with_abstention(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LANIUS_API_KEY", "lanius_sk_mock_status_check")
    _, sources, cases = load_manifest()

    def fake_post(
        url: str, headers: dict[str, str], body: bytes, timeout: float
    ) -> tuple[int, bytes]:
        req = json.loads(body.decode("utf-8"))
        src_id = req["sources"][0]["source_id"]
        results = [
            {"status": "answered", "spans": []},  # Malformed: answered with no spans -> error
            {"status": "error", "spans": []},  # Explicit error -> error
            {"status": "insufficient", "spans": []},  # Legitimate abstention -> abstained
            {"status": "empty", "spans": []},  # Legitimate abstention -> abstained
            {"status": "empty", "spans": [{"source_id": src_id, "start": 0, "end": 5, "text": "x"}]},
            {"status": "empty", "spans": []},
        ]
        return 200, json.dumps(
            {"request_id": f"req_{src_id}", "model": "osp-gen1", "lane": "short", "results": results}
        ).encode("utf-8")

    live = run_live_extraction(sources, cases, max_calls=5, http_post=fake_post)
    by_id = {f.case_id: f for f in live.findings}

    assert by_id["aurora_fy2025::total_revenue"].status == "error"
    assert by_id["aurora_fy2025::total_revenue"].error_detail == "missing_spans_for_status:answered"
    assert by_id["aurora_fy2025::total_debt"].status == "error"
    assert by_id["aurora_fy2025::total_debt"].error_detail == "unexpected_api_status:error"
    assert by_id["aurora_fy2025::active_credit_facility_limit"].status == "abstained"
    assert by_id["aurora_fy2025::cash_and_equivalents"].status == "abstained"
    assert by_id["aurora_fy2025::convertible_notes_principal"].status == "error"
    assert by_id["aurora_fy2025::scope3_emissions_tco2e"].status == "abstained"

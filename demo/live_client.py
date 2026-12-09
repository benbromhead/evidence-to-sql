"""Optional live Lanius API client (`POST /v1/extract_batch`) using stdlib urllib.

Implements the verified Lanius API contract:
- Endpoint: POST {LANIUS_API_BASE}/v1/extract_batch (default https://api.lanius.ai)
- Auth: Authorization: Bearer $LANIUS_API_KEY
- Request: {model, effort, return_evidence, sources: [{source_id, name, text}], questions: [...]}
- Response: {request_id, model, lane, results: [...], billing: {input_tokens, amount_nano_usd, ...}}

Strict guardrails:
- Explicit opt-in only (--mode live).
- Missing/empty LANIUS_API_KEY fails cleanly with LiveModeError; never falls back to fixture mode.
- Enforces --max-calls cap before dispatching any HTTP requests.
- Never prints, logs, or embeds LANIUS_API_KEY in exceptions.
- Re-validates every returned span client-side against the exact normalized submitted text.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable

from demo.receipts import (
    EvidenceSpan,
    FindingRecord,
    QuestionCase,
    SourceDocument,
    parse_numeric_value,
    verify_span,
)

DEFAULT_API_BASE = "https://api.lanius.ai"
DEFAULT_MODEL = "osp-gen1"
DEFAULT_EFFORT = "auto"
DEFAULT_MAX_CALLS = 5
DEFAULT_TIMEOUT_SECONDS = 60.0


class LiveModeError(RuntimeError):
    """Raised when live mode cannot safely run (missing key, cap exceeded, API/network failure)."""


@dataclass(frozen=True)
class LiveBatchTelemetry:
    source_id: str
    request_id: str | None
    model: str | None
    lane: str | None
    network_latency_ms: float
    provider_latency_ms: float | None
    input_tokens: int | None
    amount_nano_usd: int | None
    measured_cost_usd: float | None
    price_version: str | None
    billing_status: str | None


@dataclass(frozen=True)
class LiveRunResult:
    findings: list[FindingRecord]
    batches: list[LiveBatchTelemetry]
    total_calls: int
    total_input_tokens: int | None
    total_measured_cost_usd: float | None
    model: str | None


def _redact_secret(text: str, secret: str) -> str:
    """Redact any accidental echo of the API key from error strings."""
    if secret and secret in text:
        return text.replace(secret, "[REDACTED]")
    return text


def _default_http_post(
    url: str,
    headers: dict[str, str],
    body: bytes,
    timeout: float,
) -> tuple[int, bytes]:
    req = urllib.request.Request(url=url, data=body, headers=headers, method="POST")
    auth_header = headers.get("Authorization", "")
    secret = auth_header.removeprefix("Bearer ").strip() if auth_header else ""
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return int(resp.status), resp.read()
    except urllib.error.HTTPError as exc:
        err_body = exc.read()
        code = int(exc.code)
        detail = _redact_secret(_format_safe_error_envelope(code, err_body), secret)
        raise LiveModeError(detail) from None
    except urllib.error.URLError as exc:
        reason = _redact_secret(str(exc.reason), secret)
        raise LiveModeError(
            f"Live Lanius API network error (no fallback to fixture mode): {reason}"
        ) from None


def _format_safe_error_envelope(status_code: int, raw_body: bytes) -> str:
    """Parse the Lanius error envelope without ever exposing credentials."""
    try:
        payload = json.loads(raw_body.decode("utf-8", errors="replace"))
        req_id = payload.get("request_id")
        err = payload.get("error") if isinstance(payload.get("error"), dict) else {}
        err_code = err.get("code", "unknown_error")
        err_msg = err.get("message", "request rejected")
        req_part = f" (request_id={req_id})" if req_id else ""
        return f"Live Lanius API HTTP {status_code} [{err_code}]: {err_msg}{req_part}"
    except (ValueError, TypeError):
        return f"Live Lanius API HTTP {status_code}: request failed"


def run_live_extraction(
    sources: dict[str, SourceDocument],
    cases: list[QuestionCase],
    *,
    max_calls: int = DEFAULT_MAX_CALLS,
    model: str = DEFAULT_MODEL,
    effort: str = DEFAULT_EFFORT,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    api_base: str | None = None,
    http_post: Callable[[str, dict[str, str], bytes, float], tuple[int, bytes]] | None = None,
) -> LiveRunResult:
    """Call POST /v1/extract_batch once per filing and verify all returned spans client-side."""
    api_key = os.environ.get("LANIUS_API_KEY", "").strip()
    if not api_key:
        raise LiveModeError(
            "LANIUS_API_KEY environment variable is not set. "
            "Export LANIUS_API_KEY to opt into --mode live, or run --mode fixture for offline replay. "
            "Live mode never falls back to fixture mode."
        )

    if max_calls < 1:
        raise LiveModeError(f"--max-calls must be >= 1, got {max_calls}")

    # Group cases by source_id while preserving deterministic manifest order.
    grouped_cases: dict[str, list[QuestionCase]] = {}
    for case in cases:
        grouped_cases.setdefault(case.source_id, []).append(case)

    required_calls = len(grouped_cases)
    if required_calls > max_calls:
        raise LiveModeError(
            f"Requested {required_calls} live API batch calls (one per filing), "
            f"which exceeds --max-calls={max_calls}. Raise --max-calls explicitly to proceed."
        )

    resolved_base = (api_base or os.environ.get("LANIUS_API_BASE") or DEFAULT_API_BASE).rstrip("/")
    endpoint = f"{resolved_base}/v1/extract_batch"
    poster = http_post or _default_http_post

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    findings_by_case: dict[str, FindingRecord] = {}
    batches: list[LiveBatchTelemetry] = []
    observed_model: str | None = None

    for source_id, source_cases in grouped_cases.items():
        src = sources[source_id]
        request_payload = {
            "model": model,
            "effort": effort,
            "return_evidence": True,
            "sources": [
                {
                    "source_id": src.source_id,
                    "name": src.path,
                    "text": src.full_text,
                }
            ],
            "questions": [c.question for c in source_cases],
        }
        body_bytes = json.dumps(request_payload, ensure_ascii=False).encode("utf-8")

        t0 = time.perf_counter()
        status_code, resp_bytes = poster(endpoint, headers, body_bytes, timeout_seconds)
        network_ms = (time.perf_counter() - t0) * 1000.0

        if status_code != 200:
            raise LiveModeError(
                _redact_secret(_format_safe_error_envelope(status_code, resp_bytes), api_key)
            )

        try:
            resp = json.loads(resp_bytes.decode("utf-8"))
        except ValueError as exc:
            raise LiveModeError(f"Invalid JSON from Lanius API: {exc}") from None

        results = resp.get("results")
        if not isinstance(results, list) or len(results) != len(source_cases):
            raise LiveModeError(
                f"Unexpected /v1/extract_batch result count for {source_id}: "
                f"expected {len(source_cases)}, got {len(results) if isinstance(results, list) else type(results).__name__}"
            )

        observed_model = resp.get("model") or observed_model
        billing = resp.get("billing") if isinstance(resp.get("billing"), dict) else {}
        input_tokens = billing.get("input_tokens")
        amount_nano_usd = billing.get("amount_nano_usd")
        measured_cost = (
            float(amount_nano_usd) / 1e9 if isinstance(amount_nano_usd, (int, float)) else None
        )

        # Collect provider latency if reported in diagnostics.
        provider_latencies = [
            r["diagnostics"]["latency_ms"]
            for r in results
            if isinstance(r, dict)
            and isinstance(r.get("diagnostics"), dict)
            and isinstance(r["diagnostics"].get("latency_ms"), (int, float))
        ]
        provider_ms = float(sum(provider_latencies)) if provider_latencies else None

        batches.append(
            LiveBatchTelemetry(
                source_id=source_id,
                request_id=resp.get("request_id"),
                model=resp.get("model"),
                lane=resp.get("lane"),
                network_latency_ms=round(network_ms, 2),
                provider_latency_ms=round(provider_ms, 2) if provider_ms is not None else None,
                input_tokens=int(input_tokens) if isinstance(input_tokens, int) else None,
                amount_nano_usd=int(amount_nano_usd) if isinstance(amount_nano_usd, int) else None,
                measured_cost_usd=measured_cost,
                price_version=billing.get("price_version"),
                billing_status=billing.get("status"),
            )
        )

        for case, item in zip(source_cases, results, strict=True):
            findings_by_case[case.case_id] = _parse_live_item(src, case, item)

    ordered_findings = [findings_by_case[c.case_id] for c in cases]
    token_values = [b.input_tokens for b in batches if b.input_tokens is not None]
    cost_values = [b.measured_cost_usd for b in batches if b.measured_cost_usd is not None]

    return LiveRunResult(
        findings=ordered_findings,
        batches=batches,
        total_calls=len(batches),
        total_input_tokens=sum(token_values) if len(token_values) == len(batches) else None,
        total_measured_cost_usd=sum(cost_values) if len(cost_values) == len(batches) else None,
        model=observed_model or model,
    )


def _parse_live_item(
    src: SourceDocument,
    case: QuestionCase,
    item: dict[str, Any],
) -> FindingRecord:
    """Convert one /v1/extract_batch item into a client-verified FindingRecord."""
    api_status = str(item.get("status", "error"))
    raw_spans = item.get("spans") or []

    if api_status in ("empty", "insufficient") and not raw_spans:
        return FindingRecord(
            case_id=case.case_id,
            source_id=case.source_id,
            field_name=case.field_name,
            question=case.question,
            status="abstained",
            value_num=None,
            value_text=None,
            value_unit=case.unit,
            spans=(),
        )

    if api_status not in ("answered", "partial"):
        return FindingRecord(
            case_id=case.case_id,
            source_id=case.source_id,
            field_name=case.field_name,
            question=case.question,
            status="error",
            value_num=None,
            value_text=None,
            value_unit=case.unit,
            spans=(),
            error_detail=f"unexpected_api_status:{api_status}",
        )

    if not raw_spans:
        return FindingRecord(
            case_id=case.case_id,
            source_id=case.source_id,
            field_name=case.field_name,
            question=case.question,
            status="error",
            value_num=None,
            value_text=None,
            value_unit=case.unit,
            spans=(),
            error_detail=f"missing_spans_for_status:{api_status}",
        )

    top = raw_spans[0]
    candidate = EvidenceSpan(
        span_id=f"live_{case.case_id.replace('::', '_')}_primary",
        case_id=case.case_id,
        source_id=str(top.get("source_id", src.source_id)),
        span_role="primary",
        submitted_text_digest=src.sha256_digest,
        char_start=top.get("start"),
        char_end=top.get("end"),
        quoted_text=str(top.get("text", "")),
    )
    verified = verify_span(src.full_text, src.sha256_digest, candidate)
    if not verified.is_valid_slice or verified.source_id != src.source_id:
        return FindingRecord(
            case_id=case.case_id,
            source_id=case.source_id,
            field_name=case.field_name,
            question=case.question,
            status="invalid_span",
            value_num=None,
            value_text=None,
            value_unit=case.unit,
            spans=(verified,),
            error_detail=verified.validation_error or "source_id_mismatch",
        )

    val_num, val_text = parse_numeric_value(verified.quoted_text, case.unit)
    return FindingRecord(
        case_id=case.case_id,
        source_id=case.source_id,
        field_name=case.field_name,
        question=case.question,
        status="supported" if val_num is not None else "error",
        value_num=val_num,
        value_text=val_text,
        value_unit=case.unit,
        spans=(verified,),
        error_detail=None if val_num is not None else "unparseable_numeric_quote",
    )

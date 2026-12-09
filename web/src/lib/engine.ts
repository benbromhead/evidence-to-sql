import type {
  AggregateComparisonRow,
  ArmSummary,
  AuditedFindingRow,
  DataMode,
  EvidenceSpan,
  FieldName,
  FindingRecord,
  GoldLabel,
  JoinFanoutRow,
  LiveTelemetry,
  QuestionCase,
  SourceDocument,
  SourceId,
} from '../types';
import {
  FIELD_LABELS,
  loadCases,
  loadGoldLabels,
  loadLiveTelemetry,
  loadRawLiveRecords,
  loadRawSyntheticRecords,
  loadSources,
} from '../data/fixtures';
import { deriveLineRange, spansOverlap, verifySpanSync } from './receipts';

/** Exact regex patterns mirrored from demo/baseline.py */
const BASELINE_FIELD_PATTERNS: Record<FieldName, RegExp> = {
  total_revenue: /total\s+consolidated\s+revenue[^$\n]{0,40}\$([0-9,]+(?:\.[0-9]+)?)\s*million/i,
  total_debt: /total\s+(?:consolidated\s+)?debt[^$\n]{0,50}\$([0-9,]+(?:\.[0-9]+)?)\s*million/i,
  active_credit_facility_limit:
    /revolving\s+credit\s+facility[^$\n]{0,70}\$([0-9,]+(?:\.[0-9]+)?)\s*million/i,
  cash_and_equivalents:
    /cash\s+and\s+cash\s+equivalents[^$\n]{0,40}\$([0-9,]+(?:\.[0-9]+)?)\s*million/i,
  convertible_notes_principal:
    /convertible\s+senior\s+notes[^$\n]{0,70}\$([0-9,]+(?:\.[0-9]+)?)\s*million/i,
  scope3_emissions_tco2e: /Scope\s*3[^0-9\n]{0,50}([0-9,]+(?:\.[0-9]+)?)\s*tCO2e/i,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function runRegexBaseline(
  sources: Record<SourceId, SourceDocument>,
  cases: QuestionCase[],
): FindingRecord[] {
  return cases.map((c, idx) => {
    const src = sources[c.source_id];
    const pattern = BASELINE_FIELD_PATTERNS[c.field_name];
    const match = pattern.exec(src.full_text);
    if (match && typeof match.index === 'number') {
      const rawNum = match[1].replace(/,/g, '');
      const val = Number.parseFloat(rawNum);
      const valText = c.unit === 'USD_M' ? `$${match[1]} million` : `${match[1]} tCO2e`;
      // Convert UTF-16 match index to code-point offset (safe even for astral plane chars)
      const cpStart = Array.from(src.full_text.slice(0, match.index)).length;
      const cpLen = Array.from(match[0]).length;
      const cpEnd = cpStart + cpLen;
      const [lineStart, lineEnd] = deriveLineRange(src.full_text, cpStart, cpEnd);
      return {
        row_order: idx + 1,
        case_id: c.case_id,
        source_id: c.source_id,
        field_name: c.field_name,
        question: c.question,
        status: 'extracted_unverified',
        value_num: val,
        value_text: valText,
        value_unit: c.unit,
        spans: [], // Baseline emits zero verifiable receipts
        regex_match_preview: {
          char_start: cpStart,
          char_end: cpEnd,
          line_start: lineStart,
          line_end: lineEnd,
          matched_text: match[0],
        },
      };
    }
    return {
      row_order: idx + 1,
      case_id: c.case_id,
      source_id: c.source_id,
      field_name: c.field_name,
      question: c.question,
      status: 'coerced_zero',
      value_num: 0.0,
      value_text: c.unit === 'USD_M' ? '$0.0 million' : '0 tCO2e',
      value_unit: c.unit,
      spans: [],
      regex_match_preview: null,
    };
  });
}

function formatEvidencePath(sourcePath: string, sp: EvidenceSpan | null): string | null {
  if (!sp || sp.line_start === null || sp.line_end === null) return null;
  return `${sourcePath}:L${sp.line_start}-L${sp.line_end} [${sp.char_start}:${sp.char_end}]`;
}

export function evaluateArm(
  findings: FindingRecord[],
  goldLabels: Record<string, GoldLabel>,
  arm: string,
  label: string,
): ArmSummary {
  let expectedSupported = 0;
  let expectedAbstained = 0;
  let emittedNonNull = 0;
  let validSpanCount = 0;
  let rightEvidenceCount = 0;
  let valueMatchSupportedCount = 0;
  let correctAbstentionCount = 0;
  let falseAbstentionCount = 0;
  let wrongEvidenceValidSpanCount = 0;
  let unverifiedValueCount = 0;
  let errorOrInvalidCount = 0;
  let supportedAnswered = 0;

  for (const rec of findings) {
    const gold = goldLabels[rec.case_id];
    const primary = rec.spans.find((s) => s.span_role === 'primary') ?? null;
    const abstained =
      rec.status === 'abstained' && rec.value_num === null && rec.value_text === null;
    const hasValue = rec.value_num !== null || rec.value_text !== null;

    if (hasValue) emittedNonNull += 1;

    let validSpan: boolean | null;
    if (primary) {
      validSpan = primary.is_valid_slice;
    } else if (hasValue) {
      validSpan = false;
    } else {
      validSpan = null;
    }

    if (validSpan === true) validSpanCount += 1;

    if (gold.expected_status === 'abstained') {
      expectedAbstained += 1;
      if (abstained) {
        correctAbstentionCount += 1;
      } else if (rec.status === 'coerced_zero') {
        unverifiedValueCount += 1;
      } else if (rec.status === 'error' || rec.status === 'invalid_span') {
        errorOrInvalidCount += 1;
      } else if (validSpan === false) {
        unverifiedValueCount += 1;
      }
    } else {
      expectedSupported += 1;
      if (hasValue) supportedAnswered += 1;
      const expNum = gold.expected_value_num ?? 0;
      const valOk = rec.value_num !== null && Math.abs(rec.value_num - expNum) <= 1e-6;
      if (valOk) valueMatchSupportedCount += 1;

      if (rec.status === 'error' || rec.status === 'invalid_span') {
        errorOrInvalidCount += 1;
      } else if (abstained) {
        falseAbstentionCount += 1;
      } else if (
        validSpan === true &&
        primary &&
        gold.expected_char_start !== null &&
        gold.expected_char_end !== null &&
        gold.required_span_substring !== null
      ) {
        const hitsGold =
          spansOverlap(
            primary.char_start,
            primary.char_end,
            gold.expected_char_start,
            gold.expected_char_end,
          ) && primary.quoted_text.includes(gold.required_span_substring);
        if (valOk && hitsGold) {
          rightEvidenceCount += 1;
        } else {
          wrongEvidenceValidSpanCount += 1;
        }
      } else {
        unverifiedValueCount += 1;
      }
    }
  }

  return {
    arm,
    label,
    total_cases: findings.length,
    expected_supported: expectedSupported,
    expected_abstained: expectedAbstained,
    emitted_non_null: emittedNonNull,
    valid_span_count: validSpanCount,
    right_evidence_count: rightEvidenceCount,
    value_match_supported_count: valueMatchSupportedCount,
    correct_abstention_count: correctAbstentionCount,
    false_abstention_count: falseAbstentionCount,
    wrong_evidence_valid_span_count: wrongEvidenceValidSpanCount,
    unverified_value_count: unverifiedValueCount,
    error_or_invalid_count: errorOrInvalidCount,
    evidence_recall: expectedSupported > 0 ? rightEvidenceCount / expectedSupported : 0,
    abstention_accuracy: expectedAbstained > 0 ? correctAbstentionCount / expectedAbstained : 0,
    supported_coverage: expectedSupported > 0 ? supportedAnswered / expectedSupported : 0,
  };
}

export interface AuditDataset {
  mode: DataMode;
  liveTelemetry: LiveTelemetry | null;
  sources: Record<SourceId, SourceDocument>;
  cases: QuestionCase[];
  goldLabels: Record<string, GoldLabel>;
  receiptFindings: FindingRecord[];
  baselineFindings: FindingRecord[];
  auditedRows: AuditedFindingRow[];
  joinFanout: JoinFanoutRow[];
  aggregates: AggregateComparisonRow[];
  receiptSummary: ArmSummary;
  baselineSummary: ArmSummary;
  allSpans: EvidenceSpan[];
}

export function buildAuditDataset(mode: DataMode = 'live'): AuditDataset {
  const sources = loadSources();
  const cases = loadCases();
  const goldLabels = loadGoldLabels();
  const rawRecords = mode === 'live' ? loadRawLiveRecords() : loadRawSyntheticRecords();
  const liveTelemetry = mode === 'live' ? loadLiveTelemetry() : null;
  const rawById = new Map(rawRecords.map((r) => [r.case_id, r]));

  const receiptFindings: FindingRecord[] = cases.map((c, idx) => {
    const raw = rawById.get(c.case_id);
    if (!raw) {
      return {
        row_order: idx + 1,
        case_id: c.case_id,
        source_id: c.source_id,
        field_name: c.field_name,
        question: c.question,
        status: 'error',
        value_num: null,
        value_text: null,
        value_unit: c.unit,
        spans: [],
      };
    }
    const src = sources[c.source_id];
    const verifiedSpans = raw.spans.map((sp) =>
      verifySpanSync(src.full_text, src.sha256_digest, {
        ...sp,
        case_id: c.case_id,
      }),
    );
    const primary = verifiedSpans.find((s) => s.span_role === 'primary');
    const status =
      raw.status === 'supported' && (!primary || !primary.is_valid_slice)
        ? 'invalid_span'
        : raw.status;

    return {
      row_order: idx + 1,
      case_id: c.case_id,
      source_id: c.source_id,
      field_name: c.field_name,
      question: c.question,
      status,
      value_num: raw.value_num,
      value_text: raw.value_text,
      value_unit: raw.value_unit,
      spans: verifiedSpans,
    };
  });

  const baselineFindings = runRegexBaseline(sources, cases);
  const baselineById = new Map(baselineFindings.map((b) => [b.case_id, b]));
  const allSpans = receiptFindings.flatMap((f) => f.spans);

  const auditedRows: AuditedFindingRow[] = receiptFindings.map((f) => {
    const src = sources[f.source_id];
    const primary = f.spans.find((s) => s.span_role === 'primary') ?? null;
    const stale = f.spans.find((s) => s.span_role === 'stale_duplicate') ?? null;
    const baseline = baselineById.get(f.case_id)!;
    const gold = goldLabels[f.case_id];

    let driftReason: string | null = null;
    if (f.status === 'abstained' && baseline.status === 'coerced_zero') {
      driftReason = 'Coerced missing NULL to 0.0';
    } else if (f.status === 'abstained' && baseline.value_num !== null) {
      driftReason = `False positive on retired facility (${baseline.value_text})`;
    } else if (
      f.value_num !== null &&
      baseline.value_num !== null &&
      Math.abs(f.value_num - baseline.value_num) > 1e-6
    ) {
      if (gold.trap_category === 'stale_duplicate_note') {
        driftReason = `Grabbed stale note (${baseline.value_text} vs ${f.value_text})`;
      } else if (gold.trap_category === 'legacy_facility') {
        driftReason = `Grabbed legacy facility (${baseline.value_text} vs ${f.value_text})`;
      } else {
        driftReason = `Value mismatch (${baseline.value_text} vs ${f.value_text})`;
      }
    }

    return {
      row_order: f.row_order,
      case_id: f.case_id,
      source_id: f.source_id,
      issuer: src.issuer,
      short_name: src.short_name,
      field_name: f.field_name,
      question: f.question,
      status: f.status,
      value_num: f.value_num,
      value_text: f.value_text,
      value_unit: f.value_unit,
      source_path: src.path,
      source_version: src.version,
      source_digest: src.sha256_digest,
      primary_span: primary,
      evidence_path: formatEvidencePath(src.path, primary),
      exact_quote: primary ? primary.quoted_text : null,
      sql_slice_verified: primary ? primary.is_valid_slice : null,
      stale_span: stale,
      stale_duplicate_path: formatEvidencePath(src.path, stale),
      stale_duplicate_quote: stale ? stale.quoted_text : null,
      baseline,
      gold,
      has_baseline_drift: driftReason !== null,
      drift_reason: driftReason,
    };
  });

  // Compute exact join_fanout_demo.sql results directly from tables
  let unsafeRows = 0;
  let unsafeDebtSum = 0;
  let safeRows = 0;
  let safeDebtSum = 0;

  for (const f of receiptFindings) {
    const matchingSpans = allSpans.filter((sp) => sp.case_id === f.case_id);
    const unsafeCount = Math.max(1, matchingSpans.length);
    unsafeRows += unsafeCount;
    if (f.field_name === 'total_debt' && f.value_num !== null) {
      unsafeDebtSum += f.value_num * unsafeCount;
    }

    const primarySpans = matchingSpans.filter((sp) => sp.span_role === 'primary');
    const safeCount = Math.max(1, primarySpans.length);
    safeRows += safeCount;
    if (f.field_name === 'total_debt' && f.value_num !== null) {
      safeDebtSum += f.value_num * safeCount;
    }
  }

  const joinFanout: JoinFanoutRow[] = [
    {
      join_strategy: 'unsafe_unfiltered_left_join',
      label: 'Unsafe Unfiltered LEFT JOIN',
      total_rows: unsafeRows,
      sum_total_debt_usd_m: round2(unsafeDebtSum),
      delta_rows: unsafeRows - safeRows,
      delta_debt_usd_m: round2(unsafeDebtSum - safeDebtSum),
    },
    {
      join_strategy: 'role_scoped_primary_join',
      label: 'Role-Scoped Primary Join',
      total_rows: safeRows,
      sum_total_debt_usd_m: round2(safeDebtSum),
      delta_rows: 0,
      delta_debt_usd_m: 0,
    },
  ];

  // Compute exact SQL aggregates per field (ordered alphabetically by field_name like DuckDB)
  const fieldNames = (Object.keys(FIELD_LABELS) as FieldName[]).sort();
  const aggregates: AggregateComparisonRow[] = fieldNames.map((fieldName) => {
    const rRows = receiptFindings.filter((r) => r.field_name === fieldName);
    const bRows = baselineFindings.filter((b) => b.field_name === fieldName);
    const unit = rRows[0].value_unit;

    const rNums = rRows.map((r) => r.value_num).filter((v): v is number => v !== null);
    const bNums = bRows.map((b) => b.value_num).filter((v): v is number => v !== null);

    const rSum = round2(rNums.reduce((acc, v) => acc + v, 0));
    const rAvg = rNums.length > 0 ? round2(rSum / rNums.length) : 0;
    const bSum = round2(bNums.reduce((acc, v) => acc + v, 0));
    const bAvg = bNums.length > 0 ? round2(bSum / bNums.length) : 0;
    const avgDriftPct = rAvg !== 0 ? round2(((bAvg - rAvg) / rAvg) * 100) : 0;

    return {
      field_name: fieldName,
      label: FIELD_LABELS[fieldName],
      unit,
      receipt_non_null_n: rNums.length,
      receipt_sum: rSum,
      receipt_avg: rAvg,
      baseline_non_null_n: bNums.length,
      baseline_sum: bSum,
      baseline_avg: bAvg,
      avg_drift_pct: avgDriftPct,
    };
  });

  const receiptSummary = evaluateArm(
    receiptFindings,
    goldLabels,
    'receipt_stream_duckdb',
    'Receipt Stream (DuckDB)',
  );
  const baselineSummary = evaluateArm(
    baselineFindings,
    goldLabels,
    'regex_naive_baseline',
    'Naive Regex Baseline',
  );

  return {
    mode,
    liveTelemetry,
    sources,
    cases,
    goldLabels,
    receiptFindings,
    baselineFindings,
    auditedRows,
    joinFanout,
    aggregates,
    receiptSummary,
    baselineSummary,
    allSpans,
  };
}

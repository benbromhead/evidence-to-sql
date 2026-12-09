import manifestJson from '../../../fixtures/manifest.json';
import syntheticReceiptsJson from '../../../fixtures/synthetic_receipts.json';
import goldLabelsJson from '../../../fixtures/gold_labels.json';
import auroraRaw from '../../../fixtures/filings/filing_aurora_2025.txt?raw';
import meridianRaw from '../../../fixtures/filings/filing_meridian_2025.txt?raw';
import solsticeRaw from '../../../fixtures/filings/filing_solstice_2025.txt?raw';
import auditedFindingsSql from '../../../demo/queries/audited_findings.sql?raw';
import joinFanoutSql from '../../../demo/queries/join_fanout_demo.sql?raw';

import type {
  FieldName,
  GoldLabel,
  QuestionCase,
  SourceDocument,
  SourceId,
  SpanRole,
} from '../types';
import { codePointsOf, normalizeText, utf8ByteLength } from '../lib/receipts';

const RAW_FILINGS: Record<SourceId, string> = {
  aurora_fy2025: auroraRaw,
  meridian_fy2025: meridianRaw,
  solstice_fy2025: solsticeRaw,
};

const SHORT_NAMES: Record<SourceId, string> = {
  aurora_fy2025: 'Aurora',
  meridian_fy2025: 'Meridian',
  solstice_fy2025: 'Solstice',
};

export const FIELD_LABELS: Record<FieldName, string> = {
  total_revenue: 'Total Revenue',
  total_debt: 'Total Debt',
  active_credit_facility_limit: 'Active Credit Facility',
  cash_and_equivalents: 'Cash & Equivalents',
  convertible_notes_principal: 'Convertible Notes',
  scope3_emissions_tco2e: 'Scope 3 Emissions',
};

export const FIXTURE_META = {
  fixture_id: manifestJson.fixture_id,
  schema_version: manifestJson.schema_version,
  description: manifestJson.description,
  replay_type: syntheticReceiptsJson.replay_type,
  notice: syntheticReceiptsJson.notice,
  model: syntheticReceiptsJson.model as string | null,
  version: syntheticReceiptsJson.version,
};

export const SQL_FILES = {
  audited_findings: auditedFindingsSql.trim(),
  join_fanout_demo: joinFanoutSql.trim(),
  null_vs_zero_avg: `-- Aggregate impact: NULL-preserving receipts vs 0-coerced baseline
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
SELECT * FROM field_stats
ORDER BY field_name ASC;`,
  stale_duplicates_audit: `-- Reported FY2025 debt beside stale/comparative duplicate notes (same single SELECT)
SELECT
    f.case_id,
    s.issuer,
    f.value_text AS reported_fy2025_value,
    p.line_start AS primary_line,
    p.quoted_text AS primary_quote,
    d.line_start AS stale_note_line,
    d.quoted_text AS stale_duplicate_quote
FROM findings AS f
INNER JOIN sources AS s ON f.source_id = s.source_id
INNER JOIN evidence_spans AS p
    ON f.case_id = p.case_id AND p.span_role = 'primary'
INNER JOIN evidence_spans AS d
    ON f.case_id = d.case_id AND d.span_role = 'stale_duplicate'
ORDER BY f.row_order ASC;`,
};

export interface RawSyntheticRecord {
  case_id: string;
  source_id: SourceId;
  field_name: FieldName;
  status: 'supported' | 'abstained';
  value_num: number | null;
  value_text: string | null;
  value_unit: 'USD_M' | 'tCO2e';
  spans: Array<{
    span_id: string;
    span_role: SpanRole;
    source_id: SourceId;
    submitted_text_digest: string;
    char_start: number;
    char_end: number;
    quoted_text: string;
  }>;
}

export function loadSources(): Record<SourceId, SourceDocument> {
  const result = {} as Record<SourceId, SourceDocument>;
  for (const entry of manifestJson.sources) {
    const id = entry.source_id as SourceId;
    const fullText = normalizeText(RAW_FILINGS[id]);
    result[id] = {
      source_id: id,
      issuer: entry.issuer,
      short_name: SHORT_NAMES[id],
      fiscal_year: entry.fiscal_year,
      version: entry.version,
      path: entry.path,
      sha256_digest: entry.sha256_digest,
      char_len: codePointsOf(fullText).length,
      utf8_byte_len: utf8ByteLength(fullText),
      full_text: fullText,
    };
  }
  return result;
}

export function loadCases(): QuestionCase[] {
  return manifestJson.cases.map((c) => ({
    case_id: c.case_id,
    source_id: c.source_id as SourceId,
    field_name: c.field_name as FieldName,
    unit: c.unit as 'USD_M' | 'tCO2e',
    question: c.question,
  }));
}

export function loadGoldLabels(): Record<string, GoldLabel> {
  return goldLabelsJson.labels as Record<string, GoldLabel>;
}

export function loadRawSyntheticRecords(): RawSyntheticRecord[] {
  return syntheticReceiptsJson.records as RawSyntheticRecord[];
}

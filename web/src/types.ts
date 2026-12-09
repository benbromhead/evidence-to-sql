export type DataMode = 'live' | 'fixture';

export interface LiveBatchTelemetry {
  source_id: SourceId;
  request_id: string;
  model: string;
  lane: string;
  network_latency_ms: number;
  provider_latency_ms: number;
  input_tokens: number;
  amount_nano_usd: number;
  measured_cost_usd: number;
  price_version: string;
  billing_status: string;
}

export interface LiveTelemetry {
  run_date: string;
  run_label: string;
  model: string;
  total_calls: number;
  total_input_tokens: number;
  total_measured_cost_usd: number;
  receipt_pipeline_ms: number;
  baseline_local_ms: number;
  total_provider_latency_ms: number;
  warm_network_latency_avg_ms: number;
  warm_provider_latency_avg_ms: number;
  cold_start_network_ms: number;
  cold_start_provider_ms: number;
  batches: LiveBatchTelemetry[];
}

export type SpanRole = 'primary' | 'stale_duplicate';

export type FindingStatus =
  | 'supported'
  | 'abstained'
  | 'invalid_span'
  | 'error'
  | 'extracted_unverified'
  | 'coerced_zero';

export type FieldName =
  | 'total_revenue'
  | 'total_debt'
  | 'active_credit_facility_limit'
  | 'cash_and_equivalents'
  | 'convertible_notes_principal'
  | 'scope3_emissions_tco2e';

export type SourceId = 'aurora_fy2025' | 'meridian_fy2025' | 'solstice_fy2025';

export interface SourceDocument {
  source_id: SourceId;
  issuer: string;
  short_name: string;
  fiscal_year: number;
  version: string;
  path: string;
  sha256_digest: string;
  char_len: number;
  utf8_byte_len: number;
  full_text: string;
}

export interface QuestionCase {
  case_id: string;
  source_id: SourceId;
  field_name: FieldName;
  unit: 'USD_M' | 'tCO2e';
  question: string;
}

export interface EvidenceSpan {
  span_id: string;
  case_id: string;
  source_id: SourceId;
  span_role: SpanRole;
  submitted_text_digest: string;
  char_start: number;
  char_end: number;
  quoted_text: string;
  line_start: number | null;
  line_end: number | null;
  is_valid_slice: boolean;
  validation_error: string | null;
}

export interface FindingRecord {
  row_order: number;
  case_id: string;
  source_id: SourceId;
  field_name: FieldName;
  question: string;
  status: FindingStatus;
  value_num: number | null;
  value_text: string | null;
  value_unit: 'USD_M' | 'tCO2e';
  spans: EvidenceSpan[];
  /** Diagnostic-only preview of where naive regex matched (NOT a verified receipt). */
  regex_match_preview?: {
    char_start: number;
    char_end: number;
    line_start: number;
    line_end: number;
    matched_text: string;
  } | null;
}

export interface GoldLabel {
  expected_status: 'supported' | 'abstained';
  expected_value_num: number | null;
  expected_value_text: string | null;
  expected_unit: 'USD_M' | 'tCO2e';
  required_span_substring: string | null;
  expected_char_start: number | null;
  expected_char_end: number | null;
  trap_category: string;
  trap_note?: string;
}

export interface AuditedFindingRow {
  row_order: number;
  case_id: string;
  source_id: SourceId;
  issuer: string;
  short_name: string;
  field_name: FieldName;
  question: string;
  status: FindingStatus;
  value_num: number | null;
  value_text: string | null;
  value_unit: 'USD_M' | 'tCO2e';
  source_path: string;
  source_version: string;
  source_digest: string;
  primary_span: EvidenceSpan | null;
  evidence_path: string | null;
  exact_quote: string | null;
  sql_slice_verified: boolean | null;
  stale_span: EvidenceSpan | null;
  stale_duplicate_path: string | null;
  stale_duplicate_quote: string | null;
  baseline: FindingRecord;
  gold: GoldLabel;
  has_baseline_drift: boolean;
  drift_reason: string | null;
}

export interface JoinFanoutRow {
  join_strategy: 'unsafe_unfiltered_left_join' | 'role_scoped_primary_join';
  label: string;
  total_rows: number;
  sum_total_debt_usd_m: number;
  delta_rows: number;
  delta_debt_usd_m: number;
}

export interface AggregateComparisonRow {
  field_name: FieldName;
  label: string;
  unit: 'USD_M' | 'tCO2e';
  receipt_non_null_n: number;
  receipt_sum: number;
  receipt_avg: number;
  baseline_non_null_n: number;
  baseline_sum: number;
  baseline_avg: number;
  avg_drift_pct: number;
}

export interface ArmSummary {
  arm: string;
  label: string;
  total_cases: number;
  expected_supported: number;
  expected_abstained: number;
  emitted_non_null: number;
  valid_span_count: number;
  right_evidence_count: number;
  value_match_supported_count: number;
  correct_abstention_count: number;
  false_abstention_count: number;
  wrong_evidence_valid_span_count: number;
  unverified_value_count: number;
  error_or_invalid_count: number;
  evidence_recall: number;
  abstention_accuracy: number;
  supported_coverage: number;
}

export interface ReceiptVerificationResult {
  digest_matches: boolean;
  computed_digest: string;
  digest_engine: 'webcrypto' | 'fallback-ts';
  bounds_valid: boolean;
  slice_matches: boolean;
  actual_slice: string;
  line_start: number | null;
  line_end: number | null;
  is_valid_slice: boolean;
  validation_error: string | null;
  utf8_byte_start: number | null;
  utf8_byte_end: number | null;
  byte_vs_cp_delta_start: number | null;
  multibyte_chars_before_start: string[];
  gold_evaluation: {
    case_id: string | null;
    valid_span: boolean;
    right_evidence: boolean | null;
    outcome: string;
  } | null;
}

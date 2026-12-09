import type { EvidenceSpan, GoldLabel, ReceiptVerificationResult } from '../types';
import { sha256Digest } from './sha256';

export function normalizeText(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function codePointsOf(text: string): string[] {
  return Array.from(text);
}

export function sliceCodePoints(text: string, start: number, end: number): string {
  return Array.from(text).slice(start, end).join('');
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function deriveLineRange(
  normalizedText: string,
  start: number,
  end: number,
): [number, number] {
  const cps = Array.from(normalizedText);
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    throw new Error('start and end must be integers');
  }
  if (!(0 <= start && start < end && end <= cps.length)) {
    throw new Error(`Invalid half-open span [${start}, ${end}) for length ${cps.length}`);
  }
  let lineStart = 1;
  for (let i = 0; i < start; i += 1) {
    if (cps[i] === '\n') lineStart += 1;
  }
  let lineEnd = lineStart;
  for (let i = start; i < end - 1; i += 1) {
    if (cps[i] === '\n') lineEnd += 1;
  }
  return [lineStart, lineEnd];
}

export function verifySpanSync(
  normalizedText: string,
  expectedDigest: string,
  span: Omit<EvidenceSpan, 'line_start' | 'line_end' | 'is_valid_slice' | 'validation_error'>,
): EvidenceSpan {
  if (span.submitted_text_digest !== expectedDigest) {
    return {
      ...span,
      line_start: null,
      line_end: null,
      is_valid_slice: false,
      validation_error: 'digest_mismatch',
    };
  }
  const cps = Array.from(normalizedText);
  if (
    !Number.isInteger(span.char_start) ||
    !Number.isInteger(span.char_end) ||
    !(0 <= span.char_start && span.char_start < span.char_end && span.char_end <= cps.length)
  ) {
    return {
      ...span,
      line_start: null,
      line_end: null,
      is_valid_slice: false,
      validation_error: 'offsets_out_of_bounds',
    };
  }
  const actualSlice = cps.slice(span.char_start, span.char_end).join('');
  if (actualSlice !== span.quoted_text) {
    return {
      ...span,
      line_start: null,
      line_end: null,
      is_valid_slice: false,
      validation_error: 'slice_text_mismatch',
    };
  }
  const [lineStart, lineEnd] = deriveLineRange(normalizedText, span.char_start, span.char_end);
  return {
    ...span,
    line_start: lineStart,
    line_end: lineEnd,
    is_valid_slice: true,
    validation_error: null,
  };
}

export function spansOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return Math.max(aStart, bStart) < Math.min(aEnd, bEnd);
}

export async function verifyReceiptInteractive(params: {
  normalizedText: string;
  expectedDigest: string;
  submittedDigest: string;
  charStart: number;
  charEnd: number;
  quotedText: string;
  goldCaseId?: string | null;
  goldLabel?: GoldLabel | null;
}): Promise<ReceiptVerificationResult> {
  const { digest: computedDigest, engine } = await sha256Digest(params.normalizedText);
  const digestMatches =
    params.submittedDigest === params.expectedDigest && computedDigest === params.expectedDigest;

  const cps = Array.from(params.normalizedText);
  const boundsValid =
    Number.isInteger(params.charStart) &&
    Number.isInteger(params.charEnd) &&
    0 <= params.charStart &&
    params.charStart < params.charEnd &&
    params.charEnd <= cps.length;

  const actualSlice = boundsValid ? cps.slice(params.charStart, params.charEnd).join('') : '';
  const sliceMatches = boundsValid && actualSlice === params.quotedText;

  let lineStart: number | null = null;
  let lineEnd: number | null = null;
  if (boundsValid) {
    [lineStart, lineEnd] = deriveLineRange(params.normalizedText, params.charStart, params.charEnd);
  }

  let validationError: string | null = null;
  if (!digestMatches) {
    validationError = 'digest_mismatch';
  } else if (!boundsValid) {
    validationError = 'offsets_out_of_bounds';
  } else if (!sliceMatches) {
    validationError = 'slice_text_mismatch';
  }

  const isValidSlice = digestMatches && boundsValid && sliceMatches;

  let utf8ByteStart: number | null = null;
  let utf8ByteEnd: number | null = null;
  let byteVsCpDeltaStart: number | null = null;
  const multibyteChars: string[] = [];

  if (boundsValid) {
    const prefixText = cps.slice(0, params.charStart).join('');
    const spanText = cps.slice(params.charStart, params.charEnd).join('');
    utf8ByteStart = utf8ByteLength(prefixText);
    utf8ByteEnd = utf8ByteStart + utf8ByteLength(spanText);
    byteVsCpDeltaStart = utf8ByteStart - params.charStart;

    const seen = new Set<string>();
    for (const ch of cps.slice(0, params.charStart)) {
      if (utf8ByteLength(ch) > 1 && !seen.has(ch)) {
        seen.add(ch);
        multibyteChars.push(ch);
      }
    }
  }

  let goldEvaluation: ReceiptVerificationResult['gold_evaluation'] = null;
  if (params.goldLabel && params.goldCaseId) {
    const gold = params.goldLabel;
    if (gold.expected_status === 'abstained') {
      goldEvaluation = {
        case_id: params.goldCaseId,
        valid_span: isValidSlice,
        right_evidence: false,
        outcome: isValidSlice ? 'false_positive_on_missing' : 'invalid_span',
      };
    } else if (
      isValidSlice &&
      gold.expected_char_start !== null &&
      gold.expected_char_end !== null &&
      gold.required_span_substring !== null
    ) {
      const hitsGold =
        spansOverlap(params.charStart, params.charEnd, gold.expected_char_start, gold.expected_char_end) &&
        params.quotedText.includes(gold.required_span_substring);
      goldEvaluation = {
        case_id: params.goldCaseId,
        valid_span: true,
        right_evidence: hitsGold,
        outcome: hitsGold ? 'correct_evidence' : 'wrong_evidence_valid_span',
      };
    } else {
      goldEvaluation = {
        case_id: params.goldCaseId,
        valid_span: false,
        right_evidence: false,
        outcome: 'invalid_span',
      };
    }
  }

  return {
    digest_matches: digestMatches,
    computed_digest: computedDigest,
    digest_engine: engine,
    bounds_valid: boundsValid,
    slice_matches: sliceMatches,
    actual_slice: actualSlice,
    line_start: lineStart,
    line_end: lineEnd,
    is_valid_slice: isValidSlice,
    validation_error: validationError,
    utf8_byte_start: utf8ByteStart,
    utf8_byte_end: utf8ByteEnd,
    byte_vs_cp_delta_start: byteVsCpDeltaStart,
    multibyte_chars_before_start: multibyteChars,
    gold_evaluation: goldEvaluation,
  };
}

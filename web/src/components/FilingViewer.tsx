import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  LocateFixed,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { AuditedFindingRow, SourceDocument } from '../types';
import { sha256Digest } from '../lib/sha256';
import type { ArmViewMode } from './FindingsTable';

interface FilingViewerProps {
  row: AuditedFindingRow;
  source: SourceDocument;
  armMode: ArmViewMode;
  onInspectInSandbox: (params: {
    sourceId: SourceDocument['source_id'];
    charStart: number;
    charEnd: number;
    quotedText: string;
    caseId: string;
  }) => void;
}

interface HighlightSpan {
  kind: 'primary' | 'stale' | 'baseline_trap';
  start: number;
  end: number;
  label: string;
  line: number;
}

interface RenderedLine {
  lineNumber: number;
  cpStart: number;
  cpEnd: number;
  segments: Array<{
    text: string;
    highlight: HighlightSpan | null;
  }>;
}

function buildHighlightedLines(fullText: string, highlights: HighlightSpan[]): RenderedLine[] {
  const cps = Array.from(fullText);
  const lines: RenderedLine[] = [];
  let lineNum = 1;
  let lineStartCp = 0;

  const pushLine = (startCp: number, endCp: number) => {
    const active = highlights
      .filter((h) => h.end > startCp && h.start < endCp)
      .sort((a, b) => a.start - b.start);

    const segments: RenderedLine['segments'] = [];
    let cursor = startCp;

    for (const h of active) {
      const segStart = Math.max(startCp, h.start);
      const segEnd = Math.min(endCp, h.end);
      if (segStart > cursor) {
        segments.push({
          text: cps.slice(cursor, segStart).join(''),
          highlight: null,
        });
      }
      if (segEnd > segStart) {
        segments.push({
          text: cps.slice(segStart, segEnd).join(''),
          highlight: h,
        });
        cursor = Math.max(cursor, segEnd);
      }
    }

    if (cursor < endCp) {
      segments.push({
        text: cps.slice(cursor, endCp).join(''),
        highlight: null,
      });
    }

    lines.push({
      lineNumber: lineNum,
      cpStart: startCp,
      cpEnd: endCp,
      segments,
    });
  };

  for (let i = 0; i < cps.length; i += 1) {
    if (cps[i] === '\n') {
      pushLine(lineStartCp, i);
      lineNum += 1;
      lineStartCp = i + 1;
    }
  }
  pushLine(lineStartCp, cps.length);
  return lines;
}

export const FilingViewer: React.FC<FilingViewerProps> = ({
  row,
  source,
  armMode,
  onInspectInSandbox,
}) => {
  const [digestStatus, setDigestStatus] = useState<{
    verified: boolean;
    engine: string;
  } | null>(null);
  const [focusedKind, setFocusedKind] = useState<'primary' | 'stale' | 'baseline_trap'>('primary');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const hasInteractedRef = useRef(false);

  useEffect(() => {
    let active = true;
    sha256Digest(source.full_text).then(({ digest, engine }) => {
      if (active) {
        setDigestStatus({
          verified: digest === source.sha256_digest,
          engine,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [source]);

  const highlights = useMemo<HighlightSpan[]>(() => {
    const list: HighlightSpan[] = [];
    if (row.primary_span && row.primary_span.line_start !== null) {
      list.push({
        kind: 'primary',
        start: row.primary_span.char_start,
        end: row.primary_span.char_end,
        label: `PRIMARY L${row.primary_span.line_start} [${row.primary_span.char_start}:${row.primary_span.char_end}]`,
        line: row.primary_span.line_start,
      });
    }
    if (row.stale_span && row.stale_span.line_start !== null) {
      list.push({
        kind: 'stale',
        start: row.stale_span.char_start,
        end: row.stale_span.char_end,
        label: `STALE DUPLICATE L${row.stale_span.line_start} [${row.stale_span.char_start}:${row.stale_span.char_end}]`,
        line: row.stale_span.line_start,
      });
    }
    if (
      row.has_baseline_drift &&
      row.baseline.regex_match_preview &&
      !row.stale_span
    ) {
      const m = row.baseline.regex_match_preview;
      list.push({
        kind: 'baseline_trap',
        start: m.char_start,
        end: m.char_end,
        label: `REGEX TRAP MATCH L${m.line_start} (unverified)`,
        line: m.line_start,
      });
    }
    return list;
  }, [row]);

  const renderedLines = useMemo(
    () => buildHighlightedLines(source.full_text, highlights),
    [source.full_text, highlights],
  );

  const scrollToKind = (kind: 'primary' | 'stale' | 'baseline_trap' | 'both') => {
    const container = scrollContainerRef.current;
    if (!container) return;
    if (kind === 'both') {
      setFocusedKind('primary');
      const staleEl = container.querySelector('[data-span-kind="stale"]') as HTMLElement | null;
      const primaryEl = container.querySelector('[data-span-kind="primary"]') as HTMLElement | null;
      if (staleEl && primaryEl) {
        const minTop = Math.min(staleEl.offsetTop, primaryEl.offsetTop);
        container.scrollTo({
          top: Math.max(0, minTop - 28),
          behavior: hasInteractedRef.current ? 'smooth' : 'auto',
        });
        return;
      }
    }
    const targetKind = kind === 'both' ? 'primary' : kind;
    setFocusedKind(targetKind);
    const target = container.querySelector(`[data-span-kind="${targetKind}"]`) as HTMLElement | null;
    if (target) {
      const top = Math.max(0, target.offsetTop - container.clientHeight * 0.3);
      container.scrollTo({ top, behavior: hasInteractedRef.current ? 'smooth' : 'auto' });
    }
  };

  useEffect(() => {
    const hasPrimary = highlights.some((h) => h.kind === 'primary');
    const hasStale = highlights.some((h) => h.kind === 'stale');
    const hasTrap = highlights.some((h) => h.kind === 'baseline_trap');

    if (hasPrimary && hasStale && armMode !== 'baseline') {
      scrollToKind('both');
    } else if (armMode === 'baseline' && hasStale) {
      scrollToKind('stale');
    } else if (armMode === 'baseline' && hasTrap) {
      scrollToKind('baseline_trap');
    } else if (hasPrimary) {
      scrollToKind('primary');
    } else if (highlights[0]) {
      scrollToKind(highlights[0].kind);
    } else if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    hasInteractedRef.current = true;
  }, [row.case_id, armMode, highlights]);

  const byteDelta = source.utf8_byte_len - source.char_len;

  return (
    <section className="flex flex-col rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Filing Metadata Header */}
      <div className="border-b border-slate-200/80 bg-slate-50/60 px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-slate-600 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 truncate">{source.issuer}</h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-500">
              <span>{source.path}</span>
              <span>·</span>
              <span>{source.char_len.toLocaleString()} code pts</span>
              <span
                className="text-amber-700 font-medium"
                title="Multi-byte Unicode chars (—, §, é, ü, €) make UTF-8 byte offsets diverge from code-point offsets"
              >
                ({source.utf8_byte_len.toLocaleString()} UTF-8 bytes, +{byteDelta}B)
              </span>
            </div>
          </div>

          <div
            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 shrink-0"
            title={`SHA-256 verified live via ${digestStatus?.engine ?? 'webcrypto'}: ${source.sha256_digest}`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>SHA-256 {digestStatus?.verified ? 'OK' : '…'}</span>
          </div>
        </div>
      </div>

      {/* Selected Case Summary & Side-by-Side Stale Note Callout */}
      <div className="border-b border-slate-200/80 bg-white px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
            {row.case_id}
          </span>
          {row.primary_span && (
            <button
              type="button"
              onClick={() =>
                onInspectInSandbox({
                  sourceId: row.source_id,
                  charStart: row.primary_span!.char_start,
                  charEnd: row.primary_span!.char_end,
                  quotedText: row.primary_span!.quoted_text,
                  caseId: row.case_id,
                })
              }
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-indigo-700 transition-colors"
            >
              <Sparkles className="h-3 w-3" />
              <span>Test in Verifier</span>
            </button>
          )}
        </div>

        <p className="text-xs text-slate-700 leading-snug">{row.question}</p>

        {/* Primary vs Stale Duplicate vs Baseline Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {/* Primary Receipt Box */}
          <div
            className={`rounded-lg border p-2.5 ${
              row.status === 'supported'
                ? 'border-emerald-200/90 bg-emerald-50/50'
                : 'border-slate-200 bg-slate-50/80'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800">
                {row.status === 'supported' ? 'Primary Receipt' : 'Verified Abstention'}
              </span>
              {row.primary_span && (
                <button
                  type="button"
                  onClick={() => scrollToKind('primary')}
                  className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold text-emerald-700 hover:underline"
                >
                  <LocateFixed className="h-3 w-3" />
                  <span>
                    L{row.primary_span.line_start} [{row.primary_span.char_start}:
                    {row.primary_span.char_end}]
                  </span>
                </button>
              )}
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                {row.value_text ?? 'NULL'}
              </span>
              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-700">
                <CheckCircle2 className="h-3 w-3" />
                <span>{row.status === 'supported' ? 'SQL verified' : 'Not coerced'}</span>
              </span>
            </div>
          </div>

          {/* Adjacent Stale Duplicate OR Baseline Box */}
          {row.stale_span ? (
            <div className="rounded-lg border border-amber-200/90 bg-amber-50/60 p-2.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-800 whitespace-nowrap">
                  Stale Duplicate
                </span>
                <button
                  type="button"
                  onClick={() => scrollToKind('stale')}
                  className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold text-amber-800 hover:underline whitespace-nowrap"
                >
                  <LocateFixed className="h-3 w-3 shrink-0" />
                  <span>
                    L{row.stale_span.line_start} [{row.stale_span.char_start}:
                    {row.stale_span.char_end}]
                  </span>
                </button>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-sm font-bold text-amber-950 tabular-nums whitespace-nowrap">
                  {row.baseline.value_text}
                </span>
                <span className="text-[10px] font-medium text-amber-800 whitespace-nowrap">
                  Same row · 0 fan-out
                </span>
              </div>
            </div>
          ) : (
            <div
              className={`rounded-lg border p-2.5 ${
                row.has_baseline_drift
                  ? 'border-rose-200/90 bg-rose-50/60'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`text-[10px] font-semibold uppercase tracking-wider ${
                    row.has_baseline_drift ? 'text-rose-800' : 'text-slate-500'
                  }`}
                >
                  Naive Regex Baseline
                </span>
                {row.has_baseline_drift && row.baseline.regex_match_preview && (
                  <button
                    type="button"
                    onClick={() => scrollToKind('baseline_trap')}
                    className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold text-rose-700 hover:underline"
                  >
                    <LocateFixed className="h-3 w-3" />
                    <span>L{row.baseline.regex_match_preview.line_start}</span>
                  </button>
                )}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span
                  className={`font-mono text-sm font-bold tabular-nums ${
                    row.has_baseline_drift ? 'text-rose-800' : 'text-slate-700'
                  }`}
                >
                  {row.baseline.value_text}
                </span>
                <span
                  className={`text-[10px] font-medium ${
                    row.has_baseline_drift ? 'text-rose-700' : 'text-slate-500'
                  }`}
                >
                  {row.baseline.status === 'coerced_zero'
                    ? '0-coercion drift'
                    : row.has_baseline_drift
                      ? 'Wrong trap match'
                      : 'No span receipt'}
                </span>
              </div>
            </div>
          )}
        </div>

        {row.gold.trap_note && (
          <div className="flex items-start gap-1.5 rounded-md bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600 border border-slate-200/70">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
            <span>
              <strong className="font-semibold text-slate-800">Audit trap:</strong>{' '}
              {row.gold.trap_note}
            </span>
          </div>
        )}
      </div>

      {/* Document Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/40 px-4 py-1.5 text-[11px] text-slate-500">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-200 ring-1 ring-emerald-500" />
            <span>Primary span</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-200 ring-1 ring-amber-500" />
            <span>Stale duplicate</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-rose-100 border-b-2 border-dashed border-rose-500" />
            <span>Regex trap</span>
          </span>
        </div>
        <span className="font-mono text-[10px] text-slate-400">LF · 1-based lines</span>
      </div>

      {/* Scrollable Filing Text */}
      <div
        ref={scrollContainerRef}
        className="relative overflow-y-auto thin-scroll max-h-[395px] bg-[#fcfcfd] px-3 py-2.5 font-mono text-[11.5px] leading-relaxed"
      >
        {renderedLines.map((line) => {
          const lineHasHighlight = line.segments.some((s) => s.highlight !== null);
          return (
            <div
              key={line.lineNumber}
              className={`flex items-baseline gap-2.5 rounded px-1.5 py-0.5 ${
                lineHasHighlight ? 'bg-slate-100/70' : ''
              }`}
            >
              <span className="w-6 shrink-0 select-none text-right text-[10.5px] text-slate-400 tabular-nums">
                {line.lineNumber}
              </span>
              <div className="min-w-0 flex-1 whitespace-pre-wrap break-words text-slate-700">
                {line.segments.length === 0 ? (
                  <span>&nbsp;</span>
                ) : (
                  line.segments.map((seg, idx) => {
                    if (!seg.highlight) {
                      return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
                    }
                    const isFocused = focusedKind === seg.highlight.kind;
                    if (seg.highlight.kind === 'primary') {
                      return (
                        <mark
                          key={idx}
                          data-span-kind="primary"
                          title={seg.highlight.label}
                          className={`rounded px-0.5 py-0.5 bg-emerald-100 text-slate-950 font-medium ring-1 ring-emerald-400 ${
                            isFocused ? 'ring-2 ring-emerald-600' : ''
                          }`}
                        >
                          {seg.text}
                        </mark>
                      );
                    }
                    if (seg.highlight.kind === 'stale') {
                      return (
                        <mark
                          key={idx}
                          data-span-kind="stale"
                          title={seg.highlight.label}
                          className={`rounded px-0.5 py-0.5 bg-amber-100 text-slate-950 font-medium ring-1 ring-amber-400 ${
                            isFocused ? 'ring-2 ring-amber-600' : ''
                          }`}
                        >
                          {seg.text}
                        </mark>
                      );
                    }
                    return (
                      <mark
                        key={idx}
                        data-span-kind="baseline_trap"
                        title={seg.highlight.label}
                        className="rounded px-0.5 py-0.5 bg-rose-100/90 text-rose-950 border-b-2 border-dashed border-rose-500"
                      >
                        {seg.text}
                      </mark>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

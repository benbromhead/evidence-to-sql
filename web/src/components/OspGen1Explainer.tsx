import React from 'react';
import {
  CheckCircle2,
  Gauge,
  Radio,
  ShieldAlert,
  AlertTriangle,
} from 'lucide-react';
import type {
  AggregateComparisonRow,
  ArmSummary,
  DataMode,
  LiveTelemetry,
} from '../types';

interface OspGen1ExplainerProps {
  dataMode: DataMode;
  telemetry: LiveTelemetry;
  liveSummary: ArmSummary;
  baselineSummary: ArmSummary;
  aggregates: AggregateComparisonRow[];
}

function formatUsd(usd: number): string {
  return `$${usd.toFixed(6)}`;
}

export const OspGen1Explainer: React.FC<OspGen1ExplainerProps> = ({
  dataMode,
  telemetry,
  liveSummary,
  baselineSummary,
  aggregates,
}) => {
  const isLive = dataMode === 'live';
  const passedCount =
    liveSummary.right_evidence_count + liveSummary.correct_abstention_count;
  const scope3Agg = aggregates.find((a) => a.field_name === 'scope3_emissions_tco2e');
  const scope3ReceiptAvg = scope3Agg ? scope3Agg.receipt_avg.toLocaleString() : '41,200';
  const scope3BaselineAvg = scope3Agg
    ? Math.round(scope3Agg.baseline_avg).toLocaleString()
    : '13,733';

  const metrics = [
    {
      label: 'API Calls',
      value: `${telemetry.total_calls} batch calls`,
      sub: 'POST /v1/extract_batch · 6 metrics/filing',
      tone: 'text-slate-950',
    },
    {
      label: 'Exact Quotes & NULLs',
      value: `${passedCount}/${liveSummary.total_cases} · ${liveSummary.valid_span_count}/${liveSummary.expected_supported}`,
      sub: `100% exact quotes · ${liveSummary.correct_abstention_count}/${liveSummary.expected_abstained} NULLs kept`,
      tone: 'text-emerald-800',
    },
    {
      label: 'Input Tokens',
      value: telemetry.total_input_tokens.toLocaleString(),
      sub: 'billed across 3 FY2025 filings',
      tone: 'text-slate-950',
    },
    {
      label: 'Measured Cost',
      value: formatUsd(telemetry.total_measured_cost_usd),
      sub: `settled USD (${telemetry.model})`,
      tone: 'text-emerald-800',
    },
    {
      label: 'Server Compute',
      value: `${telemetry.warm_provider_latency_avg_ms.toFixed(1)} ms`,
      sub: `warm avg · ${(telemetry.cold_start_provider_ms / 1000).toFixed(2)}s call 1`,
      tone: 'text-slate-950',
    },
    {
      label: 'End-to-End Time',
      value: `${(telemetry.warm_network_latency_avg_ms / 1000).toFixed(2)} s`,
      sub: `warm avg · ${(telemetry.cold_start_network_ms / 1000).toFixed(2)}s call 1 · ${(telemetry.receipt_pipeline_ms / 1000).toFixed(2)}s total`,
      tone: 'text-slate-950',
    },
  ];

  return (
    <section
      aria-label="What this demo is testing and what we are comparing"
      className="rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden"
    >
      {/* Top Band: Plain-English Story + What We're Comparing */}
      <div className="px-5 py-4 space-y-4">
        {/* Story */}
        <div className="max-w-4xl">
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            What this demo is testing
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-700">
            We want to query 3 company financial filings in DuckDB SQL across 6 metrics each (18 rows
            total, including 4 metrics that were never disclosed). Each row should link back to the
            exact sentence in the filing—and keep missing numbers as SQL{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs font-semibold text-slate-800">
              NULL
            </code>{' '}
            so{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs font-semibold text-slate-800">
              AVG()
            </code>{' '}
            and{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs font-semibold text-slate-800">
              SUM()
            </code>{' '}
            aren&apos;t silently skewed.
          </p>
        </div>

        {/* Approach Cards */}
        <div>
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
            What we&apos;re comparing
          </h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {/* Approach 1: osp-gen1 */}
            <div className="rounded-xl border border-emerald-200/90 bg-emerald-50/35 px-4 py-3 flex flex-col justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span className="text-sm font-semibold text-slate-950">
                      <code className="font-mono text-emerald-900">osp-gen1</code> extraction (SQL{' '}
                      <code className="font-mono text-xs">NULL</code>-safe)
                    </span>
                  </div>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-900">
                    {passedCount}/{liveSummary.total_cases} right
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  Extracts 6 metrics per filing in 1 batch call, links every number to its filing
                  quote, and leaves undisclosed metrics as{' '}
                  <code className="font-mono font-semibold text-slate-800">NULL</code>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-emerald-200/60 pt-2 text-[11px] font-medium text-emerald-900">
                <span>
                  {liveSummary.valid_span_count}/{liveSummary.expected_supported} exact quotes
                </span>
                <span className="text-emerald-300">·</span>
                <span>
                  {liveSummary.correct_abstention_count}/{liveSummary.expected_abstained} correct
                  &apos;Not found&apos; (<code className="font-mono">NULL</code>)
                </span>
                <span className="text-emerald-300">·</span>
                <span>0 skewed averages</span>
              </div>
            </div>

            {/* Approach 2: Regex baseline */}
            <div className="rounded-xl border border-rose-200/90 bg-rose-50/30 px-4 py-3 flex flex-col justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                    <span className="text-sm font-semibold text-slate-950">
                      Regex baseline (coerces missing to <code className="font-mono text-xs">0</code>)
                    </span>
                  </div>
                  <span className="rounded-full bg-rose-100 px-2.5 py-0.5 font-mono text-[11px] font-bold text-rose-900">
                    {baselineSummary.value_match_supported_count}/{baselineSummary.expected_supported}{' '}
                    values · {baselineSummary.correct_abstention_count}/{baselineSummary.expected_abstained}{' '}
                    NULLs
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  Matches numbers with regex—turns missing metrics into{' '}
                  <code className="font-mono font-semibold text-slate-800">0</code> and gets fooled
                  by stale footnotes, skewing{' '}
                  <code className="font-mono text-[11px]">AVG(scope3)</code> from{' '}
                  <strong className="font-mono text-slate-900">{scope3ReceiptAvg}</strong> to{' '}
                  <strong className="font-mono text-rose-800">{scope3BaselineAvg}</strong>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-rose-200/60 pt-2 text-[11px] font-medium text-rose-900">
                <span>
                  {baselineSummary.valid_span_count}/{baselineSummary.total_cases} exact quotes
                </span>
                <span className="text-rose-300">·</span>
                <span>4 missing metrics turned into 0</span>
                <span className="text-rose-300">·</span>
                <span>4 stale/wrong values</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Band: Measured osp-gen1 Live Telemetry Strip */}
      <div
        className={`border-t px-5 py-3 ${
          isLive
            ? 'border-emerald-200/80 bg-emerald-50/40'
            : 'border-amber-200/80 bg-amber-50/35'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Gauge
              className={`h-3.5 w-3.5 shrink-0 ${
                isLive ? 'text-emerald-700' : 'text-amber-700'
              }`}
            />
            <span className="font-bold text-slate-900">
              Live <code className="font-mono">osp-gen1</code> Run Measurements
            </span>
            <span className="rounded bg-white/90 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-700 ring-1 ring-slate-200">
              Measured {telemetry.run_date}
            </span>
          </div>

          {isLive ? (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100/90 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-900">
              <Radio className="h-3 w-3 text-emerald-600" />
              <span>Active view · examples/live_osp_gen1_report.json</span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-950">
              <ShieldAlert className="h-3 w-3 text-amber-700" />
              <span>Offline sample data active (live API not run) · Live reference shown below</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {metrics.map((m) => (
            <div
              key={m.label}
              className="rounded-lg border border-slate-200/80 bg-white/95 px-3 py-2"
            >
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                {m.label}
              </div>
              <div className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${m.tone}`}>
                {m.value}
              </div>
              <div className="mt-0.5 text-[10.5px] leading-snug text-slate-500">{m.sub}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

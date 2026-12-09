import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileText,
  Gauge,
  Radio,
  ShieldAlert,
} from 'lucide-react';
import type { ArmSummary, DataMode, LiveTelemetry } from '../types';

interface OspGen1ExplainerProps {
  dataMode: DataMode;
  telemetry: LiveTelemetry;
  liveSummary: ArmSummary;
}

function formatUsd(usd: number): string {
  return `$${usd.toFixed(6)}`;
}

export const OspGen1Explainer: React.FC<OspGen1ExplainerProps> = ({
  dataMode,
  telemetry,
  liveSummary,
}) => {
  const isLive = dataMode === 'live';
  const passedCount =
    liveSummary.right_evidence_count + liveSummary.correct_abstention_count;

  const metrics = [
    {
      label: 'Endpoint & Calls',
      value: `${telemetry.total_calls} batch calls`,
      sub: 'POST /v1/extract_batch · 6 Qs/filing',
      tone: 'text-slate-950',
    },
    {
      label: 'Accuracy & Source Quotes',
      value: `${passedCount}/${liveSummary.total_cases} · ${liveSummary.valid_span_count}/${liveSummary.expected_supported}`,
      sub: `100% verified quotes · ${liveSummary.correct_abstention_count}/${liveSummary.expected_abstained} NULL abst.`,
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
      label: 'Provider Compute',
      value: `${telemetry.warm_provider_latency_avg_ms.toFixed(1)} ms`,
      sub: `warm avg · ${(telemetry.cold_start_provider_ms / 1000).toFixed(2)}s call 1`,
      tone: 'text-slate-950',
    },
    {
      label: 'End-to-End Client',
      value: `${(telemetry.warm_network_latency_avg_ms / 1000).toFixed(2)} s`,
      sub: `warm avg · ${(telemetry.cold_start_network_ms / 1000).toFixed(2)}s call 1 · ${(telemetry.receipt_pipeline_ms / 1000).toFixed(2)}s total`,
      tone: 'text-slate-950',
    },
  ];

  return (
    <section
      aria-label="How osp-gen1 is used and measured performance"
      className="rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden"
    >
      {/* Top Band: Plain-English 3-Step Flow */}
      <div className="px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              How <code className="font-mono text-emerald-800">osp-gen1</code> is used
            </h2>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600">
              POST /v1/extract_batch · return_evidence=true
            </span>
          </div>
          <p className="text-[11.5px] text-slate-500">
            Turns unstructured filings into reliable DuckDB tables—every figure links back to its source passage, and missing disclosures stay{' '}
            <code className="font-mono font-semibold text-slate-700">NULL</code>.
          </p>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-3">
          {/* Step 1: Input */}
          <div className="relative rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-[10px] font-bold text-white">
                1
              </span>
              <FileText className="h-3.5 w-3.5 text-slate-600" />
              <span className="text-xs font-semibold text-slate-900">Input</span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-600">
              3 FY2025 annual filings paired with 6 financial and ESG questions per company.
            </p>
            <ArrowRight className="hidden md:block absolute -right-2.5 top-1/2 -translate-y-1/2 z-10 h-4 w-4 rounded-full bg-white text-slate-400 ring-1 ring-slate-200 p-0.5" />
          </div>

          {/* Step 2: osp-gen1 */}
          <div className="relative rounded-lg border border-emerald-200/80 bg-emerald-50/40 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-700 text-[10px] font-bold text-white">
                2
              </span>
              <Cpu className="h-3.5 w-3.5 text-emerald-700" />
              <span className="text-xs font-semibold text-emerald-950">
                <code className="font-mono">osp-gen1</code> Extraction
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-700">
              One <code className="font-mono text-[11px] text-emerald-900">/v1/extract_batch</code> call per filing extracts all 6 figures with their exact supporting passages—or abstains when a disclosure is absent.
            </p>
            <ArrowRight className="hidden md:block absolute -right-2.5 top-1/2 -translate-y-1/2 z-10 h-4 w-4 rounded-full bg-white text-slate-400 ring-1 ring-slate-200 p-0.5" />
          </div>

          {/* Step 3: Verified Result */}
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-indigo-700 text-[10px] font-bold text-white">
                3
              </span>
              <CheckCircle2 className="h-3.5 w-3.5 text-indigo-700" />
              <span className="text-xs font-semibold text-slate-900">Reliable DuckDB Tables</span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-600">
              Verified quotes load alongside every SQL figure, keeping absent disclosures{' '}
              <code className="font-mono text-[11px]">NULL</code> so <code className="font-mono text-[11px]">AVG()</code> stays accurate and joins never double-count stale footnotes.
            </p>
          </div>
        </div>
      </div>

      {/* Bottom Band: Measured osp-gen1 Performance Metrics Strip */}
      <div
        className={`border-t px-4 py-3 ${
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
              <code className="font-mono">osp-gen1</code> Performance Metrics
            </span>
            <span className="rounded bg-white/90 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-700 ring-1 ring-slate-200">
              Measured {telemetry.run_date}
            </span>
          </div>

          {isLive ? (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100/90 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-900">
              <Radio className="h-3 w-3 text-emerald-600" />
              <span>Active dataset · examples/live_osp_gen1_report.json</span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-950">
              <ShieldAlert className="h-3 w-3 text-amber-700" />
              <span>Fixture replay active (live API not run) · Showing 2026-12-09 live reference</span>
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

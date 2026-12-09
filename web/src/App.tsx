import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  FileCheck2,
  GitFork,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import { buildAuditDataset } from './lib/engine';
import { FIXTURE_META } from './data/fixtures';
import type { FieldName, SourceId } from './types';
import { FindingsTable, type ArmViewMode, type StatusFilter } from './components/FindingsTable';
import { FilingViewer } from './components/FilingViewer';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import { SqlReceiptSandbox, type VerifierPresetInput } from './components/SqlReceiptSandbox';

export const App: React.FC = () => {
  const dataset = useMemo(() => buildAuditDataset(), []);

  // Default to aurora_fy2025::total_debt so reported debt + stale Note 7 duplicate is immediately showcased
  const [selectedCaseId, setSelectedCaseId] = useState<string>('aurora_fy2025::total_debt');
  const [armMode, setArmMode] = useState<ArmViewMode>('receipts');
  const [companyFilter, setCompanyFilter] = useState<SourceId | 'all'>('all');
  const [fieldFilter, setFieldFilter] = useState<FieldName | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [sandboxTab, setSandboxTab] = useState<'sql' | 'verifier'>('sql');
  const [verifierInput, setVerifierInput] = useState<VerifierPresetInput | null>(null);
  const sandboxRef = useRef<HTMLDivElement | null>(null);

  const selectedRow = useMemo(
    () =>
      dataset.auditedRows.find((r) => r.case_id === selectedCaseId) ?? dataset.auditedRows[0],
    [dataset.auditedRows, selectedCaseId],
  );
  const selectedSource = dataset.sources[selectedRow.source_id];

  const safeJoin = dataset.joinFanout.find(
    (j) => j.join_strategy === 'role_scoped_primary_join',
  )!;
  const unsafeJoin = dataset.joinFanout.find(
    (j) => j.join_strategy === 'unsafe_unfiltered_left_join',
  )!;
  const scope3Agg = dataset.aggregates.find(
    (a) => a.field_name === 'scope3_emissions_tco2e',
  )!;

  const handleInspectInSandbox = (params: VerifierPresetInput) => {
    setVerifierInput(params);
    setSandboxTab('verifier');
    sandboxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="min-h-screen bg-[#f7f8fa] text-slate-900">
      {/* Top Editorial Header */}
      <header className="border-b border-slate-200/90 bg-white">
        <div className="mx-auto max-w-[1400px] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white shadow-sm">
              <Database className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-950 font-mono">
                  evidence-to-sql
                </h1>
                <span className="hidden sm:inline-block text-slate-300">/</span>
                <span className="hidden sm:inline-block text-xs font-medium text-slate-600">
                  Audited DuckDB Findings &amp; Unicode Span Receipt Explorer
                </span>
              </div>
              <p className="text-[11.5px] text-slate-500">
                3 fictional FY2025 filings × 6 fields = 18 rows · Zero join expansion · NULL-preserving aggregates
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center gap-2 rounded-full border border-amber-300/90 bg-amber-50 px-3 py-1 text-[11px] font-bold tracking-wide text-amber-950 shadow-[0_1px_1px_rgba(180,83,9,0.08)]"
              role="status"
            >
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              <span>SYNTHETIC FIXTURE REPLAY · LIVE NOT RUN</span>
            </div>
            <span className="hidden xl:inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-600">
              {FIXTURE_META.fixture_id} · model: null · cost: N/A
            </span>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-[1400px] px-5 py-4 space-y-4">
        {/* KPI Summary Strip */}
        <section
          aria-label="Key audit invariants"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
        >
          <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Audited Findings</span>
              <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-xl font-bold text-slate-950 tabular-nums">
                18 rows
              </span>
              <span className="text-xs font-medium text-emerald-700">0 fan-out</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              14 supported · 4 absent preserved as <code className="font-semibold text-slate-700">NULL</code>
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>SQL-Verified Receipts</span>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-xl font-bold text-slate-950 tabular-nums">
                {dataset.receiptSummary.valid_span_count}/{dataset.receiptSummary.expected_supported}
              </span>
              <span className="text-xs font-medium text-emerald-700">100.0% recall</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              vs <span className="font-semibold text-rose-700">0/18</span> verified spans in regex baseline
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Role-Scoped Debt Sum</span>
              <GitFork className="h-3.5 w-3.5 text-indigo-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-xl font-bold text-slate-950 tabular-nums">
                ${safeJoin.sum_total_debt_usd_m.toFixed(1)}M
              </span>
              <span className="text-xs font-medium text-rose-700">
                vs ${unsafeJoin.sum_total_debt_usd_m.toFixed(1)}M unsafe
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Prevents +2 duplicate rows (+$212.5M inflation)
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Scope 3 AVG (NULL-Safe)</span>
              <Scale className="h-3.5 w-3.5 text-amber-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-xl font-bold text-slate-950 tabular-nums">
                {scope3Agg.receipt_avg.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-rose-700">
                vs {scope3Agg.baseline_avg.toLocaleString()}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              tCO2e (n=1) vs 0-coerced baseline (n=3, -66.7%)
            </p>
          </div>
        </section>

        {/* Primary Split Workspace: Findings Table + Live Filing Span Viewer */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7">
            <FindingsTable
              rows={dataset.auditedRows}
              selectedCaseId={selectedRow.case_id}
              onSelectCase={setSelectedCaseId}
              armMode={armMode}
              onArmModeChange={setArmMode}
              companyFilter={companyFilter}
              onCompanyFilterChange={setCompanyFilter}
              fieldFilter={fieldFilter}
              onFieldFilterChange={setFieldFilter}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
            />
          </div>
          <div className="lg:col-span-5">
            <FilingViewer
              row={selectedRow}
              source={selectedSource}
              armMode={armMode}
              onInspectInSandbox={handleInspectInSandbox}
            />
          </div>
        </section>

        {/* Analytical Proof Charts */}
        <AnalyticsCharts
          joinFanout={dataset.joinFanout}
          aggregates={dataset.aggregates}
          receiptSummary={dataset.receiptSummary}
          baselineSummary={dataset.baselineSummary}
        />

        {/* Interactive SQL & Receipt Verifier Sandbox */}
        <div ref={sandboxRef}>
          <SqlReceiptSandbox
            auditedRows={dataset.auditedRows}
            joinFanout={dataset.joinFanout}
            aggregates={dataset.aggregates}
            sources={dataset.sources}
            goldLabels={dataset.goldLabels}
            externalVerifierInput={verifierInput}
            activeTab={sandboxTab}
            onActiveTabChange={setSandboxTab}
            onSelectCaseFromSql={(caseId) => {
              setSelectedCaseId(caseId);
            }}
          />
        </div>

        {/* Honest Provenance Footer */}
        <footer className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-[11.5px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              <strong className="font-semibold text-slate-700">Offline Synthetic Fixture Replay:</strong>{' '}
              Bundled from <code className="font-mono text-slate-700">fixtures/manifest.json</code> &amp;{' '}
              <code className="font-mono text-slate-700">fixtures/synthetic_receipts.json</code> (CC0 1.0).
              Live model API was <strong>not run</strong>.
            </span>
          </div>
          <div className="font-mono text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>model: null</span>
            <span>end_to_end_ms: N/A</span>
            <span>measured_cost: N/A</span>
            <span>static bundle · 0 CDN</span>
          </div>
        </footer>
      </main>
    </div>
  );
};

export default App;

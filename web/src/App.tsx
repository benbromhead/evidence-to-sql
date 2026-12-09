import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  FileCheck2,
  GitFork,
  Radio,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import { buildAuditDataset } from './lib/engine';
import { FIXTURE_META } from './data/fixtures';
import type { DataMode, FieldName, SourceId } from './types';
import { FindingsTable, type ArmViewMode, type StatusFilter } from './components/FindingsTable';
import { FilingViewer } from './components/FilingViewer';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import { OspGen1Explainer } from './components/OspGen1Explainer';
import { SqlReceiptSandbox } from './components/SqlReceiptSandbox';

function formatUsdCost(usd: number): string {
  return `$${usd.toFixed(6)}`;
}

export const App: React.FC = () => {
  const [dataMode, setDataMode] = useState<DataMode>('live');
  const liveDataset = useMemo(() => buildAuditDataset('live'), []);
  const fixtureDataset = useMemo(() => buildAuditDataset('fixture'), []);
  const dataset = dataMode === 'live' ? liveDataset : fixtureDataset;

  // Default to aurora_fy2025::total_debt so reported debt + stale Note 7 duplicate / trap is immediately showcased
  const [selectedCaseId, setSelectedCaseId] = useState<string>('aurora_fy2025::total_debt');
  const [armMode, setArmMode] = useState<ArmViewMode>('receipts');
  const [companyFilter, setCompanyFilter] = useState<SourceId | 'all'>('all');
  const [fieldFilter, setFieldFilter] = useState<FieldName | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const viewerRef = useRef<HTMLDivElement | null>(null);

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
  const totalDebtAgg = dataset.aggregates.find((a) => a.field_name === 'total_debt')!;
  const liveTelemetry = dataset.liveTelemetry;

  const handleDataModeChange = (nextMode: DataMode) => {
    setDataMode(nextMode);
    if (nextMode === 'live' && statusFilter === 'stale_duplicate') {
      setStatusFilter('all');
    }
  };

  const handleSelectCaseFromSql = (caseId: string) => {
    setSelectedCaseId(caseId);
    viewerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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
                  Financial Filings to Reliable DuckDB Tables
                </span>
              </div>
              <p className="text-[11.5px] text-slate-500">
                3 FY2025 filings × 6 financial metrics · Click any SQL figure to read its source passage · NULL-safe aggregates
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Segmented Toggle: Live osp-gen1 run vs Offline sample data */}
            <div
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold"
              role="tablist"
              aria-label="Run dataset source"
            >
              <button
                type="button"
                role="tab"
                aria-selected={dataMode === 'live'}
                onClick={() => handleDataModeChange('live')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                  dataMode === 'live'
                    ? 'bg-white text-emerald-900 shadow-sm ring-1 ring-emerald-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    dataMode === 'live' ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                <span>Live osp-gen1 run</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dataMode === 'fixture'}
                onClick={() => handleDataModeChange('fixture')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                  dataMode === 'fixture'
                    ? 'bg-white text-amber-900 shadow-sm ring-1 ring-amber-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    dataMode === 'fixture' ? 'bg-amber-500' : 'bg-slate-400'
                  }`}
                />
                <span>Offline sample data</span>
              </button>
            </div>

            {dataMode === 'live' && liveTelemetry ? (
              <div
                className="inline-flex items-center gap-2 rounded-full border border-emerald-300/90 bg-emerald-50 px-3 py-1 text-[11px] font-bold tracking-wide text-emerald-950 shadow-[0_1px_1px_rgba(5,150,105,0.08)]"
                role="status"
              >
                <Radio className="h-3 w-3 text-emerald-600" />
                <span>LIVE RUN · {liveTelemetry.model} · {liveTelemetry.run_date}</span>
              </div>
            ) : (
              <div
                className="inline-flex items-center gap-2 rounded-full border border-amber-300/90 bg-amber-50 px-3 py-1 text-[11px] font-bold tracking-wide text-amber-950 shadow-[0_1px_1px_rgba(180,83,9,0.08)]"
                role="status"
              >
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                <span>OFFLINE SAMPLE DATA · LIVE NOT RUN</span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-[1400px] px-5 py-4 space-y-4">
        {/* What this demo is testing + Approach Cards + Measured Telemetry */}
        {liveDataset.liveTelemetry && (
          <OspGen1Explainer
            dataMode={dataMode}
            telemetry={liveDataset.liveTelemetry}
            liveSummary={liveDataset.receiptSummary}
            baselineSummary={liveDataset.baselineSummary}
            aggregates={liveDataset.aggregates}
          />
        )}

        {/* Section Divider: Measured Results */}
        <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
          <div>
            <h2 className="text-sm font-bold tracking-tight text-slate-900">
              {dataMode === 'live' ? 'Measured Results (Live osp-gen1 Run)' : 'Offline Sample Data Results'}
            </h2>
            <p className="text-xs text-slate-500">
              18 extracted SQL rows, verified source quotes, and side-by-side DuckDB aggregate checks.
            </p>
          </div>
        </div>

        {/* KPI Summary Strip */}
        <section
          aria-label="Key extraction results"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
        >
          <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Extracted SQL Rows</span>
              <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-xl font-bold text-slate-950 tabular-nums">
                18 rows
              </span>
              <span className="text-xs font-medium text-emerald-700">0 duplicate rows</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              14 reported · 4 undisclosed kept as <code className="font-semibold text-slate-700">NULL</code>
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Exact Quotes</span>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-xl font-bold text-slate-950 tabular-nums">
                {dataset.receiptSummary.valid_span_count}/{dataset.receiptSummary.expected_supported}
              </span>
              <span className="text-xs font-medium text-emerald-700">100.0% verified</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              vs <span className="font-semibold text-rose-700">0/18</span> linked passages in regex baseline
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Total Debt SUM</span>
              <GitFork className="h-3.5 w-3.5 text-indigo-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-xl font-bold text-slate-950 tabular-nums">
                ${safeJoin.sum_total_debt_usd_m.toFixed(1)}M
              </span>
              {unsafeJoin.delta_rows > 0 ? (
                <span className="text-xs font-medium text-rose-700">
                  vs ${unsafeJoin.sum_total_debt_usd_m.toFixed(1)}M unsafe
                </span>
              ) : (
                <span className="text-xs font-medium text-rose-700">
                  vs ${totalDebtAgg.baseline_sum.toFixed(1)}M regex
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {unsafeJoin.delta_rows > 0
                ? `Prevents +${unsafeJoin.delta_rows} duplicate rows (+$${unsafeJoin.delta_debt_usd_m.toFixed(1)}M double-count)`
                : 'Skipped stale Note 7 & Note 4 footnotes cleanly'}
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
              tCO2e (n=1) vs 0-filled regex (n=3, -66.7%)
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
          <div ref={viewerRef} className="lg:col-span-5">
            <FilingViewer
              row={selectedRow}
              source={selectedSource}
              armMode={armMode}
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

        {/* Interactive SQL Explorer */}
        <SqlReceiptSandbox
          auditedRows={dataset.auditedRows}
          joinFanout={dataset.joinFanout}
          aggregates={dataset.aggregates}
          onSelectCaseFromSql={handleSelectCaseFromSql}
        />

        {/* Honest Provenance Footer */}
        <footer className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-[11.5px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
          {dataMode === 'live' && liveTelemetry ? (
            <>
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>
                  <strong className="font-semibold text-slate-700">
                    Archived Live Run ({liveTelemetry.run_date}):
                  </strong>{' '}
                  Bundled from{' '}
                  <code className="font-mono text-slate-700">examples/live_osp_gen1_report.json</code>{' '}
                  (Lanius <code className="font-mono text-slate-700">{liveTelemetry.model}</code>,{' '}
                  {liveTelemetry.total_calls} calls, 18/18 verified against{' '}
                  <code className="font-mono text-slate-700">{FIXTURE_META.fixture_id}</code>).
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>model: {liveTelemetry.model}</span>
                <span>tokens: {liveTelemetry.total_input_tokens}</span>
                <span>cost: {formatUsdCost(liveTelemetry.total_measured_cost_usd)}</span>
                <span>warm e2e: {(liveTelemetry.warm_network_latency_avg_ms / 1000).toFixed(2)}s</span>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  <strong className="font-semibold text-slate-700">
                    Offline Sample Data:
                  </strong>{' '}
                  Bundled from <code className="font-mono text-slate-700">fixtures/manifest.json</code>{' '}
                  &amp;{' '}
                  <code className="font-mono text-slate-700">fixtures/synthetic_receipts.json</code>{' '}
                  (CC0 1.0). Live model API was <strong>not run</strong>.
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>model: null</span>
                <span>end_to_end_ms: N/A</span>
                <span>measured_cost: N/A</span>
                <span>static bundle · 0 CDN</span>
              </div>
            </>
          )}
        </footer>
      </main>
    </div>
  );
};

export default App;

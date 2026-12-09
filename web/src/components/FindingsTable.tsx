import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  MinusCircle,
  Search,
  XCircle,
} from 'lucide-react';
import type { AuditedFindingRow, FieldName, SourceId } from '../types';
import { FIELD_LABELS } from '../data/fixtures';

export type ArmViewMode = 'receipts' | 'baseline' | 'diff';
export type StatusFilter = 'all' | 'supported' | 'abstained' | 'stale_duplicate' | 'baseline_drift';

interface FindingsTableProps {
  rows: AuditedFindingRow[];
  selectedCaseId: string;
  onSelectCase: (caseId: string) => void;
  armMode: ArmViewMode;
  onArmModeChange: (mode: ArmViewMode) => void;
  companyFilter: SourceId | 'all';
  onCompanyFilterChange: (val: SourceId | 'all') => void;
  fieldFilter: FieldName | 'all';
  onFieldFilterChange: (val: FieldName | 'all') => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (val: StatusFilter) => void;
}

export const FindingsTable: React.FC<FindingsTableProps> = ({
  rows,
  selectedCaseId,
  onSelectCase,
  armMode,
  onArmModeChange,
  companyFilter,
  onCompanyFilterChange,
  fieldFilter,
  onFieldFilterChange,
  statusFilter,
  onStatusFilterChange,
}) => {
  const driftCount = rows.filter((r) => r.has_baseline_drift).length;
  const supportedCount = rows.filter((r) => r.status === 'supported').length;
  const abstainedCount = rows.filter((r) => r.status === 'abstained').length;
  const staleCount = rows.filter((r) => r.stale_span !== null).length;

  const filteredRows = rows.filter((r) => {
    if (companyFilter !== 'all' && r.source_id !== companyFilter) return false;
    if (fieldFilter !== 'all' && r.field_name !== fieldFilter) return false;
    if (statusFilter === 'supported' && r.status !== 'supported') return false;
    if (statusFilter === 'abstained' && r.status !== 'abstained') return false;
    if (statusFilter === 'stale_duplicate' && !r.stale_span) return false;
    if (statusFilter === 'baseline_drift' && !r.has_baseline_drift) return false;
    return true;
  });

  return (
    <section className="flex flex-col rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Top Toolbar: Title + Arm Mode Segmented Control */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-3 bg-slate-50/60">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900 tracking-tight">
              Audited SQL Findings Table
            </h2>
            <span className="inline-flex items-center rounded-md bg-slate-200/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700">
              {filteredRows.length} / {rows.length} rows
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Click any row to inspect its exact Unicode code-point span in the filing document.
          </p>
        </div>

        <div
          className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 text-xs"
          role="tablist"
          aria-label="Extraction arm view"
        >
          <button
            type="button"
            role="tab"
            aria-selected={armMode === 'receipts'}
            onClick={() => onArmModeChange('receipts')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              armMode === 'receipts'
                ? 'bg-white text-emerald-800 shadow-sm ring-1 ring-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Verified Receipts
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={armMode === 'baseline'}
            onClick={() => onArmModeChange('baseline')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              armMode === 'baseline'
                ? 'bg-white text-rose-700 shadow-sm ring-1 ring-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Naive Regex Baseline
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={armMode === 'diff'}
            onClick={() => onArmModeChange('diff')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
              armMode === 'diff'
                ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitCompareArrows className="h-3.5 w-3.5" />
            <span>Diff ({driftCount})</span>
          </button>
        </div>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5 bg-white text-xs">
        <div className="inline-flex items-center gap-1 text-slate-500 mr-1">
          <Search className="h-3.5 w-3.5" />
          <span className="font-medium">Filter:</span>
        </div>

        <select
          aria-label="Filter by company"
          value={companyFilter}
          onChange={(e) => onCompanyFilterChange(e.target.value as SourceId | 'all')}
          className="rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1 text-xs font-medium text-slate-700 focus:border-slate-400 focus:outline-none"
        >
          <option value="all">All Issuers (3)</option>
          <option value="aurora_fy2025">Aurora Timber &amp; Rail</option>
          <option value="meridian_fy2025">Meridian Cold-Chain</option>
          <option value="solstice_fy2025">Solstice Grid Storage</option>
        </select>

        <select
          aria-label="Filter by field"
          value={fieldFilter}
          onChange={(e) => onFieldFilterChange(e.target.value as FieldName | 'all')}
          className="rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1 text-xs font-medium text-slate-700 focus:border-slate-400 focus:outline-none"
        >
          <option value="all">All Fields (6)</option>
          {(Object.keys(FIELD_LABELS) as FieldName[]).map((fn) => (
            <option key={fn} value={fn}>
              {FIELD_LABELS[fn]}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => onStatusFilterChange(e.target.value as StatusFilter)}
          className="rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1 text-xs font-medium text-slate-700 focus:border-slate-400 focus:outline-none"
        >
          <option value="all">All Statuses</option>
          <option value="supported">Supported ({supportedCount})</option>
          <option value="abstained">Abstained / NULL ({abstainedCount})</option>
          <option value="stale_duplicate">Has Stale Duplicate ({staleCount})</option>
          <option value="baseline_drift">Baseline Drift Only ({driftCount})</option>
        </select>

        {(companyFilter !== 'all' || fieldFilter !== 'all' || statusFilter !== 'all') && (
          <button
            type="button"
            onClick={() => {
              onCompanyFilterChange('all');
              onFieldFilterChange('all');
              onStatusFilterChange('all');
            }}
            className="ml-auto text-xs font-medium text-slate-500 hover:text-slate-900 underline underline-offset-2"
          >
            Reset
          </button>
        )}
      </div>

      {/* Table Body */}
      <div className="overflow-auto thin-scroll max-h-[540px]">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="py-2.5 pl-4 pr-2 w-8">#</th>
              <th className="py-2.5 px-2">Issuer</th>
              <th className="py-2.5 px-2">Field</th>
              <th className="py-2.5 px-2">Status</th>
              {armMode === 'diff' ? (
                <>
                  <th className="py-2.5 px-2 text-right">Receipt (NULL-Safe)</th>
                  <th className="py-2.5 px-2 text-right">Regex Baseline</th>
                </>
              ) : (
                <th className="py-2.5 px-2 text-right">Value</th>
              )}
              <th className="py-2.5 px-2 text-center">SQL Slice</th>
              <th className="py-2.5 pl-2 pr-4">Receipt / Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.map((row) => {
              const isSelected = row.case_id === selectedCaseId;
              const showingBaseline = armMode === 'baseline';

              return (
                <tr
                  key={row.case_id}
                  onClick={() => onSelectCase(row.case_id)}
                  className={`cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-indigo-50/75 hover:bg-indigo-50'
                      : row.has_baseline_drift && armMode !== 'receipts'
                        ? 'bg-rose-50/35 hover:bg-rose-50/60'
                        : 'hover:bg-slate-50'
                  }`}
                >
                  <td className="py-2.5 pl-4 pr-2 font-mono text-[11px] text-slate-400 tabular-nums">
                    {row.row_order}
                  </td>
                  <td className="py-2.5 px-2">
                    <div className="flex items-center gap-1.5">
                      {isSelected && (
                        <span className="h-2 w-2 rounded-full bg-indigo-600 shrink-0" />
                      )}
                      <span className="font-medium text-slate-900 whitespace-nowrap">
                        {row.short_name}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 px-2">
                    <div className="font-mono text-[11px] text-slate-700 leading-tight">
                      {row.field_name}
                    </div>
                  </td>
                  <td className="py-2.5 px-2 whitespace-nowrap">
                    {showingBaseline ? (
                      row.baseline.status === 'coerced_zero' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-medium text-rose-800">
                          coerced_zero
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          unverified
                        </span>
                      )
                    ) : row.status === 'supported' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
                        supported
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-inset ring-slate-300">
                        abstained
                      </span>
                    )}
                  </td>

                  {armMode === 'diff' ? (
                    <>
                      <td className="py-2.5 px-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                        {row.value_text ? (
                          <span className="font-semibold text-slate-900">{row.value_text}</span>
                        ) : (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            NULL
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                        <span
                          className={
                            row.has_baseline_drift
                              ? 'rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800'
                              : 'text-slate-600'
                          }
                        >
                          {row.baseline.value_text}
                        </span>
                      </td>
                    </>
                  ) : showingBaseline ? (
                    <td className="py-2.5 px-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                      <span
                        className={
                          row.has_baseline_drift
                            ? 'rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800'
                            : 'font-medium text-slate-800'
                        }
                      >
                        {row.baseline.value_text}
                      </span>
                    </td>
                  ) : (
                    <td className="py-2.5 px-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                      {row.value_text ? (
                        <span className="font-semibold text-slate-900">{row.value_text}</span>
                      ) : (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          NULL
                        </span>
                      )}
                    </td>
                  )}

                  <td className="py-2.5 px-2 text-center whitespace-nowrap">
                    {showingBaseline ? (
                      <span
                        className="inline-flex items-center gap-0.5 font-mono text-[11px] font-semibold text-rose-600"
                        title="Baseline emits no verifiable span receipt"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>NONE</span>
                      </span>
                    ) : row.sql_slice_verified === true ? (
                      <span className="inline-flex items-center gap-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>TRUE</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 font-mono text-[11px] text-slate-400">
                        <MinusCircle className="h-3.5 w-3.5" />
                        <span>NULL</span>
                      </span>
                    )}
                  </td>

                  <td className="py-2.5 pl-2 pr-4 whitespace-nowrap">
                    {showingBaseline || (armMode === 'diff' && row.has_baseline_drift) ? (
                      row.drift_reason ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span className="truncate max-w-[185px]" title={row.drift_reason}>
                            {row.drift_reason}
                          </span>
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          Value ok · 0 receipts
                        </span>
                      )
                    ) : row.stale_span ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-600/25">
                        <span>
                          L{row.primary_span?.line_start} + stale L{row.stale_span.line_start}
                        </span>
                      </span>
                    ) : row.primary_span ? (
                      <span className="font-mono text-[11px] text-slate-500">
                        L{row.primary_span.line_start} [{row.primary_span.char_start}:
                        {row.primary_span.char_end}]
                      </span>
                    ) : (
                      <span className="text-[11px] italic text-slate-400">NULL preserved</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={armMode === 'diff' ? 8 : 7} className="py-8 text-center text-slate-500">
                  No findings match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};

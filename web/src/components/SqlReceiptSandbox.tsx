import React, { useMemo, useState } from 'react';
import { Database, Play } from 'lucide-react';
import type {
  AggregateComparisonRow,
  AuditedFindingRow,
  JoinFanoutRow,
  SourceId,
} from '../types';
import { SQL_FILES } from '../data/fixtures';

interface SqlReceiptSandboxProps {
  auditedRows: AuditedFindingRow[];
  joinFanout: JoinFanoutRow[];
  aggregates: AggregateComparisonRow[];
  onSelectCaseFromSql: (caseId: string) => void;
}

type SqlPresetKey =
  | 'audited_findings'
  | 'join_fanout_demo'
  | 'null_vs_zero_avg'
  | 'stale_duplicates_audit';

const PRESET_TABS: ReadonlyArray<[SqlPresetKey, string]> = [
  ['audited_findings', 'All extracted findings'],
  ['join_fanout_demo', 'Safe vs unsafe SQL join'],
  ['null_vs_zero_avg', 'NULL vs 0 averages'],
  ['stale_duplicates_audit', 'Stale footnotes audit'],
];

export const SqlReceiptSandbox: React.FC<SqlReceiptSandboxProps> = ({
  auditedRows,
  joinFanout,
  aggregates,
  onSelectCaseFromSql,
}) => {
  const [sqlPreset, setSqlPreset] = useState<SqlPresetKey>('audited_findings');
  const [whereSource, setWhereSource] = useState<SourceId | 'all'>('all');
  const [whereStatus, setWhereStatus] = useState<'all' | 'supported' | 'abstained'>('all');
  const [whereOnlyStale, setWhereOnlyStale] = useState(false);
  const [simulateUnsafeJoin, setSimulateUnsafeJoin] = useState(false);

  const sqlExecution = useMemo(() => {
    if (sqlPreset === 'audited_findings') {
      const baseFiltered = auditedRows.filter((r) => {
        if (whereSource !== 'all' && r.source_id !== whereSource) return false;
        if (whereStatus !== 'all' && r.status !== whereStatus) return false;
        if (whereOnlyStale && !r.stale_span) return false;
        return true;
      });

      const whereClauses: string[] = [];
      if (whereSource !== 'all') whereClauses.push(`f.source_id = '${whereSource}'`);
      if (whereStatus !== 'all') whereClauses.push(`f.status = '${whereStatus}'`);
      if (whereOnlyStale) whereClauses.push(`d.span_id IS NOT NULL`);

      let sqlText = SQL_FILES.audited_findings;
      if (simulateUnsafeJoin) {
        sqlText = sqlText.replace(
          "LEFT JOIN evidence_spans AS p\n    ON f.case_id = p.case_id\n    AND p.span_role = 'primary'",
          'LEFT JOIN evidence_spans AS p\n    ON f.case_id = p.case_id -- UNFILTERED: causes row fan-out!',
        );
      }
      if (whereClauses.length > 0) {
        sqlText = sqlText.replace(
          'ORDER BY f.row_order ASC;',
          `WHERE ${whereClauses.join('\n  AND ')}\nORDER BY f.row_order ASC;`,
        );
      }

      const resultRows: Array<{
        row_key: string;
        row_order: number;
        case_id: string;
        issuer: string;
        field_name: string;
        status: string;
        value_text: string;
        quote_verified: string;
        source_role: string;
        stale_note: string;
        is_fanout_dup: boolean;
      }> = [];

      for (const r of baseFiltered) {
        resultRows.push({
          row_key: `${r.case_id}::primary`,
          row_order: r.row_order,
          case_id: r.case_id,
          issuer: r.short_name,
          field_name: r.field_name,
          status: r.status,
          value_text: r.value_text ?? 'NULL',
          quote_verified:
            r.sql_slice_verified === null ? 'NULL' : r.sql_slice_verified ? 'OK' : 'ERR',
          source_role: r.primary_span ? `Line ${r.primary_span.line_start}` : 'NULL',
          stale_note: r.stale_span ? `stale note L${r.stale_span.line_start}` : 'NULL',
          is_fanout_dup: false,
        });
        if (simulateUnsafeJoin && r.stale_span) {
          resultRows.push({
            row_key: `${r.case_id}::fanout_dup`,
            row_order: r.row_order,
            case_id: r.case_id,
            issuer: r.short_name,
            field_name: r.field_name,
            status: r.status,
            value_text: r.value_text ?? 'NULL',
            quote_verified: 'OK',
            source_role: 'stale_duplicate (FAN-OUT!)',
            stale_note: `DUPLICATED ${r.value_text}`,
            is_fanout_dup: true,
          });
        }
      }

      const debtSum = resultRows
        .filter((rr) => rr.field_name === 'total_debt')
        .reduce((acc, rr) => {
          const orig = auditedRows.find((a) => a.case_id === rr.case_id);
          return acc + (orig?.value_num ?? 0);
        }, 0);

      return {
        sqlText,
        rowCount: resultRows.length,
        expectedCount: baseFiltered.length,
        hasFanout: resultRows.length > baseFiltered.length,
        debtSum: Math.round(debtSum * 100) / 100,
        auditedOutput: resultRows,
      };
    }

    if (sqlPreset === 'join_fanout_demo') {
      return {
        sqlText: SQL_FILES.join_fanout_demo,
        rowCount: joinFanout.length,
        expectedCount: 2,
        hasFanout: false,
        debtSum: null,
        auditedOutput: null,
      };
    }

    if (sqlPreset === 'null_vs_zero_avg') {
      return {
        sqlText: SQL_FILES.null_vs_zero_avg,
        rowCount: aggregates.length,
        expectedCount: aggregates.length,
        hasFanout: false,
        debtSum: null,
        auditedOutput: null,
      };
    }

    const staleRows = auditedRows.filter((r) => r.stale_span !== null);
    return {
      sqlText: SQL_FILES.stale_duplicates_audit,
      rowCount: staleRows.length,
      expectedCount: staleRows.length,
      hasFanout: false,
      debtSum: null,
      auditedOutput: null,
    };
  }, [
    sqlPreset,
    whereSource,
    whereStatus,
    whereOnlyStale,
    simulateUnsafeJoin,
    auditedRows,
    joinFanout,
    aggregates,
  ]);

  return (
    <section className="rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Sandbox Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-200/70 bg-indigo-50/40 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-900 text-white">
            <Database className="h-3.5 w-3.5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-950 tracking-tight">
                Try It Yourself: Query &amp; Join Sandbox
              </h2>
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                Interactive sandbox · runs locally
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              Switch saved DuckDB queries, test <code className="font-mono">NULL</code> vs{' '}
              <code className="font-mono">0</code> averages or unsafe joins, and click any result row
              to jump to its filing quote above.
            </p>
          </div>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Preset Query Pills & Interactive WHERE Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESET_TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSqlPreset(key)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors border ${
                  sqlPreset === key
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {sqlPreset === 'audited_findings' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] font-semibold text-slate-500">Filter:</span>
              <select
                aria-label="Filter by company"
                value={whereSource}
                onChange={(e) => setWhereSource(e.target.value as SourceId | 'all')}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11.5px] text-slate-700"
              >
                <option value="all">All companies</option>
                <option value="aurora_fy2025">Aurora Timber &amp; Rail</option>
                <option value="meridian_fy2025">Meridian Cold-Chain</option>
                <option value="solstice_fy2025">Solstice Grid Storage</option>
              </select>
              <select
                aria-label="Filter by status"
                value={whereStatus}
                onChange={(e) =>
                  setWhereStatus(e.target.value as 'all' | 'supported' | 'abstained')
                }
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11.5px] text-slate-700"
              >
                <option value="all">All statuses</option>
                <option value="supported">Reported only</option>
                <option value="abstained">Said &apos;Not found&apos; (NULL)</option>
              </select>
              <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whereOnlyStale}
                  onChange={(e) => setWhereOnlyStale(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                />
                <span>Has stale footnote</span>
              </label>
              <label
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                  simulateUnsafeJoin
                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                <input
                  type="checkbox"
                  checked={simulateUnsafeJoin}
                  onChange={(e) => setSimulateUnsafeJoin(e.target.checked)}
                  className="rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                />
                <span>Drop role filter (Fan-out demo)</span>
              </label>
            </div>
          )}
        </div>

        {/* Split SQL Code + Live Result Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* SQL Preview */}
          <div className="lg:col-span-5 flex flex-col rounded-lg border border-slate-200 bg-slate-950 text-slate-100 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-[11px]">
              <span className="font-mono text-slate-300">{sqlPreset}.sql</span>
              <span className="inline-flex items-center gap-1 text-emerald-400 font-mono">
                <Play className="h-3 w-3 fill-current" />
                <span>Client-side replay</span>
              </span>
            </div>
            <pre className="p-3 overflow-auto thin-scroll max-h-[300px] font-mono text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap break-words">
              {sqlExecution.sqlText}
            </pre>
          </div>

          {/* Result Table */}
          <div className="lg:col-span-7 flex flex-col rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3 py-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-800">Query Result</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                    sqlExecution.hasFanout
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/20'
                  }`}
                >
                  {sqlExecution.rowCount} rows
                  {sqlExecution.hasFanout
                    ? ` (+${sqlExecution.rowCount - sqlExecution.expectedCount} FAN-OUT!)`
                    : ' · 0 fan-out'}
                </span>
              </div>
              {sqlExecution.debtSum !== null && (
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    sqlExecution.hasFanout ? 'text-rose-700' : 'text-slate-600'
                  }`}
                >
                  SUM(total_debt): ${sqlExecution.debtSum.toFixed(1)}M
                </span>
              )}
            </div>

            <div className="overflow-auto thin-scroll max-h-[300px]">
              {sqlPreset === 'audited_findings' && sqlExecution.auditedOutput && (
                <table className="w-full border-collapse text-left text-[11.5px]">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10.5px] font-mono uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pl-3 pr-2">#</th>
                      <th className="py-2 px-2">case_id</th>
                      <th className="py-2 px-2">status</th>
                      <th className="py-2 px-2 text-right">value_text</th>
                      <th className="py-2 px-2 text-center">verified</th>
                      <th className="py-2 pl-2 pr-3">source passage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {sqlExecution.auditedOutput.map((rr) => (
                      <tr
                        key={rr.row_key}
                        onClick={() => onSelectCaseFromSql(rr.case_id)}
                        title="Click to read the source passage in the Filing Viewer"
                        className={`cursor-pointer ${
                          rr.is_fanout_dup
                            ? 'bg-rose-50 hover:bg-rose-100/80 text-rose-900'
                            : 'hover:bg-indigo-50/50 text-slate-800'
                        }`}
                      >
                        <td className="py-1.5 pl-3 pr-2 text-slate-400">{rr.row_order}</td>
                        <td className="py-1.5 px-2 font-medium">{rr.case_id}</td>
                        <td className="py-1.5 px-2">{rr.status}</td>
                        <td className="py-1.5 px-2 text-right font-semibold tabular-nums whitespace-nowrap">
                          {rr.value_text}
                        </td>
                        <td className="py-1.5 px-2 text-center">
                          <span
                            className={
                              rr.quote_verified === 'OK'
                                ? 'text-emerald-700 font-semibold'
                                : 'text-slate-400'
                            }
                          >
                            {rr.quote_verified}
                          </span>
                        </td>
                        <td className="py-1.5 pl-2 pr-3 text-[11px]">
                          {rr.is_fanout_dup ? (
                            <span className="font-semibold text-rose-700">{rr.source_role}</span>
                          ) : (
                            <span className="text-slate-600">
                              {rr.source_role}
                              {rr.stale_note !== 'NULL' ? ` · ${rr.stale_note}` : ''}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {sqlPreset === 'join_fanout_demo' && (
                <table className="w-full border-collapse text-left text-xs font-mono">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2.5 pl-3 pr-2">join_strategy</th>
                      <th className="py-2.5 px-2 text-right">total_rows</th>
                      <th className="py-2.5 px-2 text-right">sum_total_debt_usd_m</th>
                      <th className="py-2.5 pl-2 pr-3 text-right">delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {joinFanout.map((j) => {
                      const isUnsafe = j.join_strategy === 'unsafe_unfiltered_left_join';
                      return (
                        <tr
                          key={j.join_strategy}
                          className={isUnsafe ? 'bg-rose-50/50' : 'bg-emerald-50/35'}
                        >
                          <td className="py-3 pl-3 pr-2 font-semibold text-slate-900">
                            {j.join_strategy}
                          </td>
                          <td className="py-3 px-2 text-right font-bold tabular-nums">
                            {j.total_rows}
                          </td>
                          <td className="py-3 px-2 text-right font-bold tabular-nums">
                            ${j.sum_total_debt_usd_m.toFixed(1)}M
                          </td>
                          <td
                            className={`py-3 pl-2 pr-3 text-right font-semibold ${
                              isUnsafe && j.delta_rows > 0 ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {isUnsafe && j.delta_rows > 0
                              ? `+${j.delta_rows} rows / +$${j.delta_debt_usd_m.toFixed(1)}M`
                              : isUnsafe
                                ? '0 extra rows (primary figures only)'
                                : 'Exact (0 double-count)'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {sqlPreset === 'null_vs_zero_avg' && (
                <table className="w-full border-collapse text-left text-[11.5px] font-mono">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pl-3 pr-2">field_name</th>
                      <th className="py-2 px-2">unit</th>
                      <th className="py-2 px-2 text-right">NULL-safe (n / avg)</th>
                      <th className="py-2 px-2 text-right">0-filled (n / avg)</th>
                      <th className="py-2 pl-2 pr-3 text-right">avg_error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {aggregates.map((a) => {
                      const skewed = Math.abs(a.avg_drift_pct) > 0.01;
                      return (
                        <tr key={a.field_name} className={skewed ? 'bg-rose-50/35' : ''}>
                          <td className="py-2 pl-3 pr-2 font-medium text-slate-900">
                            {a.field_name}
                          </td>
                          <td className="py-2 px-2 text-slate-500">{a.unit}</td>
                          <td className="py-2 px-2 text-right tabular-nums text-emerald-800 font-semibold">
                            n={a.receipt_non_null_n} · {a.receipt_avg.toLocaleString()}
                          </td>
                          <td
                            className={`py-2 px-2 text-right tabular-nums ${
                              skewed ? 'text-rose-700 font-semibold' : 'text-slate-600'
                            }`}
                          >
                            n={a.baseline_non_null_n} · {a.baseline_avg.toLocaleString()}
                          </td>
                          <td
                            className={`py-2 pl-2 pr-3 text-right font-semibold tabular-nums ${
                              skewed ? 'text-rose-700' : 'text-slate-400'
                            }`}
                          >
                            {skewed
                              ? `${a.avg_drift_pct > 0 ? '+' : ''}${a.avg_drift_pct}%`
                              : '0%'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {sqlPreset === 'stale_duplicates_audit' && (
                <table className="w-full border-collapse text-left text-[11.5px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-mono uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pl-3 pr-2">case_id</th>
                      <th className="py-2 px-2">reported</th>
                      <th className="py-2 px-2">primary_quote</th>
                      <th className="py-2 pl-2 pr-3">stale_footnote_quote</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditedRows
                      .filter((r) => r.stale_span !== null)
                      .map((r) => (
                        <tr
                          key={r.case_id}
                          onClick={() => onSelectCaseFromSql(r.case_id)}
                          title="Click to read both passages in the Filing Viewer"
                          className="cursor-pointer hover:bg-indigo-50/50"
                        >
                          <td className="py-2.5 pl-3 pr-2 font-mono font-semibold text-indigo-700 whitespace-nowrap">
                            {r.case_id}
                          </td>
                          <td className="py-2.5 px-2 font-mono font-semibold text-emerald-800 whitespace-nowrap">
                            {r.value_text}
                          </td>
                          <td className="py-2.5 px-2 text-slate-700">{r.exact_quote}</td>
                          <td className="py-2.5 pl-2 pr-3 text-amber-900 bg-amber-50/40">
                            {r.stale_duplicate_quote}
                          </td>
                        </tr>
                      ))}
                    {auditedRows.filter((r) => r.stale_span !== null).length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-6 px-3 text-center text-slate-500">
                          No stale footnote rows in the live{' '}
                          <code className="font-mono">osp-gen1</code> run (the model cited primary
                          FY2025 figures directly). Switch to <strong>Offline sample data</strong>{' '}
                          above to inspect side-by-side stale footnote joins.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

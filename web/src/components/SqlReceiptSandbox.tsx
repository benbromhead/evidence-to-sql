import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Database,
  Fingerprint,
  Play,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  AggregateComparisonRow,
  AuditedFindingRow,
  GoldLabel,
  JoinFanoutRow,
  ReceiptVerificationResult,
  SourceDocument,
  SourceId,
} from '../types';
import { SQL_FILES } from '../data/fixtures';
import { sliceCodePoints, utf8ByteLength, verifyReceiptInteractive } from '../lib/receipts';

export interface VerifierPresetInput {
  sourceId: SourceId;
  charStart: number;
  charEnd: number;
  quotedText: string;
  caseId: string;
}

interface SqlReceiptSandboxProps {
  auditedRows: AuditedFindingRow[];
  joinFanout: JoinFanoutRow[];
  aggregates: AggregateComparisonRow[];
  sources: Record<SourceId, SourceDocument>;
  goldLabels: Record<string, GoldLabel>;
  externalVerifierInput: VerifierPresetInput | null;
  activeTab: 'sql' | 'verifier';
  onActiveTabChange: (tab: 'sql' | 'verifier') => void;
  onSelectCaseFromSql: (caseId: string) => void;
}

type SqlPresetKey =
  | 'audited_findings'
  | 'join_fanout_demo'
  | 'null_vs_zero_avg'
  | 'stale_duplicates_audit';

export const SqlReceiptSandbox: React.FC<SqlReceiptSandboxProps> = ({
  auditedRows,
  joinFanout,
  aggregates,
  sources,
  goldLabels,
  externalVerifierInput,
  activeTab,
  onActiveTabChange,
  onSelectCaseFromSql,
}) => {
  // SQL Sandbox state
  const [sqlPreset, setSqlPreset] = useState<SqlPresetKey>('audited_findings');
  const [whereSource, setWhereSource] = useState<SourceId | 'all'>('all');
  const [whereStatus, setWhereStatus] = useState<'all' | 'supported' | 'abstained'>('all');
  const [whereOnlyStale, setWhereOnlyStale] = useState(false);
  const [simulateUnsafeJoin, setSimulateUnsafeJoin] = useState(false);

  // Receipt Verifier state (default: Aurora FY2025 total_debt primary span)
  const [vSourceId, setVSourceId] = useState<SourceId>('aurora_fy2025');
  const [vCaseId, setVCaseId] = useState<string>('aurora_fy2025::total_debt');
  const [vStart, setVStart] = useState<string>('1115');
  const [vEnd, setVEnd] = useState<string>('1186');
  const [vQuoted, setVQuoted] = useState<string>(
    'Reported FY2025 total consolidated debt carrying value: $118.5 million.',
  );
  const [vResult, setVResult] = useState<ReceiptVerificationResult | null>(null);

  useEffect(() => {
    if (externalVerifierInput) {
      setVSourceId(externalVerifierInput.sourceId);
      setVCaseId(externalVerifierInput.caseId);
      setVStart(String(externalVerifierInput.charStart));
      setVEnd(String(externalVerifierInput.charEnd));
      setVQuoted(externalVerifierInput.quotedText);
    }
  }, [externalVerifierInput]);

  useEffect(() => {
    const src = sources[vSourceId];
    const startNum = Number.parseInt(vStart, 10);
    const endNum = Number.parseInt(vEnd, 10);
    let active = true;

    verifyReceiptInteractive({
      normalizedText: src.full_text,
      expectedDigest: src.sha256_digest,
      submittedDigest: src.sha256_digest,
      charStart: Number.isNaN(startNum) ? -1 : startNum,
      charEnd: Number.isNaN(endNum) ? -1 : endNum,
      quotedText: vQuoted,
      goldCaseId: vCaseId || null,
      goldLabel: vCaseId ? (goldLabels[vCaseId] ?? null) : null,
    }).then((res) => {
      if (active) setVResult(res);
    });

    return () => {
      active = false;
    };
  }, [vSourceId, vStart, vEnd, vQuoted, vCaseId, sources, goldLabels]);

  // Execute interactive SQL query client-side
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

      // If unsafe join toggled on, duplicate rows that have both primary and stale_duplicate spans
      const resultRows: Array<{
        row_key: string;
        row_order: number;
        case_id: string;
        issuer: string;
        field_name: string;
        status: string;
        value_text: string;
        sql_slice_verified: string;
        span_role: string;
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
          sql_slice_verified:
            r.sql_slice_verified === null ? 'NULL' : r.sql_slice_verified ? 'TRUE' : 'FALSE',
          span_role: r.primary_span ? 'primary' : 'NULL',
          stale_note: r.stale_span ? `L${r.stale_span.line_start} stale note` : 'NULL',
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
            sql_slice_verified: 'TRUE',
            span_role: 'stale_duplicate (FAN-OUT!)',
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
        columns: ['#', 'case_id', 'status', 'value_text', 'sql_ok', 'span_role / stale_duplicate'],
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
        columns: ['join_strategy', 'total_rows', 'sum_total_debt_usd_m', 'delta_vs_safe'],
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
        columns: [
          'field_name',
          'unit',
          'receipt (n / sum / avg)',
          'baseline (n / sum / avg)',
          'avg_drift',
        ],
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
      columns: ['case_id', 'reported_fy2025', 'primary_quote', 'stale_duplicate_quote'],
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

  const applyVerifierPreset = (preset: 'aurora_primary' | 'aurora_stale' | 'byte_bug' | 'meridian_primary') => {
    if (preset === 'aurora_primary') {
      setVSourceId('aurora_fy2025');
      setVCaseId('aurora_fy2025::total_debt');
      setVStart('1115');
      setVEnd('1186');
      setVQuoted('Reported FY2025 total consolidated debt carrying value: $118.5 million.');
    } else if (preset === 'aurora_stale') {
      setVSourceId('aurora_fy2025');
      setVCaseId('aurora_fy2025::total_debt');
      setVStart('667');
      setVEnd('747');
      setVQuoted('preliminary Q3 schedules listed a superseded total debt figure of $134.0 million');
    } else if (preset === 'byte_bug') {
      // Exact UTF-8 byte offset instead of code-point offset for aurora total_debt
      const auroraText = sources.aurora_fy2025.full_text;
      const byteStart = utf8ByteLength(sliceCodePoints(auroraText, 0, 1115));
      const byteEnd = byteStart + utf8ByteLength(sliceCodePoints(auroraText, 1115, 1186));
      setVSourceId('aurora_fy2025');
      setVCaseId('aurora_fy2025::total_debt');
      setVStart(String(byteStart));
      setVEnd(String(byteEnd));
      setVQuoted('Reported FY2025 total consolidated debt carrying value: $118.5 million.');
    } else {
      setVSourceId('meridian_fy2025');
      setVCaseId('meridian_fy2025::total_debt');
      setVStart('819');
      setVEnd('889');
      setVQuoted('Reported FY2025 total consolidated debt carrying value: $94.0 million.');
    }
  };

  return (
    <section className="rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Sandbox Header & Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/70 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
            {activeTab === 'sql' ? (
              <Database className="h-3.5 w-3.5" />
            ) : (
              <Fingerprint className="h-3.5 w-3.5" />
            )}
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 tracking-tight">
              Interactive Client-Side SQL &amp; Receipt Verification Sandbox
            </h2>
            <p className="text-xs text-slate-500">
              Switch saved DuckDB queries, test WHERE/JOIN invariants, or verify live Unicode code-point &amp; SHA-256 receipts in TypeScript.
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onActiveTabChange('sql')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
              activeTab === 'sql'
                ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>SQL Query Explorer</span>
          </button>
          <button
            type="button"
            onClick={() => onActiveTabChange('verifier')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
              activeTab === 'verifier'
                ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Fingerprint className="h-3.5 w-3.5" />
            <span>Live Receipt Verifier</span>
          </button>
        </div>
      </div>

      {activeTab === 'sql' ? (
        <div className="p-4 space-y-4">
          {/* Preset Query Pills & Interactive WHERE Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['audited_findings', 'audited_findings.sql'],
                  ['join_fanout_demo', 'join_fanout_demo.sql'],
                  ['null_vs_zero_avg', 'null_vs_zero_avg.sql'],
                  ['stale_duplicates_audit', 'stale_duplicates_audit.sql'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSqlPreset(key)}
                  className={`rounded-md px-2.5 py-1.5 font-mono text-[11.5px] font-medium transition-colors border ${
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
                <span className="font-mono text-[11px] font-semibold text-slate-500">WHERE:</span>
                <select
                  aria-label="SQL WHERE source_id"
                  value={whereSource}
                  onChange={(e) => setWhereSource(e.target.value as SourceId | 'all')}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700"
                >
                  <option value="all">source_id = *</option>
                  <option value="aurora_fy2025">aurora_fy2025</option>
                  <option value="meridian_fy2025">meridian_fy2025</option>
                  <option value="solstice_fy2025">solstice_fy2025</option>
                </select>
                <select
                  aria-label="SQL WHERE status"
                  value={whereStatus}
                  onChange={(e) =>
                    setWhereStatus(e.target.value as 'all' | 'supported' | 'abstained')
                  }
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700"
                >
                  <option value="all">status = *</option>
                  <option value="supported">status = &apos;supported&apos;</option>
                  <option value="abstained">status = &apos;abstained&apos;</option>
                </select>
                <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={whereOnlyStale}
                    onChange={(e) => setWhereOnlyStale(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                  />
                  <span className="font-mono">stale_duplicate IS NOT NULL</span>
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
                  <span>Drop span_role filter (Fan-out demo)</span>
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
                        <th className="py-2 px-2 text-center">sql_ok</th>
                        <th className="py-2 pl-2 pr-3">span_role / stale_note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono">
                      {sqlExecution.auditedOutput.map((rr) => (
                        <tr
                          key={rr.row_key}
                          onClick={() => onSelectCaseFromSql(rr.case_id)}
                          className={`cursor-pointer ${
                            rr.is_fanout_dup
                              ? 'bg-rose-50 hover:bg-rose-100/80 text-rose-900'
                              : 'hover:bg-slate-50 text-slate-800'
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
                                rr.sql_slice_verified === 'TRUE'
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-slate-400'
                              }
                            >
                              {rr.sql_slice_verified}
                            </span>
                          </td>
                          <td className="py-1.5 pl-2 pr-3 text-[11px]">
                            {rr.is_fanout_dup ? (
                              <span className="font-semibold text-rose-700">{rr.span_role}</span>
                            ) : (
                              <span className="text-slate-600">
                                {rr.span_role}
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
                          <tr key={j.join_strategy} className={isUnsafe ? 'bg-rose-50/50' : 'bg-emerald-50/35'}>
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
                                    ? '0 extra rows (primary spans only)'
                                    : 'Exact (0 drift)'}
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
                        <th className="py-2 px-2 text-right">receipt (n / avg)</th>
                        <th className="py-2 px-2 text-right">baseline (n / avg)</th>
                        <th className="py-2 pl-2 pr-3 text-right">avg_drift</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {aggregates.map((a) => {
                        const drifted = Math.abs(a.avg_drift_pct) > 0.01;
                        return (
                          <tr key={a.field_name} className={drifted ? 'bg-rose-50/35' : ''}>
                            <td className="py-2 pl-3 pr-2 font-medium text-slate-900">
                              {a.field_name}
                            </td>
                            <td className="py-2 px-2 text-slate-500">{a.unit}</td>
                            <td className="py-2 px-2 text-right tabular-nums text-emerald-800 font-semibold">
                              n={a.receipt_non_null_n} · {a.receipt_avg.toLocaleString()}
                            </td>
                            <td
                              className={`py-2 px-2 text-right tabular-nums ${
                                drifted ? 'text-rose-700 font-semibold' : 'text-slate-600'
                              }`}
                            >
                              n={a.baseline_non_null_n} · {a.baseline_avg.toLocaleString()}
                            </td>
                            <td
                              className={`py-2 pl-2 pr-3 text-right font-semibold tabular-nums ${
                                drifted ? 'text-rose-700' : 'text-slate-400'
                              }`}
                            >
                              {drifted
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
                        <th className="py-2 pl-2 pr-3">stale_duplicate_quote</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {auditedRows
                        .filter((r) => r.stale_span !== null)
                        .map((r) => (
                          <tr
                            key={r.case_id}
                            onClick={() => onSelectCaseFromSql(r.case_id)}
                            className="cursor-pointer hover:bg-slate-50"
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
                            No <code className="font-mono">stale_duplicate</code> spans in the live{' '}
                            <code className="font-mono">osp-gen1</code> run (the model cited primary
                            FY2025 figures directly). Switch to <strong>Synthetic Fixture</strong>{' '}
                            above to inspect multi-span stale duplicate side-by-side joins.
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
      ) : (
        /* Tab 2: Live Unicode Code-Point & WebCrypto SHA-256 Receipt Verifier */
        <div className="p-4 space-y-4">
          {/* Quick Presets */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-slate-500">Test scenarios:</span>
            <button
              type="button"
              onClick={() => applyVerifierPreset('aurora_primary')}
              className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-100"
            >
              Aurora FY2025 Debt (Valid Primary)
            </button>
            <button
              type="button"
              onClick={() => applyVerifierPreset('aurora_stale')}
              className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-100"
            >
              Cite Stale Note 7 (Valid Slice ≠ Right Evidence)
            </button>
            <button
              type="button"
              onClick={() => applyVerifierPreset('byte_bug')}
              className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 font-medium text-rose-800 hover:bg-rose-100"
            >
              UTF-8 Byte Offset Bug Demo
            </button>
            <button
              type="button"
              onClick={() => applyVerifierPreset('meridian_primary')}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              Meridian FY2025 Debt
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Inputs */}
            <div className="lg:col-span-6 space-y-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Filing Document
                  </span>
                  <select
                    value={vSourceId}
                    onChange={(e) => setVSourceId(e.target.value as SourceId)}
                    className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  >
                    <option value="aurora_fy2025">aurora_fy2025 (2,066 cp)</option>
                    <option value="meridian_fy2025">meridian_fy2025 (1,570 cp)</option>
                    <option value="solstice_fy2025">solstice_fy2025 (1,418 cp)</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Gold Case Evaluation
                  </span>
                  <select
                    value={vCaseId}
                    onChange={(e) => setVCaseId(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  >
                    {auditedRows
                      .filter((r) => r.source_id === vSourceId)
                      .map((r) => (
                        <option key={r.case_id} value={r.case_id}>
                          {r.case_id}
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    char_start (code point, inclusive)
                  </span>
                  <input
                    type="number"
                    value={vStart}
                    onChange={(e) => setVStart(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    char_end (code point, exclusive)
                  </span>
                  <input
                    type="number"
                    value={vEnd}
                    onChange={(e) => setVEnd(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  quoted_text (must match exact Unicode code-point slice)
                </span>
                <textarea
                  rows={2}
                  value={vQuoted}
                  onChange={(e) => setVQuoted(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                />
              </label>
            </div>

            {/* Live Verification Output */}
            <div className="lg:col-span-6 flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
              {vResult && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {vResult.is_valid_slice ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
                          <ShieldCheck className="h-4 w-4" />
                          <span>SLICE VERIFIED</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800 ring-1 ring-inset ring-rose-600/20">
                          <ShieldAlert className="h-4 w-4" />
                          <span>INVALID SPAN ({vResult.validation_error})</span>
                        </span>
                      )}

                      {vResult.gold_evaluation && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold ${
                            vResult.gold_evaluation.outcome === 'correct_evidence'
                              ? 'bg-emerald-100 text-emerald-900'
                              : vResult.gold_evaluation.outcome === 'wrong_evidence_valid_span'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-rose-100 text-rose-900'
                          }`}
                        >
                          {vResult.gold_evaluation.outcome}
                        </span>
                      )}
                    </div>
                    {vResult.line_start !== null && (
                      <span className="font-mono text-xs text-slate-500">
                        Lines L{vResult.line_start}-L{vResult.line_end}
                      </span>
                    )}
                  </div>

                  {/* Verification Checks List */}
                  <div className="space-y-1.5 text-xs font-mono">
                    <div className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5">
                      <span className="text-slate-600">
                        SHA-256 ({vResult.digest_engine})
                      </span>
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{vResult.computed_digest.slice(0, 22)}…</span>
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5">
                      <span className="text-slate-600">
                        Array.from(text).slice({vStart}, {vEnd}) === quoted_text
                      </span>
                      {vResult.slice_matches ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>TRUE</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                          <XCircle className="h-3.5 w-3.5" />
                          <span>FALSE</span>
                        </span>
                      )}
                    </div>

                    {vResult.utf8_byte_start !== null && vResult.byte_vs_cp_delta_start !== null && (
                      <div className="flex items-center justify-between rounded bg-amber-50/70 border border-amber-200/70 px-2.5 py-1.5">
                        <span className="text-amber-900">
                          UTF-8 byte offset [{vResult.utf8_byte_start}:{vResult.utf8_byte_end}]
                        </span>
                        <span className="font-semibold text-amber-900">
                          +{vResult.byte_vs_cp_delta_start}B drift (
                          {vResult.multibyte_chars_before_start.join(' ')})
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Actual extracted slice box */}
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Actual Unicode Code-Point Slice at [{vStart}:{vEnd})
                    </div>
                    <div className="font-mono text-xs text-slate-900 break-words">
                      {vResult.bounds_valid ? `"${vResult.actual_slice}"` : '(offsets out of bounds)'}
                    </div>
                    {vResult.gold_evaluation?.outcome === 'wrong_evidence_valid_span' && (
                      <div className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          Valid span slice (<code className="font-semibold">valid_span=True</code>), but it cites a superseded or wrong passage (<code className="font-semibold">right_evidence=False</code>).
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

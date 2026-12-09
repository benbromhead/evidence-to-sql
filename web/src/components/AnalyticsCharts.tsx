import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertOctagon } from 'lucide-react';
import type { AggregateComparisonRow, ArmSummary, JoinFanoutRow } from '../types';

interface AnalyticsChartsProps {
  joinFanout: JoinFanoutRow[];
  aggregates: AggregateComparisonRow[];
  receiptSummary: ArmSummary;
  baselineSummary: ArmSummary;
}

export const AnalyticsCharts: React.FC<AnalyticsChartsProps> = ({
  joinFanout,
  aggregates,
  receiptSummary,
  baselineSummary,
}) => {
  const [fanoutMetric, setFanoutMetric] = useState<'debt' | 'rows'>('debt');
  const [aggView, setAggView] = useState<'scope3' | 'usd'>('scope3');

  const safeJoin = joinFanout.find((j) => j.join_strategy === 'role_scoped_primary_join')!;
  const unsafeJoin = joinFanout.find((j) => j.join_strategy === 'unsafe_unfiltered_left_join')!;

  const fanoutData = [
    {
      name: 'Role-Scoped\nPrimary Join',
      shortName: `Role-Scoped (${safeJoin.total_rows}r)`,
      debt: safeJoin.sum_total_debt_usd_m,
      rows: safeJoin.total_rows,
      color: '#059669',
      debtLabel: `$${safeJoin.sum_total_debt_usd_m.toFixed(1)}M`,
      rowsLabel: `${safeJoin.total_rows} rows`,
    },
    {
      name: 'Unsafe Unfiltered\nLEFT JOIN',
      shortName: `Unsafe JOIN (${unsafeJoin.total_rows}r)`,
      debt: unsafeJoin.sum_total_debt_usd_m,
      rows: unsafeJoin.total_rows,
      color: unsafeJoin.delta_rows > 0 ? '#e11d48' : '#0284c7',
      debtLabel: `$${unsafeJoin.sum_total_debt_usd_m.toFixed(1)}M`,
      rowsLabel: `${unsafeJoin.total_rows} rows`,
    },
  ];

  const scope3Agg = aggregates.find((a) => a.field_name === 'scope3_emissions_tco2e')!;
  const scope3ChartData = [
    {
      name: 'NULL-Preserving\n(n=1)',
      shortName: 'NULL-Safe (n=1)',
      avg: scope3Agg.receipt_avg,
      label: `${scope3Agg.receipt_avg.toLocaleString()}`,
      color: '#059669',
    },
    {
      name: '0-Coerced Baseline\n(n=3)',
      shortName: '0-Coerced (n=3)',
      avg: scope3Agg.baseline_avg,
      label: `${scope3Agg.baseline_avg.toLocaleString()}`,
      color: '#e11d48',
    },
  ];

  const usdDriftData = aggregates
    .filter((a) =>
      ['active_credit_facility_limit', 'convertible_notes_principal', 'total_debt'].includes(
        a.field_name,
      ),
    )
    .map((a) => ({
      shortName:
        a.field_name === 'active_credit_facility_limit'
          ? 'Credit Fac.'
          : a.field_name === 'convertible_notes_principal'
            ? 'Conv. Notes'
            : 'Total Debt',
      receipts: a.receipt_avg,
      baseline: a.baseline_avg,
    }));

  const qualityData = [
    {
      metric: 'Exact quotes',
      receipts: Math.round((receiptSummary.valid_span_count / receiptSummary.expected_supported) * 100),
      baseline: Math.round((baselineSummary.valid_span_count / baselineSummary.total_cases) * 100),
      receiptDetail: `${receiptSummary.valid_span_count}/${receiptSummary.expected_supported}`,
      baselineDetail: `${baselineSummary.valid_span_count}/${baselineSummary.total_cases}`,
    },
    {
      metric: 'Right clause',
      receipts: Math.round((receiptSummary.right_evidence_count / receiptSummary.expected_supported) * 100),
      baseline: Math.round((baselineSummary.right_evidence_count / baselineSummary.expected_supported) * 100),
      receiptDetail: `${receiptSummary.right_evidence_count}/${receiptSummary.expected_supported}`,
      baselineDetail: `${baselineSummary.right_evidence_count}/${baselineSummary.expected_supported}`,
    },
    {
      metric: "Not found",
      receipts: Math.round((receiptSummary.correct_abstention_count / receiptSummary.expected_abstained) * 100),
      baseline: Math.round((baselineSummary.correct_abstention_count / baselineSummary.expected_abstained) * 100),
      receiptDetail: `${receiptSummary.correct_abstention_count}/${receiptSummary.expected_abstained}`,
      baselineDetail: `${baselineSummary.correct_abstention_count}/${baselineSummary.expected_abstained}`,
    },
    {
      metric: 'Right number',
      receipts: Math.round((receiptSummary.value_match_supported_count / receiptSummary.expected_supported) * 100),
      baseline: Math.round(
        (baselineSummary.value_match_supported_count / baselineSummary.expected_supported) * 1000,
      ) / 10,
      receiptDetail: `${receiptSummary.value_match_supported_count}/${receiptSummary.expected_supported}`,
      baselineDetail: `${baselineSummary.value_match_supported_count}/${baselineSummary.expected_supported}`,
    },
  ];

  return (
    <section aria-label="Analytical proof visualizations" className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* Chart 1: Join Fan-Out */}
      <div className="flex flex-col rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 tracking-tight">
              1. Prevent Join Double-Counting
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              <code>join_fanout_demo.sql</code> · Role-scoped vs unfiltered footnote join
            </p>
          </div>
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => setFanoutMetric('debt')}
              className={`rounded px-2 py-0.5 font-medium ${
                fanoutMetric === 'debt'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Debt $M
            </button>
            <button
              type="button"
              onClick={() => setFanoutMetric('rows')}
              className={`rounded px-2 py-0.5 font-medium ${
                fanoutMetric === 'rows'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Rows
            </button>
          </div>
        </div>

        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={fanoutData}
              margin={{ top: 24, right: 16, left: 4, bottom: 8 }}
              barCategoryGap="28%"
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="shortName"
                tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                width={48}
                domain={fanoutMetric === 'debt' ? [0, 600] : [0, 24]}
                ticks={fanoutMetric === 'debt' ? [0, 150, 300, 450, 600] : [0, 6, 12, 18, 24]}
                tickFormatter={(v: number) => (fanoutMetric === 'debt' ? `$${v}M` : `${v}`)}
              />
              <Tooltip
                cursor={{ fill: '#f8fafc' }}
                contentStyle={{
                  fontSize: '12px',
                  borderRadius: '8px',
                  borderColor: '#e2e8f0',
                  boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                }}
                formatter={(val: number) =>
                  fanoutMetric === 'debt' ? [`$${val.toFixed(1)}M`, 'SUM(total_debt)'] : [`${val} rows`, 'Total Rows']
                }
              />
              <Bar
                dataKey={fanoutMetric}
                radius={[6, 6, 0, 0]}
                maxBarSize={68}
                isAnimationActive={false}
              >
                {fanoutData.map((entry) => (
                  <Cell key={entry.shortName} fill={entry.color} />
                ))}
                <LabelList
                  dataKey={fanoutMetric === 'debt' ? 'debtLabel' : 'rowsLabel'}
                  position="top"
                  style={{ fontSize: '11.5px', fontWeight: 700, fill: '#0f172a' }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-2 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px]">
          {unsafeJoin.delta_rows > 0 ? (
            <>
              <span className="text-slate-600">
                Unfiltered join adds{' '}
                <strong className="text-rose-700 font-semibold">+{unsafeJoin.delta_rows} rows</strong>
              </span>
              <span className="font-mono font-semibold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">
                +${unsafeJoin.delta_debt_usd_m.toFixed(1)}M (
                +{((unsafeJoin.delta_debt_usd_m / safeJoin.sum_total_debt_usd_m) * 100).toFixed(1)}%)
                inflation
              </span>
            </>
          ) : (
            <>
              <span className="text-slate-600">
                Live run cited <strong className="text-emerald-700 font-semibold">primary figures only</strong>
              </span>
              <span className="font-mono font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                0 extra rows (switch to Offline sample data to demo)
              </span>
            </>
          )}
        </div>
      </div>

      {/* Chart 2: NULL vs 0-Coercion Aggregate Drift */}
      <div className="flex flex-col rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 tracking-tight">
              2. NULL vs 0 Aggregate Impact
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {aggView === 'scope3'
                ? 'AVG(scope3_emissions_tco2e) skew when 2 missing filings become 0'
                : 'AVG(value_num) across USD_M metrics with missing/stale values'}
            </p>
          </div>
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => setAggView('scope3')}
              className={`rounded px-2 py-0.5 font-medium ${
                aggView === 'scope3'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Scope 3
            </button>
            <button
              type="button"
              onClick={() => setAggView('usd')}
              className={`rounded px-2 py-0.5 font-medium ${
                aggView === 'usd'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              USD_M
            </button>
          </div>
        </div>

        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            {aggView === 'scope3' ? (
              <BarChart
                data={scope3ChartData}
                margin={{ top: 24, right: 16, left: 8, bottom: 8 }}
                barCategoryGap="28%"
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis
                  dataKey="shortName"
                  tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                  domain={[0, 50000]}
                  ticks={[0, 15000, 30000, 45000]}
                  tickFormatter={(v: number) => `${Math.round(v / 1000)}k`}
                />
                <Tooltip
                  cursor={{ fill: '#f8fafc' }}
                  contentStyle={{
                    fontSize: '12px',
                    borderRadius: '8px',
                    borderColor: '#e2e8f0',
                    boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                  }}
                  formatter={(val: number) => [`${val.toLocaleString()} tCO2e`, 'AVG(scope3)']}
                />
                <Bar dataKey="avg" radius={[6, 6, 0, 0]} maxBarSize={68} isAnimationActive={false}>
                  {scope3ChartData.map((entry) => (
                    <Cell key={entry.shortName} fill={entry.color} />
                  ))}
                  <LabelList
                    dataKey="label"
                    position="top"
                    style={{ fontSize: '11px', fontWeight: 700, fill: '#0f172a' }}
                  />
                </Bar>
              </BarChart>
            ) : (
              <BarChart
                data={usdDriftData}
                margin={{ top: 20, right: 12, left: 4, bottom: 4 }}
                barGap={4}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis
                  dataKey="shortName"
                  tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                  domain={[0, 120]}
                  tickFormatter={(v: number) => `$${v}M`}
                />
                <Tooltip
                  cursor={{ fill: '#f8fafc' }}
                  contentStyle={{
                    fontSize: '12px',
                    borderRadius: '8px',
                    borderColor: '#e2e8f0',
                  }}
                  formatter={(val: number, name: string) => [
                    `$${val.toFixed(2)}M`,
                    name === 'receipts' ? 'osp-gen1 (NULL-safe)' : 'Regex baseline',
                  ]}
                />
                <Legend
                  iconType="square"
                  wrapperStyle={{ fontSize: '11px', paddingTop: '2px' }}
                />
                <Bar
                  dataKey="receipts"
                  name="osp-gen1 (NULL-safe)"
                  fill="#059669"
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="baseline"
                  name="Regex baseline"
                  fill="#e11d48"
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>

        <div className="mt-2 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px]">
          <span className="text-slate-600">
            2 absent Scope 3 filings stay <code className="font-semibold text-slate-800">NULL</code>
          </span>
          <span className="font-mono font-semibold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">
            -66.7% AVG corruption
          </span>
        </div>
      </div>

      {/* Chart 3: Approach Quality Comparison */}
      <div className="flex flex-col rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4">
        <div className="mb-3">
          <h3 className="text-sm font-semibold text-slate-900 tracking-tight">
            3. Extraction Accuracy Breakdown
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Exact quotes, right clause, correct &apos;Not found&apos; (NULL) &amp; right number (%)
          </p>
        </div>

        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={qualityData}
              margin={{ top: 18, right: 10, left: 0, bottom: 4 }}
              barGap={4}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="metric"
                interval={0}
                tick={{ fontSize: 10.5, fill: '#334155', fontWeight: 500 }}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                width={38}
                domain={[0, 115]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v: number) => `${v}%`}
              />
              <Tooltip
                cursor={{ fill: '#f8fafc' }}
                contentStyle={{
                  fontSize: '12px',
                  borderRadius: '8px',
                  borderColor: '#e2e8f0',
                }}
                formatter={(val: number, name: string) => [
                  `${val}%`,
                  name === 'receipts' ? 'osp-gen1 (NULL-safe)' : 'Regex baseline',
                ]}
              />
              <Legend
                iconType="square"
                wrapperStyle={{ fontSize: '11px', paddingTop: '2px' }}
              />
              <Bar
                dataKey="receipts"
                name="osp-gen1 (NULL-safe)"
                fill="#059669"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              >
                <LabelList
                  dataKey="receipts"
                  position="top"
                  formatter={(v: number) => `${v}%`}
                  style={{ fontSize: '10px', fontWeight: 700, fill: '#065f46' }}
                />
              </Bar>
              <Bar
                dataKey="baseline"
                name="Regex baseline"
                fill="#e11d48"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              >
                <LabelList
                  dataKey="baseline"
                  position="top"
                  formatter={(v: number) => `${v}%`}
                  style={{ fontSize: '10px', fontWeight: 600, fill: '#9f1239' }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-2 pt-2.5 border-t border-slate-100 flex items-center gap-1.5 text-[11px] text-slate-600">
          <AlertOctagon className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          <span className="truncate" title="Citing Aurora stale Note 7 ($134.0M) instead of the FY2025 balance sheet ($118.5M) skews portfolio debt totals.">
            Stale footnote trap: citing Note 7 ($134.0M) skews FY2025 total debt.
          </span>
        </div>
      </div>
    </section>
  );
};

import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { RISK_COLORS, usesClassifierSchema } from '../lib/predictions';
import type { PredictionRecord, RiskLevel } from '../types/deforestation';

interface PixelMetricsTableProps {
  records: PredictionRecord[];
  selectedId: string | null;
  isBlocked: boolean;
  onSelectRecord: (record: PredictionRecord) => void;
}

type SortKey =
  | 'lon'
  | 'lat'
  | 'ndvi2020'
  | 'ndvi2025'
  | 'qiyalik'
  | 'predicted'
  | 'risk_score';

const MAX_DISPLAY_ROWS = 200;

export const PixelMetricsTable: React.FC<PixelMetricsTableProps> = ({
  records,
  selectedId,
  isBlocked,
  onSelectRecord,
}) => {
  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskLevel>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('risk_score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const isClassifier = useMemo(() => usesClassifierSchema(records), [records]);

  const rows = useMemo(() => {
    if (isBlocked) return [];
    const getSortValue = (r: PredictionRecord, key: SortKey): number => {
      if (key === 'predicted') {
        return isClassifier
          ? (r.predicted_label_lost ?? (r.risk_score >= 50 ? 1 : 0))
          : (r.predicted_ndvi_2030 ?? r.ndvi2025);
      }
      return r[key];
    };
    return records
      .filter((r) => riskFilter === 'ALL' || r.risk_level === riskFilter)
      .sort((a, b) => {
        const av = getSortValue(a, sortKey);
        const bv = getSortValue(b, sortKey);
        return sortDir === 'asc' ? av - bv : bv - av;
      })
      .slice(0, MAX_DISPLAY_ROWS);
  }, [records, isBlocked, isClassifier, riskFilter, sortKey, sortDir]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 inline ml-0.5" />
    ) : (
      <ArrowDown className="w-3 h-3 inline ml-0.5" />
    );
  };

  return (
    <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-center gap-3 text-xs">
          <h2 className="font-semibold text-slate-900">Prediction Results</h2>
          <span className="font-mono text-slate-500">
            {isBlocked
              ? 'Area blocked (> 15,000 ha)'
              : `Showing ${rows.length} of ${records.length} points (max ${MAX_DISPLAY_ROWS})`}
          </span>
        </div>

        <div className="inline-flex border border-slate-300 rounded overflow-hidden text-xs bg-white">
          {(['ALL', 'High', 'Medium', 'Low'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setRiskFilter(lvl)}
              className={`px-2.5 py-1 font-medium transition-colors ${
                riskFilter === lvl
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {lvl === 'ALL' ? 'All' : lvl}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto max-h-[380px]">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="sticky top-0 bg-white z-10 shadow-[inset_0_-1px_0_#e2e8f0]">
            <tr className="font-mono text-[11px] text-slate-600">
              {(
                [
                  ['lon', 'lon'],
                  ['lat', 'lat'],
                  ['ndvi2020', 'ndvi2020'],
                  ['ndvi2025', 'ndvi2025'],
                  ['qiyalik', 'qiyalik'],
                  ['predicted', isClassifier ? 'predicted_label_lost' : 'predicted_ndvi_2030'],
                  ['risk_score', 'risk_score'],
                ] as [SortKey, string][]
              ).map(([key, label]) => (
                <th key={key} className="py-2 px-3 text-right font-semibold whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort(key)}
                    className="hover:text-slate-900 inline-flex items-center justify-end"
                  >
                    {label}
                    {renderSortIcon(key)}
                  </button>
                </th>
              ))}
              <th className="py-2 px-3 text-left font-semibold whitespace-nowrap">risk_level</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono">
            {isBlocked ? (
              <tr>
                <td colSpan={8} className="py-6 text-center font-sans text-slate-500">
                  Drawn area exceeds 15,000 ha limit. Draw a smaller box or polygon.
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-6 text-center font-sans text-slate-500">
                  No prediction points in the active region. Draw a box/polygon or load an ML CSV/JSON file.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const isSelected = r.id === selectedId;
                return (
                  <tr
                    key={r.id}
                    onClick={() => onSelectRecord(r)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-sky-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-1.5 px-3 text-right text-slate-800">{r.lon.toFixed(6)}</td>
                    <td className="py-1.5 px-3 text-right text-slate-800">{r.lat.toFixed(6)}</td>
                    <td className="py-1.5 px-3 text-right text-slate-700">
                      {r.ndvi2020.toFixed(4)}
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-900 font-medium">
                      {r.ndvi2025.toFixed(4)}
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-700">
                      {r.qiyalik.toFixed(2)}
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-900">
                      {isClassifier
                        ? r.predicted_label_lost === 1
                          ? '1 (lost)'
                          : '0 (stable)'
                        : (r.predicted_ndvi_2030 ?? r.ndvi2025).toFixed(4)}
                    </td>
                    <td className="py-1.5 px-3 text-right font-semibold text-slate-900">
                      {r.risk_score.toFixed(2)}
                    </td>
                    <td className="py-1.5 px-3 text-left font-sans font-semibold">
                      <span style={{ color: RISK_COLORS[r.risk_level] }}>{r.risk_level}</span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};

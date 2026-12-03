import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { translations, type Language } from '../lib/i18n';
import { MAX_AREA_KM2, RISK_COLORS } from '../lib/predictions';
import type { PredictionRecord, RiskLevel } from '../types/deforestation';

interface PixelMetricsTableProps {
  lang?: Language;
  records: PredictionRecord[];
  selectedId: string | null;
  isBlocked: boolean;
  onSelectRecord: (record: PredictionRecord) => void;
}

type SortKey = 'lon' | 'lat' | 'ndvi2020' | 'qiyalik' | 'predicted_label_lost' | 'risk_score';

const MAX_DISPLAY_ROWS = 200;

export const PixelMetricsTable: React.FC<PixelMetricsTableProps> = ({
  lang = 'uz',
  records,
  selectedId,
  isBlocked,
  onSelectRecord,
}) => {
  const t = translations[lang];
  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskLevel>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('risk_score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const rows = useMemo(() => {
    if (isBlocked) return [];
    return records
      .filter((r) => riskFilter === 'ALL' || r.risk_level === riskFilter)
      .sort((a, b) => {
        const av = a[sortKey];
        const bv = b[sortKey];
        return sortDir === 'asc' ? av - bv : bv - av;
      })
      .slice(0, MAX_DISPLAY_ROWS);
  }, [records, isBlocked, riskFilter, sortKey, sortDir]);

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
          <h2 className="font-semibold text-slate-900">{t.pixelRiskRanking}</h2>
          <span className="font-mono text-slate-500">
            {isBlocked
              ? `${t.blockedLabel} (> ${MAX_AREA_KM2} km² / 250,000 px)`
              : `${t.showingRowsPrefix} ${rows.length} ${t.ofLabel} ${records.length} ${t.pixelsLabel} (${t.maxLabel} ${MAX_DISPLAY_ROWS})`}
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
              {lvl === 'ALL'
                ? t.allFilter
                : lvl === 'High'
                  ? t.highFilter
                  : lvl === 'Medium'
                    ? t.mediumFilter
                    : t.lowFilter}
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
                  ['qiyalik', 'qiyalik'],
                  ['predicted_label_lost', 'predicted_label_lost'],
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
                <td colSpan={7} className="py-6 text-center font-sans text-slate-500">
                  {t.blockedTableMsg}
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center font-sans text-slate-500">
                  {t.emptyTableMsg}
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
                    <td className="py-1.5 px-3 text-right text-slate-700">
                      {r.qiyalik.toFixed(2)}
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-900">
                      {r.predicted_label_lost === 1 ? '1' : '0'}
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

import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, Crosshair, FileText } from 'lucide-react';
import { translations, type Language } from '../lib/i18n';
import {
  getRegionEcosystem,
  getRegionLabel,
  getTierLabel,
  REGION_META,
  REGION_ORDER,
  TIER_COLORS,
  TIER_ORDER,
  VALIDATION_METRICS,
} from '../lib/risk2030Data';
import type {
  RegionId,
  RegionSummaryRow,
  RegionTierBreakdown,
} from '../types/risk2030';

interface RegionalDashboardProps {
  lang: Language;
  summaries: RegionSummaryRow[];
  tierBreakdowns: Record<RegionId, RegionTierBreakdown>;
  selectedRegion: RegionId | 'all';
  onSelectRegion: (region: RegionId | 'all') => void;
  onOpenReport: (region: RegionId) => void;
  onOpenMethodology: () => void;
}

type SortKey =
  | 'region'
  | 'pixels'
  | 'totalCells'
  | 'mean_risk'
  | 'median_risk'
  | 'high_tier_pixels'
  | 'mean_ndvi2025'
  | 'indicative_loss_share';

export const RegionalDashboard: React.FC<RegionalDashboardProps> = ({
  lang,
  summaries,
  tierBreakdowns,
  selectedRegion,
  onSelectRegion,
  onOpenReport,
  onOpenMethodology,
}) => {
  const t = translations[lang];
  const [sortKey, setSortKey] = useState<SortKey>('mean_risk');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [hoveredChartRegion, setHoveredChartRegion] = useState<RegionId | null>(null);

  const orderedSummaries = useMemo(() => {
    const byId = new Map(summaries.map((s) => [s.region, s]));
    return REGION_ORDER.map((id) => byId.get(id)).filter(
      (x): x is RegionSummaryRow => Boolean(x)
    );
  }, [summaries]);

  const sortedRows = useMemo(() => {
    return [...orderedSummaries].sort((a, b) => {
      if (sortKey === 'region') {
        const la = getRegionLabel(a.region, lang);
        const lb = getRegionLabel(b.region, lang);
        return sortDir === 'asc' ? la.localeCompare(lb) : lb.localeCompare(la);
      }
      const av =
        sortKey === 'totalCells' ? (tierBreakdowns[a.region]?.totalCells ?? 0) : a[sortKey];
      const bv =
        sortKey === 'totalCells' ? (tierBreakdowns[b.region]?.totalCells ?? 0) : b[sortKey];
      return sortDir === 'asc' ? av - bv : bv - av;
    });
  }, [orderedSummaries, tierBreakdowns, sortKey, sortDir, lang]);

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

  if (orderedSummaries.length === 0) {
    return null;
  }

  // Chart 1 calculations (SVG grouped bar chart)
  const chartW = 540;
  const chartH = 220;
  const padL = 42;
  const padR = 14;
  const padT = 18;
  const padB = 42;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const maxY = 0.4;
  const groupW = plotW / orderedSummaries.length;
  const barW = Math.min(18, (groupW - 14) / 3);

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 tracking-tight">
              {t.regionalOverviewTitle}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">{t.regionalOverviewSub}</p>
          </div>
          <div className="flex items-center gap-2">
            {selectedRegion !== 'all' && (
              <button
                type="button"
                onClick={() => onSelectRegion('all')}
                className="px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                {t.clearRegionFilter}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenMethodology}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5 text-slate-600" />
              {t.readFullGuide}
            </button>
          </div>
        </div>

        {/* 6 Regional Overview Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {orderedSummaries.map((row) => {
            const meta = REGION_META[row.region];
            const label = getRegionLabel(row.region, lang);
            const ecosystem = getRegionEcosystem(row.region, lang);
            const tb = tierBreakdowns[row.region];
            const totalCells = tb?.totalCells ?? 0;
            const isSelected = selectedRegion === row.region;

            return (
              <article
                key={row.region}
                className={`bg-white rounded-md border p-4 flex flex-col justify-between gap-3 transition-colors ${
                  isSelected
                    ? 'border-slate-900 ring-1 ring-slate-900'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{label}</h3>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {row.pixels.toLocaleString()} {t.pxUnit}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">
                    {ecosystem}
                    {meta.isHeldOutValidation && (
                      <span className="text-emerald-800 font-medium">
                        {' '}
                        · {t.heldOutTag}
                      </span>
                    )}
                  </div>
                </div>

                {/* Metrics Grid */}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 pt-2 border-t border-slate-100 text-xs">
                  <div>
                    <dt className="text-[11px] text-slate-500">{t.meanRiskRanking}</dt>
                    <dd className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                      {row.mean_risk.toFixed(3)}{' '}
                      <span className="text-[11px] font-normal text-slate-500">
                        ({t.medShort} {row.median_risk.toFixed(3)})
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t.highTierPixels}</dt>
                    <dd className="font-mono font-bold text-red-700 text-sm tabular-nums">
                      {row.high_tier_pixels.toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">{t.meanNdvi2025Label}</dt>
                    <dd className="font-mono font-semibold text-emerald-800 tabular-nums">
                      {row.mean_ndvi2025.toFixed(3)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-500">
                      {t.indicativeBaselineLabel}
                    </dt>
                    <dd className="font-mono font-semibold text-slate-800 tabular-nums">
                      {(row.indicative_loss_share * 100).toFixed(2)}%
                    </dd>
                  </div>
                </dl>

                {/* 1 km Tier Bar */}
                {totalCells > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="h-2 w-full rounded-xs overflow-hidden flex bg-slate-100">
                      {TIER_ORDER.map((tier) => {
                        const pct = (tb[tier] / totalCells) * 100;
                        if (pct <= 0) return null;
                        return (
                          <div
                            key={tier}
                            style={{
                              width: `${pct}%`,
                              backgroundColor: TIER_COLORS[tier],
                            }}
                            title={`${getTierLabel(tier, lang)}: ${tb[tier]} ${t.cellsLabel} (${pct.toFixed(1)}%)`}
                          />
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                      <span>{totalCells.toLocaleString()} × 1 km</span>
                      <span>
                        {t.shortHigh}:{tb.High} · {t.shortElev}:{tb.Elevated} · {t.shortMed}:{tb.Medium} · {t.shortLow}:{tb.Low}
                      </span>
                    </div>
                  </div>
                )}

                {/* Card Actions */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectRegion(isSelected ? 'all' : row.region)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded font-semibold transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    {isSelected ? t.clearRegionFilter : t.focusRegion}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenReport(row.region)}
                    className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:text-sky-900 hover:underline whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {t.areaInfo}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Summary Charts Section */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: Mean Risk, Median Risk, Indicative Baseline Rate */}
        <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-900">{t.chartRiskTitle}</h3>
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-900 inline-block" />
                {t.legendMeanRisk}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-sky-600 inline-block" />
                {t.legendMedianRisk}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
                {t.legendIndicativeBaseline}
              </span>
            </div>
          </div>

          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label={t.chartRiskTitle}
          >
            {[0, 0.1, 0.2, 0.3, 0.4].map((tick) => {
              const y = padT + plotH - (tick / maxY) * plotH;
              return (
                <g key={tick}>
                  <line
                    x1={padL}
                    x2={chartW - padR}
                    y1={y}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeWidth={1}
                  />
                  <text
                    x={padL - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize={9.5}
                    fill="#64748b"
                    className="font-mono"
                  >
                    {tick.toFixed(1)}
                  </text>
                </g>
              );
            })}

            {orderedSummaries.map((row, idx) => {
              const x0 = padL + idx * groupW + (groupW - barW * 3 - 4) / 2;
              const vals = [
                { val: row.mean_risk, color: '#0f172a', label: t.meanRiskRanking },
                { val: row.median_risk, color: '#0284c7', label: t.medianRiskRanking },
                {
                  val: row.indicative_loss_share,
                  color: '#f59e0b',
                  label: t.indicativeBaselineLabel,
                },
              ];
              const label = getRegionLabel(row.region, lang);
              const shortName = label.split(' ')[0];
              const isHighlighted =
                selectedRegion === row.region || hoveredChartRegion === row.region;

              return (
                <g
                  key={row.region}
                  onMouseEnter={() => setHoveredChartRegion(row.region)}
                  onMouseLeave={() => setHoveredChartRegion(null)}
                  onClick={() =>
                    onSelectRegion(selectedRegion === row.region ? 'all' : row.region)
                  }
                  className="cursor-pointer"
                >
                  {isHighlighted && (
                    <rect
                      x={padL + idx * groupW + 2}
                      y={padT}
                      width={groupW - 4}
                      height={plotH}
                      fill="#f8fafc"
                    />
                  )}
                  {vals.map((v, j) => {
                    const h = Math.max(2, Math.min(plotH, (v.val / maxY) * plotH));
                    const x = x0 + j * (barW + 2);
                    const y = padT + plotH - h;
                    return (
                      <rect
                        key={j}
                        x={x}
                        y={y}
                        width={barW}
                        height={h}
                        rx={1.5}
                        fill={v.color}
                      >
                        <title>
                          {`${label} · ${v.label}: ${v.val.toFixed(3)}`}
                        </title>
                      </rect>
                    );
                  })}
                  <text
                    x={padL + idx * groupW + groupW / 2}
                    y={padT + plotH + 15}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={selectedRegion === row.region ? 700 : 500}
                    fill={selectedRegion === row.region ? '#0f172a' : '#475569'}
                  >
                    {shortName}
                  </text>
                  <text
                    x={padL + idx * groupW + groupW / 2}
                    y={padT + plotH + 27}
                    textAnchor="middle"
                    fontSize={8.5}
                    fill="#64748b"
                    className="font-mono"
                  >
                    {row.mean_risk.toFixed(3)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Chart 2: 1 km Cell Tier Distribution Stacked Bars */}
        <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-900">{t.chartTiersTitle}</h3>
            <div className="flex items-center gap-2.5 text-[11px] text-slate-600">
              {TIER_ORDER.map((tier) => (
                <span key={tier} className="inline-flex items-center gap-1">
                  <span
                    className="w-2.5 h-2.5 rounded-xs inline-block"
                    style={{ backgroundColor: TIER_COLORS[tier] }}
                  />
                  {getTierLabel(tier, lang)}
                </span>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            {orderedSummaries.map((row) => {
              const tb = tierBreakdowns[row.region];
              if (!tb || tb.totalCells === 0) return null;
              const label = getRegionLabel(row.region, lang);
              const isSelected = selectedRegion === row.region;
              return (
                <div
                  key={row.region}
                  onClick={() => onSelectRegion(isSelected ? 'all' : row.region)}
                  className="cursor-pointer group space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span
                      className={`font-medium ${
                        isSelected
                          ? 'text-slate-900 font-bold'
                          : 'text-slate-700 group-hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </span>
                    <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                      {tb.totalCells.toLocaleString()} {t.cellsLabel} · {getTierLabel('High', lang)} {tb.High} (
                      {((tb.High / tb.totalCells) * 100).toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-4 w-full rounded-xs overflow-hidden flex bg-slate-100 border border-slate-200/70">
                    {TIER_ORDER.map((tier) => {
                      const count = tb[tier];
                      const pct = (count / tb.totalCells) * 100;
                      if (pct <= 0) return null;
                      return (
                        <div
                          key={tier}
                          style={{
                            width: `${pct}%`,
                            backgroundColor: TIER_COLORS[tier],
                          }}
                          title={`${label} · ${getTierLabel(tier, lang)}: ${count} ${t.cellsLabel} (${pct.toFixed(1)}%)`}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Regional Comparison Matrix Table */}
      <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-slate-900">{t.comparisonTableTitle}</h3>
          <span className="text-[11px] text-slate-500">
            {t.chartClickFocusHint}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-white border-b border-slate-200 text-[11px] text-slate-600">
              <tr>
                <th className="py-2 px-3 font-semibold whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('region')}
                    className="hover:text-slate-900 inline-flex items-center"
                  >
                    {t.colRegion} {renderSortIcon('region')}
                  </button>
                </th>
                {(
                  [
                    ['pixels', t.colPixels2025],
                    ['totalCells', t.colCells1km],
                    ['mean_risk', t.colMeanRiskRank],
                    ['median_risk', t.colMedianRisk],
                    ['high_tier_pixels', t.colHighTierTop10],
                    ['mean_ndvi2025', t.colMeanNdvi2025],
                    ['indicative_loss_share', t.colIndicativeBaseline],
                  ] as [SortKey, string][]
                ).map(([key, colLabel]) => (
                  <th
                    key={key}
                    className="py-2 px-3 text-right font-semibold whitespace-nowrap font-sans"
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(key)}
                      className="hover:text-slate-900 inline-flex items-center justify-end"
                    >
                      {colLabel}
                      {renderSortIcon(key)}
                    </button>
                  </th>
                ))}
                <th className="py-2 px-3 text-right font-semibold whitespace-nowrap">
                  {t.colReport}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {sortedRows.map((row) => {
                const meta = REGION_META[row.region];
                const label = getRegionLabel(row.region, lang);
                const isSelected = selectedRegion === row.region;
                const cellsCount = tierBreakdowns[row.region]?.totalCells ?? 0;
                return (
                  <tr
                    key={row.region}
                    onClick={() => onSelectRegion(isSelected ? 'all' : row.region)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-sky-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-2 px-3 font-sans font-semibold text-slate-900 whitespace-nowrap">
                      {label}
                      {meta.isHeldOutValidation && (
                        <span className="ml-1.5 text-[11px] font-normal text-emerald-700">
                          {t.heldOutShortTag}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-700">
                      {row.pixels.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-700">
                      {cellsCount.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right font-bold text-slate-900">
                      {row.mean_risk.toFixed(4)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-700">
                      {row.median_risk.toFixed(4)}
                    </td>
                    <td className="py-2 px-3 text-right font-semibold text-red-700">
                      {row.high_tier_pixels.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right text-emerald-800">
                      {row.mean_ndvi2025.toFixed(4)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-700">
                      {(row.indicative_loss_share * 100).toFixed(2)}%
                    </td>
                    <td className="py-2 px-3 text-right font-sans">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenReport(row.region);
                        }}
                        className="text-sky-700 hover:text-sky-900 font-semibold hover:underline"
                      >
                        {t.openBtn}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600">
          *{t.dashboardFootnotePrefix} (<code>indicative_loss_share</code>) {t.dashboardFootnoteBody}
        </div>
      </section>

      {/* Methodology & Caveats Summary */}
      <section className="bg-white border border-slate-200 rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
        <div className="space-y-1">
          <div className="font-bold text-slate-900">{t.methodologyBannerTitle}</div>
          <p className="text-slate-600 leading-relaxed max-w-4xl">
            {t.methodologyBannerBody}{' '}
            <span className="font-mono text-slate-800">
              ({getRegionLabel(VALIDATION_METRICS.heldOutRegion, lang)} {t.heldOutValidationTag}: PR-AUC {VALIDATION_METRICS.prAuc} / {VALIDATION_METRICS.prBaseline} {t.baselineWord} · ROC-AUC {VALIDATION_METRICS.rocAuc})
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenMethodology}
          className="px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100 whitespace-nowrap shrink-0"
        >
          {t.readFullGuide}
        </button>
      </section>
    </div>
  );
};

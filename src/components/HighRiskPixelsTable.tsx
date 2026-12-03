import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Loader2 } from 'lucide-react';
import { translations, type Language } from '../lib/i18n';
import { triggerDownload } from '../lib/predictions';
import {
  REGION_META,
  serializeHighRiskPixelsToCsv,
} from '../lib/risk2030Data';
import type { DrawnShape } from '../types/deforestation';
import type { HighRiskPixel, RegionId } from '../types/risk2030';

interface HighRiskPixelsTableProps {
  lang: Language;
  pixels: HighRiskPixel[];
  activeShape?: DrawnShape | null;
  shapePixels?: HighRiskPixel[];
  selectedRegion: RegionId | 'all';
  selectedPixelId: string | null;
  isLoading: boolean;
  onLoadHotspots: () => void;
  onSelectPixel: (px: HighRiskPixel) => void;
}

type SortKey = 'risk_score' | 'ndvi2025' | 'lon' | 'lat';

const MAX_DISPLAY_ROWS = 150;

export const HighRiskPixelsTable: React.FC<HighRiskPixelsTableProps> = ({
  lang,
  pixels,
  activeShape = null,
  shapePixels,
  selectedRegion,
  selectedPixelId,
  isLoading,
  onLoadHotspots,
  onSelectPixel,
}) => {
  const t = translations[lang];
  const [sortKey, setSortKey] = useState<SortKey>('risk_score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const isShapeScoped = Boolean(activeShape && shapePixels);

  const filteredAll = useMemo(() => {
    if (isShapeScoped && shapePixels) return shapePixels;
    if (selectedRegion === 'all') return pixels;
    return pixels.filter((p) => p.region === selectedRegion);
  }, [isShapeScoped, shapePixels, pixels, selectedRegion]);

  const rows = useMemo(() => {
    return [...filteredAll]
      .sort((a, b) => {
        const av = a[sortKey];
        const bv = b[sortKey];
        return sortDir === 'asc' ? av - bv : bv - av;
      })
      .slice(0, MAX_DISPLAY_ROWS);
  }, [filteredAll, sortKey, sortDir]);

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
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <h3 className="font-semibold text-slate-900">
            {isShapeScoped
              ? `${t.pixelRiskRanking} · ${t.selectedArea}`
              : t.pixelRiskRanking}
          </h3>
          <span className="font-mono text-slate-500 tabular-nums">
            {pixels.length > 0
              ? `${t.showingRowsPrefix} ${rows.length} ${t.ofLabel} ${filteredAll.length.toLocaleString()} High-tier ${t.pixelsLabel} (${t.maxLabel} ${MAX_DISPLAY_ROWS})`
              : '73,140 High-tier pixels available across 6 regions (loaded on selection or click)'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {pixels.length === 0 ? (
            <button
              type="button"
              onClick={onLoadHotspots}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {isLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Load High-Tier Pixels
            </button>
          ) : filteredAll.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                const filename = isShapeScoped
                  ? 'high_risk_pixels_selection.csv'
                  : selectedRegion === 'all'
                    ? 'high_risk_pixels_all.csv'
                    : `high_risk_pixels_${selectedRegion}.csv`;
                triggerDownload(
                  filename,
                  serializeHighRiskPixelsToCsv(filteredAll),
                  'text/csv;charset=utf-8'
                );
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {t.highRiskCsv}
            </button>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto max-h-[340px]">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="sticky top-0 bg-white z-10 shadow-[inset_0_-1px_0_#e2e8f0]">
            <tr className="font-mono text-[11px] text-slate-600">
              <th className="py-2 px-3 text-left font-semibold whitespace-nowrap font-sans">
                region
              </th>
              {(
                [
                  ['lon', 'lon'],
                  ['lat', 'lat'],
                  ['risk_score', 'risk_score (within-region)'],
                  ['ndvi2025', 'ndvi2025'],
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
              <th className="py-2 px-3 text-left font-semibold whitespace-nowrap">tier</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
            {isLoading ? (
              <tr>
                <td colSpan={6} className="py-6 text-center font-sans text-slate-500">
                  {t.loadingHotspots}
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center font-sans text-slate-500">
                  {isShapeScoped
                    ? 'No High-tier (top 10%) pixels fall inside this drawn box/polygon.'
                    : 'Draw a box or polygon on the map, select a region, or click Load High-Tier Pixels to inspect individual top-10% pixels.'}
                </td>
              </tr>
            ) : (
              rows.map((px) => {
                const isSelected = px.id === selectedPixelId;
                const meta = REGION_META[px.region];
                return (
                  <tr
                    key={px.id}
                    onClick={() => onSelectPixel(px)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-sky-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                      {lang === 'uz' ? meta.labelUz : meta.label}
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-800">{px.lon.toFixed(5)}</td>
                    <td className="py-1.5 px-3 text-right text-slate-800">{px.lat.toFixed(5)}</td>
                    <td className="py-1.5 px-3 text-right font-semibold text-slate-900">
                      {px.risk_score.toFixed(3)}
                    </td>
                    <td className="py-1.5 px-3 text-right text-emerald-800">
                      {px.ndvi2025.toFixed(3)}
                    </td>
                    <td className="py-1.5 px-3 text-left font-sans font-semibold text-red-700">
                      High (Top 10%)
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

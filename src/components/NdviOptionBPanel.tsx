import React, { useEffect, useRef, useState } from 'react';
import {
  BoxSelect,
  Download,
  Loader2,
  Pentagon,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { translations, type Language } from '../lib/i18n';
import { computeGeodesicAreaHa, getBboxFromVertices } from '../lib/predictions';
import type { DrawnShape } from '../types/deforestation';
import {
  parseGeoJsonToDrawnShape,
  type NdviAnalyzeResult,
  type NdviQueryParams,
} from '../types/ndvi';
import { NdviClassBarChart, NdviTimeSeriesChart } from './NdviCharts';

interface NdviOptionBPanelProps {
  lang?: Language;
  queryParams: NdviQueryParams;
  onChangeParams: (next: NdviQueryParams) => void;
  drawMode: 'none' | 'box' | 'polygon';
  onStartDrawBox: () => void;
  onStartDrawPolygon: () => void;
  onClearShape: () => void;
  activeShape: DrawnShape | null;
  isAnalyzing: boolean;
  downloadingFormat: 'ndvi' | 's2' | 'diff' | null;
  result: NdviAnalyzeResult | null;
  errorMsg: string | null;
  onRunAnalyze: () => void;
  onApplyGeoJsonShape: (shape: DrawnShape) => void;
  onDownloadGeoTiff: (format: 'ndvi' | 's2' | 'diff') => void;
  showDeclineLayer: boolean;
  onToggleDeclineLayer: (next: boolean) => void;
}

const BASELINE_YEARS = [2020, 2021, 2022, 2023, 2024];

export const NdviOptionBPanel: React.FC<NdviOptionBPanelProps> = ({
  lang = 'uz',
  queryParams,
  onChangeParams,
  drawMode,
  onStartDrawBox,
  onStartDrawPolygon,
  onClearShape,
  activeShape,
  isAnalyzing,
  downloadingFormat,
  result,
  errorMsg,
  onRunAnalyze,
  onApplyGeoJsonShape,
  onDownloadGeoTiff,
  showDeclineLayer,
  onToggleDeclineLayer,
}) => {
  const t = translations[lang];
  const [geoJsonText, setGeoJsonText] = useState<string>('');
  const [geoJsonError, setGeoJsonError] = useState<string | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if ((isAnalyzing || result?.status === 'ok') && resultsRef.current && window.innerWidth < 1024) {
      resultsRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [isAnalyzing, result?.status]);

  const handleAnalyzeGeoJson = () => {
    setGeoJsonError(null);
    try {
      const shape = parseGeoJsonToDrawnShape(
        geoJsonText,
        computeGeodesicAreaHa,
        getBboxFromVertices
      );
      onApplyGeoJsonShape(shape);
    } catch (err: unknown) {
      setGeoJsonError(err instanceof Error ? err.message : t.invalidGeoJson);
    }
  };

  return (
    <aside
      aria-label="Current NDVI Controls and Results"
      className="w-full lg:w-[390px] xl:w-[410px] shrink-0 bg-white border border-slate-200 rounded-md flex flex-col overflow-hidden"
    >
      {/* 1. Sentinel-2 Date Window & Baseline Controls */}
      <div className="p-3.5 border-b border-slate-200 space-y-2.5 bg-slate-50/60">
        <div className="text-xs font-bold text-slate-900">
          {t.dateWindowTitle}
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-slate-600">{t.startDate}</span>
            <input
              type="date"
              value={queryParams.startDate}
              onChange={(e) => onChangeParams({ ...queryParams, startDate: e.target.value })}
              className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-slate-600">{t.endDate}</span>
            <input
              type="date"
              value={queryParams.endDate}
              onChange={(e) => onChangeParams({ ...queryParams, endDate: e.target.value })}
              className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-slate-600">
              {t.maxCloud} ({queryParams.maxCloud}%)
            </span>
            <input
              type="range"
              min={5}
              max={80}
              step={5}
              value={queryParams.maxCloud}
              onChange={(e) => onChangeParams({ ...queryParams, maxCloud: Number(e.target.value) })}
              className="w-full accent-emerald-700 cursor-pointer mt-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-slate-600">{t.baselineYear}</span>
            <select
              value={queryParams.baselineYear ?? ''}
              onChange={(e) =>
                onChangeParams({
                  ...queryParams,
                  baselineYear: e.target.value ? Number(e.target.value) : null,
                })
              }
              className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            >
              <option value="">{t.noBaseline}</option>
              {BASELINE_YEARS.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* 2. Draw or Paste GeoJSON */}
      <div className="p-3.5 border-b border-slate-200 space-y-2.5">
        <div className="text-xs font-bold text-slate-900">
          {t.drawOrPasteArea}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onStartDrawBox}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border transition-colors ${
              drawMode === 'box'
                ? 'bg-sky-700 text-white border-sky-800'
                : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <BoxSelect className="w-3.5 h-3.5" />
            {t.rectangle}
          </button>
          <button
            type="button"
            onClick={onStartDrawPolygon}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border transition-colors ${
              drawMode === 'polygon'
                ? 'bg-sky-700 text-white border-sky-800'
                : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Pentagon className="w-3.5 h-3.5" />
            {t.polygon}
          </button>
          <button
            type="button"
            onClick={onClearShape}
            disabled={!activeShape && drawMode === 'none'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t.clear}
          </button>
        </div>

        <div className="space-y-1.5 pt-1">
          <label className="block text-[11px] font-medium text-slate-600">
            {t.pasteGeoJson}
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={geoJsonText}
              onChange={(e) => setGeoJsonText(e.target.value)}
              placeholder={t.pasteGeoJsonPlaceholder}
              className="flex-1 min-w-0 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            />
            <button
              type="button"
              onClick={handleAnalyzeGeoJson}
              className="px-2.5 py-1 text-xs font-semibold rounded border border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100 shrink-0"
            >
              {t.load}
            </button>
          </div>
          {geoJsonError && (
            <div className="text-[11px] text-red-700">{geoJsonError}</div>
          )}
        </div>
      </div>

      {/* 3. Results Section */}
      <div ref={resultsRef} className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        {isAnalyzing && (
          <div className="flex items-center gap-2 text-sky-800 bg-sky-50 border border-sky-200 rounded px-3 py-2">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{t.computingNdvi}</span>
          </div>
        )}

        {errorMsg && (
          <div className="text-red-900 bg-red-50 border border-red-200 rounded px-3 py-2">
            {errorMsg}
          </div>
        )}

        {!activeShape && !isAnalyzing && !result && (
          <div className="text-slate-500 leading-relaxed py-4">
            {t.ndviEmptyPrompt}
          </div>
        )}

        {activeShape && !isAnalyzing && !result && (
          <div className="space-y-2.5 py-4">
            <div className="text-slate-800 font-medium text-xs">
              {t.areaSelectedPrompt} ({activeShape.areaHa.toFixed(1)} ha). {t.clickToRunNdvi}
            </div>
            <button
              type="button"
              onClick={onRunAnalyze}
              className="w-full py-2.5 px-3 bg-emerald-700 text-white font-semibold rounded hover:bg-emerald-800 text-xs flex items-center justify-center gap-1.5 shadow-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t.runNdviAnalyze}
            </button>
          </div>
        )}

        {result && result.status === 'empty' && (
          <div className="text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
            {result.message || t.noCloudFreeData}
          </div>
        )}

        {result && result.status === 'ok' && (
          <>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="text-slate-900 font-semibold truncate">
                  {result.meta.regionLabel}
                </div>
                <button
                  type="button"
                  onClick={onRunAnalyze}
                  disabled={isAnalyzing}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  {t.rerunNdviAnalyze}
                </button>
              </div>
              <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                {t.areaLabel}: {result.meta.areaHa.toLocaleString()} ha ({result.meta.areaKm2.toFixed(2)} km²) · {t.scaleLabel}: {result.meta.scaleM} m
              </div>
              <div className="text-[12px] font-mono font-semibold text-slate-950 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 tabular-nums">
                {t.mean}: {result.stats.mean.toFixed(3)} | {t.min}: {result.stats.min.toFixed(3)} | {t.max}: {result.stats.max.toFixed(3)} | {t.std}: {result.stats.std.toFixed(3)}
              </div>
            </div>

            <div className="space-y-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => onDownloadGeoTiff('ndvi')}
                disabled={downloadingFormat !== null}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-xs disabled:opacity-50"
              >
                <span className="inline-flex items-center gap-1.5">
                  {downloadingFormat === 'ndvi' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {t.downloadNdviTiff}
                </span>
                <span className="font-mono text-[10px] text-slate-400">Float32 .tif</span>
              </button>

              <button
                type="button"
                onClick={() => onDownloadGeoTiff('s2')}
                disabled={downloadingFormat !== null}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-xs disabled:opacity-50"
              >
                <span className="inline-flex items-center gap-1.5">
                  {downloadingFormat === 's2' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {t.downloadS2Tiff}
                </span>
                <span className="font-mono text-[10px] text-slate-400">B2,B3,B4,B8,B11,B12</span>
              </button>

              {result.change && (
                <button
                  type="button"
                  onClick={() => onDownloadGeoTiff('diff')}
                  disabled={downloadingFormat !== null}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-xs disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {downloadingFormat === 'diff' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    {t.downloadDiffTiff}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    vs {result.change.baselineYear}
                  </span>
                </button>
              )}
            </div>

            {result.change && (
              <div className="p-2.5 rounded border border-slate-200 bg-slate-50 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {t.changeVs} {result.change.baselineYear}
                  </span>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showDeclineLayer}
                      onChange={(e) => onToggleDeclineLayer(e.target.checked)}
                      className="rounded border-slate-300 text-red-600 focus:ring-red-600"
                    />
                    {t.highlightDecline}
                  </label>
                </div>
                <div className="font-mono text-[11px] text-slate-800 tabular-nums">
                  {t.mean} dNDVI: {result.change.meanDiff >= 0 ? '+' : ''}
                  {result.change.meanDiff.toFixed(3)} · {t.decline} (&le;-0.15):{' '}
                  <strong className="text-red-700">
                    {result.change.declineHa.toFixed(1)} ha ({result.change.declinePct}%)
                  </strong>
                </div>
              </div>
            )}

            <div className="pt-1 border-t border-slate-200">
              <NdviClassBarChart classes={result.classes} lang={lang} />
            </div>

            <div className="pt-2 border-t border-slate-200">
              <NdviTimeSeriesChart points={result.timeSeries} lang={lang} />
            </div>
          </>
        )}
      </div>
    </aside>
  );
};

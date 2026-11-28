import React, { useState } from 'react';
import {
  ArrowRight,
  BoxSelect,
  Download,
  Loader2,
  Pentagon,
  Play,
  Trash2,
} from 'lucide-react';
import { computeGeodesicAreaHa, getBboxFromVertices } from '../lib/predictions';
import type { DrawnShape } from '../types/deforestation';
import {
  parseGeoJsonToDrawnShape,
  type NdviAnalyzeResult,
  type NdviQueryParams,
} from '../types/ndvi';
import { NdviClassBarChart, NdviTimeSeriesChart } from './NdviCharts';

interface NdviOptionBPanelProps {
  queryParams: NdviQueryParams;
  onChangeParams: (next: NdviQueryParams) => void;
  autoAnalyze: boolean;
  onToggleAutoAnalyze: (next: boolean) => void;
  drawMode: 'none' | 'box' | 'polygon';
  onStartDrawBox: () => void;
  onStartDrawPolygon: () => void;
  onClearShape: () => void;
  activeShape: DrawnShape | null;
  hasPendingShape: boolean;
  isAnalyzing: boolean;
  downloadingFormat: 'ndvi' | 's2' | 'diff' | null;
  result: NdviAnalyzeResult | null;
  errorMsg: string | null;
  onRunAnalyze: () => void;
  onApplyGeoJsonShape: (shape: DrawnShape) => void;
  onDownloadGeoTiff: (format: 'ndvi' | 's2' | 'diff') => void;
  onOpenAreaInfoPage: () => void;
  showDeclineLayer: boolean;
  onToggleDeclineLayer: (next: boolean) => void;
}

export const NdviOptionBPanel: React.FC<NdviOptionBPanelProps> = ({
  queryParams,
  onChangeParams,
  autoAnalyze,
  onToggleAutoAnalyze,
  drawMode,
  onStartDrawBox,
  onStartDrawPolygon,
  onClearShape,
  activeShape,
  hasPendingShape,
  isAnalyzing,
  downloadingFormat,
  result,
  errorMsg,
  onRunAnalyze,
  onApplyGeoJsonShape,
  onDownloadGeoTiff,
  onOpenAreaInfoPage,
  showDeclineLayer,
  onToggleDeclineLayer,
}) => {
  const [geoJsonText, setGeoJsonText] = useState<string>('');
  const [geoJsonError, setGeoJsonError] = useState<string | null>(null);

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
      setGeoJsonError(err instanceof Error ? err.message : 'Invalid GeoJSON.');
    }
  };

  return (
    <aside
      aria-label="Live NDVI Condition Controls and Results"
      className="w-full lg:w-[390px] xl:w-[410px] shrink-0 bg-white border border-slate-200 rounded-md flex flex-col overflow-hidden"
    >
      {/* 1. Date & Cloud Window */}
      <div className="p-3.5 border-b border-slate-200 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-900">
            1. Imagery Window &amp; Cloud Filter
          </span>
          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoAnalyze}
              onChange={(e) => onToggleAutoAnalyze(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
            Auto-calculate
          </label>
        </div>

        <div className="grid grid-cols-[1fr_1fr_64px] gap-1.5">
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Start Date</label>
            <input
              type="date"
              value={queryParams.startDate}
              onChange={(e) =>
                onChangeParams({ ...queryParams, startDate: e.target.value })
              }
              className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">End Date</label>
            <input
              type="date"
              value={queryParams.endDate}
              onChange={(e) =>
                onChangeParams({ ...queryParams, endDate: e.target.value })
              }
              className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Cloud %</label>
            <input
              type="number"
              min={5}
              max={95}
              value={queryParams.maxCloud}
              onChange={(e) =>
                onChangeParams({
                  ...queryParams,
                  maxCloud: Math.max(5, Math.min(95, Number(e.target.value) || 20)),
                })
              }
              className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            />
          </div>
        </div>

        {/* Optional Change Comparison */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={queryParams.baselineYear !== null}
              onChange={(e) =>
                onChangeParams({
                  ...queryParams,
                  baselineYear: e.target.checked ? 2020 : null,
                })
              }
              className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
            />
            Compare vs baseline year
          </label>
          {queryParams.baselineYear !== null && (
            <select
              value={queryParams.baselineYear}
              onChange={(e) =>
                onChangeParams({
                  ...queryParams,
                  baselineYear: Number(e.target.value),
                })
              }
              className="px-2 py-0.5 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            >
              {[2019, 2020, 2021, 2022, 2023, 2024].map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* 2. Draw or Paste GeoJSON */}
      <div className="p-3.5 border-b border-slate-200 space-y-2.5">
        <div className="text-xs font-bold text-slate-900">
          2. Select Tool &amp; Draw Area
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
            Rectangle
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
            Polygon
          </button>
          <button
            type="button"
            onClick={onClearShape}
            disabled={!activeShape && drawMode === 'none'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>

        <div className="space-y-1.5 pt-1">
          <label className="block text-[11px] font-semibold text-slate-700">
            3. Or paste GeoJSON (geojson.io)
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={geoJsonText}
              onChange={(e) => setGeoJsonText(e.target.value)}
              placeholder="Paste GeoJSON Polygon or FeatureCollection..."
              className="flex-1 min-w-0 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            />
            <button
              type="button"
              onClick={handleAnalyzeGeoJson}
              className="px-2.5 py-1 text-xs font-semibold rounded border border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100 shrink-0"
            >
              Load
            </button>
          </div>
          {geoJsonError && (
            <div className="text-[11px] text-red-700">{geoJsonError}</div>
          )}
        </div>

        {activeShape && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={onRunAnalyze}
              disabled={isAnalyzing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {isAnalyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {hasPendingShape ? 'Analyze Drawn Area' : 'Refresh Analysis'}
            </button>

            <button
              type="button"
              onClick={onOpenAreaInfoPage}
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-900 hover:underline"
            >
              Area Info Page
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 3. Results Section */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        {isAnalyzing && (
          <div className="flex items-center gap-2 text-sky-800 bg-sky-50 border border-sky-200 rounded px-3 py-2">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>Computing Sentinel-2 NDVI composite &amp; scene time series...</span>
          </div>
        )}

        {errorMsg && (
          <div className="text-red-900 bg-red-50 border border-red-200 rounded px-3 py-2">
            {errorMsg}
          </div>
        )}

        {!activeShape && !isAnalyzing && !result && (
          <div className="text-slate-500 leading-relaxed py-4">
            Draw a rectangle or polygon on the map (or paste GeoJSON) to inspect current Sentinel-2 NDVI, vegetation classes in hectares, time-series trends, and GeoTIFF exports.
          </div>
        )}

        {activeShape && hasPendingShape && !isAnalyzing && (
          <div className="text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-2">
            Area drafted ({activeShape.areaHa.toFixed(1)} ha). Auto-calculate is turned off — click{' '}
            <strong>Analyze Drawn Area</strong> above or open the{' '}
            <button
              type="button"
              onClick={onOpenAreaInfoPage}
              className="underline font-semibold text-sky-700"
            >
              Area Info Page
            </button>.
          </div>
        )}

        {result && result.status === 'empty' && (
          <div className="text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
            {result.message || 'No cloud-free Sentinel-2 data available for this window.'}
          </div>
        )}

        {result && result.status === 'ok' && (
          <>
            <div className="space-y-1">
              <div className="text-slate-900 font-semibold">
                {result.meta.regionLabel}
              </div>
              <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                Area: {result.meta.areaHa.toLocaleString()} ha ({result.meta.areaKm2.toFixed(2)} km²) · Scale: {result.meta.scaleM} m
              </div>
              <div className="text-[12px] font-mono font-semibold text-slate-950 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 tabular-nums">
                Mean: {result.stats.mean.toFixed(3)} | Min: {result.stats.min.toFixed(3)} | Max: {result.stats.max.toFixed(3)} | Std: {result.stats.std.toFixed(3)}
              </div>
            </div>

            {/* Working GeoTIFF Downloads */}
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
                  Download NDVI GeoTIFF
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
                  Download Sentinel-2 Bands (6-band)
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
                    Download NDVI Change (dNDVI)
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
                    Change vs {result.change.baselineYear}
                  </span>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showDeclineLayer}
                      onChange={(e) => onToggleDeclineLayer(e.target.checked)}
                      className="rounded border-slate-300 text-red-600 focus:ring-red-600"
                    />
                    Highlight decline
                  </label>
                </div>
                <div className="font-mono text-[11px] text-slate-800 tabular-nums">
                  Mean dNDVI: {result.change.meanDiff >= 0 ? '+' : ''}
                  {result.change.meanDiff.toFixed(3)} · Decline (&le;-0.15):{' '}
                  <strong className="text-red-700">
                    {result.change.declineHa.toFixed(1)} ha ({result.change.declinePct}%)
                  </strong>
                </div>
              </div>
            )}

            {/* Charts matching screenshot */}
            <div className="pt-1 border-t border-slate-200">
              <NdviClassBarChart classes={result.classes} />
            </div>

            <div className="pt-2 border-t border-slate-200">
              <NdviTimeSeriesChart points={result.timeSeries} />
            </div>
          </>
        )}
      </div>
    </aside>
  );
};

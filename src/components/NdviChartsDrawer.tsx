import React from 'react';
import { Download, Loader2, X } from 'lucide-react';
import type { DrawnShape } from '../types/deforestation';
import type { NdviAnalyzeResult, NdviQueryParams } from '../types/ndvi';
import { NdviClassBarChart, NdviTimeSeriesChart } from './NdviCharts';

interface NdviChartsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeShape: DrawnShape | null;
  queryParams: NdviQueryParams;
  onChangeParams: (next: NdviQueryParams) => void;
  isAnalyzing: boolean;
  result: NdviAnalyzeResult | null;
  errorMsg: string | null;
  downloadingFormat: 'ndvi' | 's2' | 'diff' | null;
  onDownloadGeoTiff: (format: 'ndvi' | 's2' | 'diff') => void;
}

export const NdviChartsDrawer: React.FC<NdviChartsDrawerProps> = ({
  isOpen,
  onClose,
  activeShape,
  queryParams,
  onChangeParams,
  isAnalyzing,
  result,
  errorMsg,
  downloadingFormat,
  onDownloadGeoTiff,
}) => {
  if (!isOpen || !activeShape) return null;

  return (
    <aside
      aria-label="NDVI Charts and Vegetation Analysis"
      className="w-full lg:w-[390px] xl:w-[410px] shrink-0 bg-white border border-slate-200 rounded-md flex flex-col overflow-hidden lg:max-h-[calc(68vh+92px)]"
    >
      <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70 shrink-0">
        <div className="min-w-0">
          <h2 className="text-xs font-bold text-slate-900 truncate">
            Current NDVI &amp; Vegetation Charts
          </h2>
          <p className="text-[11px] font-mono text-slate-500 tabular-nums truncate">
            {result?.status === 'ok'
              ? `${result.meta.regionLabel} · ${result.meta.areaHa.toLocaleString()} ha`
              : `${activeShape.areaHa.toFixed(1)} ha (${(activeShape.areaHa / 100).toFixed(2)} km²)`}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close NDVI charts panel"
          className="p-1.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="px-3.5 py-2.5 border-b border-slate-200 grid grid-cols-[1fr_1fr_58px] gap-1.5 shrink-0">
        <div>
          <label className="block text-[10px] text-slate-500 mb-0.5">Start Date</label>
          <input
            type="date"
            value={queryParams.startDate}
            onChange={(e) => onChangeParams({ ...queryParams, startDate: e.target.value })}
            className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white text-slate-900"
          />
        </div>
        <div>
          <label className="block text-[10px] text-slate-500 mb-0.5">End Date</label>
          <input
            type="date"
            value={queryParams.endDate}
            onChange={(e) => onChangeParams({ ...queryParams, endDate: e.target.value })}
            className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white text-slate-900"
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
            className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white text-slate-900"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        {isAnalyzing && (
          <div className="flex items-center gap-2 text-sky-800 bg-sky-50 border border-sky-200 rounded px-3 py-2.5">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>Computing Sentinel-2 NDVI composite &amp; scene time series...</span>
          </div>
        )}

        {errorMsg && (
          <div className="text-red-900 bg-red-50 border border-red-200 rounded px-3 py-2">
            {errorMsg}
          </div>
        )}

        {result && result.status === 'empty' && !isAnalyzing && (
          <div className="text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
            {result.message || 'No cloud-free Sentinel-2 data available for this window.'}
          </div>
        )}

        {result && result.status === 'ok' && (
          <>
            <div className="grid grid-cols-4 gap-1.5 font-mono tabular-nums text-center">
              <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <div className="text-[10px] font-sans text-slate-500">Mean</div>
                <div className="text-xs font-bold text-slate-900">{result.stats.mean.toFixed(3)}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <div className="text-[10px] font-sans text-slate-500">Min</div>
                <div className="text-xs font-bold text-slate-900">{result.stats.min.toFixed(3)}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <div className="text-[10px] font-sans text-slate-500">Max</div>
                <div className="text-xs font-bold text-slate-900">{result.stats.max.toFixed(3)}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <div className="text-[10px] font-sans text-slate-500">Std</div>
                <div className="text-xs font-bold text-slate-900">{result.stats.std.toFixed(3)}</div>
              </div>
            </div>

            <div className="pt-1 border-t border-slate-200">
              <NdviClassBarChart classes={result.classes} />
            </div>

            <div className="pt-2 border-t border-slate-200">
              <NdviTimeSeriesChart points={result.timeSeries} />
            </div>

            <div className="pt-2 border-t border-slate-200 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onDownloadGeoTiff('ndvi')}
                disabled={downloadingFormat !== null}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-[11px] disabled:opacity-50 whitespace-nowrap"
              >
                {downloadingFormat === 'ndvi' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                NDVI (.tif)
              </button>
              <button
                type="button"
                onClick={() => onDownloadGeoTiff('s2')}
                disabled={downloadingFormat !== null}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-[11px] disabled:opacity-50 whitespace-nowrap"
              >
                {downloadingFormat === 's2' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                S2 6-band (.tif)
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};

import React from 'react';
import { Download, Loader2, RefreshCw, X } from 'lucide-react';
import { translations, type Language } from '../lib/i18n';
import type { DrawnShape } from '../types/deforestation';
import type { NdviAnalyzeResult, NdviQueryParams } from '../types/ndvi';
import { NdviClassBarChart, NdviTimeSeriesChart } from './NdviCharts';

interface NdviChartsDrawerProps {
  lang?: Language;
  isOpen: boolean;
  onClose: () => void;
  activeShape: DrawnShape | null;
  queryParams: NdviQueryParams;
  onChangeParams: (next: NdviQueryParams) => void;
  isAnalyzing: boolean;
  result: NdviAnalyzeResult | null;
  errorMsg: string | null;
  downloadingFormat: 'ndvi' | 's2' | 'diff' | null;
  onRunAnalyze: () => void;
  onDownloadGeoTiff: (format: 'ndvi' | 's2' | 'diff') => void;
}

const BASELINE_YEARS = [2020, 2021, 2022, 2023, 2024];

export const NdviChartsDrawer: React.FC<NdviChartsDrawerProps> = ({
  lang = 'uz',
  isOpen,
  onClose,
  activeShape,
  queryParams,
  onChangeParams,
  isAnalyzing,
  result,
  errorMsg,
  downloadingFormat,
  onRunAnalyze,
  onDownloadGeoTiff,
}) => {
  if (!isOpen || !activeShape) return null;
  const t = translations[lang];

  return (
    <aside
      aria-label={t.ndviChartsDrawerTitle}
      className="w-full lg:w-[390px] xl:w-[410px] shrink-0 bg-white border border-slate-200 rounded-md flex flex-col overflow-hidden lg:max-h-[calc(68vh+92px)]"
    >
      <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70 shrink-0">
        <div className="min-w-0">
          <h2 className="text-xs font-bold text-slate-900 truncate">
            {t.ndviChartsDrawerTitle}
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

      {/* Date Window & Baseline Controls */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50/40 grid grid-cols-2 gap-2 text-xs shrink-0">
        <label className="space-y-0.5">
          <span className="block text-[10px] font-medium text-slate-600">{t.startDate}</span>
          <input
            type="date"
            value={queryParams.startDate}
            onChange={(e) => onChangeParams({ ...queryParams, startDate: e.target.value })}
            className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white text-slate-900"
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-[10px] font-medium text-slate-600">{t.endDate}</span>
          <input
            type="date"
            value={queryParams.endDate}
            onChange={(e) => onChangeParams({ ...queryParams, endDate: e.target.value })}
            className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white text-slate-900"
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-[10px] font-medium text-slate-600">
            {t.maxCloud} ({queryParams.maxCloud}%)
          </span>
          <input
            type="range"
            min={5}
            max={80}
            step={5}
            value={queryParams.maxCloud}
            onChange={(e) => onChangeParams({ ...queryParams, maxCloud: Number(e.target.value) })}
            className="w-full accent-emerald-700 cursor-pointer mt-1"
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-[10px] font-medium text-slate-600">{t.baselineYear}</span>
          <select
            value={queryParams.baselineYear ?? ''}
            onChange={(e) =>
              onChangeParams({
                ...queryParams,
                baselineYear: e.target.value ? Number(e.target.value) : null,
              })
            }
            className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white text-slate-900"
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

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        {isAnalyzing && (
          <div className="flex items-center gap-2 text-sky-800 bg-sky-50 border border-sky-200 rounded px-3 py-2.5">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{t.computingNdvi}</span>
          </div>
        )}

        {errorMsg && (
          <div className="text-red-900 bg-red-50 border border-red-200 rounded px-3 py-2">
            {errorMsg}
          </div>
        )}

        {!isAnalyzing && !result && !errorMsg && (
          <div className="space-y-2.5 py-2">
            <p className="text-slate-600 leading-relaxed">
              {t.areaSelectedPrompt} ({activeShape.areaHa.toFixed(1)} ha). {t.clickToRunNdvi}
            </p>
            <button
              type="button"
              onClick={onRunAnalyze}
              className="w-full py-2 px-3 bg-emerald-700 text-white font-semibold rounded hover:bg-emerald-800 text-xs flex items-center justify-center gap-1.5 shadow-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t.runNdviAnalyze}
            </button>
          </div>
        )}

        {result && result.status === 'empty' && !isAnalyzing && (
          <div className="text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
            {result.message || t.noCloudFreeData}
          </div>
        )}

        {result && result.status === 'ok' && (
          <>
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={onRunAnalyze}
                disabled={isAnalyzing}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" />
                {t.rerunNdviAnalyze}
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5 font-mono tabular-nums text-center">
              <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <div className="text-[10px] font-sans text-slate-500">{t.mean}</div>
                <div className="text-xs font-bold text-slate-900">{result.stats.mean.toFixed(3)}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <div className="text-[10px] font-sans text-slate-500">{t.min}</div>
                <div className="text-xs font-bold text-slate-900">{result.stats.min.toFixed(3)}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <div className="text-[10px] font-sans text-slate-500">{t.max}</div>
                <div className="text-xs font-bold text-slate-900">{result.stats.max.toFixed(3)}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                <div className="text-[10px] font-sans text-slate-500">{t.std}</div>
                <div className="text-xs font-bold text-slate-900">{result.stats.std.toFixed(3)}</div>
              </div>
            </div>

            {result.change && (
              <div className="p-2.5 rounded border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 tabular-nums space-y-0.5">
                <div className="font-sans font-semibold text-slate-900">
                  {t.changeVs} {result.change.baselineYear}
                </div>
                <div>
                  {t.mean} dNDVI: {result.change.meanDiff >= 0 ? '+' : ''}
                  {result.change.meanDiff.toFixed(3)} · {t.decline}:{' '}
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
                {t.ndviShortTiff}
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
                {t.s2ShortTiff}
              </button>
              {result.change && (
                <button
                  type="button"
                  onClick={() => onDownloadGeoTiff('diff')}
                  disabled={downloadingFormat !== null}
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-[11px] disabled:opacity-50 whitespace-nowrap"
                >
                  {downloadingFormat === 'diff' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {t.diffShortTiff}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};

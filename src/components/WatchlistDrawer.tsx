import React from 'react';
import {
  Bookmark,
  CheckCircle2,
  Crosshair,
  Download,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { translations, type Language } from '../lib/i18n';
import { getTierLabel, TIER_COLORS } from '../lib/risk2030Data';
import type { WatchlistItem, WatchlistStatus } from '../lib/watchlist';

interface WatchlistDrawerProps {
  lang: Language;
  isOpen: boolean;
  items: WatchlistItem[];
  onClose: () => void;
  onSelectItem: (item: WatchlistItem) => void;
  onRecheckItem: (item: WatchlistItem) => void;
  onChangeStatus: (id: string, status: WatchlistStatus) => void;
  onRemoveItem: (id: string) => void;
  onExportGeoJson: () => void;
}

export const WatchlistDrawer: React.FC<WatchlistDrawerProps> = ({
  lang,
  isOpen,
  items,
  onClose,
  onSelectItem,
  onRecheckItem,
  onChangeStatus,
  onRemoveItem,
  onExportGeoJson,
}) => {
  if (!isOpen) return null;
  const t = translations[lang];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.watchlistTitle}
      className="fixed inset-0 z-[1000] flex justify-end bg-slate-900/40"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Bookmark className="w-4 h-4 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">{t.watchlistTitle}</h2>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                {items.length} {t.watchlistSavedUnit}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {items.length > 0 && (
              <button
                type="button"
                onClick={onExportGeoJson}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                GeoJSON
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t.closeInspection}
              className="w-8 h-8 inline-flex items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
          {items.length === 0 ? (
            <div className="p-4 rounded border border-slate-200 bg-slate-50 text-slate-600 leading-relaxed space-y-1.5">
              <div className="font-semibold text-slate-900">{t.watchlistEmptyTitle}</div>
              <p>{t.watchlistEmpty}</p>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="p-3.5 rounded border border-slate-200 bg-white space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectItem(item)}
                      className="text-left font-bold text-slate-900 hover:text-emerald-800 truncate block w-full"
                    >
                      {item.name}
                    </button>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                      <span className="truncate max-w-[200px]">{item.regionLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {item.shape.areaHa.toFixed(1)} {t.haUnit}
                      </span>
                    </div>
                  </div>

                  {item.overallTier && (
                    <span
                      className="text-xs font-bold shrink-0 whitespace-nowrap"
                      style={{ color: TIER_COLORS[item.overallTier] }}
                    >
                      {getTierLabel(item.overallTier, lang)} {t.riskWordSuffix}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 py-2 border-y border-slate-100 font-mono tabular-nums text-[11px]">
                  <div>
                    <div className="font-sans text-[10px] text-slate-500">NDVI</div>
                    <div className="font-semibold text-slate-900">
                      {item.meanNdvi !== undefined ? item.meanNdvi.toFixed(2) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-slate-500">{t.meanNdmiLabel}</div>
                    <div className="font-semibold text-sky-800">
                      {item.meanNdmi !== undefined ? item.meanNdmi.toFixed(2) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10px] text-slate-500">{t.meanMlScoreLabel}</div>
                    <div className="font-semibold text-slate-900">
                      {item.meanRisk !== undefined ? item.meanRisk.toFixed(3) : '—'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    aria-label={t.watchlistStatusLabel}
                    value={item.status}
                    onChange={(e) => onChangeStatus(item.id, e.target.value as WatchlistStatus)}
                    className="px-2 py-1 text-[11px] font-medium rounded border border-slate-300 bg-slate-50 text-slate-800"
                  >
                    <option value="monitoring">{t.statusMonitoring}</option>
                    <option value="field_check">{t.statusFieldCheck}</option>
                    <option value="verified_clear">{t.statusVerifiedClear}</option>
                  </select>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectItem(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Crosshair className="w-3 h-3" />
                      {t.focusArea}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRecheckItem(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap"
                    >
                      <RefreshCw className="w-3 h-3" />
                      {t.recheckArea}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      aria-label={t.removeWatchlistItem}
                      title={t.removeWatchlistItem}
                      className="p-1.5 rounded border border-slate-200 text-slate-500 hover:text-red-700 hover:border-red-200 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="text-[10px] text-slate-400 font-mono tabular-nums flex items-center justify-between">
                  <span>
                    {t.lastCheckedLabel}: {item.lastCheckedAt.slice(0, 10)}
                  </span>
                  {item.hotspotCount !== undefined && item.hotspotCount > 0 && (
                    <span className="text-slate-600">
                      {item.hotspotCount} {t.hotspotsUnit}
                    </span>
                  )}
                  {item.status === 'verified_clear' && (
                    <span className="inline-flex items-center gap-1 font-sans text-emerald-700 font-medium">
                      <CheckCircle2 className="w-3 h-3" />
                      {t.statusVerifiedClear}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Download,
  Droplets,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  Route,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { OptionalV3BandKey } from '../lib/cogConfig';
import type { CogFallbackReason } from '../lib/cogCovariates';
import {
  buildFieldBriefMarkdown,
  buildFieldBriefText,
  type FieldBriefParams,
} from '../lib/fieldBrief';
import type { FieldRouteResult, LocalizedHotspot } from '../lib/hotspotClusters';
import {
  getAridHealthClassLabel,
  getCauseHintLabel,
  getOptionalLayerLabel,
  translations,
  type Language,
} from '../lib/i18n';
import {
  determineVegetationMode,
  MIN_ARID_PIXEL_NDVI,
  type VegetationMode,
} from '../lib/mlModel2030';
import { triggerDownload } from '../lib/predictions';
import { getTierLabel, TIER_COLORS } from '../lib/risk2030Data';
import type { DrawnShape } from '../types/deforestation';
import type { DroughtDiagnosis, NdviAnalyzeResult, NdviQueryParams } from '../types/ndvi';
import type { RiskTier } from '../types/risk2030';
import { NdviClassBarChart, NdviTimeSeriesChart } from './NdviCharts';

export interface UnifiedRiskSummary {
  overallTier: RiskTier;
  highElevPct: number;
  topRiskPct: number;
  regionLabels: string[];
  multiRegion: boolean;
  hasRegionOverlap: boolean;
  source: 'atlas' | 'client-ml';
  isRelativeFallback?: boolean;
  fallbackReason?: CogFallbackReason | null;
  meanRisk?: number;
  maxRisk?: number;
  scoredPixels?: number;
  tierCounts?: Record<RiskTier, number>;
  vegetationMode?: VegetationMode;
  priorLossPixels?: number;
  recoveredLossPixels?: number;
  consecutiveDeficitYears?: number;
  springEphemeralWarning?: boolean;
  modelVersion?: string;
  v3LayersLoaded?: number;
  v3LayersTotal?: number;
  missingV3Layers?: OptionalV3BandKey[];
}

interface UnifiedAnalysisPanelProps {
  lang: Language;
  activeShape: DrawnShape | null;
  selectedRegionLabel: string | null;
  isNdviAnalyzing: boolean;
  isScoringCovariates?: boolean;
  ndviResult: NdviAnalyzeResult | null;
  ndviErrorMsg: string | null;
  ndviParams: NdviQueryParams;
  onChangeNdviParams: (next: NdviQueryParams) => void;
  onRetryNdvi: () => void;
  downloadingFormat: 'ndvi' | 's2' | 'diff' | null;
  onDownloadGeoTiff: (format: 'ndvi' | 's2' | 'diff') => void;
  riskSummary: UnifiedRiskSummary | null;
  hotspots?: LocalizedHotspot[];
  fieldRoute?: FieldRouteResult | null;
  showFieldRoute?: boolean;
  selectedHotspotId?: string | null;
  onToggleFieldRoute?: (next: boolean) => void;
  onFocusHotspot?: (hotspot: LocalizedHotspot) => void;
  onExportRoute?: (format: 'gpx' | 'kml' | 'geojson') => void;
  isSavedInWatchlist?: boolean;
  onSaveToWatchlist?: () => void;
  onOpenRegionalReport: () => void;
  onOpenMethodology?: () => void;
  onClear: () => void;
  onMobileSheetExpandChange?: (expanded: boolean) => void;
}

const BASELINE_YEARS = [2020, 2021, 2022, 2023, 2024];

export const UnifiedAnalysisPanel: React.FC<UnifiedAnalysisPanelProps> = ({
  lang,
  activeShape,
  selectedRegionLabel,
  isNdviAnalyzing,
  isScoringCovariates = false,
  ndviResult,
  ndviErrorMsg,
  ndviParams,
  onChangeNdviParams,
  onRetryNdvi,
  downloadingFormat,
  onDownloadGeoTiff,
  riskSummary,
  hotspots = [],
  fieldRoute = null,
  showFieldRoute = false,
  selectedHotspotId = null,
  onToggleFieldRoute,
  onFocusHotspot,
  onExportRoute,
  isSavedInWatchlist = false,
  onSaveToWatchlist,
  onOpenRegionalReport,
  onOpenMethodology,
  onClear,
  onMobileSheetExpandChange,
}) => {
  const t = translations[lang];
  const [showNdviDetails, setShowNdviDetails] = useState(false);
  const [isMobileExpanded, setIsMobileExpanded] = useState(false);
  const touchStartYRef = useRef<number | null>(null);

  const setExpanded = (next: boolean) => {
    setIsMobileExpanded(next);
    onMobileSheetExpandChange?.(next);
  };

  useEffect(() => {
    setIsMobileExpanded(false);
    onMobileSheetExpandChange?.(false);
    return () => {
      onMobileSheetExpandChange?.(false);
    };
  }, [activeShape?.id, selectedRegionLabel, onMobileSheetExpandChange]);

  if (!activeShape && !selectedRegionLabel) {
    return null;
  }

  const ndviOk = ndviResult?.status === 'ok';
  const meanNdvi = ndviOk ? ndviResult.stats.mean : null;
  const meanMsavi2 = ndviOk ? ndviResult.msavi2Stats?.mean : undefined;
  const vegMode = meanNdvi !== null ? determineVegetationMode(meanNdvi, meanMsavi2) : null;
  const isVegetated = vegMode !== null && vegMode !== 'bare';
  const isAridMode = vegMode === 'arid_saxaul';
  const isLowVegetation =
    !isNdviAnalyzing &&
    ((ndviResult?.status === 'ok' &&
      determineVegetationMode(ndviResult.stats.mean, ndviResult.msavi2Stats?.mean) === 'bare') ||
      ndviResult?.status === 'empty');

  const renderTakeaway = (summary: UnifiedRiskSummary) => {
    if (Math.round(summary.topRiskPct) >= 1) {
      return lang === 'uz'
        ? `Ushbu hududning ${Math.round(summary.topRiskPct)}% ${t.topRiskTakeawayPrefix}`
        : `${Math.round(summary.topRiskPct)}% ${t.topRiskTakeawayPrefix}`;
    }
    if (Math.round(summary.highElevPct) >= 1) {
      return lang === 'uz'
        ? `Ushbu hududning ${Math.round(summary.highElevPct)}% ${t.elevatedTakeawayPrefix}`
        : `${Math.round(summary.highElevPct)}% ${t.elevatedTakeawayPrefix}`;
    }
    return t.lowRiskTakeaway;
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      touchStartYRef.current = e.touches[0].clientY;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartYRef.current === null || e.changedTouches.length === 0) return;
    const dy = e.changedTouches[0].clientY - touchStartYRef.current;
    touchStartYRef.current = null;
    if (dy < -32) {
      setExpanded(true);
    } else if (dy > 32) {
      setExpanded(false);
    }
  };

  return (
    <>
      {isMobileExpanded && (
        <div
          aria-hidden="true"
          onClick={() => setExpanded(false)}
          className="no-print md:hidden fixed inset-0 z-[490] bg-slate-900/35 backdrop-blur-[1px]"
        />
      )}
      <aside
        aria-label={t.drawnAnalysisTitle}
        className={`no-print fixed inset-x-0 bottom-0 z-[500] h-[80dvh] rounded-t-3xl border-t border-slate-200 bg-white shadow-[0_-10px_32px_rgba(15,23,42,0.16)] flex flex-col overflow-hidden transition-transform duration-200 ease-out md:static md:inset-auto md:z-auto md:h-auto md:w-[360px] lg:w-[390px] xl:w-[410px] shrink-0 md:rounded-md md:border md:shadow-none md:translate-y-0 md:max-h-[calc(72vh+56px)] ${
          isMobileExpanded ? 'translate-y-0' : 'translate-y-[calc(100%-124px)]'
        }`}
      >
        {/* Mobile Drag Handle + Peek Header (Desktop keeps clean static header) */}
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="border-b border-slate-200 bg-slate-50/80 md:bg-slate-50/70 shrink-0 select-none"
        >
          <div className="md:hidden pt-2 pb-1 flex justify-center">
            <span className="w-10 h-1 rounded-full bg-slate-300" />
          </div>

          <div className="px-4 pb-2 pt-0.5 md:py-3 flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => setExpanded(!isMobileExpanded)}
              className="md:pointer-events-none min-w-0 flex-1 text-left"
            >
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm font-bold text-slate-900 truncate">
                  {activeShape ? t.drawnAnalysisTitle : selectedRegionLabel}
                </h2>
                {activeShape && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[10px] font-semibold text-emerald-800 whitespace-nowrap shrink-0">
                    {isNdviAnalyzing ? (
                      <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                    ) : (
                      <Activity className="w-2.5 h-2.5 shrink-0" />
                    )}
                    {t.liveAnalysisBadge}
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-2">
                {activeShape && (
                  <span className="font-mono tabular-nums">
                    {activeShape.areaHa.toFixed(1)} {t.haUnit} ({(activeShape.areaHa / 100).toFixed(2)} km²)
                  </span>
                )}
                {activeShape && riskSummary && riskSummary.regionLabels.length > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="font-medium text-emerald-800 truncate">
                      {riskSummary.regionLabels.join(', ')}
                    </span>
                  </>
                )}
              </div>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {activeShape && onSaveToWatchlist && (
                <button
                  type="button"
                  onClick={onSaveToWatchlist}
                  aria-label={isSavedInWatchlist ? t.savedToWatchlist : t.saveToWatchlist}
                  title={isSavedInWatchlist ? t.savedToWatchlist : t.saveToWatchlist}
                  className={`h-8 md:h-auto md:px-2 md:py-1.5 px-2 inline-flex items-center justify-center gap-1 rounded-full md:rounded border text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    isSavedInWatchlist
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {isSavedInWatchlist ? (
                    <BookmarkCheck className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <Bookmark className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {isSavedInWatchlist ? t.savedToWatchlist : t.saveToWatchlist}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setExpanded(!isMobileExpanded)}
                aria-label={isMobileExpanded ? t.collapseSheet : t.tapForDetails}
                className="md:hidden w-9 h-9 inline-flex items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              >
                {isMobileExpanded ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronUp className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={onClear}
                aria-label={activeShape ? t.clearShape : t.clear}
                title={activeShape ? t.clearShape : t.clear}
                className="w-9 h-9 md:w-auto md:h-auto md:p-1.5 inline-flex items-center justify-center rounded-full md:rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Mobile Peek KPI Strip (always visible when sheet is collapsed) */}
          <button
            type="button"
            onClick={() => setExpanded(!isMobileExpanded)}
            className="md:hidden w-full px-4 pb-3 pt-1 flex items-center justify-between gap-3 text-left"
          >
            {activeShape ? (
              <div className="flex items-center gap-3 min-w-0 flex-1 text-xs">
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-500 block">{t.meanNdvi}</span>
                  {isNdviAnalyzing ? (
                    <span className="inline-flex items-center gap-1 font-medium text-sky-800">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      ...
                    </span>
                  ) : meanNdvi !== null ? (
                    <span className="font-mono font-bold tabular-nums text-slate-900">
                      {meanNdvi.toFixed(2)}
                    </span>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </div>

                <span className="h-6 w-px bg-slate-200 shrink-0" />

                <div className="min-w-0 flex-1">
                  <span className="text-[10px] text-slate-500 block">{t.overallRiskLevel}</span>
                  {isNdviAnalyzing || isScoringCovariates ? (
                    <span className="text-slate-500 font-medium">...</span>
                  ) : isLowVegetation ? (
                    <span className="text-amber-700 font-semibold truncate block">
                      NDVI &lt; {MIN_ARID_PIXEL_NDVI.toFixed(2)}
                    </span>
                  ) : riskSummary ? (
                    <span className="inline-flex items-baseline gap-1.5 truncate">
                      <span
                        className="font-bold"
                        style={{ color: TIER_COLORS[riskSummary.overallTier] }}
                      >
                        {getTierLabel(riskSummary.overallTier, lang)} {t.riskWordSuffix}
                      </span>
                      {riskSummary.meanRisk !== undefined && (
                        <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                          {riskSummary.meanRisk.toFixed(3)}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </div>
              </div>
            ) : riskSummary ? (
              <div className="flex items-center gap-3 min-w-0 flex-1 text-xs">
                <div>
                  <span className="text-[10px] text-slate-500 block">{t.overallRiskLevel}</span>
                  <span
                    className="font-bold"
                    style={{ color: TIER_COLORS[riskSummary.overallTier] }}
                  >
                    {getTierLabel(riskSummary.overallTier, lang)} {t.riskWordSuffix}
                  </span>
                </div>
                <span className="h-6 w-px bg-slate-200 shrink-0" />
                <div>
                  <span className="text-[10px] text-slate-500 block">{t.highElevatedArea}</span>
                  <span className="font-mono font-bold tabular-nums text-slate-900">
                    {riskSummary.highElevPct.toFixed(0)}%
                  </span>
                </div>
              </div>
            ) : null}

            <span className="text-[11px] font-semibold text-sky-700 shrink-0">
              {isMobileExpanded ? t.collapseSheet : t.tapForDetails}
            </span>
          </button>
        </div>

        {/* Sequential Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 pb-8 md:pb-4 space-y-4 text-xs">
        {activeShape ? (
          <>
            {/* STEP 1: Current Vegetation Check (Sentinel-2 NDVI) */}
            <section className="space-y-2.5 pb-4 border-b border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  {t.step1Title}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowNdviDetails((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:text-sky-900 whitespace-nowrap"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  {showNdviDetails ? t.hideNdviWindow : t.adjustNdviWindow}
                  {showNdviDetails ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              </div>

              {isNdviAnalyzing ? (
                <div className="flex items-center gap-2 text-sky-900 bg-sky-50 border border-sky-200 rounded px-3 py-2.5">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{t.checkingNdviStatus}</span>
                </div>
              ) : ndviErrorMsg ? (
                <div className="space-y-2">
                  <div className="text-red-900 bg-red-50 border border-red-200 rounded px-3 py-2">
                    {ndviErrorMsg}
                  </div>
                  <button
                    type="button"
                    onClick={onRetryNdvi}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {t.retryNdviCheck}
                  </button>
                </div>
              ) : ndviResult?.status === 'empty' ? (
                <div className="space-y-2">
                  <div className="text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                    {ndviResult.message || t.noCloudFreeData}
                  </div>
                </div>
              ) : ndviOk && meanNdvi !== null ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
                      <div className="font-sans text-[11px] text-slate-500">{t.meanNdvi}</div>
                      <div
                        className={`text-base font-bold mt-0.5 ${
                          isVegetated ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {meanNdvi.toFixed(2)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
                      <div className="font-sans text-[11px] text-slate-500">
                        {ndviResult.ndmiStats ? t.meanNdmiLabel : `${t.min} – ${t.max}`}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 mt-1">
                        {ndviResult.ndmiStats
                          ? ndviResult.ndmiStats.mean.toFixed(2)
                          : `${ndviResult.stats.min.toFixed(2)}–${ndviResult.stats.max.toFixed(2)}`}
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
                      <div className="font-sans text-[11px] text-slate-500">{t.scenesUnit}</div>
                      <div className="text-sm font-semibold text-slate-900 mt-1">
                        {ndviResult.timeSeries.length}
                      </div>
                    </div>
                  </div>

                  {ndviResult.meta.cloudRelaxed && (
                    <div className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50/90 px-3 py-1.5 text-[11px] text-amber-950">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        {t.cloudRelaxedNote} ({ndviResult.meta.maxCloud}% →{' '}
                        {ndviResult.meta.effectiveMaxCloud ?? ndviResult.meta.maxCloud}%)
                      </span>
                    </div>
                  )}

                  <div
                    className={`flex items-start gap-2 rounded px-3 py-2 border ${
                      isAridMode
                        ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                        : isVegetated
                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                          : 'bg-amber-50 border-amber-200 text-amber-950'
                    }`}
                  >
                    {isVegetated ? (
                      <CheckCircle2
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isAridMode ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    )}
                    <span className="font-medium">
                      {isAridMode
                        ? t.eligibleAridSaxaul
                        : isVegetated
                          ? t.eligibleVegetated
                          : t.lowVegBlockedMsg}
                    </span>
                  </div>

                  {ndviResult.msavi2Stats && (
                    <div className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-mono tabular-nums">
                      <span className="font-sans text-slate-600">{t.msavi2Label}</span>
                      <span className="font-semibold text-slate-900">
                        {ndviResult.msavi2Stats.mean.toFixed(3)} ({t.medShort} {ndviResult.msavi2Stats.median.toFixed(3)})
                      </span>
                    </div>
                  )}

                  {ndviResult.droughtAnalysis && (() => {
                    const da = ndviResult.droughtAnalysis;
                    const diagLabelMap: Record<DroughtDiagnosis, string> = {
                      healthy_canopy: t.diagnosisHealthy,
                      moisture_stress: t.diagnosisMoistureStress,
                      drought_warning: t.diagnosisDroughtWarning,
                      canopy_loss_alert: t.diagnosisCanopyLoss,
                    };
                    const diagTone =
                      da.diagnosis === 'canopy_loss_alert'
                        ? 'bg-red-50 border-red-200 text-red-950'
                        : da.diagnosis === 'drought_warning'
                          ? 'bg-amber-50 border-amber-200 text-amber-950'
                          : da.diagnosis === 'moisture_stress'
                            ? 'bg-sky-50 border-sky-200 text-sky-950'
                            : 'bg-slate-50 border-slate-200 text-slate-800';
                    return (
                      <div className={`rounded border px-3 py-2 space-y-1.5 ${diagTone}`}>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold inline-flex items-center gap-1.5">
                            <Droplets className="w-3.5 h-3.5 shrink-0" />
                            {diagLabelMap[da.diagnosis]}
                          </span>
                          <span className="font-mono tabular-nums text-[10px]">
                            {t.stressedCanopyShare}: {da.moistureStressSharePct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums text-[10px] opacity-90">
                          <span>
                            {t.ndviSlopeLabel}: {da.ndviSlopePer30d >= 0 ? '+' : ''}
                            {da.ndviSlopePer30d.toFixed(3)}
                          </span>
                          <span>
                            {t.ndmiSlopeLabel}: {da.ndmiSlopePer30d >= 0 ? '+' : ''}
                            {da.ndmiSlopePer30d.toFixed(3)}
                          </span>
                          {da.structuralLossHa !== undefined && (
                            <span className="text-red-800 font-semibold">
                              {t.structuralLossLabel}: {da.structuralLossHa.toFixed(1)} {t.haUnit}
                            </span>
                          )}
                          {da.droughtStressHa !== undefined && (
                            <span className="text-amber-800 font-semibold">
                              {t.droughtStressLabel}: {da.droughtStressHa.toFixed(1)} {t.haUnit}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {(ndviResult.droughtAnalysis?.springEphemeralRisk ||
                    ndviResult.seasonalBaseline?.springEphemeralWindow ||
                    riskSummary?.springEphemeralWarning) && (
                    <div
                      role="note"
                      className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11px] text-amber-950 leading-relaxed"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <div className="font-semibold">{t.springEphemeralWarningTitle}</div>
                        <p className="text-amber-900/90">{t.springEphemeralWarningBody}</p>
                      </div>
                    </div>
                  )}

                  {ndviResult.seasonalBaseline && (() => {
                    const sb = ndviResult.seasonalBaseline;
                    const anom = sb.ndviAnomalyVsNorm;
                    const lagYears =
                      ndviResult.droughtAnalysis?.consecutiveDeficitYears ??
                      sb.consecutiveDeficitYears ??
                      0;
                    return (
                      <div className="rounded border border-slate-200 bg-slate-50/80 px-3 py-2 space-y-1 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800">
                            {t.seasonalNormLabel}
                          </span>
                          <span className="font-mono tabular-nums text-[10px] text-slate-500">
                            {sb.yearsUsed.length > 0 ? `${sb.yearsUsed[0]}–${sb.yearsUsed[sb.yearsUsed.length - 1]}` : '2021–2025'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 font-mono tabular-nums text-[10px] text-slate-700">
                          <span>
                            {t.median}: <strong>{sb.ndvi.median.toFixed(2)}</strong> ({sb.ndvi.p25.toFixed(2)}–{sb.ndvi.p75.toFixed(2)})
                          </span>
                          {anom !== undefined && (
                            <span
                              className={`font-semibold ${
                                anom <= -0.05
                                  ? 'text-red-700'
                                  : anom >= 0.05
                                    ? 'text-emerald-700'
                                    : 'text-slate-700'
                              }`}
                            >
                              {t.seasonalAnomalyLabel}: {anom >= 0 ? '+' : ''}
                              {anom.toFixed(2)}
                            </span>
                          )}
                          {sb.ndviTrendPerYear !== undefined && (
                            <span>
                              {t.ndviTrend5yrLabel}: {sb.ndviTrendPerYear >= 0 ? '+' : ''}
                              {sb.ndviTrendPerYear.toFixed(3)}{t.perYrSuffix}
                            </span>
                          )}
                          {lagYears >= 2 && (
                            <span className="text-amber-800 font-semibold">
                              {t.droughtLagLabel}: {lagYears}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ) : null}

              {/* Expandable NDVI Settings, Charts & GeoTIFF Exports */}
              {showNdviDetails && (
                <div className="pt-2 space-y-3 border-t border-slate-100">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="block text-[10px] font-medium text-slate-600">
                        {t.startDate}
                      </span>
                      <input
                        type="date"
                        value={ndviParams.startDate}
                        onChange={(e) =>
                          onChangeNdviParams({ ...ndviParams, startDate: e.target.value })
                        }
                        className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="block text-[10px] font-medium text-slate-600">
                        {t.endDate}
                      </span>
                      <input
                        type="date"
                        value={ndviParams.endDate}
                        onChange={(e) =>
                          onChangeNdviParams({ ...ndviParams, endDate: e.target.value })
                        }
                        className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white text-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="block text-[10px] font-medium text-slate-600">
                        {t.maxCloud} ({ndviParams.maxCloud}%)
                      </span>
                      <input
                        type="range"
                        min={5}
                        max={80}
                        step={5}
                        value={ndviParams.maxCloud}
                        onChange={(e) =>
                          onChangeNdviParams({ ...ndviParams, maxCloud: Number(e.target.value) })
                        }
                        className="w-full accent-emerald-700 cursor-pointer mt-1"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="block text-[10px] font-medium text-slate-600">
                        {t.baselineYear}
                      </span>
                      <select
                        value={ndviParams.baselineYear ?? ''}
                        onChange={(e) =>
                          onChangeNdviParams({
                            ...ndviParams,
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

                  {ndviOk && (
                    <>
                      <NdviClassBarChart classes={ndviResult.classes} lang={lang} />
                      {ndviResult.aridHealthClasses && ndviResult.aridHealthClasses.length > 0 && (
                        <div className="rounded border border-amber-200/80 bg-amber-50/40 p-2.5 space-y-1.5">
                          <div className="text-[11px] font-semibold text-amber-950">
                            {t.aridHealthBreakdownTitle}
                          </div>
                          <div className="space-y-1">
                            {ndviResult.aridHealthClasses.map((cls) => (
                              <div
                                key={cls.id}
                                className="flex items-center justify-between gap-2 text-[10px]"
                              >
                                <span className="flex items-center gap-1.5 text-slate-700 truncate">
                                  <span
                                    className="w-2 h-2 rounded-xs shrink-0"
                                    style={{ backgroundColor: cls.color }}
                                  />
                                  <span className="truncate">{getAridHealthClassLabel(cls.id, lang)}</span>
                                  <span className="font-mono text-slate-400 shrink-0">({cls.range})</span>
                                </span>
                                <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                                  {cls.pct.toFixed(1)}% · {cls.areaHa.toFixed(1)} {t.haUnit}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      <NdviTimeSeriesChart
                        points={ndviResult.timeSeries}
                        seasonalBaseline={ndviResult.seasonalBaseline}
                        lang={lang}
                      />
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => onDownloadGeoTiff('ndvi')}
                          disabled={downloadingFormat !== null}
                          className="flex-1 min-w-[96px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-[11px] disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {t.ndviShortTiff}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadGeoTiff('s2')}
                          disabled={downloadingFormat !== null}
                          className="flex-1 min-w-[96px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-[11px] disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {t.s2ShortTiff}
                        </button>
                        {Boolean(ndviResult.change || ndviResult.raster.diff) && (
                          <button
                            type="button"
                            onClick={() => onDownloadGeoTiff('diff')}
                            disabled={downloadingFormat !== null}
                            className="flex-1 min-w-[96px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-sky-700 font-semibold text-[11px] disabled:opacity-50"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {t.diffShortTiff}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </section>

            {/* STEP 2: Gated 2025->2030 Loss Risk Forecast */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                {t.step2Title}
              </h3>

              {isNdviAnalyzing ? (
                <div className="p-3 rounded bg-slate-50 border border-slate-200 text-slate-500">
                  {t.waitingForNdvi}
                </div>
              ) : isScoringCovariates ? (
                <div className="p-3 rounded bg-sky-50 border border-sky-200 text-sky-900 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{t.scoringCovariatesStatus}</span>
                </div>
              ) : isLowVegetation ? (
                <div className="p-3 rounded bg-slate-50 border border-slate-200 flex items-start gap-2 text-slate-700">
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{t.lowVegBlockedMsg}</span>
                </div>
              ) : !isVegetated ? (
                <div className="p-3 rounded bg-slate-50 border border-slate-200 text-slate-600">
                  {t.ndviErrorGateMsg}
                </div>
              ) : !riskSummary ? (
                <div className="p-3 rounded bg-slate-50 border border-slate-200 flex items-start gap-2 text-slate-700">
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{t.lowVegBlockedMsg}</span>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span className="font-medium">
                      {riskSummary.source === 'atlas'
                        ? t.atlasSourceBadge
                        : riskSummary.isRelativeFallback
                          ? t.clientMlSourceBadge
                          : t.clientMlFullSourceBadge}
                    </span>
                    {onOpenMethodology && (
                      <button
                        type="button"
                        onClick={onOpenMethodology}
                        className="text-[11px] font-medium text-sky-700 hover:text-sky-900 underline underline-offset-2 whitespace-nowrap"
                      >
                        {t.methodologyLinkBtn}
                      </button>
                    )}
                  </div>

                  {riskSummary.source === 'client-ml' && riskSummary.isRelativeFallback && (
                    <div
                      role="note"
                      className="p-2.5 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2 leading-relaxed"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <div className="font-semibold">
                          {riskSummary.fallbackReason === 'outside_coverage'
                            ? t.outsideUzR2Title
                            : riskSummary.fallbackReason === 'error'
                              ? t.r2ErrorFallbackTitle
                              : t.clientMlDisclaimerTitle}
                        </div>
                        <p className="text-amber-900/90">
                          {riskSummary.fallbackReason === 'outside_coverage'
                            ? t.outsideUzR2Body
                            : riskSummary.fallbackReason === 'error'
                              ? t.r2ErrorFallbackBody
                              : t.clientMlDisclaimerBody}
                        </p>
                      </div>
                    </div>
                  )}

                  {riskSummary.source === 'client-ml' &&
                    !riskSummary.isRelativeFallback &&
                    (riskSummary.missingV3Layers?.length ?? 0) > 0 && (
                      <div
                        role="note"
                        className="px-2.5 py-2 rounded bg-slate-50 border border-slate-200 text-[11px] text-slate-700 leading-relaxed"
                      >
                        <span className="font-semibold text-slate-800">
                          {t.v3PartialNoticeTitle}
                        </span>
                        {riskSummary.v3LayersLoaded !== undefined && riskSummary.v3LayersTotal !== undefined
                          ? ` (${riskSummary.v3LayersLoaded}/${riskSummary.v3LayersTotal} ${t.v3ActiveLayersShort})`
                          : ''}
                        : {t.v3PartialNoticeBodyPrefix}{' '}
                        {riskSummary.missingV3Layers!
                          .map((k) => getOptionalLayerLabel(k, lang))
                          .join(', ')}
                        .
                      </div>
                    )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded bg-slate-50 border border-slate-200">
                      <div className="text-[11px] text-slate-500">{t.overallRiskLevel}</div>
                      <div
                        className="text-lg font-bold mt-0.5"
                        style={{ color: TIER_COLORS[riskSummary.overallTier] }}
                      >
                        {getTierLabel(riskSummary.overallTier, lang)} {t.riskWordSuffix}
                      </div>
                      {riskSummary.meanRisk !== undefined && (
                        <div className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5">
                          {riskSummary.meanRisk.toFixed(3)}
                          {riskSummary.scoredPixels !== undefined
                            ? ` · ${riskSummary.scoredPixels.toLocaleString()} ${t.pxUnit}`
                            : ''}
                        </div>
                      )}
                    </div>
                    <div className="p-3 rounded bg-slate-50 border border-slate-200">
                      <div className="text-[11px] text-slate-500">{t.highElevatedArea}</div>
                      <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {riskSummary.highElevPct.toFixed(0)}%
                      </div>
                    </div>
                  </div>

                  {riskSummary.source === 'client-ml' && riskSummary.tierCounts && (
                    <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[11px]">
                      {(['High', 'Elevated', 'Medium', 'Low'] as const).map((tier) => (
                        <div
                          key={tier}
                          className="px-2.5 py-1.5 rounded border border-slate-200 bg-white flex items-center justify-between"
                        >
                          <span className="font-sans font-medium text-slate-700 flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{ backgroundColor: TIER_COLORS[tier] }}
                            />
                            {getTierLabel(tier, lang)}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {riskSummary.tierCounts![tier].toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {(riskSummary.priorLossPixels ?? 0) > 0 && (
                    <div className="text-[10px] text-slate-500 font-mono tabular-nums px-0.5">
                      {t.priorLossMaskedLabel}: {riskSummary.priorLossPixels?.toLocaleString()} {t.pxUnit}
                    </div>
                  )}

                  <p className="p-3 rounded bg-slate-50 border border-slate-200 text-slate-800 font-medium leading-relaxed">
                    {renderTakeaway(riskSummary)}
                  </p>

                  {riskSummary.multiRegion && (
                    <div className="text-[11px] text-amber-800">{t.multiRegionWarning}</div>
                  )}

                  {activeShape && (() => {
                    const createBriefParams = (): FieldBriefParams => ({
                      lang,
                      activeShape,
                      regionLabel:
                        riskSummary.regionLabels.join(', ') ||
                        ndviResult?.meta.regionLabel ||
                        t.selectedArea,
                      ndviResult,
                      riskSummary: {
                        overallTier: riskSummary.overallTier,
                        meanRisk: riskSummary.meanRisk ?? 0,
                        maxRisk: riskSummary.maxRisk ?? 0,
                        highSharePct: riskSummary.topRiskPct,
                        highElevatedPct: riskSummary.highElevPct,
                        scoredPixels: riskSummary.scoredPixels ?? 0,
                        vegetationMode: riskSummary.vegetationMode,
                        priorLossPixels: riskSummary.priorLossPixels,
                        recoveredLossPixels: riskSummary.recoveredLossPixels,
                        consecutiveDeficitYears: riskSummary.consecutiveDeficitYears,
                        springEphemeralWarning: riskSummary.springEphemeralWarning,
                        modelVersion: riskSummary.modelVersion,
                        hasFullCovariates: !riskSummary.isRelativeFallback,
                        v3LayersLoaded: riskSummary.v3LayersLoaded,
                        v3LayersTotal: riskSummary.v3LayersTotal,
                        missingV3Layers: riskSummary.missingV3Layers,
                      },
                      hotspots,
                    });
                    return (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="flex-1 min-w-[92px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold text-[11px] hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Printer className="w-3.5 h-3.5 text-slate-600" />
                          {t.printReportBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const md = buildFieldBriefMarkdown(createBriefParams());
                            triggerDownload(
                              `greenmount_field_brief_${activeShape.id}.md`,
                              md,
                              'text/markdown;charset=utf-8'
                            );
                          }}
                          className="flex-1 min-w-[92px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold text-[11px] hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5 text-slate-600" />
                          {t.downloadBriefBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const txt = buildFieldBriefText(createBriefParams());
                            triggerDownload(
                              `greenmount_field_brief_${activeShape.id}.txt`,
                              txt,
                              'text/plain;charset=utf-8'
                            );
                          }}
                          className="flex-1 min-w-[92px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold text-[11px] hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5 text-slate-600" />
                          {t.downloadBriefTxtBtn}
                        </button>
                      </div>
                    );
                  })()}

                  {riskSummary.hasRegionOverlap && (
                    <button
                      type="button"
                      onClick={onOpenRegionalReport}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-slate-900 font-semibold hover:bg-slate-50"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-600" />
                      {t.viewRegionalReport}
                    </button>
                  )}

                  {/* Localized Hotspots & Optimized Field Route */}
                  <div className="pt-3 border-t border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-[11px] font-bold text-slate-900 uppercase tracking-wide">
                        {t.localizedHotspotsTitle}
                      </h4>
                      {hotspots.length > 0 && onToggleFieldRoute && (
                        <button
                          type="button"
                          onClick={() => onToggleFieldRoute(!showFieldRoute)}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap ${
                            showFieldRoute
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <Route className="w-3 h-3" />
                          {showFieldRoute ? t.hideRouteOnMap : t.showRouteOnMap}
                        </button>
                      )}
                    </div>

                    {hotspots.length === 0 ? (
                      <div className="p-2.5 rounded border border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                        {t.noLocalizedHotspots}
                      </div>
                    ) : (
                      <>
                        {fieldRoute && fieldRoute.waypoints.length >= 2 && (
                          <div className="p-2.5 rounded border border-slate-200 bg-slate-50 space-y-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-semibold text-slate-800">{t.fieldRouteTitle}</span>
                              <span className="font-mono tabular-nums text-slate-700">
                                {fieldRoute.totalDistanceKm.toFixed(2)} km · {fieldRoute.waypoints.length} {t.stopsLabel}
                              </span>
                            </div>
                            {onExportRoute && (
                              <div className="grid grid-cols-3 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onExportRoute('gpx')}
                                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold text-[11px] hover:bg-slate-100 whitespace-nowrap"
                                >
                                  <Download className="w-3 h-3" />
                                  {t.exportGpx}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onExportRoute('kml')}
                                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold text-[11px] hover:bg-slate-100 whitespace-nowrap"
                                >
                                  <Download className="w-3 h-3" />
                                  {t.exportKml}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onExportRoute('geojson')}
                                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold text-[11px] hover:bg-slate-100 whitespace-nowrap"
                                >
                                  <Download className="w-3 h-3" />
                                  {t.exportRouteGeoJson}
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                          {hotspots.map((hs) => {
                            const isSelected = selectedHotspotId === hs.id;
                            return (
                              <button
                                key={hs.id}
                                type="button"
                                onClick={() => onFocusHotspot?.(hs)}
                                className={`w-full text-left p-2 rounded border transition-colors flex items-start justify-between gap-2 ${
                                  isSelected
                                    ? 'border-sky-500 bg-sky-50/70'
                                    : 'border-slate-200 bg-white hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-1.5 text-[11px]">
                                    <span className="font-mono font-bold text-slate-900">
                                      #{hs.rank}
                                    </span>
                                    <span
                                      className="font-semibold"
                                      style={{ color: TIER_COLORS[hs.dominantTier] }}
                                    >
                                      {getTierLabel(hs.dominantTier, lang)}
                                    </span>
                                    <span className="text-slate-300">·</span>
                                    <span className="text-slate-600 truncate">
                                      {getCauseHintLabel(hs.causeHint, lang)}
                                    </span>
                                    {hs.protectedFlag === 1 && (
                                      <span className="px-1 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[9px] font-mono font-bold shrink-0">
                                        WDPA
                                      </span>
                                    )}
                                  </div>
                                  <div className="font-mono tabular-nums text-[10px] text-slate-500">
                                    {hs.centerLat.toFixed(4)}°N, {hs.centerLon.toFixed(4)}°E · ~{hs.estimatedAreaHa.toFixed(2)} {t.haUnit}
                                    {hs.elevationM !== undefined ? ` · ${hs.elevationM} ${t.mUnit}` : ''}
                                  </div>
                                </div>
                                <div className="text-right shrink-0 font-mono tabular-nums">
                                  <div className="text-[11px] font-bold text-slate-900">
                                    {hs.peakRisk.toFixed(3)}
                                  </div>
                                  <Crosshair className="w-3 h-3 text-slate-400 ml-auto mt-0.5" />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </section>
          </>
        ) : riskSummary && riskSummary.hasRegionOverlap ? (
          /* Region Dropdown Selected (without custom polygon drawn yet) */
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                {t.step2Title}
              </h3>
              {onOpenMethodology && (
                <button
                  type="button"
                  onClick={onOpenMethodology}
                  className="text-[11px] font-medium text-sky-700 hover:text-sky-900 underline underline-offset-2 whitespace-nowrap"
                >
                  {t.methodologyLinkBtn}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">{t.overallRiskLevel}</div>
                <div
                  className="text-lg font-bold mt-0.5"
                  style={{ color: TIER_COLORS[riskSummary.overallTier] }}
                >
                  {getTierLabel(riskSummary.overallTier, lang)} {t.riskWordSuffix}
                </div>
              </div>
              <div className="p-3 rounded bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">{t.highElevatedArea}</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {riskSummary.highElevPct.toFixed(0)}%
                </div>
              </div>
            </div>

            <p className="p-3 rounded bg-slate-50 border border-slate-200 text-slate-800 font-medium leading-relaxed">
              {renderTakeaway(riskSummary)}
            </p>

            <div className="p-3 rounded bg-sky-50/70 border border-sky-200 text-sky-950 leading-relaxed">
              {t.drawTipInsideRegion}
            </div>

            <button
              type="button"
              onClick={onOpenRegionalReport}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-slate-900 font-semibold hover:bg-slate-50"
            >
              <FileText className="w-3.5 h-3.5 text-slate-600" />
              {t.viewRegionalReport}
            </button>
          </section>
        ) : null}
      </div>
    </aside>

    {activeShape && riskSummary && (
      <div className="print-only-brief space-y-4 text-xs text-slate-900">
        <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold">{t.fieldBriefTitle}</h1>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {riskSummary.regionLabels.join(', ') || ndviResult?.meta.regionLabel || t.selectedArea} ·{' '}
              {activeShape.areaHa.toFixed(1)} {t.haUnit} ({(activeShape.areaHa / 100).toFixed(2)} km²)
            </p>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-600">
            <div>{new Date().toISOString().slice(0, 10)}</div>
            <div>{getTierLabel(riskSummary.overallTier, lang)} {t.riskWordSuffix}</div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-3 font-mono tabular-nums print-avoid-break">
          <div className="p-2.5 border border-slate-300 rounded">
            <div className="font-sans text-[10px] text-slate-500">{t.meanNdvi}</div>
            <div className="text-sm font-bold">{meanNdvi !== null ? meanNdvi.toFixed(3) : '—'}</div>
          </div>
          <div className="p-2.5 border border-slate-300 rounded">
            <div className="font-sans text-[10px] text-slate-500">{t.meanNdmiLabel}</div>
            <div className="text-sm font-bold">
              {ndviResult?.status === 'ok' && ndviResult.ndmiStats ? ndviResult.ndmiStats.mean.toFixed(3) : '—'}
            </div>
          </div>
          <div className="p-2.5 border border-slate-300 rounded">
            <div className="font-sans text-[10px] text-slate-500">{t.meanMlScoreLabel}</div>
            <div className="text-sm font-bold">
              {riskSummary.meanRisk !== undefined ? riskSummary.meanRisk.toFixed(3) : '—'}
            </div>
          </div>
          <div className="p-2.5 border border-slate-300 rounded">
            <div className="font-sans text-[10px] text-slate-500">{t.highElevatedArea}</div>
            <div className="text-sm font-bold">{riskSummary.highElevPct.toFixed(0)}%</div>
          </div>
        </div>

        {ndviResult?.status === 'ok' && ndviResult.seasonalBaseline && (
          <div className="p-2.5 border border-slate-300 rounded text-[11px] flex justify-between print-avoid-break">
            <span>
              <strong>{t.seasonalNormLabel}:</strong> {ndviResult.seasonalBaseline.ndvi.median.toFixed(3)} (
              {ndviResult.seasonalBaseline.ndvi.p25.toFixed(3)}–{ndviResult.seasonalBaseline.ndvi.p75.toFixed(3)})
            </span>
            {ndviResult.seasonalBaseline.ndviAnomalyVsNorm !== undefined && (
              <span className="font-mono">
                {t.seasonalAnomalyLabel}: {ndviResult.seasonalBaseline.ndviAnomalyVsNorm >= 0 ? '+' : ''}
                {ndviResult.seasonalBaseline.ndviAnomalyVsNorm.toFixed(3)}
              </span>
            )}
          </div>
        )}

        <div className="p-2.5 border border-slate-300 rounded text-[11px] print-avoid-break">
          <strong>{t.protectedAreaStatusLabel}:</strong>{' '}
          {hotspots.some((h) => h.protectedFlag === 1) ? t.protectedInsideLabel : t.protectedOutsideLabel}
          {riskSummary.vegetationMode === 'arid_saxaul' ? ` · ${t.aridModeBadge}` : ''}
        </div>

        {hotspots.length > 0 && (
          <div className="space-y-1.5 print-avoid-break">
            <h2 className="text-xs font-bold uppercase">{t.localizedHotspotsTitle}</h2>
            <table className="w-full text-[11px] border-collapse border border-slate-300">
              <thead>
                <tr className="bg-slate-100 text-left">
                  <th className="p-1.5 border border-slate-300">#</th>
                  <th className="p-1.5 border border-slate-300">{t.centroid}</th>
                  <th className="p-1.5 border border-slate-300 text-right">{t.areaLabel}</th>
                  <th className="p-1.5 border border-slate-300 text-right">{t.metricMaxRisk}</th>
                  <th className="p-1.5 border border-slate-300">{t.hotspotDriverCol}</th>
                </tr>
              </thead>
              <tbody>
                {hotspots.map((hs) => (
                  <tr key={hs.id}>
                    <td className="p-1.5 border border-slate-300 font-mono">#{hs.rank}</td>
                    <td className="p-1.5 border border-slate-300 font-mono">
                      {hs.centerLat.toFixed(4)}°N, {hs.centerLon.toFixed(4)}°E
                    </td>
                    <td className="p-1.5 border border-slate-300 text-right font-mono">
                      {hs.estimatedAreaHa.toFixed(2)} {t.haUnit}
                    </td>
                    <td className="p-1.5 border border-slate-300 text-right font-mono">
                      {hs.peakRisk.toFixed(3)}
                    </td>
                    <td className="p-1.5 border border-slate-300">
                      {getCauseHintLabel(hs.causeHint, lang)}
                      {hs.protectedFlag === 1 ? ' [WDPA]' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="text-[10px] text-slate-600 border-t border-slate-300 pt-2">
          {t.nonProbabilityCaveat}
        </p>
      </div>
    )}
    </>
  );
};

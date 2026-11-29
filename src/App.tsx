import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  Download,
  FileText,
  HelpCircle,
  Info,
  Loader2,
  Map as MapIcon,
  Play,
  Trees,
  X,
} from 'lucide-react';
import { translations, type Language } from './lib/i18n';
import { AreaInfoPage } from './components/AreaInfoPage';
import {
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
  InteractiveMap,
  type BasemapMode,
  type DrawMode,
  type MapViewport,
} from './components/InteractiveMap';
import { NdviChartsDrawer } from './components/NdviChartsDrawer';
import { NdviOptionBPanel } from './components/NdviOptionBPanel';
import { PipelineDrawer } from './components/PipelineDrawer';
import { PixelMetricsTable } from './components/PixelMetricsTable';
import {
  decodeCompactPixels,
  EMPTY_AREA_MESSAGE,
  evaluateAreaGuardrail,
  explainPrediction,
  MAX_AREA_KM2,
  RISK_COLORS,
  serializeCellsToGeoJson,
  serializePixelsCsv,
  toPredictionRecords,
  triggerDownload,
  type CompactPixelTuple,
} from './lib/predictions';
import type { ScoredPixelRow } from './lib/risk_model.js';
import type {
  ChoroplethCellFeature,
  DrawnShape,
  GuardrailEvaluation,
  PredictionRecord,
  PredictionSummary,
} from './types/deforestation';
import type {
  AppMode,
  AppPage,
  NdviAnalyzeResult,
  NdviQueryParams,
} from './types/ndvi';

interface ApiPredictPayload {
  status: 'ok' | 'empty';
  summary: PredictionSummary;
  cells: {
    type: 'FeatureCollection';
    features: ChoroplethCellFeature[];
  };
  pixels?: ScoredPixelRow[];
  pixelsCompact?: CompactPixelTuple[];
  cached?: boolean;
}

interface CachedRiskResult {
  records: PredictionRecord[];
  cells: ChoroplethCellFeature[];
  summary: PredictionSummary;
}

function getShapeCacheKey(shape: DrawnShape): string {
  const bKey = shape.bbox.map((v) => v.toFixed(5)).join(',');
  const vKey = shape.vertices.map((v) => `${v.lon.toFixed(5)},${v.lat.toFixed(5)}`).join(';');
  return `${bKey}|${vKey}`;
}

function readInitialPage(): AppPage {
  if (typeof window !== 'undefined' && window.location.hash === '#area-info') {
    return 'area-info';
  }
  return 'workbench';
}

export default function App() {
  const riskAbortRef = useRef<AbortController | null>(null);
  const ndviAbortRef = useRef<AbortController | null>(null);
  const drawDebounceRef = useRef<number | null>(null);
  const riskCacheRef = useRef<Map<string, CachedRiskResult>>(new Map());
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const [mode, setMode] = useState<AppMode>('risk');
  const [lang, setLang] = useState<Language>('uz');
  const [page, setPageState] = useState<AppPage>(readInitialPage);

  const setPage = useCallback((next: AppPage) => {
    setPageState(next);
    if (typeof window !== 'undefined') {
      const targetHash = next === 'area-info' ? '#area-info' : '';
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash || window.location.pathname + window.location.search);
      }
    }
  }, []);

  useEffect(() => {
    const onHashOrPop = () => {
      setPageState(window.location.hash === '#area-info' ? 'area-info' : 'workbench');
    };
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    return () => {
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, []);

  // Shared drafted ROI shape & persistent map viewport
  const [activeShape, setActiveShape] = useState<DrawnShape | null>(null);
  const [drawMode, setDrawMode] = useState<DrawMode>('none');
  const [fitShapeTrigger, setFitShapeTrigger] = useState<number>(0);
  const [mapViewport, setMapViewport] = useState<MapViewport>({
    center: DEFAULT_CENTER,
    zoom: DEFAULT_ZOOM,
  });
  const [basemap, setBasemap] = useState<BasemapMode>('topo');
  const [showUzBoundary, setShowUzBoundary] = useState<boolean>(true);

  // Deforestation Risk state
  const [records, setRecords] = useState<PredictionRecord[]>([]);
  const [cells, setCells] = useState<ChoroplethCellFeature[]>([]);
  const [summary, setSummary] = useState<PredictionSummary | null>(null);
  const [guardrail, setGuardrail] = useState<GuardrailEvaluation | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showMlLayer, setShowMlLayer] = useState<boolean>(true);
  const [isPredicting, setIsPredicting] = useState<boolean>(false);
  const [riskSourceNote, setRiskSourceNote] = useState<string>(
    'Draw a box or polygon to predict deforestation risk'
  );
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [riskErrorMsg, setRiskErrorMsg] = useState<string | null>(null);

  // Current NDVI state
  const [ndviParams, setNdviParams] = useState<NdviQueryParams>({
    startDate: '2025-03-01',
    endDate: '2025-04-30',
    maxCloud: 20,
    baselineYear: null,
  });
  const [ndviResult, setNdviResult] = useState<NdviAnalyzeResult | null>(null);
  const [isNdviAnalyzing, setIsNdviAnalyzing] = useState<boolean>(false);
  const [ndviErrorMsg, setNdviErrorMsg] = useState<string | null>(null);
  const [showNdviLayer, setShowNdviLayer] = useState<boolean>(true);
  const [showDeclineLayer, setShowDeclineLayer] = useState<boolean>(true);
  const [downloadingFormat, setDownloadingFormat] = useState<'ndvi' | 's2' | 'diff' | null>(null);

  // Panels & Menus
  const [isNdviPanelOpen, setIsNdviPanelOpen] = useState<boolean>(false);
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);

  useEffect(() => {
    if (!isExportOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setIsExportOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsExportOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isExportOpen]);

  const selectedRecord = useMemo(
    () => records.find((r) => r.id === selectedId) ?? null,
    [records, selectedId]
  );

  const selectedReasoning = useMemo(
    () => (selectedRecord ? explainPrediction(selectedRecord) : null),
    [selectedRecord]
  );

  const cellCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const c of cells) {
      if (c.properties.risk_level === 'High') high++;
      else if (c.properties.risk_level === 'Medium') medium++;
      else low++;
    }
    return { high, medium, low };
  }, [cells]);

  const warnings = summary?.warnings ?? [];
  const hasUntestedWarning = warnings.some(
    (w) => w.toLowerCase().includes('untested') || w.toLowerCase().includes('outside the range')
  );

  // Deforestation Risk execution
  const executeRiskPrediction = useCallback(async (shape: DrawnShape) => {
    if (riskAbortRef.current) {
      riskAbortRef.current.abort();
    }
    const controller = new AbortController();
    riskAbortRef.current = controller;

    setRiskErrorMsg(null);
    setEmptyMessage(null);
    setSelectedId(null);
    setActiveShape(shape);

    const evalResult = evaluateAreaGuardrail(shape.areaHa, shape.bbox);
    setGuardrail(evalResult);

    if (evalResult.state === 'blocked') {
      setRecords([]);
      setCells([]);
      setSummary(null);
      setIsPredicting(false);
      setRiskSourceNote(`Blocked (${evalResult.areaKm2.toFixed(1)} km² > ${MAX_AREA_KM2} km²)`);
      return;
    }

    const cacheKey = getShapeCacheKey(shape);
    const cached = riskCacheRef.current.get(cacheKey);
    if (cached) {
      setRecords(cached.records);
      setCells(cached.cells);
      setSummary(cached.summary);
      setShowMlLayer(true);
      setEmptyMessage(
        cached.summary.status === 'empty'
          ? cached.summary.message || EMPTY_AREA_MESSAGE
          : null
      );
      setRiskSourceNote(
        cached.summary.status === 'empty'
          ? EMPTY_AREA_MESSAGE
          : `${cached.cells.length} cells (${cached.records.length.toLocaleString()} pixels) in ${evalResult.areaKm2.toFixed(2)} km²`
      );
      return;
    }

    setIsPredicting(true);
    setShowMlLayer(true);
    setRecords([]);
    setCells([]);
    setSummary(null);

    const polygonCoords = shape.vertices.map((v) => [v.lon, v.lat]);
    if (polygonCoords.length > 0) {
      polygonCoords.push(polygonCoords[0]);
    }

    try {
      const res = await fetch('/api/draft-predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          polygon: polygonCoords,
          bbox: shape.bbox,
        }),
        signal: controller.signal,
      });

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error('Backend /api/draft-predict unavailable (HTML response).');
      }
      const data = (await res.json()) as ApiPredictPayload & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Backend returned ${res.status}`);
      }
      if (controller.signal.aborted) return;

      const parsedPixels = Array.isArray(data.pixels)
        ? toPredictionRecords(data.pixels)
        : Array.isArray(data.pixelsCompact)
          ? decodeCompactPixels(data.pixelsCompact)
          : [];
      const extractedCells = (data.cells?.features ?? []) as ChoroplethCellFeature[];

      const resultObj: CachedRiskResult = {
        records: parsedPixels,
        cells: extractedCells,
        summary: data.summary,
      };
      if (riskCacheRef.current.size >= 24) {
        const oldest = riskCacheRef.current.keys().next().value;
        if (oldest) riskCacheRef.current.delete(oldest);
      }
      riskCacheRef.current.set(cacheKey, resultObj);

      setRecords(parsedPixels);
      setCells(extractedCells);
      setSummary(data.summary);

      if (data.status === 'empty' || data.summary?.status === 'empty') {
        setEmptyMessage(data.summary?.message || EMPTY_AREA_MESSAGE);
        setRiskSourceNote(EMPTY_AREA_MESSAGE);
      } else {
        const maskedVal = data.summary?.masked_nonvegetated_or_water ?? 0;
        const maskedSuffix = maskedVal > 0 ? ` (${maskedVal.toLocaleString()} water/bare masked)` : '';
        setRiskSourceNote(
          `${extractedCells.length} cells (${parsedPixels.length.toLocaleString()} pixels) in ${evalResult.areaKm2.toFixed(2)} km²${maskedSuffix}`
        );
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      setRecords([]);
      setCells([]);
      setSummary(null);
      setRiskSourceNote('Draw a box or polygon to predict deforestation risk');
      setRiskErrorMsg(err instanceof Error ? err.message : 'Unable to reach /api/draft-predict.');
    } finally {
      if (!controller.signal.aborted) {
        setIsPredicting(false);
      }
    }
  }, []);

  // Current NDVI execution
  const executeNdviAnalyze = useCallback(
    async (shape: DrawnShape, params: NdviQueryParams) => {
      if (ndviAbortRef.current) {
        ndviAbortRef.current.abort();
      }
      const controller = new AbortController();
      ndviAbortRef.current = controller;

      setNdviErrorMsg(null);
      setActiveShape(shape);
      setIsNdviAnalyzing(true);
      setShowNdviLayer(true);

      const polygonCoords = shape.vertices.map((v) => [v.lon, v.lat]);
      if (polygonCoords.length > 0) {
        polygonCoords.push(polygonCoords[0]);
      }

      try {
        const res = await fetch('/api/ndvi-analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            polygon: polygonCoords,
            bbox: shape.bbox,
            startDate: params.startDate,
            endDate: params.endDate,
            maxCloud: params.maxCloud,
            baselineYear: params.baselineYear,
          }),
          signal: controller.signal,
        });

        const data = (await res.json()) as NdviAnalyzeResult & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `NDVI backend returned ${res.status}`);
        }
        if (controller.signal.aborted) return;

        setNdviResult(data);
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        setNdviResult(null);
        setNdviErrorMsg(err instanceof Error ? err.message : 'Unable to analyze Sentinel-2 NDVI.');
      } finally {
        if (!controller.signal.aborted) {
          setIsNdviAnalyzing(false);
        }
      }
    },
    []
  );

  // Shape drawn: sets shape and guardrail without auto-fetching until user clicks analyze
  const handleShapeDrawn = useCallback(
    (shape: DrawnShape) => {
      if (drawDebounceRef.current !== null) {
        window.clearTimeout(drawDebounceRef.current);
        drawDebounceRef.current = null;
      }

      setActiveShape(shape);
      setIsNdviPanelOpen(true);

      const evalResult = evaluateAreaGuardrail(shape.areaHa, shape.bbox);
      setGuardrail(evalResult);
      setRiskErrorMsg(null);
      setNdviErrorMsg(null);
      setEmptyMessage(null);
      setRecords([]);
      setCells([]);
      setSummary(null);
      setNdviResult(null);
    },
    []
  );

  const handleApplyGeoJsonShape = useCallback(
    (shape: DrawnShape) => {
      setActiveShape(shape);
      setIsNdviPanelOpen(true);
      setFitShapeTrigger((n) => n + 1);
      void executeNdviAnalyze(shape, ndviParams);
    },
    [executeNdviAnalyze, ndviParams]
  );

  const handleDownloadGeoTiff = useCallback(
    async (format: 'ndvi' | 's2' | 'diff') => {
      if (!activeShape) return;
      setDownloadingFormat(format);
      setNdviErrorMsg(null);
      const polygonCoords = activeShape.vertices.map((v) => [v.lon, v.lat]);
      if (polygonCoords.length > 0) polygonCoords.push(polygonCoords[0]);
      try {
        const res = await fetch('/api/ndvi-geotiff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            polygon: polygonCoords,
            bbox: activeShape.bbox,
            startDate: ndviParams.startDate,
            endDate: ndviParams.endDate,
            maxCloud: ndviParams.maxCloud,
            baselineYear: ndviParams.baselineYear,
            format,
          }),
        });
        if (!res.ok) {
          const errObj = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errObj.error || `Export failed (${res.status})`);
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download =
          format === 's2'
            ? `sentinel2_6band_${ndviParams.startDate}_${ndviParams.endDate}.tif`
            : format === 'diff'
              ? `ndvi_change_${ndviParams.startDate}_${ndviParams.endDate}.tif`
              : `ndvi_${ndviParams.startDate}_${ndviParams.endDate}.tif`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (err: unknown) {
        setNdviErrorMsg(err instanceof Error ? err.message : 'GeoTIFF export failed.');
      } finally {
        setDownloadingFormat(null);
      }
    },
    [activeShape, ndviParams]
  );

  useEffect(() => {
    return () => {
      if (drawDebounceRef.current !== null) {
        window.clearTimeout(drawDebounceRef.current);
      }
    };
  }, []);

  const handleClearShape = useCallback(() => {
    if (drawDebounceRef.current !== null) {
      window.clearTimeout(drawDebounceRef.current);
      drawDebounceRef.current = null;
    }
    if (riskAbortRef.current) {
      riskAbortRef.current.abort();
      riskAbortRef.current = null;
    }
    if (ndviAbortRef.current) {
      ndviAbortRef.current.abort();
      ndviAbortRef.current = null;
    }
    setActiveShape(null);
    setGuardrail(null);
    setSelectedId(null);
    setRecords([]);
    setCells([]);
    setSummary(null);
    setNdviResult(null);
    setIsPredicting(false);
    setIsNdviAnalyzing(false);
    setIsNdviPanelOpen(false);
    setRiskErrorMsg(null);
    setNdviErrorMsg(null);
    setEmptyMessage(null);
    setDrawMode('none');
    setRiskSourceNote('Draw a box or polygon to predict deforestation risk');
  }, []);

  const handleExportCsv = useCallback(() => {
    if (records.length === 0 || guardrail?.state === 'blocked') return;
    setIsExportOpen(false);
    triggerDownload('pixels.csv', serializePixelsCsv(records), 'text/csv;charset=utf-8');
  }, [records, guardrail?.state]);

  const handleExportGeoJson = useCallback(() => {
    if (cells.length === 0 || guardrail?.state === 'blocked') return;
    setIsExportOpen(false);
    triggerDownload(
      'cells.geojson',
      serializeCellsToGeoJson(cells),
      'application/geo+json;charset=utf-8'
    );
  }, [cells, guardrail?.state]);

  const canExportCsv = records.length > 0 && guardrail?.state !== 'blocked';
  const canExportGeoJson = cells.length > 0 && guardrail?.state !== 'blocked';
  const canExportAny = canExportCsv || canExportGeoJson;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Trees className="w-4 h-4 text-emerald-400" />
            </div>
            <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              {translations[lang].appTitle}
            </span>
          </div>

          {/* Mode Switcher */}
          <div
            role="tablist"
            aria-label="Analysis mode"
            className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={page === 'workbench' && mode === 'risk'}
              onClick={() => {
                setMode('risk');
                setPage('workbench');
              }}
              className={`px-2.5 py-1 rounded font-semibold transition-colors whitespace-nowrap shrink-0 ${
                page === 'workbench' && mode === 'risk'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {translations[lang].riskMode}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === 'workbench' && mode === 'ndvi'}
              onClick={() => {
                setMode('ndvi');
                setPage('workbench');
              }}
              className={`px-2.5 py-1 rounded font-semibold transition-colors whitespace-nowrap shrink-0 ${
                page === 'workbench' && mode === 'ndvi'
                  ? 'bg-white text-emerald-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {translations[lang].ndviMode}
            </button>
          </div>

          {/* View Switcher */}
          <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
            <button
              type="button"
              onClick={() => setPage('workbench')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 ${
                page === 'workbench'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              {translations[lang].map}
            </button>
            <button
              type="button"
              onClick={() => setPage('area-info')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 ${
                page === 'area-info'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              {translations[lang].areaInfo}
              {activeShape ? ` (${activeShape.areaHa.toFixed(0)} ha)` : ''}
            </button>
          </div>
        </div>

        {/* Right Actions: Export Dropdown + Language Toggle + Guide Icon */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'uz' : 'en')}
            className="px-2.5 py-1 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors shrink-0"
            title="Switch Language / Tilni O'zgartirish"
          >
            {lang === 'en' ? "O'zbekcha" : 'English'}
          </button>

          {mode === 'risk' && page === 'workbench' && (
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setIsExportOpen((open) => !open)}
                disabled={!canExportAny}
                aria-haspopup="menu"
                aria-expanded={isExportOpen}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                {translations[lang].export}
                <ChevronDown className="w-3.5 h-3.5 opacity-80" />
              </button>

              {isExportOpen && canExportAny && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-44 bg-white border border-slate-200 rounded-md shadow-lg py-1 z-50 text-xs"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportCsv}
                    disabled={!canExportCsv}
                    className="w-full text-left px-3 py-1.5 text-slate-800 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-between"
                  >
                    <span>{translations[lang].pixelsCsv}</span>
                    <span className="font-mono text-[10px] text-slate-400">.csv</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportGeoJson}
                    disabled={!canExportGeoJson}
                    className="w-full text-left px-3 py-1.5 text-slate-800 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-between"
                  >
                    <span>{translations[lang].cellsGeoJson}</span>
                    <span className="font-mono text-[10px] text-slate-400">.geojson</span>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsGuideOpen(true)}
            aria-label="Model & Guide"
            title="Model & Guide"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors shrink-0"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      </header>

      {page === 'area-info' ? (
        <AreaInfoPage
          activeShape={activeShape}
          ndviResult={ndviResult}
          isNdviAnalyzing={isNdviAnalyzing}
          riskRecords={records}
          riskCells={cells}
          riskSummary={summary}
          isRiskPredicting={isPredicting}
          downloadingFormat={downloadingFormat}
          onBackToMap={() => setPage('workbench')}
          onRunNdviForShape={() => {
            if (activeShape) void executeNdviAnalyze(activeShape, ndviParams);
          }}
          onRunRiskForShape={() => {
            if (activeShape) void executeRiskPrediction(activeShape);
          }}
          onDownloadGeoTiff={(fmt) => void handleDownloadGeoTiff(fmt)}
        />
      ) : (
        <>
          {mode === 'risk' && (
            <>
              {mode === 'risk' && activeShape && records.length === 0 && !isPredicting && (
                <div className="mx-4 sm:mx-6 mt-3 px-4 py-3 bg-emerald-50 border border-emerald-300 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-emerald-950 font-medium">
                    <Trees className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>{translations[lang].runRiskDesc}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void executeRiskPrediction(activeShape)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 text-white font-semibold rounded hover:bg-emerald-800 shadow-xs"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {translations[lang].runRisk}
                  </button>
                </div>
              )}

              {/* Deforestation Risk Summary Strip */}
              <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-1.5 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                  {isPredicting && <Loader2 className="w-3.5 h-3.5 text-sky-700 animate-spin" />}
                  <span className="text-slate-900 font-medium">{riskSourceNote}</span>
                  <span className="text-slate-300">·</span>
                  <span>High cells: {cellCounts.high}</span>
                  <span className="text-slate-300">·</span>
                  <span>Medium cells: {cellCounts.medium}</span>
                  <span className="text-slate-300">·</span>
                  <span>Low cells: {cellCounts.low}</span>
                </div>
                <div className="flex items-center gap-3 font-mono text-slate-500">
                  <span>
                    {activeShape
                      ? `Selected Area: ${activeShape.areaHa.toFixed(1)} ha (${(activeShape.areaHa / 100).toFixed(2)} km²)`
                      : 'Click any cell on the map to inspect risk score'}
                  </span>
                  {activeShape && !isNdviPanelOpen && (
                    <button
                      type="button"
                      onClick={() => setIsNdviPanelOpen(true)}
                      className="inline-flex items-center gap-1 font-sans font-semibold text-emerald-700 hover:text-emerald-900 hover:underline whitespace-nowrap"
                    >
                      <BarChart3 className="w-3.5 h-3.5" />
                      NDVI Charts
                    </button>
                  )}
                </div>
              </div>

              {warnings.length > 0 && (
                <div
                  role="region"
                  aria-label="Model warnings"
                  className={`mx-4 sm:mx-6 mt-3 px-3.5 py-2.5 rounded-md border text-xs flex items-start gap-2.5 ${
                    hasUntestedWarning
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-sky-50 border-sky-200 text-sky-950'
                  }`}
                >
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      hasUntestedWarning ? 'text-amber-600' : 'text-sky-600'
                    }`}
                  />
                  <div className="space-y-1">
                    {hasUntestedWarning && (
                      <div className="font-semibold">Untested Area / Out-of-Range Notice</div>
                    )}
                    <ul className="list-disc pl-4 space-y-0.5">
                      {warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {emptyMessage && !riskErrorMsg && (
                <div
                  role="status"
                  className="mx-4 sm:mx-6 mt-3 px-3.5 py-2.5 bg-slate-100 border border-slate-300 rounded-md text-xs text-slate-800 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2">
                    <Info className="w-4 h-4 text-slate-600 shrink-0" />
                    <span>{EMPTY_AREA_MESSAGE}</span>
                  </div>
                  {activeShape && (
                    <button
                      type="button"
                      onClick={handleClearShape}
                      className="px-2.5 py-1 rounded bg-slate-800 text-white font-medium hover:bg-slate-700 shrink-0"
                    >
                      Clear Shape
                    </button>
                  )}
                </div>
              )}

              {riskErrorMsg && (
                <div
                  role="alert"
                  className="mx-4 sm:mx-6 mt-3 px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-900"
                >
                  {riskErrorMsg}
                </div>
              )}
            </>
          )}

          <main className="flex-1 max-w-[1600px] w-full mx-auto p-3 sm:p-4 space-y-4">
            <div className="flex flex-col lg:flex-row gap-4 items-stretch">
              {mode === 'ndvi' ? (
                <NdviOptionBPanel
                  key="ndvi-left-panel"
                  queryParams={ndviParams}
                  onChangeParams={(next) => {
                    setNdviParams(next);
                    if (activeShape) {
                      void executeNdviAnalyze(activeShape, next);
                    }
                  }}
                  drawMode={drawMode}
                  onStartDrawBox={() => setDrawMode(drawMode === 'box' ? 'none' : 'box')}
                  onStartDrawPolygon={() => setDrawMode(drawMode === 'polygon' ? 'none' : 'polygon')}
                  onClearShape={handleClearShape}
                  activeShape={activeShape}
                  isAnalyzing={isNdviAnalyzing}
                  downloadingFormat={downloadingFormat}
                  result={ndviResult}
                  errorMsg={ndviErrorMsg}
                  onRunAnalyze={() => {
                    if (activeShape) void executeNdviAnalyze(activeShape, ndviParams);
                  }}
                  onApplyGeoJsonShape={handleApplyGeoJsonShape}
                  onDownloadGeoTiff={(fmt) => void handleDownloadGeoTiff(fmt)}
                  showDeclineLayer={showDeclineLayer}
                  onToggleDeclineLayer={setShowDeclineLayer}
                />
              ) : null}

              <div key="persistent-map-stage" className="flex-1 min-w-0">
                <InteractiveMap
                  mode={mode}
                  records={records}
                  cells={cells}
                  ndviResult={ndviResult}
                  activeShape={activeShape}
                  guardrail={mode === 'risk' ? guardrail : null}
                  showMlLayer={showMlLayer}
                  showNdviLayer={showNdviLayer}
                  showDeclineLayer={showDeclineLayer}
                  isPredicting={mode === 'risk' ? isPredicting : isNdviAnalyzing}
                  fitBoundsTrigger={0}
                  fitShapeTrigger={fitShapeTrigger}
                  initialViewport={mapViewport}
                  onViewportChange={setMapViewport}
                  basemap={basemap}
                  onBasemapChange={setBasemap}
                  showUzBoundary={showUzBoundary}
                  onToggleUzBoundary={setShowUzBoundary}
                  externalDrawMode={drawMode}
                  onDrawModeChange={setDrawMode}
                  onToggleMlLayer={setShowMlLayer}
                  onToggleNdviLayer={setShowNdviLayer}
                  onShapeDrawn={handleShapeDrawn}
                  onClearShape={handleClearShape}
                  onSelectRecord={(r) => {
                    if (mode === 'risk') setSelectedId(r.id);
                  }}
                />
              </div>

              {mode === 'risk' ? (
                <NdviChartsDrawer
                  key="ndvi-right-panel"
                  isOpen={isNdviPanelOpen}
                  onClose={() => setIsNdviPanelOpen(false)}
                  activeShape={activeShape}
                  queryParams={ndviParams}
                  onChangeParams={(next) => {
                    setNdviParams(next);
                    if (activeShape) {
                      void executeNdviAnalyze(activeShape, next);
                    }
                  }}
                  isAnalyzing={isNdviAnalyzing}
                  result={ndviResult}
                  errorMsg={ndviErrorMsg}
                  downloadingFormat={downloadingFormat}
                  onDownloadGeoTiff={(fmt) => void handleDownloadGeoTiff(fmt)}
                />
              ) : null}
            </div>

            {mode === 'risk' && selectedRecord && selectedReasoning && (
              <section className="bg-white border border-slate-200 rounded-md px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 mb-2.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span
                      className="font-bold"
                      style={{ color: RISK_COLORS[selectedRecord.risk_level] }}
                    >
                      {selectedReasoning.headline}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-slate-700">
                      {selectedRecord.lon.toFixed(5)}°E, {selectedRecord.lat.toFixed(5)}°N
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-slate-600">
                      ndvi2020: {selectedRecord.ndvi2020.toFixed(3)} · qiyalik:{' '}
                      {selectedRecord.qiyalik.toFixed(1)}°
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    aria-label="Close inspection panel"
                    className="text-slate-400 hover:text-slate-700 p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <ul className="list-disc pl-4 space-y-1 text-slate-700">
                  {selectedReasoning.reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              </section>
            )}

            {mode === 'risk' && (
              <PixelMetricsTable
                records={records}
                selectedId={selectedId}
                isBlocked={guardrail?.state === 'blocked'}
                onSelectRecord={(r) => setSelectedId(r.id)}
              />
            )}
          </main>
        </>
      )}

      <PipelineDrawer
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
      />
    </div>
  );
}

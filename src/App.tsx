import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Code2,
  Download,
  FileCode2,
  FileText,
  Info,
  Loader2,
  Map as MapIcon,
  Trees,
  Upload,
  X,
} from 'lucide-react';
import { AreaInfoPage } from './components/AreaInfoPage';
import { InteractiveMap, type DrawMode } from './components/InteractiveMap';
import { NdviOptionBPanel } from './components/NdviOptionBPanel';
import { PipelineDrawer } from './components/PipelineDrawer';
import { PixelMetricsTable } from './components/PixelMetricsTable';
import {
  decodeCompactPixels,
  EMPTY_AREA_MESSAGE,
  evaluateAreaGuardrail,
  explainPrediction,
  MAX_AREA_KM2,
  parseUploadedFileContent,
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const riskAbortRef = useRef<AbortController | null>(null);
  const ndviAbortRef = useRef<AbortController | null>(null);
  const drawDebounceRef = useRef<number | null>(null);
  const riskCacheRef = useRef<Map<string, CachedRiskResult>>(new Map());

  const [mode, setMode] = useState<AppMode>('risk');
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

  // Shared drafted ROI shape
  const [activeShape, setActiveShape] = useState<DrawnShape | null>(null);
  const [autoAnalyze, setAutoAnalyze] = useState<boolean>(true);
  const [drawMode, setDrawMode] = useState<DrawMode>('none');
  const [fitShapeTrigger, setFitShapeTrigger] = useState<number>(0);
  const [fitBoundsTrigger, setFitBoundsTrigger] = useState<number>(0);

  // Option A (Deforestation Risk) state
  const [records, setRecords] = useState<PredictionRecord[]>([]);
  const [cells, setCells] = useState<ChoroplethCellFeature[]>([]);
  const [summary, setSummary] = useState<PredictionSummary | null>(null);
  const [pendingRiskShape, setPendingRiskShape] = useState<DrawnShape | null>(null);
  const [guardrail, setGuardrail] = useState<GuardrailEvaluation | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showMlLayer, setShowMlLayer] = useState<boolean>(true);
  const [isPredicting, setIsPredicting] = useState<boolean>(false);
  const [riskSourceNote, setRiskSourceNote] = useState<string>(
    'Option A — Draw a box or polygon to predict deforestation risk'
  );
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [riskErrorMsg, setRiskErrorMsg] = useState<string | null>(null);

  // Option B (Live NDVI Condition) state
  const [ndviParams, setNdviParams] = useState<NdviQueryParams>({
    startDate: '2025-06-01',
    endDate: '2025-09-01',
    maxCloud: 20,
    baselineYear: null,
  });
  const [ndviResult, setNdviResult] = useState<NdviAnalyzeResult | null>(null);
  const [pendingNdviShape, setPendingNdviShape] = useState<DrawnShape | null>(null);
  const [isNdviAnalyzing, setIsNdviAnalyzing] = useState<boolean>(false);
  const [ndviErrorMsg, setNdviErrorMsg] = useState<string | null>(null);
  const [showNdviLayer, setShowNdviLayer] = useState<boolean>(true);
  const [showDeclineLayer, setShowDeclineLayer] = useState<boolean>(true);
  const [downloadingFormat, setDownloadingFormat] = useState<'ndvi' | 's2' | 'diff' | null>(null);

  // Drawer state
  const [isPipelineOpen, setIsPipelineOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<'pipeline' | 'gee'>('pipeline');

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

  // Option A execution
  const executeRiskPrediction = useCallback(async (shape: DrawnShape) => {
    if (riskAbortRef.current) {
      riskAbortRef.current.abort();
    }
    const controller = new AbortController();
    riskAbortRef.current = controller;

    setPendingRiskShape(null);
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
          : `Cached · ${cached.cells.length} cells (${cached.records.length.toLocaleString()} pixels) in ${evalResult.areaKm2.toFixed(2)} km²`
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
      setRiskSourceNote('Option A — Draw a box or polygon to predict deforestation risk');
      setRiskErrorMsg(err instanceof Error ? err.message : 'Unable to reach /api/draft-predict.');
    } finally {
      if (!controller.signal.aborted) {
        setIsPredicting(false);
      }
    }
  }, []);

  // Option B execution
  const executeNdviAnalyze = useCallback(
    async (shape: DrawnShape, params: NdviQueryParams) => {
      if (ndviAbortRef.current) {
        ndviAbortRef.current.abort();
      }
      const controller = new AbortController();
      ndviAbortRef.current = controller;

      setPendingNdviShape(null);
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

  // Unified debounced draw handler routing strictly to active mode (Option A OR Option B)
  const handleShapeDrawn = useCallback(
    (shape: DrawnShape) => {
      if (drawDebounceRef.current !== null) {
        window.clearTimeout(drawDebounceRef.current);
        drawDebounceRef.current = null;
      }

      setActiveShape(shape);

      if (mode === 'risk') {
        const evalResult = evaluateAreaGuardrail(shape.areaHa, shape.bbox);
        setGuardrail(evalResult);
        setRiskErrorMsg(null);
        setEmptyMessage(null);

        if (!autoAnalyze) {
          setPendingRiskShape(shape);
          setRecords([]);
          setCells([]);
          setSummary(null);
          setRiskSourceNote(
            evalResult.state === 'blocked'
              ? `Blocked (${evalResult.areaKm2.toFixed(1)} km² > ${MAX_AREA_KM2} km²)`
              : `Auto-calculate is OFF — click "Analyze ROI" (${evalResult.areaKm2.toFixed(2)} km²)`
          );
          return;
        }

        if (evalResult.state === 'blocked') {
          void executeRiskPrediction(shape);
          return;
        }

        drawDebounceRef.current = window.setTimeout(() => {
          drawDebounceRef.current = null;
          void executeRiskPrediction(shape);
        }, 250);
      } else {
        setGuardrail(null);
        setNdviErrorMsg(null);
        if (!autoAnalyze) {
          setPendingNdviShape(shape);
          setNdviResult(null);
          return;
        }
        drawDebounceRef.current = window.setTimeout(() => {
          drawDebounceRef.current = null;
          void executeNdviAnalyze(shape, ndviParams);
        }, 250);
      }
    },
    [mode, autoAnalyze, executeRiskPrediction, executeNdviAnalyze, ndviParams]
  );

  const handleApplyGeoJsonShape = useCallback(
    (shape: DrawnShape) => {
      setActiveShape(shape);
      setFitShapeTrigger((n) => n + 1);
      if (autoAnalyze) {
        void executeNdviAnalyze(shape, ndviParams);
      } else {
        setPendingNdviShape(shape);
        setNdviResult(null);
      }
    },
    [autoAnalyze, executeNdviAnalyze, ndviParams]
  );

  const handleToggleAutoAnalyze = useCallback(
    (next: boolean) => {
      setAutoAnalyze(next);
      if (next) {
        if (mode === 'risk' && pendingRiskShape) {
          void executeRiskPrediction(pendingRiskShape);
        } else if (mode === 'ndvi' && pendingNdviShape) {
          void executeNdviAnalyze(pendingNdviShape, ndviParams);
        }
      } else if (drawDebounceRef.current !== null) {
        window.clearTimeout(drawDebounceRef.current);
        drawDebounceRef.current = null;
      }
    },
    [mode, pendingRiskShape, pendingNdviShape, executeRiskPrediction, executeNdviAnalyze, ndviParams]
  );

  const handleRunManualAnalyze = useCallback(() => {
    if (mode === 'risk') {
      const target = pendingRiskShape ?? activeShape;
      if (target) void executeRiskPrediction(target);
    } else {
      const target = pendingNdviShape ?? activeShape;
      if (target) void executeNdviAnalyze(target, ndviParams);
    }
  }, [mode, pendingRiskShape, pendingNdviShape, activeShape, executeRiskPrediction, executeNdviAnalyze, ndviParams]);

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
    setPendingRiskShape(null);
    setPendingNdviShape(null);
    setGuardrail(null);
    setSelectedId(null);
    setRecords([]);
    setCells([]);
    setSummary(null);
    setNdviResult(null);
    setIsPredicting(false);
    setIsNdviAnalyzing(false);
    setRiskErrorMsg(null);
    setNdviErrorMsg(null);
    setEmptyMessage(null);
    setDrawMode('none');
    setRiskSourceNote('Option A — Draw a box or polygon to predict deforestation risk');
  }, []);

  const handleLoadManualFile = useCallback(async (file: File) => {
    setRiskErrorMsg(null);
    setEmptyMessage(null);
    try {
      const text = await file.text();
      const parsed = parseUploadedFileContent(text);
      if (parsed.cells.length === 0 && parsed.records.length === 0) {
        if (parsed.summary?.status === 'empty') {
          setRecords([]);
          setCells([]);
          setSummary(parsed.summary);
          setEmptyMessage(EMPTY_AREA_MESSAGE);
          setRiskSourceNote(`${file.name} · ${EMPTY_AREA_MESSAGE}`);
          return;
        }
        throw new Error('No valid rows or polygon cells found in file.');
      }

      setMode('risk');
      setPage('workbench');
      setRecords(parsed.records);
      setCells(parsed.cells);
      setSummary(parsed.summary);
      setActiveShape(null);
      setGuardrail(null);
      setSelectedId(null);
      setShowMlLayer(true);
      setIsPipelineOpen(false);
      setRiskSourceNote(
        `${file.name} (${parsed.cells.length} cells · ${parsed.records.length.toLocaleString()} pixels)`
      );
      setFitBoundsTrigger((n) => n + 1);
    } catch (err: unknown) {
      setRiskErrorMsg(err instanceof Error ? err.message : 'Failed to parse uploaded file.');
    }
  }, [setPage]);

  const handleExportCsv = useCallback(() => {
    if (records.length === 0 || guardrail?.state === 'blocked') return;
    triggerDownload('pixels.csv', serializePixelsCsv(records), 'text/csv;charset=utf-8');
  }, [records, guardrail?.state]);

  const handleExportGeoJson = useCallback(() => {
    if (cells.length === 0 || guardrail?.state === 'blocked') return;
    triggerDownload(
      'cells.geojson',
      serializeCellsToGeoJson(cells),
      'application/geo+json;charset=utf-8'
    );
  }, [cells, guardrail?.state]);

  const canExportCsv = records.length > 0 && guardrail?.state !== 'blocked';
  const canExportGeoJson = cells.length > 0 && guardrail?.state !== 'blocked';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Trees className="w-4 h-4 text-emerald-400" />
            </div>
            <span className="text-sm font-bold tracking-tight text-slate-900 truncate">
              Arslanbob Tahlil Workbench
            </span>
          </div>

          {/* Clear Option A vs Option B Mode Switcher */}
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
              className={`px-2.5 py-1 rounded font-semibold transition-colors whitespace-nowrap ${
                page === 'workbench' && mode === 'risk'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Option A: Predict Deforestation
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === 'workbench' && mode === 'ndvi'}
              onClick={() => {
                setMode('ndvi');
                setPage('workbench');
              }}
              className={`px-2.5 py-1 rounded font-semibold transition-colors whitespace-nowrap ${
                page === 'workbench' && mode === 'ndvi'
                  ? 'bg-white text-emerald-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Option B: Current NDVI
            </button>
          </div>

          {/* Separate Page Switcher: Drafted Area Info Page */}
          <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
            <button
              type="button"
              onClick={() => setPage('workbench')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                page === 'workbench'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              Map
            </button>
            <button
              type="button"
              onClick={() => setPage('area-info')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                page === 'area-info'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Area Info
              {activeShape ? ` (${activeShape.areaHa.toFixed(0)} ha)` : ''}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.json,.geojson"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleLoadManualFile(file);
                e.target.value = '';
              }
            }}
          />

          <button
            type="button"
            onClick={() => {
              setDrawerTab('gee');
              setIsPipelineOpen(true);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
          >
            <Code2 className="w-3.5 h-3.5 text-emerald-700" />
            GEE Script (.js)
          </button>

          {mode === 'risk' && page === 'workbench' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setDrawerTab('pipeline');
                  setIsPipelineOpen(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <FileCode2 className="w-3.5 h-3.5 text-sky-700" />
                Model &amp; Guide
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Load CSV/GeoJSON
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={!canExportCsv}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Pixels CSV
              </button>

              <button
                type="button"
                onClick={handleExportGeoJson}
                disabled={!canExportGeoJson}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Cells GeoJSON
              </button>
            </>
          )}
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
      ) : mode === 'risk' ? (
        <>
          {/* Option A Summary Strip */}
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
                  ? `Drafted ROI: ${activeShape.areaHa.toFixed(1)} ha (${(activeShape.areaHa / 100).toFixed(2)} km²)`
                  : 'Click any cell on the map to inspect risk_score & share_high'}
              </span>
              {activeShape && (
                <button
                  type="button"
                  onClick={() => setPage('area-info')}
                  className="inline-flex items-center gap-1 font-sans font-semibold text-sky-700 hover:underline"
                >
                  Open Area Info
                  <ArrowRight className="w-3 h-3" />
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

          <main className="flex-1 max-w-[1440px] w-full mx-auto p-4 sm:p-5 space-y-4">
            <InteractiveMap
              mode="risk"
              records={records}
              cells={cells}
              activeShape={activeShape}
              guardrail={guardrail}
              showMlLayer={showMlLayer}
              autoAnalyze={autoAnalyze}
              hasPendingShape={pendingRiskShape !== null}
              isPredicting={isPredicting}
              fitBoundsTrigger={fitBoundsTrigger}
              fitShapeTrigger={fitShapeTrigger}
              externalDrawMode={drawMode}
              onDrawModeChange={setDrawMode}
              onToggleMlLayer={setShowMlLayer}
              onToggleAutoAnalyze={handleToggleAutoAnalyze}
              onRunManualAnalyze={handleRunManualAnalyze}
              onShapeDrawn={handleShapeDrawn}
              onClearShape={handleClearShape}
              onSelectRecord={(r) => setSelectedId(r.id)}
            />

            {selectedRecord && selectedReasoning && (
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

            <PixelMetricsTable
              records={records}
              selectedId={selectedId}
              isBlocked={guardrail?.state === 'blocked'}
              onSelectRecord={(r) => setSelectedId(r.id)}
            />
          </main>
        </>
      ) : (
        /* Option B: Current NDVI & Live Vegetation Condition (Side-by-Side like GEE App) */
        <main className="flex-1 max-w-[1600px] w-full mx-auto p-3 sm:p-4 flex flex-col lg:flex-row gap-3.5 items-stretch">
          <NdviOptionBPanel
            queryParams={ndviParams}
            onChangeParams={(next) => {
              setNdviParams(next);
              if (activeShape && autoAnalyze) {
                void executeNdviAnalyze(activeShape, next);
              }
            }}
            autoAnalyze={autoAnalyze}
            onToggleAutoAnalyze={handleToggleAutoAnalyze}
            drawMode={drawMode}
            onStartDrawBox={() => setDrawMode(drawMode === 'box' ? 'none' : 'box')}
            onStartDrawPolygon={() => setDrawMode(drawMode === 'polygon' ? 'none' : 'polygon')}
            onClearShape={handleClearShape}
            activeShape={activeShape}
            hasPendingShape={pendingNdviShape !== null}
            isAnalyzing={isNdviAnalyzing}
            downloadingFormat={downloadingFormat}
            result={ndviResult}
            errorMsg={ndviErrorMsg}
            onRunAnalyze={handleRunManualAnalyze}
            onApplyGeoJsonShape={handleApplyGeoJsonShape}
            onDownloadGeoTiff={(fmt) => void handleDownloadGeoTiff(fmt)}
            onOpenAreaInfoPage={() => setPage('area-info')}
            showDeclineLayer={showDeclineLayer}
            onToggleDeclineLayer={setShowDeclineLayer}
          />

          <div className="flex-1 min-w-0">
            <InteractiveMap
              mode="ndvi"
              records={records}
              cells={cells}
              ndviResult={ndviResult}
              activeShape={activeShape}
              guardrail={null}
              showMlLayer={false}
              showNdviLayer={showNdviLayer}
              showDeclineLayer={showDeclineLayer}
              autoAnalyze={autoAnalyze}
              hasPendingShape={pendingNdviShape !== null}
              isPredicting={isNdviAnalyzing}
              fitBoundsTrigger={fitBoundsTrigger}
              fitShapeTrigger={fitShapeTrigger}
              externalDrawMode={drawMode}
              onDrawModeChange={setDrawMode}
              onToggleMlLayer={setShowMlLayer}
              onToggleNdviLayer={setShowNdviLayer}
              onToggleAutoAnalyze={handleToggleAutoAnalyze}
              onRunManualAnalyze={handleRunManualAnalyze}
              onShapeDrawn={handleShapeDrawn}
              onClearShape={handleClearShape}
              onSelectRecord={() => {}}
            />
          </div>
        </main>
      )}

      <PipelineDrawer
        isOpen={isPipelineOpen}
        initialTab={drawerTab}
        onClose={() => setIsPipelineOpen(false)}
        onUploadCsvClick={() => fileInputRef.current?.click()}
      />
    </div>
  );
}

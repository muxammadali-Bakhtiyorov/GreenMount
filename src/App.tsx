import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, FileCode2, Trees, Upload, X } from 'lucide-react';
import { InteractiveMap } from './components/InteractiveMap';
import { PipelineDrawer } from './components/PipelineDrawer';
import { PixelMetricsTable } from './components/PixelMetricsTable';
import {
  buildChoroplethCells,
  evaluateAreaGuardrail,
  explainPrediction,
  extractCellsFromPayload,
  filterRecordsInShape,
  isLikelyNonForestOrWater,
  normalizePayload,
  parseCsvToRecords,
  RISK_COLORS,
  serializeCellsToGeoJson,
  serializeToCsv,
  triggerDownload,
} from './lib/predictions';
import type {
  ChoroplethCellFeature,
  DrawnShape,
  GuardrailEvaluation,
  PredictionRecord,
  PredictionSummary,
} from './types/deforestation';

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const predictAbortRef = useRef<AbortController | null>(null);

  const [allLoadedRecords, setAllLoadedRecords] = useState<PredictionRecord[]>([]);
  const [rawRecords, setRawRecords] = useState<PredictionRecord[]>([]);
  const [serverCells, setServerCells] = useState<ChoroplethCellFeature[] | null>(null);
  const [summaryInfo, setSummaryInfo] = useState<PredictionSummary | null>(null);
  const [activeShape, setActiveShape] = useState<DrawnShape | null>(null);
  const [guardrail, setGuardrail] = useState<GuardrailEvaluation | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showMlLayer, setShowMlLayer] = useState<boolean>(true);
  const [hideLikelyWater, setHideLikelyWater] = useState<boolean>(true);
  const [isPipelineOpen, setIsPipelineOpen] = useState<boolean>(false);
  const [isPredicting, setIsPredicting] = useState<boolean>(false);
  const [sourceNote, setSourceNote] = useState<string>('Loading predictions.csv...');
  const [emptyRegionNote, setEmptyRegionNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fitBoundsTrigger, setFitBoundsTrigger] = useState<number>(0);

  // Non-blocking initial load of /predictions.csv
  useEffect(() => {
    let cancelled = false;
    fetch('/predictions.csv')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        if (cancelled) return;
        const parsed = parseCsvToRecords(text);
        setAllLoadedRecords(parsed);
        setRawRecords(parsed);
        setSourceNote(`predictions.csv (${parsed.length} points)`);
        setFitBoundsTrigger((n) => n + 1);
      })
      .catch(() => {
        if (cancelled) return;
        setSourceNote('Ready — draw a box/polygon or load CSV/JSON');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const { displayedRecords, hiddenWaterCount } = useMemo(() => {
    if (!hideLikelyWater) {
      return { displayedRecords: rawRecords, hiddenWaterCount: 0 };
    }
    const kept: PredictionRecord[] = [];
    let hidden = 0;
    for (const r of rawRecords) {
      if (isLikelyNonForestOrWater(r)) hidden++;
      else kept.push(r);
    }
    return { displayedRecords: kept, hiddenWaterCount: hidden };
  }, [rawRecords, hideLikelyWater]);

  const displayedCells = useMemo(() => {
    if (guardrail?.state === 'blocked') return [];
    if (serverCells && !hideLikelyWater) return serverCells;
    return buildChoroplethCells(displayedRecords);
  }, [guardrail?.state, serverCells, hideLikelyWater, displayedRecords]);

  const selectedRecord = useMemo(
    () => displayedRecords.find((r) => r.id === selectedId) ?? null,
    [displayedRecords, selectedId]
  );

  const selectedReasoning = useMemo(
    () => (selectedRecord ? explainPrediction(selectedRecord) : null),
    [selectedRecord]
  );

  const counts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const r of displayedRecords) {
      if (r.risk_level === 'High') high++;
      else if (r.risk_level === 'Medium') medium++;
      else low++;
    }
    return { high, medium, low };
  }, [displayedRecords]);

  // Core Draft & See handler
  const handleShapeDrawn = useCallback(
    async (shape: DrawnShape) => {
      if (predictAbortRef.current) {
        predictAbortRef.current.abort();
      }
      const controller = new AbortController();
      predictAbortRef.current = controller;

      setErrorMsg(null);
      setEmptyRegionNote(null);
      setSelectedId(null);
      setServerCells(null);
      setSummaryInfo(null);
      setActiveShape(shape);

      const evalResult = evaluateAreaGuardrail(shape.areaHa);
      setGuardrail(evalResult);

      if (evalResult.state === 'blocked') {
        setRawRecords([]);
        setServerCells([]);
        setIsPredicting(false);
        setSourceNote(`Blocked (${shape.areaHa.toFixed(1)} ha > 15,000 ha)`);
        return;
      }

      setIsPredicting(true);
      setShowMlLayer(true);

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

        if (!res.ok) {
          throw new Error(`Backend returned ${res.status}`);
        }

        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        if (contentType.includes('text/html')) {
          throw new Error('Backend /api/draft-predict unavailable (HTML response).');
        }
        const payload = contentType.includes('application/json')
          ? await res.json()
          : await res.text();
        if (controller.signal.aborted) return;
        if (typeof payload === 'string' && payload.trim().startsWith('<')) {
          throw new Error('Backend /api/draft-predict unavailable (HTML response).');
        }

        const normalized = normalizePayload(payload);
        const extractedCells = extractCellsFromPayload(payload);
        const obj =
          payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : undefined;
        const summary = (obj?.summary as PredictionSummary | undefined) ?? null;
        const ctx = (obj?.context as { maskedNonForestWater?: number; message?: string } | undefined);

        setRawRecords(normalized);
        setServerCells(extractedCells.length > 0 ? extractedCells : null);
        setSummaryInfo(summary);

        const emptyMessage = summary?.message ?? ctx?.message;
        if (normalized.length === 0 && emptyMessage) {
          setEmptyRegionNote(emptyMessage);
        }
        const maskedVal =
          summary?.masked_nonvegetated_or_water ?? ctx?.maskedNonForestWater ?? 0;
        const maskedSuffix = maskedVal > 0 ? ` (${maskedVal} water/bare masked)` : '';
        const cellCount = extractedCells.length > 0 ? extractedCells.length : buildChoroplethCells(normalized).length;
        setSourceNote(
          `v4 Arslanbob ML live · ${cellCount} zones (${normalized.length} pixels) in ${shape.areaHa.toFixed(1)} ha${maskedSuffix}`
        );
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        void err;

        // Automatic fallback: filter the currently loaded dataset (or load /predictions.csv if empty)
        try {
          let sourceRecords = allLoadedRecords;
          if (sourceRecords.length === 0) {
            const csvRes = await fetch('/predictions.csv', { signal: controller.signal });
            if (!csvRes.ok) {
              throw new Error(`Fallback CSV HTTP ${csvRes.status}`);
            }
            const csvText = await csvRes.text();
            if (controller.signal.aborted) return;
            sourceRecords = parseCsvToRecords(csvText);
            setAllLoadedRecords(sourceRecords);
          }
          const inside = filterRecordsInShape(sourceRecords, shape.vertices);
          setRawRecords(inside);
          setSourceNote(`Filtered ${inside.length} of ${sourceRecords.length} loaded points inside shape`);
        } catch (fallbackErr: unknown) {
          if (controller.signal.aborted) return;
          const inside = filterRecordsInShape(allLoadedRecords, shape.vertices);
          setRawRecords(inside);
          setErrorMsg(
            fallbackErr instanceof Error
              ? fallbackErr.message
              : 'Unable to reach /api/draft-predict or /predictions.csv.'
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsPredicting(false);
        }
      }
    },
    [allLoadedRecords]
  );

  const handleClearShape = useCallback(() => {
    if (predictAbortRef.current) {
      predictAbortRef.current.abort();
      predictAbortRef.current = null;
    }
    setActiveShape(null);
    setGuardrail(null);
    setSelectedId(null);
    setServerCells(null);
    setSummaryInfo(null);
    setIsPredicting(false);
    setErrorMsg(null);
    setEmptyRegionNote(null);
    setRawRecords(allLoadedRecords);
    setSourceNote(
      allLoadedRecords.length > 0
        ? `predictions.csv (${allLoadedRecords.length} points)`
        : 'Ready'
    );
  }, [allLoadedRecords]);

  const handleZoomToData = useCallback(() => {
    handleClearShape();
    if (allLoadedRecords.length > 0) {
      setFitBoundsTrigger((n) => n + 1);
    }
  }, [handleClearShape, allLoadedRecords.length]);

  const handleLoadManualFile = useCallback(async (file: File) => {
    setErrorMsg(null);
    setEmptyRegionNote(null);
    try {
      const text = await file.text();
      const parsed = normalizePayload(text);
      const uploadedCells = extractCellsFromPayload(text);
      if (parsed.length === 0 && uploadedCells.length === 0) {
        throw new Error(
          'No valid rows found. Upload pixels.csv / predictions.csv or cells.geojson.'
        );
      }
      setAllLoadedRecords(parsed);
      setRawRecords(parsed);
      setServerCells(uploadedCells.length > 0 ? uploadedCells : null);
      setSummaryInfo(null);
      setActiveShape(null);
      setGuardrail(null);
      setSelectedId(null);
      setShowMlLayer(true);
      setIsPipelineOpen(false);
      setSourceNote(`${file.name} (${uploadedCells.length > 0 ? `${uploadedCells.length} zones` : `${parsed.length} pixels`})`);
      setFitBoundsTrigger((n) => n + 1);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to parse uploaded file.');
    }
  }, []);

  const handleExportCsv = useCallback(() => {
    if (displayedRecords.length === 0 || guardrail?.state === 'blocked') return;
    triggerDownload('pixels.csv', serializeToCsv(displayedRecords), 'text/csv;charset=utf-8');
  }, [displayedRecords, guardrail?.state]);

  const handleExportGeoJson = useCallback(() => {
    if (displayedCells.length === 0 || guardrail?.state === 'blocked') return;
    triggerDownload(
      'cells.geojson',
      serializeCellsToGeoJson(displayedCells),
      'application/geo+json;charset=utf-8'
    );
  }, [displayedCells, guardrail?.state]);

  const canExport = displayedRecords.length > 0 && guardrail?.state !== 'blocked';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Responsive Single/Two-Row Header (never clips on mobile) */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 sm:w-8 sm:h-8 rounded bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Trees className="w-4 h-4 text-emerald-400" />
          </div>
          <span className="text-sm font-bold tracking-tight text-slate-900 truncate">
            Deforestation Risk Workbench
          </span>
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
            onClick={() => setIsPipelineOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-700" />
            Pipeline &amp; Guide
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Load CSV/JSON
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!canExport}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>

          <button
            type="button"
            onClick={handleExportGeoJson}
            disabled={!canExport}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            GeoJSON
          </button>
        </div>
      </header>

      {/* Quiet Unboxed Summary Strip */}
      <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-1.5 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
          <span className="text-slate-900 font-medium">{sourceNote}</span>
          <span className="text-slate-300">·</span>
          <span>High: {counts.high}</span>
          <span className="text-slate-300">·</span>
          <span>Medium: {counts.medium}</span>
          <span className="text-slate-300">·</span>
          <span>Low: {counts.low}</span>
        </div>
        <div className="font-mono text-slate-500">
          {activeShape
            ? `Drawn ROI: ${activeShape.areaHa.toFixed(1)} ha`
            : 'Click any zone on the map to inspect its score reasoning'}
        </div>
      </div>

      {errorMsg && (
        <div className="mx-4 sm:mx-6 mt-3 px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-900">
          {errorMsg}
        </div>
      )}

      {/* Main Single-Canvas Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto p-4 sm:p-5 space-y-4">
        <InteractiveMap
          records={displayedRecords}
          cells={displayedCells}
          activeShape={activeShape}
          guardrail={guardrail}
          selectedId={selectedId}
          showMlLayer={showMlLayer}
          hideLikelyWater={hideLikelyWater}
          hiddenWaterCount={hiddenWaterCount}
          isPredicting={isPredicting}
          fitBoundsTrigger={fitBoundsTrigger}
          onToggleMlLayer={setShowMlLayer}
          onToggleHideLikelyWater={setHideLikelyWater}
          onShapeDrawn={handleShapeDrawn}
          onClearShape={handleClearShape}
          onSelectRecord={(r) => setSelectedId(r.id)}
        />

        {summaryInfo?.warnings && summaryInfo.warnings.length > 0 && displayedRecords.length > 0 && (
          <div className="bg-slate-100 border border-slate-300 rounded-md px-3.5 py-2 text-xs text-slate-700 flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {summaryInfo.warnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          </div>
        )}

        {activeShape &&
          !isPredicting &&
          guardrail?.state !== 'blocked' &&
          displayedRecords.length === 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-md px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
              <span>
                {emptyRegionNote ??
                  `0 baseline forest pixels fell inside this ${activeShape.areaHa.toFixed(1)} ha box (no pixels met ndvi2020 >= 0.30 and ndwi <= 0, or the live satellite query fell back to ${allLoadedRecords.length.toLocaleString()} pre-loaded points).`}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleZoomToData}
                  className="px-2.5 py-1 rounded border border-amber-300 bg-white text-amber-900 font-medium hover:bg-amber-100"
                >
                  Zoom to Scored Points
                </button>
                <button
                  type="button"
                  onClick={handleClearShape}
                  className="px-2.5 py-1 rounded bg-amber-900 text-white font-medium hover:bg-amber-800"
                >
                  Show All Points
                </button>
              </div>
            </div>
          )}

        {/* Selected Point Reasoning Panel (shown cleanly when a dot/row is clicked) */}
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
                  NDVI {selectedRecord.ndvi2020.toFixed(3)} → {selectedRecord.ndvi2025.toFixed(3)}{' '}
                  {selectedRecord.predicted_label_lost !== null
                    ? `(class: ${selectedRecord.predicted_label_lost === 1 ? '1 · Loss' : '0 · Stable'})`
                    : `(pred 2030: ${(selectedRecord.predicted_ndvi_2030 ?? selectedRecord.ndvi2025).toFixed(3)})`}{' '}
                  · Slope: {selectedRecord.qiyalik.toFixed(1)}°
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close reasoning panel"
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
          records={displayedRecords}
          selectedId={selectedId}
          isBlocked={guardrail?.state === 'blocked'}
          onSelectRecord={(r) => setSelectedId(r.id)}
        />
      </main>

      <PipelineDrawer
        isOpen={isPipelineOpen}
        onClose={() => setIsPipelineOpen(false)}
        onUploadCsvClick={() => fileInputRef.current?.click()}
      />
    </div>
  );
}

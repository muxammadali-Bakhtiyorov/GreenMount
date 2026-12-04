import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Download,
  FileText,
  HelpCircle,
  Info,
  Loader2,
  Map as MapIcon,
  MoreVertical,
  Trees,
} from 'lucide-react';
import { AreaInfoPage } from './components/AreaInfoPage';
import {
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
  InteractiveMap,
  type BasemapMode,
  type DrawMode,
  type MapViewport,
} from './components/InteractiveMap';
import { PipelineDrawer } from './components/PipelineDrawer';
import {
  NDVI_ELIGIBILITY_THRESHOLD,
  UnifiedAnalysisPanel,
  type UnifiedRiskSummary,
} from './components/UnifiedAnalysisPanel';
import { translations, type Language } from './lib/i18n';
import {
  decodeCompactPixels,
  EMPTY_AREA_MESSAGE,
  estimateAreaPixelsAt30m,
  evaluateAreaGuardrail,
  serializeCellsToGeoJson,
  serializePixelsCsv,
  toPredictionRecords,
  triggerDownload,
  type CompactPixelTuple,
} from './lib/predictions';
import {
  analyzeShapeWith2030Dataset,
  computeRegionTierBreakdowns,
  loadHighRiskPixels,
  loadRegionSummary,
  loadRiskGrid1Km,
  REGION_META,
  serializeGrid1KmToCsv,
  serializeGrid1KmToGeoJson,
  serializeHighRiskPixelsToCsv,
  TIER_COLORS,
} from './lib/risk2030Data';
import {
  scoreNdviRasterClientSide,
  type ClientMlRiskResult,
} from './lib/mlModel2030';
import { isPointInUzbekistan } from './lib/uzBoundary';
import type { ScoredPixelRow } from './lib/risk_model.js';
import type {
  ChoroplethCellFeature,
  DrawnShape,
  GuardrailEvaluation,
  PredictionRecord,
  PredictionSummary,
} from './types/deforestation';
import type {
  AppPage,
  NdviAnalyzeResult,
  NdviQueryParams,
} from './types/ndvi';
import type {
  GridColorMetric,
  HighRiskPixel,
  RegionId,
  RegionSummaryRow,
  RiskGridCell1Km,
  RiskTier,
} from './types/risk2030';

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
  if (
    typeof window !== 'undefined' &&
    (window.location.hash === '#area-info' || window.location.hash === '#reports')
  ) {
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
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const lastGatedKeyRef = useRef<string>('');

  const [lang, setLang] = useState<Language>('en');
  const [page, setPageState] = useState<AppPage>(readInitialPage);

  // 2025 -> 2030 Vegetation Loss Risk Dataset State
  const [regionSummaries, setRegionSummaries] = useState<RegionSummaryRow[]>([]);
  const [gridCells1Km, setGridCells1Km] = useState<RiskGridCell1Km[]>([]);
  const [highRiskPixels, setHighRiskPixels] = useState<HighRiskPixel[]>([]);
  const [isLoadingGrid, setIsLoadingGrid] = useState<boolean>(true);
  const [isLoadingHotspots, setIsLoadingHotspots] = useState<boolean>(false);
  const [datasetError, setDatasetError] = useState<string | null>(null);

  const [selectedRegion, setSelectedRegion] = useState<RegionId | 'all'>('all');
  const [reportRegion, setReportRegion] = useState<RegionId>('arslanbob');
  const [fitRegionTrigger, setFitRegionTrigger] = useState<number>(0);
  const [gridMetric, setGridMetric] = useState<GridColorMetric>('cell_tier');
  // Clean map by default: both territorial layers OFF on initial load
  const [showGridLayer, setShowGridLayer] = useState<boolean>(false);
  const [showHighRiskLayer, setShowHighRiskLayer] = useState<boolean>(false);
  const [, setSelectedGridCell] = useState<RiskGridCell1Km | null>(null);
  const [selectedHotspotPixel, setSelectedHotspotPixel] = useState<HighRiskPixel | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lon: number;
    zoom?: number;
    trigger: number;
  } | null>(null);

  const setPage = useCallback((next: AppPage) => {
    setPageState(next);
    if (typeof window !== 'undefined') {
      const targetHash = next === 'area-info' ? '#reports' : '';
      if (window.location.hash !== targetHash) {
        window.history.pushState(
          null,
          '',
          targetHash || window.location.pathname + window.location.search
        );
      }
    }
  }, []);

  useEffect(() => {
    const onHashOrPop = () => {
      const h = window.location.hash;
      setPageState(h === '#area-info' || h === '#reports' ? 'area-info' : 'workbench');
    };
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    return () => {
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, []);

  // Load region_summary.csv & risk_grid_1km.csv on startup
  useEffect(() => {
    let cancelled = false;
    setIsLoadingGrid(true);
    Promise.all([loadRegionSummary(), loadRiskGrid1Km()])
      .then(([summaries, grid]) => {
        if (cancelled) return;
        setRegionSummaries(summaries);
        setGridCells1Km(grid);
        setDatasetError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setDatasetError(
          err instanceof Error ? err.message : 'Unable to load 2025→2030 risk datasets.'
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingGrid(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const ensureHighRiskPixelsLoaded = useCallback(async () => {
    if (highRiskPixels.length > 0 || isLoadingHotspots) return;
    setIsLoadingHotspots(true);
    try {
      const pixels = await loadHighRiskPixels();
      setHighRiskPixels(pixels);
    } catch (err: unknown) {
      setDatasetError(
        err instanceof Error ? err.message : 'Unable to load high_risk_pixels.csv.'
      );
    } finally {
      setIsLoadingHotspots(false);
    }
  }, [highRiskPixels.length, isLoadingHotspots]);

  const handleToggleHighRiskLayer = useCallback(
    (next: boolean) => {
      setShowHighRiskLayer(next);
      if (next) {
        void ensureHighRiskPixelsLoaded();
      }
    },
    [ensureHighRiskPixelsLoaded]
  );

  const handleChangeGridMetric = useCallback(
    (metric: GridColorMetric) => {
      setGridMetric(metric);
      if (metric === 'max_risk') {
        void ensureHighRiskPixelsLoaded();
      }
    },
    [ensureHighRiskPixelsLoaded]
  );

  const handleToggleGridLayer = useCallback(
    (next: boolean) => {
      setShowGridLayer(next);
      if (next && gridMetric === 'max_risk') {
        void ensureHighRiskPixelsLoaded();
      }
    },
    [gridMetric, ensureHighRiskPixelsLoaded]
  );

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

  const handleSelectRegion = useCallback(
    (region: RegionId | 'all') => {
      setSelectedRegion(region);
      setSelectedGridCell(null);
      setSelectedHotspotPixel(null);
      if (region !== 'all') {
        if (ndviAbortRef.current) {
          ndviAbortRef.current.abort();
          ndviAbortRef.current = null;
        }
        setActiveShape(null);
        setNdviResult(null);
        setNdviErrorMsg(null);
        setIsNdviAnalyzing(false);
        setGuardrail(null);
        lastGatedKeyRef.current = '';
        setReportRegion(region);
        setShowGridLayer(true);
      } else if (!activeShape) {
        setShowGridLayer(false);
        setShowHighRiskLayer(false);
      }
      setFitRegionTrigger((n) => n + 1);
    },
    [activeShape]
  );

  const handleViewportChange = useCallback((vp: MapViewport) => {
    setMapViewport(vp);
  }, []);

  // Custom ROI 30 m Risk state (optional fallback)
  const [records, setRecords] = useState<PredictionRecord[]>([]);
  const [cells, setCells] = useState<ChoroplethCellFeature[]>([]);
  const [summary, setSummary] = useState<PredictionSummary | null>(null);
  const [guardrail, setGuardrail] = useState<GuardrailEvaluation | null>(null);
  const [showMlLayer, setShowMlLayer] = useState<boolean>(true);
  const [isPredicting, setIsPredicting] = useState<boolean>(false);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [riskErrorMsg, setRiskErrorMsg] = useState<string | null>(null);

  // Current NDVI state (default to leaf-on summer window for montane vegetation screening)
  const [ndviParams, setNdviParams] = useState<NdviQueryParams>({
    startDate: '2025-06-01',
    endDate: '2025-08-31',
    maxCloud: 25,
    baselineYear: null,
  });
  const [ndviResult, setNdviResult] = useState<NdviAnalyzeResult | null>(null);
  const [isNdviAnalyzing, setIsNdviAnalyzing] = useState<boolean>(false);
  const [ndviErrorMsg, setNdviErrorMsg] = useState<string | null>(null);
  const [showNdviLayer, setShowNdviLayer] = useState<boolean>(true);
  const [showDeclineLayer] = useState<boolean>(true);
  const [downloadingFormat, setDownloadingFormat] = useState<'ndvi' | 's2' | 'diff' | null>(null);

  // Panels & Menus
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);
  const [isMobileSheetExpanded, setIsMobileSheetExpanded] = useState<boolean>(false);

  useEffect(() => {
    if (!isExportOpen && !isMobileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (isExportOpen && exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setIsExportOpen(false);
      }
      if (isMobileMenuOpen && mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setIsMobileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExportOpen(false);
        setIsMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isExportOpen, isMobileMenuOpen]);

  const tierBreakdowns = useMemo(
    () => computeRegionTierBreakdowns(gridCells1Km),
    [gridCells1Km]
  );

  const filteredGridCells = useMemo(() => {
    if (selectedRegion === 'all') return gridCells1Km;
    return gridCells1Km.filter((c) => c.region === selectedRegion);
  }, [gridCells1Km, selectedRegion]);

  const uzGridCells1Km = useMemo(
    () => gridCells1Km.filter((c) => isPointInUzbekistan(c.cell_lon, c.cell_lat)),
    [gridCells1Km]
  );

  const uzHighRiskPixels = useMemo(
    () => highRiskPixels.filter((p) => isPointInUzbekistan(p.lon, p.lat)),
    [highRiskPixels]
  );

  // 2025->2030 ML Dataset analysis scoped to the user's drawn Box or Polygon inside Uzbekistan
  const shapeAnalysis = useMemo(() => {
    if (!activeShape || uzGridCells1Km.length === 0) return null;
    return analyzeShapeWith2030Dataset(activeShape, uzGridCells1Km, uzHighRiskPixels);
  }, [activeShape, uzGridCells1Km, uzHighRiskPixels]);

  const gridTierCounts = useMemo(() => {
    if (activeShape && shapeAnalysis) {
      return {
        high: shapeAnalysis.tierCounts.High,
        elevated: shapeAnalysis.tierCounts.Elevated,
        medium: shapeAnalysis.tierCounts.Medium,
        low: shapeAnalysis.tierCounts.Low,
        total: shapeAnalysis.cellCount,
        pixels: shapeAnalysis.totalPixels,
      };
    }
    let high = 0;
    let elevated = 0;
    let medium = 0;
    let low = 0;
    let pixels = 0;
    for (const c of filteredGridCells) {
      pixels += c.pixels;
      if (c.cell_tier === 'High') high++;
      else if (c.cell_tier === 'Elevated') elevated++;
      else if (c.cell_tier === 'Medium') medium++;
      else low++;
    }
    return { high, elevated, medium, low, total: filteredGridCells.length, pixels };
  }, [activeShape, shapeAnalysis, filteredGridCells]);

  const [, setSelectedIdState] = useState<string | null>(null);
  const setSelectedId = setSelectedIdState;

  const isShapeNdviEligible = Boolean(
    ndviResult?.status === 'ok' && ndviResult.stats.mean >= NDVI_ELIGIBILITY_THRESHOLD
  );

  const hasRegionOverlap = Boolean(
    shapeAnalysis && (shapeAnalysis.cellCount > 0 || shapeAnalysis.highPixelCount > 0)
  );

  const gatedShapeAnalysis = isShapeNdviEligible ? shapeAnalysis : null;

  const clientMlResult = useMemo<ClientMlRiskResult | null>(() => {
    if (!activeShape || !isShapeNdviEligible || hasRegionOverlap) return null;
    if (!ndviResult || ndviResult.status !== 'ok') return null;
    return scoreNdviRasterClientSide(ndviResult, activeShape);
  }, [activeShape, isShapeNdviEligible, hasRegionOverlap, ndviResult]);

  const unifiedRiskSummary = useMemo<UnifiedRiskSummary | null>(() => {
    const pickOverallTier = (
      counts: Record<RiskTier, number>,
      totalCells: number,
      topRiskPct: number
    ): RiskTier => {
      if (totalCells === 0) return 'Low';
      const highShareCells = (counts.High / totalCells) * 100;
      const highElevCells = ((counts.High + counts.Elevated) / totalCells) * 100;
      const medPlusCells = ((counts.High + counts.Elevated + counts.Medium) / totalCells) * 100;
      if (counts.High > 0 && (highShareCells >= 20 || topRiskPct >= 15)) return 'High';
      if (counts.High + counts.Elevated > 0 && (highElevCells >= 25 || topRiskPct >= 8)) {
        return 'Elevated';
      }
      if (medPlusCells >= 25 || highElevCells >= 5) return 'Medium';
      return 'Low';
    };

    if (activeShape && shapeAnalysis && hasRegionOverlap) {
      const cellCount = shapeAnalysis.cellCount;
      const highElevPct =
        cellCount > 0
          ? ((shapeAnalysis.tierCounts.High + shapeAnalysis.tierCounts.Elevated) / cellCount) * 100
          : 0;
      const topRiskPct = shapeAnalysis.highSharePct;
      const overallTier = pickOverallTier(shapeAnalysis.tierCounts, cellCount, topRiskPct);
      return {
        overallTier,
        highElevPct,
        topRiskPct,
        regionLabels: shapeAnalysis.regions.map((r) =>
          lang === 'uz' ? REGION_META[r].labelUz : REGION_META[r].label
        ),
        multiRegion: shapeAnalysis.regions.length > 1,
        hasRegionOverlap: true,
        source: 'atlas',
        meanRisk: shapeAnalysis.meanRisk,
        scoredPixels: shapeAnalysis.totalPixels,
      };
    }

    if (activeShape && !hasRegionOverlap && clientMlResult) {
      return {
        overallTier: clientMlResult.overallTier,
        highElevPct: clientMlResult.highElevPct,
        topRiskPct: clientMlResult.highSharePct,
        regionLabels: ndviResult?.meta.regionLabel ? [ndviResult.meta.regionLabel] : [],
        multiRegion: false,
        hasRegionOverlap: false,
        source: 'client-ml',
        meanRisk: clientMlResult.meanRisk,
        maxRisk: clientMlResult.maxRisk,
        scoredPixels: clientMlResult.scoredPixels,
        tierCounts: clientMlResult.tierCounts,
      };
    }

    if (selectedRegion !== 'all' && filteredGridCells.length > 0) {
      let totalPx = 0;
      let weightedHighShare = 0;
      const tierCounts: Record<RiskTier, number> = { Low: 0, Medium: 0, Elevated: 0, High: 0 };
      for (const c of filteredGridCells) {
        tierCounts[c.cell_tier] += 1;
        totalPx += c.pixels;
        weightedHighShare += c.high_share * c.pixels;
      }
      const cellCount = filteredGridCells.length;
      const highElevPct = ((tierCounts.High + tierCounts.Elevated) / cellCount) * 100;
      const topRiskPct = totalPx > 0 ? (weightedHighShare / totalPx) * 100 : 0;
      const overallTier = pickOverallTier(tierCounts, cellCount, topRiskPct);
      const regMeta = REGION_META[selectedRegion];
      return {
        overallTier,
        highElevPct,
        topRiskPct,
        regionLabels: [lang === 'uz' ? regMeta.labelUz : regMeta.label],
        multiRegion: false,
        hasRegionOverlap: true,
        source: 'atlas',
      };
    }

    return null;
  }, [
    activeShape,
    shapeAnalysis,
    hasRegionOverlap,
    clientMlResult,
    ndviResult?.meta.regionLabel,
    selectedRegion,
    filteredGridCells,
    lang,
  ]);

  // Step 2 gate: once Step 1 Current NDVI finishes for a drawn shape,
  // turn on risk overlays ONLY if mean NDVI >= 0.45 (atlas inside 6 regions, client-side ML outside).
  useEffect(() => {
    if (!activeShape || isNdviAnalyzing) return;
    if (!ndviResult && !ndviErrorMsg) return;

    const gateKey = `${activeShape.id}|${ndviParams.startDate}|${ndviParams.endDate}|${ndviParams.maxCloud}|${ndviResult?.status ?? 'err'}|${ndviResult?.status === 'ok' ? ndviResult.stats.mean.toFixed(3) : 'na'}|${hasRegionOverlap ? 'atlas' : 'client'}`;
    if (lastGatedKeyRef.current === gateKey) return;
    lastGatedKeyRef.current = gateKey;

    if (isShapeNdviEligible) {
      setShowGridLayer(true);
      setShowHighRiskLayer(false);
      setShowNdviLayer(false);
    } else {
      setShowGridLayer(false);
      setShowHighRiskLayer(false);
      setShowNdviLayer(true);
    }
  }, [
    activeShape,
    isNdviAnalyzing,
    ndviResult,
    ndviErrorMsg,
    ndviParams.startDate,
    ndviParams.endDate,
    ndviParams.maxCloud,
    isShapeNdviEligible,
    hasRegionOverlap,
  ]);

  const warnings = summary?.warnings ?? [];
  const hasUntestedWarning = warnings.some(
    (w) => w.toLowerCase().includes('untested') || w.toLowerCase().includes('outside the range')
  );

  // Live Custom ROI 30 m Prediction execution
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
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      setRecords([]);
      setCells([]);
      setSummary(null);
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

  const startSequentialAnalysis = useCallback(
    (shape: DrawnShape, shouldFitShape: boolean) => {
      if (drawDebounceRef.current !== null) {
        window.clearTimeout(drawDebounceRef.current);
        drawDebounceRef.current = null;
      }
      lastGatedKeyRef.current = '';

      setActiveShape(shape);
      setSelectedGridCell(null);
      setSelectedHotspotPixel(null);
      // Keep territorial risk layers OFF while Step 1 checks Current NDVI greenness
      setShowGridLayer(false);
      setShowHighRiskLayer(false);
      setShowNdviLayer(true);
      void ensureHighRiskPixelsLoaded();

      const areaKm2 = shape.areaHa / 100;
      const ndviGuardrail: GuardrailEvaluation =
        areaKm2 > 400
          ? {
              state: 'blocked',
              areaKm2,
              estimatedPixels: estimateAreaPixelsAt30m(shape.areaHa),
              message: `Area too large (${areaKm2.toFixed(1)} km² > 400 km² limit for Sentinel-2 NDVI check). Draw a smaller box or polygon.`,
            }
          : {
              state: 'nominal',
              areaKm2,
              estimatedPixels: estimateAreaPixelsAt30m(shape.areaHa),
              message: `Area ${areaKm2.toFixed(2)} km².`,
            };

      setGuardrail(ndviGuardrail);
      setRiskErrorMsg(null);
      setNdviErrorMsg(null);
      setEmptyMessage(null);
      setRecords([]);
      setCells([]);
      setSummary(null);
      setNdviResult(null);

      if (shouldFitShape) {
        setFitShapeTrigger((n) => n + 1);
      }

      if (ndviGuardrail.state !== 'blocked') {
        void executeNdviAnalyze(shape, ndviParams);
      }
    },
    [ensureHighRiskPixelsLoaded, executeNdviAnalyze, ndviParams]
  );

  const handleShapeDrawn = useCallback(
    (shape: DrawnShape) => {
      startSequentialAnalysis(shape, false);
    },
    [startSequentialAnalysis]
  );

  const handleApplyGeoJsonShape = useCallback(
    (shape: DrawnShape) => {
      startSequentialAnalysis(shape, true);
    },
    [startSequentialAnalysis]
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
    lastGatedKeyRef.current = '';
    setActiveShape(null);
    setGuardrail(null);
    setSelectedId(null);
    setSelectedGridCell(null);
    setSelectedHotspotPixel(null);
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
    if (selectedRegion === 'all') {
      setShowGridLayer(false);
      setShowHighRiskLayer(false);
    }
  }, [selectedRegion]);

  const handleExportGridCsv = useCallback(() => {
    const cellsToExport =
      activeShape && gatedShapeAnalysis && gatedShapeAnalysis.cellCount > 0
        ? gatedShapeAnalysis.cells
        : filteredGridCells;
    if (cellsToExport.length === 0) return;
    setIsExportOpen(false);
    const suffix =
      activeShape && gatedShapeAnalysis && gatedShapeAnalysis.cellCount > 0
        ? 'selection'
        : selectedRegion === 'all'
          ? 'all'
          : selectedRegion;
    triggerDownload(
      `risk_grid_1km_${suffix}.csv`,
      serializeGrid1KmToCsv(cellsToExport),
      'text/csv;charset=utf-8'
    );
  }, [activeShape, gatedShapeAnalysis, filteredGridCells, selectedRegion]);

  const handleExportGridGeoJson = useCallback(() => {
    const cellsToExport =
      activeShape && gatedShapeAnalysis && gatedShapeAnalysis.cellCount > 0
        ? gatedShapeAnalysis.cells
        : filteredGridCells;
    if (cellsToExport.length === 0) return;
    setIsExportOpen(false);
    const suffix =
      activeShape && gatedShapeAnalysis && gatedShapeAnalysis.cellCount > 0
        ? 'selection'
        : selectedRegion === 'all'
          ? 'all'
          : selectedRegion;
    triggerDownload(
      `risk_grid_1km_${suffix}.geojson`,
      serializeGrid1KmToGeoJson(cellsToExport),
      'application/geo+json;charset=utf-8'
    );
  }, [activeShape, gatedShapeAnalysis, filteredGridCells, selectedRegion]);

  const handleExportHighRiskCsv = useCallback(() => {
    const subset =
      activeShape && gatedShapeAnalysis
        ? gatedShapeAnalysis.highRiskPixels
        : selectedRegion === 'all'
          ? highRiskPixels
          : highRiskPixels.filter((p) => p.region === selectedRegion);
    if (subset.length === 0) return;
    setIsExportOpen(false);
    const suffix =
      activeShape && gatedShapeAnalysis
        ? 'selection'
        : selectedRegion === 'all'
          ? 'all'
          : selectedRegion;
    triggerDownload(
      `high_risk_pixels_${suffix}.csv`,
      serializeHighRiskPixelsToCsv(subset),
      'text/csv;charset=utf-8'
    );
  }, [activeShape, gatedShapeAnalysis, highRiskPixels, selectedRegion]);

  const handleExportCsv = useCallback(() => {
    if (guardrail?.state === 'blocked') return;
    if (records.length > 0) {
      setIsExportOpen(false);
      triggerDownload('roi_pixels.csv', serializePixelsCsv(records), 'text/csv;charset=utf-8');
      return;
    }
    if (clientMlResult && clientMlResult.samplePixels.length > 0) {
      setIsExportOpen(false);
      const header = 'lon,lat,ndvi2025,risk_score,tier';
      const rows = clientMlResult.samplePixels.map(
        (p) => `${p.lon},${p.lat},${p.ndvi2025.toFixed(4)},${p.risk_score.toFixed(4)},${p.tier}`
      );
      triggerDownload('client_ml_pixels.csv', [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
    }
  }, [records, clientMlResult, guardrail?.state]);

  const handleExportGeoJson = useCallback(() => {
    if (cells.length === 0 || guardrail?.state === 'blocked') return;
    setIsExportOpen(false);
    triggerDownload(
      'roi_cells.geojson',
      serializeCellsToGeoJson(cells),
      'application/geo+json;charset=utf-8'
    );
  }, [cells, guardrail?.state]);

  const canExportGrid = activeShape
    ? Boolean(gatedShapeAnalysis && gatedShapeAnalysis.cellCount > 0)
    : filteredGridCells.length > 0;
  const canExportHighRisk = activeShape
    ? Boolean(gatedShapeAnalysis && gatedShapeAnalysis.highPixelCount > 0)
    : highRiskPixels.length > 0;
  const canExportCsv =
    (records.length > 0 || Boolean(clientMlResult && clientMlResult.samplePixels.length > 0)) &&
    guardrail?.state !== 'blocked';
  const canExportGeoJson = cells.length > 0 && guardrail?.state !== 'blocked';
  const canExportAny = canExportGrid || canExportHighRisk || canExportCsv || canExportGeoJson;
  const t = translations[lang];

  const selectedRegionLabel =
    selectedRegion !== 'all'
      ? lang === 'uz'
        ? REGION_META[selectedRegion].labelUz
        : REGION_META[selectedRegion].label
      : null;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* 3-Zone Header (56px compact native mobile bar <768px; 3-zone bar on md+) */}
      <header className="sticky top-0 z-30 h-14 md:h-auto bg-white border-b border-slate-200 px-3 sm:px-6 md:py-2.5 flex items-center justify-between gap-2 md:gap-8">
        {/* Zone 1: Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setPage('workbench');
          }}
          className="inline-flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <span className="w-7 h-7 rounded bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Trees className="w-4 h-4 text-emerald-400" />
          </span>
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            {t.appTitle}
          </span>
        </a>

        {/* Zone 2: Desktop Navigation Links (hidden on < 768px; moved into overflow menu on mobile) */}
        <nav className="hidden md:flex items-center gap-3 overflow-x-auto">
          <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs shrink-0">
            <button
              type="button"
              onClick={() => setPage('workbench')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 ${
                page === 'workbench'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              {t.map}
            </button>
            <button
              type="button"
              onClick={() => setPage('area-info')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 ${
                page === 'area-info'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              {t.areaInfo}
            </button>
          </div>
        </nav>

        {/* Zone 3 (Desktop): Actions */}
        <div className="hidden md:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'uz' : 'en')}
            className="px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            title="Switch Language / Tilni O'zgartirish"
          >
            {lang === 'en' ? "O'zbekcha" : 'English'}
          </button>

          {page === 'workbench' && (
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
                {t.export}
                <ChevronDown className="w-3.5 h-3.5 opacity-80" />
              </button>

              {isExportOpen && canExportAny && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-md shadow-lg py-1 z-50 text-xs"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportGridCsv}
                    disabled={!canExportGrid}
                    className="w-full text-left px-3 py-1.5 text-slate-800 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-between"
                  >
                    <span>{t.gridCsv}</span>
                    <span className="font-mono text-[10px] text-slate-400">.csv</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportGridGeoJson}
                    disabled={!canExportGrid}
                    className="w-full text-left px-3 py-1.5 text-slate-800 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-between"
                  >
                    <span>{t.gridGeoJson}</span>
                    <span className="font-mono text-[10px] text-slate-400">.geojson</span>
                  </button>
                  {canExportHighRisk && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleExportHighRiskCsv}
                      className="w-full text-left px-3 py-1.5 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>{t.highRiskCsv}</span>
                      <span className="font-mono text-[10px] text-slate-400">.csv</span>
                    </button>
                  )}
                  {(canExportCsv || canExportGeoJson) && (
                    <div className="my-1 border-t border-slate-100" />
                  )}
                  {canExportCsv && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleExportCsv}
                      className="w-full text-left px-3 py-1.5 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>{t.pixelsCsv} (ROI)</span>
                      <span className="font-mono text-[10px] text-slate-400">.csv</span>
                    </button>
                  )}
                  {canExportGeoJson && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleExportGeoJson}
                      className="w-full text-left px-3 py-1.5 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>{t.cellsGeoJson} (ROI)</span>
                      <span className="font-mono text-[10px] text-slate-400">.geojson</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsGuideOpen(true)}
            aria-label={t.guideTitle}
            title={t.guideTitle}
            className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors shrink-0"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>

        {/* Mobile Compact Actions (< 768px): UZ/EN toggle + Overflow Menu */}
        <div className="flex md:hidden items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'uz' : 'en')}
            className="min-w-[44px] h-9 px-2.5 text-xs font-bold rounded-lg border border-slate-300 bg-white text-slate-800 active:bg-slate-100 whitespace-nowrap"
            title="Switch Language / Tilni O'zgartirish"
          >
            {lang === 'en' ? 'UZ' : 'EN'}
          </button>

          <div ref={mobileMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen((v) => !v)}
              aria-label="More options"
              aria-expanded={isMobileMenuOpen}
              className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 active:bg-slate-100"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {isMobileMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-xl shadow-xl py-1.5 z-50 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPage('workbench');
                    setIsMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-3.5 py-2.5 flex items-center gap-2 font-medium ${
                    page === 'workbench' ? 'bg-slate-100 text-slate-950 font-semibold' : 'text-slate-700'
                  }`}
                >
                  <MapIcon className="w-4 h-4 text-slate-500" />
                  <span>{t.map}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPage('area-info');
                    setIsMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-3.5 py-2.5 flex items-center gap-2 font-medium ${
                    page === 'area-info' ? 'bg-slate-100 text-slate-950 font-semibold' : 'text-slate-700'
                  }`}
                >
                  <FileText className="w-4 h-4 text-slate-500" />
                  <span>{t.areaInfo}</span>
                </button>

                {page === 'workbench' && canExportAny && (
                  <>
                    <div className="my-1 border-t border-slate-100" />
                    <div className="px-3.5 py-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wide">
                      {t.export}
                    </div>
                    {canExportGrid && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            handleExportGridCsv();
                            setIsMobileMenuOpen(false);
                          }}
                          className="w-full text-left px-3.5 py-2 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                        >
                          <span>{t.gridCsv}</span>
                          <span className="font-mono text-[10px] text-slate-400">.csv</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            handleExportGridGeoJson();
                            setIsMobileMenuOpen(false);
                          }}
                          className="w-full text-left px-3.5 py-2 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                        >
                          <span>{t.gridGeoJson}</span>
                          <span className="font-mono text-[10px] text-slate-400">.geojson</span>
                        </button>
                      </>
                    )}
                    {canExportHighRisk && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          handleExportHighRiskCsv();
                          setIsMobileMenuOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                      >
                        <span>{t.highRiskCsv}</span>
                        <span className="font-mono text-[10px] text-slate-400">.csv</span>
                      </button>
                    )}
                    {canExportCsv && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          handleExportCsv();
                          setIsMobileMenuOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                      >
                        <span>{t.pixelsCsv} (ROI)</span>
                        <span className="font-mono text-[10px] text-slate-400">.csv</span>
                      </button>
                    )}
                    {canExportGeoJson && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          handleExportGeoJson();
                          setIsMobileMenuOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                      >
                        <span>{t.cellsGeoJson} (ROI)</span>
                        <span className="font-mono text-[10px] text-slate-400">.geojson</span>
                      </button>
                    )}
                  </>
                )}

                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIsGuideOpen(true);
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 text-slate-700 hover:bg-slate-50 flex items-center gap-2 font-medium"
                >
                  <HelpCircle className="w-4 h-4 text-slate-500" />
                  <span>{t.guideTitle}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {page === 'area-info' ? (
        <AreaInfoPage
          lang={lang}
          regionSummaries={regionSummaries}
          gridCells1Km={gridCells1Km}
          highRiskPixels={highRiskPixels}
          isLoadingHotspots={isLoadingHotspots}
          selectedHotspotPixelId={selectedHotspotPixel?.id ?? null}
          tierBreakdowns={tierBreakdowns}
          reportRegion={reportRegion}
          onChangeReportRegion={setReportRegion}
          onFocusRegionOnMap={(r) => {
            setPage('workbench');
            handleSelectRegion(r);
          }}
          onLoadHotspots={() => void ensureHighRiskPixelsLoaded()}
          onSelectPixelOnMap={(px) => {
            setSelectedHotspotPixel(px);
            setSelectedGridCell(null);
            setPage('workbench');
            setSelectedRegion(px.region);
            setShowGridLayer(true);
            setShowHighRiskLayer(true);
            setFocusTarget((prev) => ({
              lat: px.lat,
              lon: px.lon,
              zoom: 14,
              trigger: (prev?.trigger ?? 0) + 1,
            }));
          }}
          onOpenMethodology={() => setIsGuideOpen(true)}
          activeShape={activeShape}
          shapeAnalysis={gatedShapeAnalysis}
          clientMlResult={clientMlResult}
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
          {/* Clean Status Strip (desktop only so mobile map stays full-height) */}
          {!activeShape && selectedRegion === 'all' && (
            <div className="hidden md:flex bg-white border-b border-slate-200 px-4 sm:px-6 py-1.5 text-xs text-slate-600 items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {(isNdviAnalyzing || isPredicting || isLoadingGrid || isLoadingHotspots) && (
                  <Loader2 className="w-3.5 h-3.5 text-emerald-700 animate-spin" />
                )}
                <span>{t.cleanMapNote}</span>
              </div>
              <button
                type="button"
                onClick={() => setIsGuideOpen(true)}
                className="text-slate-500 hover:text-slate-900 font-medium whitespace-nowrap"
              >
                {t.guideTitle}
              </button>
            </div>
          )}

          {datasetError && (
            <div
              role="alert"
              className="mx-4 sm:mx-6 mt-3 px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-900"
            >
              {datasetError}
            </div>
          )}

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
                  <div className="font-semibold">{t.untestedNotice}</div>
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
                <span>{t.emptyAreaMessage}</span>
              </div>
              {activeShape && (
                <button
                  type="button"
                  onClick={handleClearShape}
                  className="px-2.5 py-1 rounded bg-slate-800 text-white font-medium hover:bg-slate-700 shrink-0"
                >
                  {t.clearShape}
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

          <main className="flex-1 w-full md:max-w-[1600px] md:mx-auto p-0 md:p-4">
            <div className="flex flex-col md:flex-row md:gap-4 items-stretch">
              <div key="persistent-map-stage" className="flex-1 min-w-0">
                <InteractiveMap
                  lang={lang}
                  gridCells1Km={uzGridCells1Km}
                  highRiskPixels={uzHighRiskPixels}
                  shapeAnalysis={gatedShapeAnalysis}
                  clientMlResult={clientMlResult}
                  selectedRegion={selectedRegion}
                  onSelectRegion={handleSelectRegion}
                  gridMetric={gridMetric}
                  onChangeGridMetric={handleChangeGridMetric}
                  hasMobileSheet={Boolean(activeShape || selectedRegion !== 'all')}
                  isMobileSheetExpanded={isMobileSheetExpanded}
                  showGridLayer={showGridLayer}
                  onToggleGridLayer={handleToggleGridLayer}
                  showHighRiskLayer={showHighRiskLayer}
                  onToggleHighRiskLayer={handleToggleHighRiskLayer}
                  isLoadingGrid={isLoadingGrid}
                  isLoadingHotspots={isLoadingHotspots}
                  fitRegionTrigger={fitRegionTrigger}
                  focusTarget={focusTarget}
                  onSelectGridCell={(cell) => {
                    setSelectedGridCell(cell);
                    setSelectedHotspotPixel(null);
                  }}
                  onSelectHighRiskPixel={(px) => {
                    setSelectedHotspotPixel(px);
                    setSelectedGridCell(null);
                  }}
                  records={records}
                  cells={cells}
                  ndviResult={ndviResult}
                  isNdviAnalyzing={isNdviAnalyzing}
                  activeShape={activeShape}
                  guardrail={guardrail}
                  showMlLayer={showMlLayer}
                  showNdviLayer={showNdviLayer}
                  showDeclineLayer={showDeclineLayer}
                  isPredicting={isPredicting}
                  fitBoundsTrigger={0}
                  fitShapeTrigger={fitShapeTrigger}
                  initialViewport={mapViewport}
                  onViewportChange={handleViewportChange}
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
                  onSelectRecord={(r) => setSelectedId(r.id)}
                />
              </div>

              {(activeShape || selectedRegion !== 'all') && (
                <UnifiedAnalysisPanel
                  lang={lang}
                  activeShape={activeShape}
                  selectedRegionLabel={selectedRegionLabel}
                  isNdviAnalyzing={isNdviAnalyzing}
                  ndviResult={ndviResult}
                  ndviErrorMsg={ndviErrorMsg}
                  ndviParams={ndviParams}
                  onChangeNdviParams={(next) => {
                    setNdviParams(next);
                    if (activeShape && (activeShape.areaHa / 100) <= 400) {
                      void executeNdviAnalyze(activeShape, next);
                    }
                  }}
                  onRetryNdvi={() => {
                    if (activeShape && (activeShape.areaHa / 100) <= 400) {
                      void executeNdviAnalyze(activeShape, ndviParams);
                    }
                  }}
                  downloadingFormat={downloadingFormat}
                  onDownloadGeoTiff={(fmt) => void handleDownloadGeoTiff(fmt)}
                  riskSummary={unifiedRiskSummary}
                  onOpenRegionalReport={() => {
                    if (shapeAnalysis?.regions[0]) {
                      setReportRegion(shapeAnalysis.regions[0]);
                    } else if (selectedRegion !== 'all') {
                      setReportRegion(selectedRegion);
                    }
                    setPage('area-info');
                  }}
                  onClear={() => {
                    if (activeShape) handleClearShape();
                    else handleSelectRegion('all');
                  }}
                  onMobileSheetExpandChange={setIsMobileSheetExpanded}
                />
              )}
            </div>
          </main>
        </>
      )}

      <PipelineDrawer
        lang={lang}
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
      />
    </div>
  );
}

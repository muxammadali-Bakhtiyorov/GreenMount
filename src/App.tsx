import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronDown,
  Download,
  FileText,
  HelpCircle,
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
  UnifiedAnalysisPanel,
  type UnifiedRiskSummary,
} from './components/UnifiedAnalysisPanel';
import { WatchlistDrawer } from './components/WatchlistDrawer';
import {
  buildFieldRoute,
  extractHotspotsFromAtlas,
  extractHotspotsFromClientMl,
  serializeFieldRouteToGeoJson,
  serializeFieldRouteToGpx,
  serializeFieldRouteToKml,
  type LocalizedHotspot,
} from './lib/hotspotClusters';
import { translations, type Language } from './lib/i18n';
import {
  estimateAreaPixelsAt30m,
  formatNdviAreaLimitMessage,
  triggerDownload,
} from './lib/predictions';
import {
  analyzeShapeWith2030Dataset,
  computeRegionTierBreakdowns,
  getRegionLabel,
  loadHighRiskPixels,
  loadRegionSummary,
  loadRiskGrid1Km,
  serializeGrid1KmToCsv,
  serializeGrid1KmToGeoJson,
  serializeHighRiskPixelsToCsv,
} from './lib/risk2030Data';
import {
  fetchCogCovariatesDetailed,
  type CogCovariateGrid,
  type CogFallbackReason,
} from './lib/cogCovariates';
import {
  determineVegetationMode,
  scoreNdviRasterClientSide,
  type ClientMlRiskResult,
} from './lib/mlModel2030';
import { isPointInUzbekistan } from './lib/uzBoundary';
import {
  loadWatchlist,
  removeWatchlistItem,
  serializeWatchlistToGeoJson,
  shapeSignature,
  updateWatchlistItemStatus,
  upsertWatchlistItem,
  type WatchlistItem,
  type WatchlistStatus,
} from './lib/watchlist';
import type {
  DrawnShape,
  GuardrailEvaluation,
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
  const ndviAbortRef = useRef<AbortController | null>(null);
  const drawDebounceRef = useRef<number | null>(null);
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
  // Clean map by default: territorial overlay OFF on initial load
  const [showGridLayer, setShowGridLayer] = useState<boolean>(false);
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
        setShowFieldRoute(false);
        setSelectedHotspotId(null);
        lastGatedKeyRef.current = '';
        setReportRegion(region);
        setShowGridLayer(true);
      } else if (!activeShape) {
        setShowGridLayer(false);
      }
      setFitRegionTrigger((n) => n + 1);
    },
    [activeShape]
  );

  const handleViewportChange = useCallback((vp: MapViewport) => {
    setMapViewport(vp);
  }, []);

  // Guardrail for custom drawn ROI area
  const [guardrail, setGuardrail] = useState<GuardrailEvaluation | null>(null);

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

  // Watchlist, Localized Hotspots & Field Inspection Route
  const [watchlistItems, setWatchlistItems] = useState<WatchlistItem[]>(() => loadWatchlist());
  const [isWatchlistOpen, setIsWatchlistOpen] = useState<boolean>(false);
  const [showFieldRoute, setShowFieldRoute] = useState<boolean>(false);
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>(null);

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
    () =>
      gridCells1Km.filter(
        (c) => c.region === 'arslanbob' || isPointInUzbekistan(c.cell_lon, c.cell_lat)
      ),
    [gridCells1Km]
  );

  const uzHighRiskPixels = useMemo(
    () =>
      highRiskPixels.filter((p) => p.region === 'arslanbob' || isPointInUzbekistan(p.lon, p.lat)),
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

  const isShapeNdviEligible = Boolean(
    ndviResult?.status === 'ok' &&
      determineVegetationMode(ndviResult.stats.mean, ndviResult.msavi2Stats?.mean) !== 'bare'
  );

  const hasRegionOverlap = Boolean(
    shapeAnalysis && (shapeAnalysis.cellCount > 0 || shapeAnalysis.highPixelCount > 0)
  );

  const gatedShapeAnalysis = isShapeNdviEligible ? shapeAnalysis : null;

  const [clientMlResult, setClientMlResult] = useState<ClientMlRiskResult | null>(null);
  const [clientCovariatesGrid, setClientCovariatesGrid] = useState<CogCovariateGrid | null>(null);
  const [cogFallbackReason, setCogFallbackReason] = useState<CogFallbackReason | null>(null);
  const [isScoringCovariates, setIsScoringCovariates] = useState<boolean>(false);

  useEffect(() => {
    if (!activeShape || !isShapeNdviEligible || !ndviResult || ndviResult.status !== 'ok') {
      setClientMlResult(null);
      setClientCovariatesGrid(null);
      setCogFallbackReason(null);
      setIsScoringCovariates(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setIsScoringCovariates(true);
    setCogFallbackReason(null);

    fetchCogCovariatesDetailed(
      ndviResult.raster.bbox,
      ndviResult.raster.width,
      ndviResult.raster.height,
      controller.signal
    )
      .then((res) => {
        if (cancelled) return;
        if (res.status === 'ok') {
          setCogFallbackReason(null);
          setClientCovariatesGrid(res.grid);
          setClientMlResult(scoreNdviRasterClientSide(ndviResult, activeShape, res.grid));
        } else if (res.status === 'outside_coverage') {
          setCogFallbackReason('outside_coverage');
          setClientCovariatesGrid(null);
          setClientMlResult(scoreNdviRasterClientSide(ndviResult, activeShape, null));
        } else {
          setCogFallbackReason('error');
          setClientCovariatesGrid(null);
          setClientMlResult(scoreNdviRasterClientSide(ndviResult, activeShape, null));
        }
      })
      .catch((err: unknown) => {
        const isAbort =
          cancelled ||
          (err instanceof Error && err.name === 'AbortError') ||
          (typeof DOMException !== 'undefined' &&
            err instanceof DOMException &&
            err.name === 'AbortError');
        if (isAbort) return;
        setCogFallbackReason('error');
        setClientCovariatesGrid(null);
        setClientMlResult(scoreNdviRasterClientSide(ndviResult, activeShape, null));
      })
      .finally(() => {
        if (!cancelled) setIsScoringCovariates(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeShape, isShapeNdviEligible, ndviResult]);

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

    // Unified 30 m pixel-level experience for ALL drawn polygons (inside or outside 6 atlas regions)
    if (activeShape && clientMlResult) {
      const overlapRegions =
        shapeAnalysis && shapeAnalysis.regions.length > 0
          ? shapeAnalysis.regions.map((r) => getRegionLabel(r, lang))
          : ndviResult?.meta.regionLabel
            ? [ndviResult.meta.regionLabel]
            : [];
      return {
        overallTier: clientMlResult.overallTier,
        highElevPct: clientMlResult.highElevPct,
        topRiskPct: clientMlResult.highSharePct,
        regionLabels: overlapRegions,
        multiRegion: false,
        hasRegionOverlap: Boolean(hasRegionOverlap),
        source: 'client-ml',
        isRelativeFallback: clientMlResult.isRelativeFallback,
        fallbackReason: clientMlResult.isRelativeFallback ? cogFallbackReason : null,
        meanRisk: clientMlResult.meanRisk,
        maxRisk: clientMlResult.maxRisk,
        scoredPixels: clientMlResult.scoredPixels,
        tierCounts: clientMlResult.tierCounts,
        vegetationMode: clientMlResult.vegetationMode,
        priorLossPixels: clientMlResult.priorLossPixels,
        recoveredLossPixels: clientMlResult.recoveredLossPixels,
        consecutiveDeficitYears: clientMlResult.consecutiveDeficitYears,
        springEphemeralWarning: clientMlResult.springEphemeralWarning,
        modelVersion: clientMlResult.modelVersion,
        v3LayersLoaded: clientMlResult.v3LayersLoaded,
        v3LayersTotal: clientMlResult.v3LayersTotal,
        missingV3Layers: clientMlResult.missingV3Layers,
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
      return {
        overallTier,
        highElevPct,
        topRiskPct,
        regionLabels: [getRegionLabel(selectedRegion, lang)],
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
    cogFallbackReason,
    ndviResult?.meta.regionLabel,
    selectedRegion,
    filteredGridCells,
    lang,
  ]);

  const localizedHotspots = useMemo<LocalizedHotspot[]>(() => {
    if (!activeShape || !isShapeNdviEligible) return [];
    if (clientMlResult) {
      return extractHotspotsFromClientMl(
        clientMlResult,
        ndviResult ?? null,
        10,
        clientCovariatesGrid
      );
    }
    if (hasRegionOverlap && gatedShapeAnalysis) {
      return extractHotspotsFromAtlas(gatedShapeAnalysis, ndviResult ?? null);
    }
    return [];
  }, [
    activeShape,
    isShapeNdviEligible,
    clientMlResult,
    clientCovariatesGrid,
    hasRegionOverlap,
    gatedShapeAnalysis,
    ndviResult,
  ]);

  const fieldRoute = useMemo(
    () => (localizedHotspots.length > 0 ? buildFieldRoute(localizedHotspots) : null),
    [localizedHotspots]
  );

  const isSavedInWatchlist = useMemo(() => {
    if (!activeShape) return false;
    const sig = shapeSignature(activeShape);
    return watchlistItems.some((item) => shapeSignature(item.shape) === sig);
  }, [activeShape, watchlistItems]);

  // Keep already-saved watchlist polygon metrics synced when fresh Sentinel-2 / ML analysis finishes
  useEffect(() => {
    if (!activeShape || isNdviAnalyzing || isScoringCovariates) return;
    if (!ndviResult || ndviResult.status !== 'ok') return;
    const sig = shapeSignature(activeShape);
    const existing = watchlistItems.find((item) => shapeSignature(item.shape) === sig);
    if (!existing) return;

    const nextMeanNdvi = Number(ndviResult.stats.mean.toFixed(3));
    const nextMeanNdmi =
      ndviResult.ndmiStats?.mean !== undefined ? Number(ndviResult.ndmiStats.mean.toFixed(3)) : undefined;
    const nextDiag = ndviResult.droughtAnalysis?.diagnosis;
    const nextTier = unifiedRiskSummary?.overallTier;
    const nextMeanRisk =
      unifiedRiskSummary?.meanRisk !== undefined
        ? Number(unifiedRiskSummary.meanRisk.toFixed(4))
        : undefined;
    const nextHotspots = localizedHotspots.length;
    const nextFull10f =
      unifiedRiskSummary?.source === 'atlas' || unifiedRiskSummary?.isRelativeFallback === false;

    const unchanged =
      existing.meanNdvi === nextMeanNdvi &&
      existing.meanNdmi === nextMeanNdmi &&
      existing.droughtDiagnosis === nextDiag &&
      existing.overallTier === nextTier &&
      existing.meanRisk === nextMeanRisk &&
      existing.hotspotCount === nextHotspots &&
      existing.isFull10Feature === nextFull10f;

    if (unchanged) return;

    setWatchlistItems((prev) =>
      upsertWatchlistItem(prev, {
        id: existing.id,
        name: existing.name,
        regionLabel:
          unifiedRiskSummary?.regionLabels[0] ||
          ndviResult.meta.regionLabel ||
          existing.regionLabel,
        shape: activeShape,
        status: existing.status,
        overallTier: nextTier,
        meanRisk: nextMeanRisk,
        meanNdvi: nextMeanNdvi,
        meanNdmi: nextMeanNdmi,
        droughtDiagnosis: nextDiag,
        hotspotCount: nextHotspots,
        isFull10Feature: nextFull10f,
        lastCheckedAt: new Date().toISOString(),
      })
    );
  }, [
    activeShape,
    isNdviAnalyzing,
    isScoringCovariates,
    ndviResult,
    unifiedRiskSummary,
    localizedHotspots.length,
    watchlistItems,
  ]);

  // Step 2 gate: once Step 1 Current NDVI finishes for a drawn shape,
  // turn on risk overlays ONLY if mean NDVI >= 0.45 (atlas inside 6 regions, client-side ML outside).
  useEffect(() => {
    if (!activeShape || isNdviAnalyzing) return;
    if (!ndviResult && !ndviErrorMsg) return;

    const gateKey = `${activeShape.id}|${ndviParams.startDate}|${ndviParams.endDate}|${ndviParams.maxCloud}|${ndviResult?.status ?? 'err'}|${ndviResult?.status === 'ok' ? ndviResult.stats.mean.toFixed(3) : 'na'}`;
    if (lastGatedKeyRef.current === gateKey) return;
    lastGatedKeyRef.current = gateKey;

    if (isShapeNdviEligible) {
      setShowGridLayer(true);
      setShowNdviLayer(false);
    } else {
      setShowGridLayer(false);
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
  ]);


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
        const fallbackErr =
          lang === 'ru'
            ? 'Не удалось выполнить анализ Sentinel-2 NDVI.'
            : lang === 'uz'
              ? 'Sentinel-2 NDVI tahlilini bajarib bo‘lmadi.'
              : 'Unable to analyze Sentinel-2 NDVI.';
        setNdviErrorMsg(err instanceof Error ? err.message : fallbackErr);
      } finally {
        if (!controller.signal.aborted) {
          setIsNdviAnalyzing(false);
        }
      }
    },
    [lang]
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
      // Keep territorial risk overlay OFF while Step 1 checks Current NDVI greenness
      setShowGridLayer(false);
      setShowNdviLayer(true);
      void ensureHighRiskPixelsLoaded();

      const areaKm2 = shape.areaHa / 100;
      const ndviGuardrail: GuardrailEvaluation =
        areaKm2 > 400
          ? {
              state: 'blocked',
              areaKm2,
              estimatedPixels: estimateAreaPixelsAt30m(shape.areaHa),
              message: formatNdviAreaLimitMessage(areaKm2, lang),
            }
          : {
              state: 'nominal',
              areaKm2,
              estimatedPixels: estimateAreaPixelsAt30m(shape.areaHa),
              message: formatNdviAreaLimitMessage(areaKm2, lang),
            };

      setGuardrail(ndviGuardrail);
      setNdviErrorMsg(null);
      setNdviResult(null);
      setShowFieldRoute(false);
      setSelectedHotspotId(null);

      if (shouldFitShape) {
        setFitShapeTrigger((n) => n + 1);
      }

      if (ndviGuardrail.state !== 'blocked') {
        void executeNdviAnalyze(shape, ndviParams);
      }
    },
    [ensureHighRiskPixelsLoaded, executeNdviAnalyze, lang, ndviParams]
  );

  const handleSaveCurrentToWatchlist = useCallback(() => {
    if (!activeShape) return;
    const tCurr = translations[lang];
    const regionLabel =
      unifiedRiskSummary?.regionLabels[0] ||
      (ndviResult?.status === 'ok' ? ndviResult.meta.regionLabel : '') ||
      tCurr.defaultRoiName;
    const [minLon, minLat, maxLon, maxLat] = activeShape.bbox;
    const cLat = ((minLat + maxLat) / 2).toFixed(3);
    const cLon = ((minLon + maxLon) / 2).toFixed(3);
    const defaultName =
      regionLabel && regionLabel !== 'Uzbekistan'
        ? `${regionLabel} (${cLat}°N, ${cLon}°E)`
        : `${tCurr.defaultPolygonPrefix} ${cLat}°N, ${cLon}°E`;

    setWatchlistItems((prev) => {
      const sig = shapeSignature(activeShape);
      const existing = prev.find((it) => shapeSignature(it.shape) === sig);
      if (existing) {
        return prev;
      }
      const nextStatus: WatchlistStatus =
        unifiedRiskSummary?.overallTier === 'High' ||
        (ndviResult?.status === 'ok' && ndviResult.droughtAnalysis?.diagnosis === 'canopy_loss_alert')
          ? 'field_check'
          : 'monitoring';
      return upsertWatchlistItem(prev, {
        name: defaultName,
        regionLabel,
        shape: activeShape,
        status: nextStatus,
        overallTier: unifiedRiskSummary?.overallTier,
        meanRisk:
          unifiedRiskSummary?.meanRisk !== undefined
            ? Number(unifiedRiskSummary.meanRisk.toFixed(4))
            : undefined,
        meanNdvi:
          ndviResult?.status === 'ok' ? Number(ndviResult.stats.mean.toFixed(3)) : undefined,
        meanNdmi:
          ndviResult?.status === 'ok' && ndviResult.ndmiStats
            ? Number(ndviResult.ndmiStats.mean.toFixed(3))
            : undefined,
        droughtDiagnosis:
          ndviResult?.status === 'ok' ? ndviResult.droughtAnalysis?.diagnosis : undefined,
        hotspotCount: localizedHotspots.length,
        isFull10Feature:
          unifiedRiskSummary?.source === 'atlas' || unifiedRiskSummary?.isRelativeFallback === false,
        lastCheckedAt: new Date().toISOString(),
      });
    });
  }, [activeShape, unifiedRiskSummary, ndviResult, localizedHotspots.length, lang]);

  const handleSelectWatchlistItem = useCallback(
    (item: WatchlistItem) => {
      setIsWatchlistOpen(false);
      setPage('workbench');
      setSelectedRegion('all');
      startSequentialAnalysis(item.shape, true);
    },
    [setPage, startSequentialAnalysis]
  );

  const handleRecheckWatchlistItem = useCallback(
    (item: WatchlistItem) => {
      setIsWatchlistOpen(false);
      setPage('workbench');
      setSelectedRegion('all');
      startSequentialAnalysis(item.shape, true);
    },
    [setPage, startSequentialAnalysis]
  );

  const handleFocusHotspot = useCallback((hs: LocalizedHotspot) => {
    setSelectedHotspotId(hs.id);
    setShowFieldRoute(true);
    setFocusTarget((prev) => ({
      lat: hs.centerLat,
      lon: hs.centerLon,
      zoom: 15,
      trigger: (prev?.trigger ?? 0) + 1,
    }));
  }, []);

  const handleExportRoute = useCallback(
    (format: 'gpx' | 'kml' | 'geojson') => {
      if (!fieldRoute || fieldRoute.waypoints.length === 0) return;
      const areaName =
        unifiedRiskSummary?.regionLabels[0] ||
        (ndviResult?.status === 'ok' ? ndviResult.meta.regionLabel : '') ||
        'GreenMount_ROI';
      const slug = areaName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'route';
      if (format === 'gpx') {
        triggerDownload(
          `greenmount_route_${slug}.gpx`,
          serializeFieldRouteToGpx(fieldRoute, areaName),
          'application/gpx+xml;charset=utf-8'
        );
      } else if (format === 'kml') {
        triggerDownload(
          `greenmount_route_${slug}.kml`,
          serializeFieldRouteToKml(fieldRoute, areaName),
          'application/vnd.google-earth.kml+xml;charset=utf-8'
        );
      } else {
        triggerDownload(
          `greenmount_route_${slug}.geojson`,
          serializeFieldRouteToGeoJson(fieldRoute, areaName),
          'application/geo+json;charset=utf-8'
        );
      }
    },
    [fieldRoute, unifiedRiskSummary, ndviResult]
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
    if (ndviAbortRef.current) {
      ndviAbortRef.current.abort();
      ndviAbortRef.current = null;
    }
    lastGatedKeyRef.current = '';
    setActiveShape(null);
    setGuardrail(null);
    setSelectedGridCell(null);
    setSelectedHotspotPixel(null);
    setNdviResult(null);
    setIsNdviAnalyzing(false);
    setNdviErrorMsg(null);
    setShowFieldRoute(false);
    setSelectedHotspotId(null);
    setDrawMode('none');
    if (selectedRegion === 'all') {
      setShowGridLayer(false);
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
    if (clientMlResult && clientMlResult.samplePixels.length > 0) {
      setIsExportOpen(false);
      if (!clientMlResult.isRelativeFallback) {
        const header =
          'lon,lat,ndvi2025,ndmi2025,msavi2,risk_score,tier,elevation_m,slope_deg,qiyalik,treecover2000_pct,landcover,protected_flag,dist_settlement_m,dist_cropland_m,dist_water_m,dist_roads_m,s1_vh_vv_db,spring_vpd_kpa,spring_precip_mm';
        const rows = clientMlResult.samplePixels.map(
          (p) =>
            `${p.lon},${p.lat},${p.ndvi2025.toFixed(4)},${p.ndmi2025 !== undefined ? p.ndmi2025.toFixed(4) : ''},${p.msavi2 !== undefined ? p.msavi2.toFixed(4) : ''},${p.risk_score.toFixed(4)},${p.tier},${p.elevation ?? ''},${p.slope ?? ''},${p.qiyalik ?? ''},${p.treecover2000 ?? ''},${p.landcover ?? ''},${p.protected_flag ?? ''},${p.dist_settlement_m ?? ''},${p.dist_cropland_m ?? ''},${p.dist_water_m ?? ''},${p.dist_roads_m ?? ''},${p.s1_vh_vv_db !== undefined ? p.s1_vh_vv_db.toFixed(3) : ''},${p.spring_vpd_kpa !== undefined ? p.spring_vpd_kpa.toFixed(3) : ''},${p.spring_precip_mm !== undefined ? p.spring_precip_mm.toFixed(2) : ''}`
        );
        triggerDownload('greenmount_roi_pixels.csv', [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
      } else {
        const header = 'lon,lat,ndvi2025,ndmi2025,msavi2,risk_score,tier';
        const rows = clientMlResult.samplePixels.map(
          (p) =>
            `${p.lon},${p.lat},${p.ndvi2025.toFixed(4)},${p.ndmi2025 !== undefined ? p.ndmi2025.toFixed(4) : ''},${p.msavi2 !== undefined ? p.msavi2.toFixed(4) : ''},${p.risk_score.toFixed(4)},${p.tier}`
        );
        triggerDownload('greenmount_roi_pixels_ndvi.csv', [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
      }
    }
  }, [clientMlResult, guardrail?.state]);

  const canExportGrid = activeShape
    ? Boolean(gatedShapeAnalysis && gatedShapeAnalysis.cellCount > 0)
    : filteredGridCells.length > 0;
  const canExportHighRisk = activeShape
    ? Boolean(gatedShapeAnalysis && gatedShapeAnalysis.highPixelCount > 0)
    : highRiskPixels.length > 0;
  const canExportCsv =
    Boolean(clientMlResult && clientMlResult.samplePixels.length > 0) &&
    guardrail?.state !== 'blocked';
  const canExportAny = canExportGrid || canExportHighRisk || canExportCsv;
  const t = translations[lang];

  const selectedRegionLabel =
    selectedRegion !== 'all' ? getRegionLabel(selectedRegion, lang) : null;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* 3-Zone Header (56px compact native mobile bar <768px; 3-zone bar on md+) */}
      <header className="no-print sticky top-0 z-30 h-14 md:h-auto bg-white border-b border-slate-200 px-3 sm:px-6 md:py-2.5 flex items-center justify-between gap-2 md:gap-8">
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
          <div
            role="group"
            aria-label={t.ariaLanguage}
            className="inline-flex items-center rounded border border-slate-300 bg-white overflow-hidden text-xs font-semibold shrink-0"
          >
            {(['en', 'ru', 'uz'] as Language[]).map((code, idx) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className={`px-2 py-1.5 transition-colors uppercase ${
                  idx > 0 ? 'border-l border-slate-200' : ''
                } ${
                  lang === code
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {code}
              </button>
            ))}
          </div>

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
                  {canExportCsv && (
                    <>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleExportCsv}
                        className="w-full text-left px-3 py-1.5 text-slate-800 hover:bg-slate-50 flex items-center justify-between"
                      >
                        <span>{t.pixelsCsv} (ROI)</span>
                        <span className="font-mono text-[10px] text-slate-400">.csv</span>
                      </button>
                    </>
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

        {/* Mobile Compact Actions (< 768px): EN/RU/UZ toggle + Overflow Menu */}
        <div className="flex md:hidden items-center gap-1.5 shrink-0">
          <div
            role="group"
            aria-label={t.ariaLanguage}
            className="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden text-[11px] font-bold h-9 shrink-0"
          >
            {(['en', 'ru', 'uz'] as Language[]).map((code, idx) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className={`px-2 h-full transition-colors uppercase ${
                  idx > 0 ? 'border-l border-slate-200' : ''
                } ${
                  lang === code ? 'bg-slate-900 text-white' : 'text-slate-700 active:bg-slate-100'
                }`}
              >
                {code}
              </button>
            ))}
          </div>

          <div ref={mobileMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen((v) => !v)}
              aria-label={t.ariaMoreOptions}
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
            setGridMetric('max_risk');
            setShowGridLayer(true);
            void ensureHighRiskPixelsLoaded();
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
          cogFallbackReason={cogFallbackReason}
          isScoringCovariates={isScoringCovariates}
          hotspots={localizedHotspots}
          ndviResult={ndviResult}
          isNdviAnalyzing={isNdviAnalyzing}
          downloadingFormat={downloadingFormat}
          onBackToMap={() => setPage('workbench')}
          onRunNdviForShape={() => {
            if (activeShape) void executeNdviAnalyze(activeShape, ndviParams);
          }}
          onDownloadGeoTiff={(fmt) => void handleDownloadGeoTiff(fmt)}
        />
      ) : (
        <>
          {/* Clean Status Strip (desktop only so mobile map stays full-height) */}
          {!activeShape && selectedRegion === 'all' && (
            <div className="no-print hidden md:flex bg-white border-b border-slate-200 px-4 sm:px-6 py-1.5 text-xs text-slate-600 items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {(isNdviAnalyzing || isLoadingGrid || isLoadingHotspots) && (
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
              className="no-print mx-4 sm:mx-6 mt-3 px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-900"
            >
              {datasetError}
            </div>
          )}

          <main className="flex-1 w-full md:max-w-[1600px] md:mx-auto p-0 md:p-4">
            <div className="flex flex-col md:flex-row md:gap-4 items-stretch">
              <div key="persistent-map-stage" className="no-print flex-1 min-w-0">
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
                  ndviResult={ndviResult}
                  isNdviAnalyzing={isNdviAnalyzing}
                  activeShape={activeShape}
                  guardrail={guardrail}
                  showNdviLayer={showNdviLayer}
                  showDeclineLayer={showDeclineLayer}
                  fitShapeTrigger={fitShapeTrigger}
                  initialViewport={mapViewport}
                  onViewportChange={handleViewportChange}
                  basemap={basemap}
                  onBasemapChange={setBasemap}
                  showUzBoundary={showUzBoundary}
                  onToggleUzBoundary={setShowUzBoundary}
                  externalDrawMode={drawMode}
                  onDrawModeChange={setDrawMode}
                  onToggleNdviLayer={setShowNdviLayer}
                  onShapeDrawn={handleShapeDrawn}
                  onClearShape={handleClearShape}
                  hotspots={localizedHotspots}
                  fieldRoute={fieldRoute}
                  showFieldRoute={showFieldRoute}
                  selectedHotspotId={selectedHotspotId}
                  onSelectHotspot={handleFocusHotspot}
                  watchlistCount={watchlistItems.length}
                  onOpenWatchlist={() => setIsWatchlistOpen(true)}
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
                  isScoringCovariates={isScoringCovariates}
                  riskSummary={unifiedRiskSummary}
                  hotspots={localizedHotspots}
                  fieldRoute={fieldRoute}
                  showFieldRoute={showFieldRoute}
                  selectedHotspotId={selectedHotspotId}
                  onToggleFieldRoute={(next) => {
                    setShowFieldRoute(next);
                    if (!next) setSelectedHotspotId(null);
                  }}
                  onFocusHotspot={handleFocusHotspot}
                  onExportRoute={handleExportRoute}
                  isSavedInWatchlist={isSavedInWatchlist}
                  onSaveToWatchlist={handleSaveCurrentToWatchlist}
                  onOpenRegionalReport={() => {
                    if (shapeAnalysis?.regions[0]) {
                      setReportRegion(shapeAnalysis.regions[0]);
                    } else if (selectedRegion !== 'all') {
                      setReportRegion(selectedRegion);
                    }
                    setPage('area-info');
                  }}
                  onOpenMethodology={() => setIsGuideOpen(true)}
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

      <WatchlistDrawer
        lang={lang}
        isOpen={isWatchlistOpen}
        items={watchlistItems}
        onClose={() => setIsWatchlistOpen(false)}
        onSelectItem={handleSelectWatchlistItem}
        onRecheckItem={handleRecheckWatchlistItem}
        onChangeStatus={(id, status) =>
          setWatchlistItems((prev) => updateWatchlistItemStatus(prev, id, status))
        }
        onRemoveItem={(id) =>
          setWatchlistItems((prev) => removeWatchlistItem(prev, id))
        }
        onExportGeoJson={() =>
          triggerDownload(
            'greenmount_watchlist.geojson',
            serializeWatchlistToGeoJson(watchlistItems),
            'application/geo+json;charset=utf-8'
          )
        }
      />

      <PipelineDrawer
        lang={lang}
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
      />
    </div>
  );
}

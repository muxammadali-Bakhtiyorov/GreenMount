import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  BoxSelect,
  Crosshair,
  Layers,
  Loader2,
  LocateFixed,
  Pentagon,
  ShieldAlert,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import uzbekistanBoundary from '../data/uzbekistanBoundary.json';
import { translations, type Language } from '../lib/i18n';
import {
  computeGeodesicAreaHa,
  createBoxVertices,
  getBboxFromVertices,
  MAX_AREA_KM2,
  RISK_COLORS,
  WARN_AREA_KM2,
} from '../lib/predictions';
import {
  REGION_META,
  REGION_ORDER,
  TIER_COLORS,
} from '../lib/risk2030Data';
import {
  buildClientMlRiskImage,
  buildTerritorialHotspotImage,
  buildTerritorialRiskImage,
} from '../lib/territorialOverlay';
import { isPointInUzbekistan } from '../lib/uzBoundary';
import type { ClientMlRiskResult } from '../lib/mlModel2030';
import type {
  ChoroplethCellFeature,
  DrawnShape,
  GuardrailEvaluation,
  LatLngPoint,
  PredictionRecord,
} from '../types/deforestation';
import { NDVI_LEGEND_ITEMS, type AppMode, type NdviAnalyzeResult } from '../types/ndvi';
import type {
  GridColorMetric,
  HighRiskPixel,
  RegionId,
  RiskGridCell1Km,
  ShapeRiskAnalysis,
} from '../types/risk2030';

export type BasemapMode = 'map' | 'topo' | 'satellite';
export type DrawMode = 'none' | 'box' | 'polygon';

export interface MapViewport {
  center: [number, number];
  zoom: number;
}

// Clean default viewport centered on Uzbekistan mountain belt
export const DEFAULT_CENTER: [number, number] = [41.15, 70.1];
export const DEFAULT_ZOOM = 7;

function ndviToRgba(v: number): [number, number, number, number] {
  if (v < 0.1) return [185, 28, 28, 215];
  if (v < 0.3) return [234, 88, 12, 215];
  if (v < 0.5) return [253, 224, 71, 215];
  if (v < 0.7) return [132, 204, 22, 215];
  if (v < 0.85) return [22, 163, 74, 215];
  return [20, 83, 45, 225];
}

interface InteractiveMapProps {
  lang?: Language;
  mode?: AppMode;
  // 2025->2030 Risk Atlas layers (clean by default; territorial overlays on gated ROI/region)
  gridCells1Km: RiskGridCell1Km[];
  highRiskPixels: HighRiskPixel[];
  shapeAnalysis?: ShapeRiskAnalysis | null;
  clientMlResult?: ClientMlRiskResult | null;
  selectedRegion: RegionId | 'all';
  onSelectRegion: (region: RegionId | 'all') => void;
  gridMetric: GridColorMetric;
  onChangeGridMetric: (metric: GridColorMetric) => void;
  hasMobileSheet?: boolean;
  isMobileSheetExpanded?: boolean;
  showGridLayer: boolean;
  onToggleGridLayer: (next: boolean) => void;
  showHighRiskLayer: boolean;
  onToggleHighRiskLayer: (next: boolean) => void;
  isLoadingGrid?: boolean;
  isLoadingHotspots?: boolean;
  fitRegionTrigger?: number;
  focusTarget?: { lat: number; lon: number; zoom?: number; trigger: number } | null;
  onSelectGridCell?: (cell: RiskGridCell1Km) => void;
  onSelectHighRiskPixel?: (pixel: HighRiskPixel) => void;
  // Optional fallback custom 30 m ROI & NDVI layers
  records: PredictionRecord[];
  cells: ChoroplethCellFeature[];
  ndviResult?: NdviAnalyzeResult | null;
  isNdviAnalyzing?: boolean;
  activeShape: DrawnShape | null;
  guardrail: GuardrailEvaluation | null;
  showMlLayer: boolean;
  showNdviLayer?: boolean;
  showDeclineLayer?: boolean;
  isPredicting: boolean;
  fitBoundsTrigger: number;
  fitShapeTrigger?: number;
  initialViewport?: MapViewport;
  onViewportChange?: (vp: MapViewport) => void;
  basemap?: BasemapMode;
  onBasemapChange?: (next: BasemapMode) => void;
  showUzBoundary?: boolean;
  onToggleUzBoundary?: (next: boolean) => void;
  externalDrawMode?: DrawMode;
  onDrawModeChange?: (next: DrawMode) => void;
  onToggleMlLayer: (next: boolean) => void;
  onToggleNdviLayer?: (next: boolean) => void;
  onShapeDrawn: (shape: DrawnShape) => void;
  onClearShape: () => void;
  onSelectRecord: (record: PredictionRecord) => void;
}

function deduplicateVertices(pts: LatLngPoint[]): LatLngPoint[] {
  const out: LatLngPoint[] = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.abs(prev.lat - pt.lat) > 1e-6 || Math.abs(prev.lon - pt.lon) > 1e-6) {
      out.push(pt);
    }
  }
  return out;
}

function buildCellPopupHtml(cell: ChoroplethCellFeature): string {
  const p = cell.properties;
  const color = RISK_COLORS[p.risk_level] ?? '#64748b';
  return `<div style="font-family:'DM Sans',sans-serif; font-size:12px; padding:10px 12px; min-width:210px; color:#0f172a;">
    <div style="display:flex; align-items:center; justify-content:space-between; border-bottom:1px solid #e2e8f0; padding-bottom:6px; margin-bottom:6px;">
      <span style="font-weight:700; color:${color};">${p.risk_level} Risk Cell (30 m ROI)</span>
    </div>
    <div class="font-mono" style="font-size:11.5px; line-height:1.65;">
      <div>risk_score: <strong>${p.risk_score.toFixed(1)}</strong></div>
      <div>n_pixels: <strong>${p.n_pixels}</strong></div>
      <div>share_high: <strong>${(p.share_high * 100).toFixed(1)}%</strong> (${p.share_high.toFixed(3)})</div>
    </div>
  </div>`;
}

function build1KmGridPopupHtml(cell: RiskGridCell1Km, lang: Language): string {
  const meta = REGION_META[cell.region];
  const regLabel = lang === 'uz' ? meta.labelUz : meta.label;
  const tierColor = TIER_COLORS[cell.cell_tier] ?? '#64748b';
  return `<div style="font-family:'DM Sans',sans-serif; font-size:12px; padding:10px 12px; min-width:220px; color:#0f172a;">
    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; border-bottom:1px solid #e2e8f0; padding-bottom:6px; margin-bottom:6px;">
      <span style="font-weight:700; color:#0f172a;">${regLabel}</span>
      <span style="font-weight:700; color:${tierColor};">${cell.cell_tier} Risk</span>
    </div>
    <div style="font-size:11.5px; line-height:1.6; color:#334155;">
      <div>Top-risk vegetation share: <strong style="color:#0f172a;">${(cell.high_share * 100).toFixed(1)}%</strong></div>
      <div>2025 vegetation pixels: <strong style="color:#0f172a;">${cell.pixels.toLocaleString()}</strong></div>
    </div>
  </div>`;
}

function buildHotspotPopupHtml(px: HighRiskPixel, lang: Language): string {
  const meta = REGION_META[px.region];
  const regLabel = lang === 'uz' ? meta.labelUz : meta.label;
  return `<div style="font-family:'DM Sans',sans-serif; font-size:12px; padding:10px 12px; min-width:210px; color:#0f172a;">
    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; border-bottom:1px solid #e2e8f0; padding-bottom:6px; margin-bottom:6px;">
      <span style="font-weight:700; color:#dc2626;">Top-Risk Zone</span>
      <span style="font-size:11px; color:#475569;">${regLabel}</span>
    </div>
    <div style="font-size:11.5px; line-height:1.6; color:#334155;">
      <div>2025 NDVI greenness: <strong style="color:#0f172a;">${px.ndvi2025.toFixed(2)}</strong></div>
      <div style="color:#64748b;">Top 10% risk tier for 2025–2030 NDVI decline</div>
    </div>
  </div>`;
}

export const InteractiveMap: React.FC<InteractiveMapProps> = ({
  lang = 'en',
  mode,
  gridCells1Km,
  highRiskPixels,
  shapeAnalysis = null,
  clientMlResult = null,
  selectedRegion,
  onSelectRegion,
  gridMetric,
  onChangeGridMetric,
  hasMobileSheet = false,
  isMobileSheetExpanded = false,
  showGridLayer,
  onToggleGridLayer,
  showHighRiskLayer,
  onToggleHighRiskLayer,
  isLoadingGrid = false,
  isLoadingHotspots = false,
  fitRegionTrigger = 0,
  focusTarget = null,
  onSelectGridCell,
  onSelectHighRiskPixel,
  records,
  cells,
  ndviResult = null,
  isNdviAnalyzing = false,
  activeShape,
  guardrail,
  showMlLayer,
  showNdviLayer = true,
  showDeclineLayer = true,
  isPredicting,
  fitBoundsTrigger,
  fitShapeTrigger = 0,
  initialViewport,
  onViewportChange,
  basemap: controlledBasemap,
  onBasemapChange,
  showUzBoundary: controlledShowUzBoundary,
  onToggleUzBoundary,
  externalDrawMode,
  onDrawModeChange,
  onToggleMlLayer,
  onToggleNdviLayer,
  onShapeDrawn,
  onClearShape,
  onSelectRecord,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const osmBaseLayerRef = useRef<L.TileLayer | null>(null);
  const topoLayerRef = useRef<L.TileLayer | null>(null);
  const satLayerRef = useRef<L.TileLayer | null>(null);
  const canvasRendererRef = useRef<L.Canvas | null>(null);
  const uzBoundaryLayerRef = useRef<L.LayerGroup | null>(null);
  const territorialRiskOverlayRef = useRef<L.ImageOverlay | null>(null);
  const territorialHotspotOverlayRef = useRef<L.ImageOverlay | null>(null);
  const cellsLayerRef = useRef<L.GeoJSON | null>(null);
  const ndviOverlayRef = useRef<L.ImageOverlay | null>(null);
  const declineOverlayRef = useRef<L.ImageOverlay | null>(null);
  const shapeLayerRef = useRef<L.LayerGroup | null>(null);
  const draftLayerRef = useRef<L.LayerGroup | null>(null);

  const t = translations[lang];
  const [localBasemap, setLocalBasemap] = useState<BasemapMode>('topo');
  const basemap = controlledBasemap ?? localBasemap;
  const setBasemap = (next: BasemapMode) => {
    setLocalBasemap(next);
    onBasemapChange?.(next);
  };
  const [localShowUzBoundary, setLocalShowUzBoundary] = useState<boolean>(true);
  const showUzBoundary = controlledShowUzBoundary ?? localShowUzBoundary;
  const setShowUzBoundary = (next: boolean) => {
    setLocalShowUzBoundary(next);
    onToggleUzBoundary?.(next);
  };
  const [mlLayerOpacity, setMlLayerOpacity] = useState<number>(1.0);
  const [mobileLayersOpen, setMobileLayersOpen] = useState<boolean>(false);
  const mobileLayersRef = useRef<HTMLDivElement | null>(null);
  const [drawMode, setDrawModeState] = useState<DrawMode>('none');
  const setDrawMode = (next: DrawMode) => {
    setDrawModeState(next);
    onDrawModeChange?.(next);
  };
  const [currentZoom, setCurrentZoom] = useState<number>(
    initialViewport?.zoom ?? DEFAULT_ZOOM
  );
  const [cursorCoords, setCursorCoords] = useState<LatLngPoint>({
    lat: (initialViewport?.center ?? DEFAULT_CENTER)[0],
    lon: (initialViewport?.center ?? DEFAULT_CENTER)[1],
  });
  const [draftPoints, setDraftPoints] = useState<LatLngPoint[]>([]);
  const [hoverPoint, setHoverPoint] = useState<LatLngPoint | null>(null);

  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  const initialViewportRef = useRef<MapViewport>(
    initialViewport ?? { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM }
  );

  const drawModeRef = useRef<DrawMode>(drawMode);
  drawModeRef.current = drawMode;
  const draftPointsRef = useRef<LatLngPoint[]>(draftPoints);
  draftPointsRef.current = draftPoints;
  const recordsRef = useRef<PredictionRecord[]>(records);
  recordsRef.current = records;
  const onShapeDrawnRef = useRef(onShapeDrawn);
  onShapeDrawnRef.current = onShapeDrawn;
  const onSelectRecordRef = useRef(onSelectRecord);
  onSelectRecordRef.current = onSelectRecord;
  const onSelectGridCellRef = useRef(onSelectGridCell);
  onSelectGridCellRef.current = onSelectGridCell;
  const onSelectHighRiskPixelRef = useRef(onSelectHighRiskPixel);
  onSelectHighRiskPixelRef.current = onSelectHighRiskPixel;
  const langRef = useRef<Language>(lang);
  langRef.current = lang;

  const hoverPointRef = useRef<LatLngPoint | null>(hoverPoint);
  hoverPointRef.current = hoverPoint;
  const dragStartRef = useRef<{
    pt: LatLngPoint;
    pixel: L.Point;
    active: boolean;
  } | null>(null);
  const boxAwaitingSecondCornerRef = useRef<boolean>(false);
  const lastFitTriggerRef = useRef<number>(0);
  const lastFitShapeTriggerRef = useRef<number>(0);
  const lastFitRegionTriggerRef = useRef<number>(0);
  const lastFocusTriggerRef = useRef<number>(0);

  // Active territorial cells & hotspots:
  // If user drew a polygon/box, scope strictly to the gated shapeAnalysis (empty if NDVI < 0.30).
  // Else if a specific region is selected AND layer is toggled on, scope to that region.
  // Else (clean default map), keep empty unless user explicitly toggled layer ON for all regions.
  const activeGridCells = useMemo(() => {
    if (!showGridLayer) return [];
    const base = activeShape
      ? shapeAnalysis
        ? shapeAnalysis.cells
        : []
      : selectedRegion !== 'all'
        ? gridCells1Km.filter((c) => c.region === selectedRegion)
        : gridCells1Km;
    return base.filter((c) => isPointInUzbekistan(c.cell_lon, c.cell_lat));
  }, [activeShape, shapeAnalysis, showGridLayer, selectedRegion, gridCells1Km]);

  const activeHotspotPixels = useMemo(() => {
    if (!showHighRiskLayer) return [];
    const base = activeShape
      ? shapeAnalysis
        ? shapeAnalysis.highRiskPixels
        : []
      : selectedRegion !== 'all'
        ? highRiskPixels.filter((p) => p.region === selectedRegion)
        : highRiskPixels;
    return base.filter((p) => isPointInUzbekistan(p.lon, p.lat));
  }, [showHighRiskLayer, activeShape, shapeAnalysis, selectedRegion, highRiskPixels]);

  const activeGridCellsRef = useRef<RiskGridCell1Km[]>(activeGridCells);
  activeGridCellsRef.current = activeGridCells;
  const activeHotspotsRef = useRef<HighRiskPixel[]>(activeHotspotPixels);
  activeHotspotsRef.current = activeHotspotPixels;
  const showTerritorialGridRef = useRef<boolean>(false);
  showTerritorialGridRef.current = showGridLayer && activeGridCells.length > 0;
  const showTerritorialHotspotsRef = useRef<boolean>(false);
  showTerritorialHotspotsRef.current = showHighRiskLayer && activeHotspotPixels.length > 0;

  const emitShape = (kind: 'box' | 'polygon', vertices: LatLngPoint[]) => {
    if (vertices.length < 3) return;
    const areaHa = computeGeodesicAreaHa(vertices);
    const bbox = getBboxFromVertices(vertices);
    onShapeDrawnRef.current({
      id: `${kind}-${Date.now()}`,
      kind,
      vertices,
      areaHa,
      bbox,
    });
  };

  const commitBox = (p0: LatLngPoint, p1: LatLngPoint) => {
    const south = Math.min(p0.lat, p1.lat);
    const north = Math.max(p0.lat, p1.lat);
    const west = Math.min(p0.lon, p1.lon);
    const east = Math.max(p0.lon, p1.lon);
    if (north - south > 0.00005 && east - west > 0.00005) {
      emitShape('box', createBoxVertices(south, west, north, east));
    }
    dragStartRef.current = null;
    boxAwaitingSecondCornerRef.current = false;
    setDraftPoints([]);
    setHoverPoint(null);
    setDrawMode('none');
  };

  const commitBoxRef = useRef(commitBox);
  commitBoxRef.current = commitBox;

  const cancelDraft = () => {
    dragStartRef.current = null;
    boxAwaitingSecondCornerRef.current = false;
    setDraftPoints([]);
    setHoverPoint(null);
    setDrawMode('none');
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const mapEl = containerRef.current;

    const map = L.map(mapEl, {
      center: initialViewportRef.current.center,
      zoom: initialViewportRef.current.zoom,
      zoomControl: false,
      preferCanvas: false,
    });

    let osmFallbackApplied = false;
    const osmBase = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: 'OpenStreetMap',
      maxZoom: 19,
      updateWhenIdle: false,
      keepBuffer: 2,
      zIndex: 0,
    });
    osmBase.on('tileerror', () => {
      if (osmFallbackApplied) return;
      osmFallbackApplied = true;
      osmBase.setUrl('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png');
    });

    const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      attribution: 'OpenTopoMap / SRTM',
      maxZoom: 17,
      updateWhenIdle: false,
      updateWhenZooming: false,
      keepBuffer: 2,
      zIndex: 1,
    });

    const sat = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Esri World Imagery',
        maxZoom: 18,
        updateWhenIdle: false,
        updateWhenZooming: false,
        keepBuffer: 2,
        zIndex: 1,
      }
    );

    osmBase.addTo(map);
    if (basemap === 'topo') {
      topo.addTo(map);
    } else if (basemap === 'satellite') {
      sat.addTo(map);
    }

    const canvasRenderer = L.canvas({ padding: 0.5 });
    const uzBoundaryGroup = L.layerGroup().addTo(map);
    const shapeGroup = L.layerGroup().addTo(map);
    const draftGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    osmBaseLayerRef.current = osmBase;
    topoLayerRef.current = topo;
    satLayerRef.current = sat;
    canvasRendererRef.current = canvasRenderer;
    uzBoundaryLayerRef.current = uzBoundaryGroup;
    shapeLayerRef.current = shapeGroup;
    draftLayerRef.current = draftGroup;

    const saveViewport = () => {
      const c = map.getCenter();
      const z = map.getZoom();
      setCurrentZoom(z);
      onViewportChangeRef.current?.({
        center: [c.lat, c.lng],
        zoom: z,
      });
    };
    map.on('moveend', saveViewport);
    map.on('zoomend', saveViewport);

    const resizeObs = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
    });
    resizeObs.observe(mapEl);

    const getPtFromClient = (clientX: number, clientY: number) => {
      const rect = mapEl.getBoundingClientRect();
      const pixel = L.point(clientX - rect.left, clientY - rect.top);
      const latlng = map.containerPointToLatLng(pixel);
      return { pt: { lat: latlng.lat, lon: latlng.lng }, pixel };
    };

    map.on('mousedown', (e: L.LeafletMouseEvent) => {
      const dMode = drawModeRef.current;
      if (dMode === 'none') return;
      if (e.originalEvent && e.originalEvent.button !== 0) return;

      const pt = { lat: e.latlng.lat, lon: e.latlng.lng };
      if (dMode === 'box') {
        if (boxAwaitingSecondCornerRef.current && draftPointsRef.current.length >= 1) {
          commitBoxRef.current(draftPointsRef.current[0], pt);
          return;
        }
        boxAwaitingSecondCornerRef.current = false;
        dragStartRef.current = { pt, pixel: e.containerPoint, active: true };
        setDraftPoints([pt]);
        setHoverPoint(pt);
      }
    });

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      const pt = { lat: e.latlng.lat, lon: e.latlng.lng };
      setCursorCoords(pt);
      if (drawModeRef.current !== 'none') {
        setHoverPoint(pt);
      }
    });

    map.on('mouseup', (e: L.LeafletMouseEvent) => {
      if (drawModeRef.current !== 'box') return;
      const start = dragStartRef.current;
      if (!start || !start.active) return;

      const dist = Math.hypot(
        e.containerPoint.x - start.pixel.x,
        e.containerPoint.y - start.pixel.y
      );
      const pt = { lat: e.latlng.lat, lon: e.latlng.lng };
      dragStartRef.current = null;

      if (dist >= 10) {
        commitBoxRef.current(start.pt, pt);
      } else {
        boxAwaitingSecondCornerRef.current = true;
      }
    });

    const onTouchStart = (ev: TouchEvent) => {
      const dMode = drawModeRef.current;
      if (dMode === 'none' || ev.touches.length !== 1) return;
      ev.preventDefault();
      const tEv = ev.touches[0];
      const { pt, pixel } = getPtFromClient(tEv.clientX, tEv.clientY);
      setCursorCoords(pt);

      if (dMode === 'box') {
        if (boxAwaitingSecondCornerRef.current && draftPointsRef.current.length >= 1) {
          commitBoxRef.current(draftPointsRef.current[0], pt);
          return;
        }
        boxAwaitingSecondCornerRef.current = false;
        dragStartRef.current = { pt, pixel, active: true };
        setDraftPoints([pt]);
        setHoverPoint(pt);
      } else if (dMode === 'polygon') {
        setDraftPoints((prev) => [...prev, pt]);
        setHoverPoint(pt);
      }
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (drawModeRef.current === 'none' || ev.touches.length !== 1) return;
      ev.preventDefault();
      const tEv = ev.touches[0];
      const { pt } = getPtFromClient(tEv.clientX, tEv.clientY);
      setCursorCoords(pt);
      setHoverPoint(pt);
    };

    const onTouchEnd = (ev: TouchEvent) => {
      if (drawModeRef.current !== 'box') return;
      const start = dragStartRef.current;
      if (!start || !start.active) return;
      ev.preventDefault();
      const tEv = ev.changedTouches[0];
      const { pt, pixel } = getPtFromClient(tEv.clientX, tEv.clientY);
      const dist = Math.hypot(pixel.x - start.pixel.x, pixel.y - start.pixel.y);
      dragStartRef.current = null;

      if (dist >= 12) {
        commitBoxRef.current(start.pt, pt);
      } else {
        boxAwaitingSecondCornerRef.current = true;
      }
    };

    mapEl.addEventListener('touchstart', onTouchStart, { passive: false });
    mapEl.addEventListener('touchmove', onTouchMove, { passive: false });
    mapEl.addEventListener('touchend', onTouchEnd, { passive: false });

    const onWindowMouseUp = () => {
      if (drawModeRef.current !== 'box') return;
      const start = dragStartRef.current;
      if (!start || !start.active) return;
      dragStartRef.current = null;
      const lastHover = hoverPointRef.current;
      if (lastHover) {
        const dLat = Math.abs(lastHover.lat - start.pt.lat);
        const dLon = Math.abs(lastHover.lon - start.pt.lon);
        if (dLat > 0.00005 && dLon > 0.00005) {
          commitBoxRef.current(start.pt, lastHover);
          return;
        }
      }
      boxAwaitingSecondCornerRef.current = true;
    };
    window.addEventListener('mouseup', onWindowMouseUp);

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (drawModeRef.current === 'polygon') {
        const pt = { lat: e.latlng.lat, lon: e.latlng.lng };
        setDraftPoints((prev) => [...prev, pt]);
        return;
      }

      if (drawModeRef.current !== 'none') return;

      const clickLat = e.latlng.lat;
      const clickLon = e.latlng.lng;

      // Inspect High-tier territorial hotspot if active and nearby
      if (showTerritorialHotspotsRef.current && activeHotspotsRef.current.length > 0) {
        const hPixels = activeHotspotsRef.current;
        let nearestPx: HighRiskPixel | null = null;
        let bestD2 = 0.000018; // ~0.0042 deg radius
        for (let i = 0; i < hPixels.length; i++) {
          const p = hPixels[i];
          const dLat = p.lat - clickLat;
          const dLon = p.lon - clickLon;
          const d2 = dLat * dLat + dLon * dLon;
          if (d2 < bestD2) {
            bestD2 = d2;
            nearestPx = p;
          }
        }
        if (nearestPx) {
          L.popup({ maxWidth: 270 })
            .setLatLng([nearestPx.lat, nearestPx.lon])
            .setContent(buildHotspotPopupHtml(nearestPx, langRef.current))
            .openOn(map);
          onSelectHighRiskPixelRef.current?.(nearestPx);
          return;
        }
      }

      // Inspect 1 km territorial cell if visible
      if (showTerritorialGridRef.current && activeGridCellsRef.current.length > 0) {
        const cellsList = activeGridCellsRef.current;
        let nearestCell: RiskGridCell1Km | null = null;
        let bestD2 = 0.00009; // ~0.0095 deg radius
        for (let i = 0; i < cellsList.length; i++) {
          const c = cellsList[i];
          const dLat = c.cell_lat - clickLat;
          const dLon = c.cell_lon - clickLon;
          const d2 = dLat * dLat + dLon * dLon;
          if (d2 < bestD2) {
            bestD2 = d2;
            nearestCell = c;
          }
        }
        if (nearestCell) {
          L.popup({ maxWidth: 280 })
            .setLatLng([nearestCell.cell_lat, nearestCell.cell_lon])
            .setContent(build1KmGridPopupHtml(nearestCell, langRef.current))
            .openOn(map);
          onSelectGridCellRef.current?.(nearestCell);
        }
      }
    });

    map.on('dblclick', (e: L.LeafletMouseEvent) => {
      if (drawModeRef.current === 'polygon') {
        L.DomEvent.stopPropagation(e);
        const verts = deduplicateVertices(draftPointsRef.current);
        if (verts.length >= 3) {
          emitShape('polygon', verts);
          setDraftPoints([]);
          setHoverPoint(null);
          setDrawMode('none');
        }
      }
    });

    return () => {
      resizeObs.disconnect();
      mapEl.removeEventListener('touchstart', onTouchStart);
      mapEl.removeEventListener('touchmove', onTouchMove);
      mapEl.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('mouseup', onWindowMouseUp);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && drawModeRef.current !== 'none') {
        cancelDraft();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!mobileLayersOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (mobileLayersRef.current && !mobileLayersRef.current.contains(e.target as Node)) {
        setMobileLayersOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [mobileLayersOpen]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (drawMode !== 'none') {
      map.closePopup();
      map.dragging.disable();
      map.doubleClickZoom.disable();
      map.boxZoom.disable();
    } else {
      map.dragging.enable();
      map.doubleClickZoom.enable();
      map.boxZoom.enable();
    }
  }, [drawMode]);

  useEffect(() => {
    const map = mapRef.current;
    const topo = topoLayerRef.current;
    const sat = satLayerRef.current;
    if (!map || !topo || !sat) return;

    if (basemap === 'map') {
      if (map.hasLayer(topo)) map.removeLayer(topo);
      if (map.hasLayer(sat)) map.removeLayer(sat);
    } else if (basemap === 'topo') {
      if (map.hasLayer(sat)) map.removeLayer(sat);
      if (!map.hasLayer(topo)) topo.addTo(map);
      if (map.getZoom() > 17) map.setZoom(17);
    } else {
      if (map.hasLayer(topo)) map.removeLayer(topo);
      if (!map.hasLayer(sat)) sat.addTo(map);
      if (map.getZoom() > 18) map.setZoom(18);
    }
  }, [basemap]);

  // Fit bounds when selectedRegion changes via fitRegionTrigger
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fitRegionTrigger === 0 || fitRegionTrigger === lastFitRegionTriggerRef.current) {
      return;
    }
    lastFitRegionTriggerRef.current = fitRegionTrigger;
    if (selectedRegion === 'all') {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: true });
    } else {
      const [minLon, minLat, maxLon, maxLat] = REGION_META[selectedRegion].bbox;
      map.fitBounds(
        [
          [minLat, minLon],
          [maxLat, maxLon],
        ],
        { padding: [36, 36], maxZoom: 12 }
      );
    }
  }, [fitRegionTrigger, selectedRegion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget || focusTarget.trigger === 0 || focusTarget.trigger === lastFocusTriggerRef.current) {
      return;
    }
    lastFocusTriggerRef.current = focusTarget.trigger;
    map.setView([focusTarget.lat, focusTarget.lon], focusTarget.zoom ?? 14, { animate: true });
  }, [focusTarget]);

  // Render Uzbekistan national boundary GeoJSON
  useEffect(() => {
    const group = uzBoundaryLayerRef.current;
    const renderer = canvasRendererRef.current;
    if (!group || !renderer) return;
    group.clearLayers();

    if (!showUzBoundary) return;

    const isSat = basemap === 'satellite';
    L.geoJSON(uzbekistanBoundary as GeoJSON.GeoJsonObject, {
      style: {
        renderer,
        color: isSat ? '#0f172a' : '#ffffff',
        weight: 4,
        opacity: isSat ? 0.55 : 0.75,
        fill: false,
        interactive: false,
      },
    }).addTo(group);

    L.geoJSON(uzbekistanBoundary as GeoJSON.GeoJsonObject, {
      style: {
        renderer,
        color: isSat ? '#38bdf8' : '#334155',
        weight: 2,
        opacity: 0.9,
        dashArray: '6 4',
        fill: false,
        interactive: false,
      },
    }).addTo(group);
  }, [showUzBoundary, basemap]);

  // Render Smooth Territorial 2025->2030 Risk Layer (Atlas 1 km or Client-Side ML Raster)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (territorialRiskOverlayRef.current) {
      map.removeLayer(territorialRiskOverlayRef.current);
      territorialRiskOverlayRef.current = null;
    }

    const hasAtlasCells = showGridLayer && activeGridCells.length > 0;
    const hasClientRaster = Boolean(
      showGridLayer && activeShape && activeGridCells.length === 0 && clientMlResult
    );

    if (!hasAtlasCells && !hasClientRaster) return;

    const activeMetric: GridColorMetric = gridMetric === 'max_risk' ? 'max_risk' : 'cell_tier';

    if (hasClientRaster && clientMlResult) {
      const img = buildClientMlRiskImage(clientMlResult, activeMetric, activeShape);
      if (img) {
        const overlay = L.imageOverlay(img.dataUrl, img.bounds, {
          opacity: mlLayerOpacity,
          interactive: false,
          className: 'risk-area-overlay',
        }).addTo(map);
        territorialRiskOverlayRef.current = overlay;
      }
      return;
    }

    // If all 6 regions are toggled on simultaneously, render each region cleanly as its own territory overlay
    // or if scoped to drawn ROI / single region, render a single tight territorial image.
    if (activeMetric === 'max_risk') {
      const hotspotPixelsSource = activeShape
        ? shapeAnalysis?.highRiskPixels ?? []
        : selectedRegion !== 'all'
          ? highRiskPixels.filter((p) => p.region === selectedRegion)
          : highRiskPixels;

      if (hotspotPixelsSource.length === 0) return;

      const hotspotGroups: HighRiskPixel[][] =
        !activeShape && selectedRegion === 'all'
          ? REGION_ORDER.map((r) => hotspotPixelsSource.filter((p) => p.region === r)).filter(
              (arr) => arr.length > 0
            )
          : [hotspotPixelsSource];

      const hotspotLayerGroup = L.layerGroup();
      for (const pxGroup of hotspotGroups) {
        const img = buildTerritorialHotspotImage(pxGroup, activeShape);
        if (img) {
          L.imageOverlay(img.dataUrl, img.bounds, {
            opacity: Math.min(1, mlLayerOpacity + 0.12),
            interactive: false,
            className: 'risk-area-overlay',
          }).addTo(hotspotLayerGroup);
        }
      }

      const firstHotspot = hotspotLayerGroup.getLayers()[0] as L.ImageOverlay | undefined;
      if (hotspotGroups.length === 1 && firstHotspot) {
        firstHotspot.addTo(map);
        territorialRiskOverlayRef.current = firstHotspot;
      } else if (hotspotGroups.length > 1) {
        const fg = L.layerGroup(hotspotLayerGroup.getLayers()).addTo(map);
        territorialRiskOverlayRef.current = fg as unknown as L.ImageOverlay;
      }
      return;
    }

    const groupsToRender: RiskGridCell1Km[][] =
      !activeShape && selectedRegion === 'all'
        ? REGION_ORDER.map((r) => activeGridCells.filter((c) => c.region === r)).filter(
            (arr) => arr.length > 0
          )
        : [activeGridCells];

    const layerGroup = L.layerGroup();
    for (const cellsGroup of groupsToRender) {
      const img = buildTerritorialRiskImage(cellsGroup, 'cell_tier', activeShape);
      if (img) {
        L.imageOverlay(img.dataUrl, img.bounds, {
          opacity: mlLayerOpacity,
          interactive: false,
          className: 'risk-area-overlay',
        }).addTo(layerGroup);
      }
    }

    const combined = layerGroup.getLayers()[0] as L.ImageOverlay | undefined;
    if (groupsToRender.length === 1 && combined) {
      combined.addTo(map);
      territorialRiskOverlayRef.current = combined;
    } else if (groupsToRender.length > 1) {
      const fg = L.layerGroup(layerGroup.getLayers()).addTo(map);
      territorialRiskOverlayRef.current = fg as unknown as L.ImageOverlay;
    }
  }, [
    showGridLayer,
    activeGridCells,
    clientMlResult,
    gridMetric,
    activeShape,
    selectedRegion,
    mlLayerOpacity,
    highRiskPixels,
    shapeAnalysis?.highRiskPixels,
  ]);

  // Render Smooth Territorial High-Tier Hotspot Zones (NO individual dots!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (territorialHotspotOverlayRef.current) {
      map.removeLayer(territorialHotspotOverlayRef.current);
      territorialHotspotOverlayRef.current = null;
    }

    if (!showHighRiskLayer || activeHotspotPixels.length === 0) return;

    const groupsToRender: HighRiskPixel[][] =
      !activeShape && selectedRegion === 'all'
        ? REGION_ORDER.map((r) => activeHotspotPixels.filter((p) => p.region === r)).filter(
            (arr) => arr.length > 0
          )
        : [activeHotspotPixels];

    const overlays: L.Layer[] = [];
    for (const pxGroup of groupsToRender) {
      const img = buildTerritorialHotspotImage(pxGroup, activeShape);
      if (img) {
        overlays.push(
          L.imageOverlay(img.dataUrl, img.bounds, {
            opacity: Math.min(1, mlLayerOpacity + 0.12),
            interactive: false,
            className: 'risk-area-overlay',
          })
        );
      }
    }

    if (overlays.length > 0) {
      const fg = L.layerGroup(overlays).addTo(map);
      territorialHotspotOverlayRef.current = fg as unknown as L.ImageOverlay;
    }
  }, [showHighRiskLayer, activeHotspotPixels, activeShape, selectedRegion, mlLayerOpacity]);

  useEffect(() => {
    if (externalDrawMode !== undefined && externalDrawMode !== drawModeRef.current) {
      dragStartRef.current = null;
      boxAwaitingSecondCornerRef.current = false;
      setDraftPoints([]);
      setHoverPoint(null);
      setDrawModeState(externalDrawMode);
    }
  }, [externalDrawMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !activeShape || fitShapeTrigger === 0 || fitShapeTrigger === lastFitShapeTriggerRef.current) {
      return;
    }
    lastFitShapeTriggerRef.current = fitShapeTrigger;
    const [minLon, minLat, maxLon, maxLat] = activeShape.bbox;
    map.fitBounds(
      [
        [minLat, minLon],
        [maxLat, maxLon],
      ],
      { padding: [36, 36], maxZoom: 15 }
    );
  }, [fitShapeTrigger, activeShape]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || fitBoundsTrigger === 0 || fitBoundsTrigger === lastFitTriggerRef.current) {
      return;
    }
    if (cellsLayerRef.current && cells.length > 0) {
      lastFitTriggerRef.current = fitBoundsTrigger;
      try {
        map.fitBounds(cellsLayerRef.current.getBounds(), { padding: [36, 36], maxZoom: 14 });
      } catch {
        // Ignore bounds error
      }
      return;
    }
    if (records.length > 0) {
      lastFitTriggerRef.current = fitBoundsTrigger;
      const latlngs = records.map((r) => [r.lat, r.lon] as [number, number]);
      map.fitBounds(L.latLngBounds(latlngs), { padding: [36, 36], maxZoom: 14 });
    }
  }, [fitBoundsTrigger, cells, records]);

  // Render committed ROI outline
  useEffect(() => {
    const group = shapeLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (activeShape && activeShape.vertices.length >= 3) {
      const color =
        guardrail?.state === 'blocked'
          ? '#dc2626'
          : guardrail?.state === 'warning'
            ? '#f59e0b'
            : '#0284c7';

      L.polygon(
        activeShape.vertices.map((v) => [v.lat, v.lon] as [number, number]),
        {
          color,
          weight: 2.5,
          dashArray: guardrail?.state === 'blocked' ? '6 6' : undefined,
          fillColor: color,
          fillOpacity: guardrail?.state === 'blocked' ? 0.14 : 0.03,
          interactive: false,
        }
      ).addTo(group);
    }
  }, [activeShape, guardrail?.state]);

  // Render live draft preview while drawing
  useEffect(() => {
    const group = draftLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (drawMode === 'box' && draftPoints.length === 1 && hoverPoint) {
      const p0 = draftPoints[0];
      const verts = createBoxVertices(
        Math.min(p0.lat, hoverPoint.lat),
        Math.min(p0.lon, hoverPoint.lon),
        Math.max(p0.lat, hoverPoint.lat),
        Math.max(p0.lon, hoverPoint.lon)
      );
      const areaKm2 = computeGeodesicAreaHa(verts) / 100;
      const previewColor =
        areaKm2 > MAX_AREA_KM2 ? '#dc2626' : areaKm2 > WARN_AREA_KM2 ? '#f59e0b' : '#0284c7';

      L.polygon(
        verts.map((v) => [v.lat, v.lon] as [number, number]),
        {
          color: previewColor,
          weight: 2.5,
          dashArray: '6 4',
          fillColor: previewColor,
          fillOpacity: 0.16,
          interactive: false,
        }
      ).addTo(group);
      L.circleMarker([p0.lat, p0.lon], {
        radius: 5,
        color: '#ffffff',
        weight: 1.5,
        fillColor: previewColor,
        fillOpacity: 1,
        interactive: false,
      }).addTo(group);
    } else if (drawMode === 'polygon' && draftPoints.length > 0) {
      const previewVerts = hoverPoint ? [...draftPoints, hoverPoint] : draftPoints;
      if (previewVerts.length >= 3) {
        const areaKm2 = computeGeodesicAreaHa(previewVerts) / 100;
        const previewColor =
          areaKm2 > MAX_AREA_KM2 ? '#dc2626' : areaKm2 > WARN_AREA_KM2 ? '#f59e0b' : '#0284c7';
        L.polygon(
          previewVerts.map((v) => [v.lat, v.lon] as [number, number]),
          {
            color: previewColor,
            weight: 2.5,
            dashArray: '5 4',
            fillColor: previewColor,
            fillOpacity: 0.15,
            interactive: false,
          }
        ).addTo(group);
      } else {
        L.polyline(
          previewVerts.map((v) => [v.lat, v.lon] as [number, number]),
          { color: '#0284c7', weight: 2.5, dashArray: '5 4', interactive: false }
        ).addTo(group);
      }

      draftPoints.forEach((v, idx) => {
        L.circleMarker([v.lat, v.lon], {
          radius: idx === 0 ? 6 : 4.5,
          color: '#ffffff',
          weight: 1.5,
          fillColor: idx === 0 ? '#16a34a' : '#0284c7',
          fillOpacity: 1,
          interactive: false,
        }).addTo(group);
      });
    }
  }, [drawMode, draftPoints, hoverPoint]);

  // Render optional live 30 m ROI cells if user ran GEE fallback
  useEffect(() => {
    const map = mapRef.current;
    const renderer = canvasRendererRef.current;
    if (!map || !renderer) return;

    if (cellsLayerRef.current) {
      map.removeLayer(cellsLayerRef.current);
      cellsLayerRef.current = null;
    }

    if (!showMlLayer || cells.length === 0) return;

    const geojsonLayer = L.geoJSON(
      {
        type: 'FeatureCollection',
        features: cells,
      } as GeoJSON.GeoJsonObject,
      {
        style: (feat) => {
          const level = feat?.properties?.risk_level as ChoroplethCellFeature['properties']['risk_level'];
          return {
            renderer,
            fillColor: RISK_COLORS[level] ?? '#9ca3af',
            color: '#0f172a',
            weight: 0.4,
            opacity: Math.min(0.8, mlLayerOpacity),
            fillOpacity: mlLayerOpacity * 0.75,
          };
        },
        onEachFeature: (feat, layer) => {
          const cell = feat as unknown as ChoroplethCellFeature;
          layer.bindPopup(() => buildCellPopupHtml(cell), { maxWidth: 280 });
          layer.on('click', () => {
            if (drawModeRef.current !== 'none') return;
            const recs = recordsRef.current;
            if (recs.length === 0) return;
            const ring = cell.geometry.coordinates[0] ?? [];
            if (ring.length === 0) return;
            const cLon = (ring[0][0] + ring[2][0]) / 2;
            const cLat = (ring[0][1] + ring[2][1]) / 2;
            let nearest = recs[0];
            let bestD2 = Infinity;
            for (let i = 0; i < recs.length; i++) {
              const dLon = recs[i].lon - cLon;
              const dLat = recs[i].lat - cLat;
              const d2 = dLon * dLon + dLat * dLat;
              if (d2 < bestD2) {
                bestD2 = d2;
                nearest = recs[i];
              }
            }
            onSelectRecordRef.current(nearest);
          });
        },
      }
    ).addTo(map);

    cellsLayerRef.current = geojsonLayer;
  }, [cells, showMlLayer, mlLayerOpacity]);

  // Render Live NDVI & Decline Raster Overlays whenever ndviResult is present & showNdviLayer is ON
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (ndviOverlayRef.current) {
      map.removeLayer(ndviOverlayRef.current);
      ndviOverlayRef.current = null;
    }
    if (declineOverlayRef.current) {
      map.removeLayer(declineOverlayRef.current);
      declineOverlayRef.current = null;
    }

    if (!ndviResult || ndviResult.status !== 'ok') return;

    const { width, height, bbox, ndvi, diff } = ndviResult.raster;
    if (width <= 0 || height <= 0 || ndvi.length === 0) return;
    const [minLon, minLat, maxLon, maxLat] = bbox;
    const bounds: L.LatLngBoundsExpression = [
      [minLat, minLon],
      [maxLat, maxLon],
    ];

    if (showNdviLayer) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const imgData = ctx.createImageData(width, height);
        const data = imgData.data;
        for (let i = 0; i < width * height; i++) {
          const val = ndvi[i];
          if (val === null || val === undefined) continue;
          const [r, g, b, a] = ndviToRgba(val);
          const off = i * 4;
          data[off] = r;
          data[off + 1] = g;
          data[off + 2] = b;
          data[off + 3] = a;
        }
        ctx.putImageData(imgData, 0, 0);
        const overlay = L.imageOverlay(canvas.toDataURL('image/png'), bounds, {
          opacity: 0.86,
          interactive: false,
          className: 'ndvi-pixelated-overlay',
        }).addTo(map);
        ndviOverlayRef.current = overlay;
      }
    }

    if (showDeclineLayer && showNdviLayer && diff && diff.length === width * height) {
      const dCanvas = document.createElement('canvas');
      dCanvas.width = width;
      dCanvas.height = height;
      const dCtx = dCanvas.getContext('2d');
      if (dCtx) {
        const imgData = dCtx.createImageData(width, height);
        const data = imgData.data;
        let anyDecline = false;
        for (let i = 0; i < width * height; i++) {
          const d = diff[i];
          if (d !== null && d !== undefined && d <= -0.15) {
            anyDecline = true;
            const off = i * 4;
            data[off] = 220;
            data[off + 1] = 38;
            data[off + 2] = 38;
            data[off + 3] = 225;
          }
        }
        if (anyDecline) {
          dCtx.putImageData(imgData, 0, 0);
          const dOverlay = L.imageOverlay(dCanvas.toDataURL('image/png'), bounds, {
            opacity: 0.9,
            interactive: false,
          }).addTo(map);
          declineOverlayRef.current = dOverlay;
        }
      }
    }
  }, [ndviResult, showNdviLayer, showDeclineLayer]);

  const finishPolygon = () => {
    const verts = deduplicateVertices(draftPoints);
    if (verts.length < 3) {
      cancelDraft();
      return;
    }
    emitShape('polygon', verts);
    setDraftPoints([]);
    setHoverPoint(null);
    setDrawMode('none');
  };

  const liveDraftAreaKm2 = (() => {
    if (drawMode === 'box' && draftPoints.length === 1 && hoverPoint) {
      const p0 = draftPoints[0];
      return (
        computeGeodesicAreaHa(
          createBoxVertices(
            Math.min(p0.lat, hoverPoint.lat),
            Math.min(p0.lon, hoverPoint.lon),
            Math.max(p0.lat, hoverPoint.lat),
            Math.max(p0.lon, hoverPoint.lon)
          )
        ) / 100
      );
    }
    if (drawMode === 'polygon') {
      const verts = hoverPoint ? [...draftPoints, hoverPoint] : draftPoints;
      if (verts.length >= 3) {
        return computeGeodesicAreaHa(verts) / 100;
      }
    }
    return null;
  })();

  const hasNdviForShape = ndviResult?.status === 'ok';
  const hasRiskForShape = Boolean((shapeAnalysis && shapeAnalysis.cells.length > 0) || clientMlResult);
  const shapeOverlayMode: 'ndvi' | 'risk' | 'none' =
    showGridLayer && hasRiskForShape
      ? 'risk'
      : showNdviLayer && hasNdviForShape
        ? 'ndvi'
        : 'none';
  const hasVisibleTerritory =
    (showGridLayer &&
      (activeGridCells.length > 0 || Boolean(activeShape && clientMlResult))) ||
    (showHighRiskLayer && activeHotspotPixels.length > 0);
  const hasVisibleNdvi = Boolean(hasNdviForShape && showNdviLayer);

  const activeRiskMetric: 'cell_tier' | 'max_risk' =
    gridMetric === 'max_risk' ? 'max_risk' : 'cell_tier';

  return (
    <div className="relative flex flex-col bg-white border-0 rounded-none md:border md:border-slate-200 md:rounded-md overflow-hidden">
      {/* Desktop Map Control Bar (hidden on mobile < 768px in favor of floating map controls) */}
      <div className="hidden md:flex relative z-20 flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Filter study region"
            value={selectedRegion}
            onChange={(e) => onSelectRegion(e.target.value as RegionId | 'all')}
            className="px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <option value="all">{t.allRegions}</option>
            {REGION_ORDER.map((r) => (
              <option key={r} value={r}>
                {lang === 'uz' ? REGION_META[r].labelUz : REGION_META[r].label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              if (drawMode === 'box') {
                cancelDraft();
              } else {
                dragStartRef.current = null;
                boxAwaitingSecondCornerRef.current = false;
                setDraftPoints([]);
                setHoverPoint(null);
                setDrawMode('box');
              }
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
              drawMode === 'box'
                ? 'bg-sky-700 text-white border-sky-800'
                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <BoxSelect className="w-3.5 h-3.5" />
            {t.drawBox}
          </button>

          <button
            type="button"
            onClick={() => {
              if (drawMode === 'polygon') {
                cancelDraft();
              } else {
                dragStartRef.current = null;
                boxAwaitingSecondCornerRef.current = false;
                setDraftPoints([]);
                setHoverPoint(null);
                setDrawMode('polygon');
              }
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
              drawMode === 'polygon'
                ? 'bg-sky-700 text-white border-sky-800'
                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Pentagon className="w-3.5 h-3.5" />
            {t.drawPolygon}
          </button>

          {drawMode === 'polygon' && draftPoints.length >= 3 && (
            <button
              type="button"
              onClick={finishPolygon}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
            >
              {t.finish} ({draftPoints.length} {t.ptsUnit})
            </button>
          )}

          {drawMode !== 'none' && (
            <button
              type="button"
              onClick={cancelDraft}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              {t.cancel}
            </button>
          )}

          {activeShape && drawMode === 'none' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const map = mapRef.current;
                  if (!map || !activeShape) return;
                  const [minLon, minLat, maxLon, maxLat] = activeShape.bbox;
                  map.fitBounds(
                    [
                      [minLat, minLon],
                      [maxLat, maxLon],
                    ],
                    { padding: [36, 36], maxZoom: 15 }
                  );
                }}
                title={t.zoomToAreaTitle}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                {t.focusArea}
              </button>
              <button
                type="button"
                onClick={onClearShape}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t.clearShape}
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={showUzBoundary}
              onChange={(e) => setShowUzBoundary(e.target.checked)}
              className="rounded border-slate-300 text-slate-800 focus:ring-slate-600"
            />
            {t.uzBorder}
          </label>

          {activeShape ? (
            <div className="inline-flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Map overlay mode"
                className="inline-flex rounded border border-slate-300 overflow-hidden text-xs bg-white"
              >
                <button
                  type="button"
                  disabled={!hasNdviForShape}
                  onClick={() => {
                    onToggleNdviLayer?.(true);
                    onToggleGridLayer(false);
                    onToggleHighRiskLayer(false);
                  }}
                  className={`px-2.5 py-1 font-medium transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                    shapeOverlayMode === 'ndvi'
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {t.overlayCurrentNdvi}
                </button>
                <button
                  type="button"
                  disabled={!hasRiskForShape}
                  title={
                    !hasRiskForShape && ndviResult?.status === 'ok' && ndviResult.stats.mean < 0.45
                      ? t.lowVegBlockedMsg
                      : undefined
                  }
                  onClick={() => {
                    onToggleNdviLayer?.(false);
                    onToggleGridLayer(true);
                    onToggleHighRiskLayer(false);
                  }}
                  className={`px-2.5 py-1 font-medium transition-colors whitespace-nowrap border-l border-slate-200 disabled:opacity-45 disabled:cursor-not-allowed ${
                    shapeOverlayMode === 'risk'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {t.overlayRisk2030}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleNdviLayer?.(false);
                    onToggleGridLayer(false);
                    onToggleHighRiskLayer(false);
                  }}
                  className={`px-2.5 py-1 font-medium transition-colors whitespace-nowrap border-l border-slate-200 ${
                    shapeOverlayMode === 'none'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {t.overlayHide}
                </button>
              </div>

              {shapeOverlayMode === 'risk' && (
                <div
                  role="group"
                  aria-label="Risk view mode"
                  className="inline-flex rounded border border-slate-300 overflow-hidden text-[11px] bg-white"
                >
                  {(
                    [
                      ['cell_tier', t.overallRiskToggle],
                      ['max_risk', t.worstCaseHotspotsToggle],
                    ] as const
                  ).map(([mKey, mLabel], idx) => (
                    <button
                      key={mKey}
                      type="button"
                      onClick={() => onChangeGridMetric(mKey)}
                      className={`px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        activeRiskMetric === mKey
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {mLabel}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showGridLayer}
                  onChange={(e) => onToggleGridLayer(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <Layers className="w-3.5 h-3.5 text-slate-500" />
                {t.riskCells}
              </label>

              {showGridLayer && (
                <div
                  role="group"
                  aria-label="Risk view mode"
                  className="inline-flex rounded border border-slate-300 overflow-hidden text-[11px] bg-white"
                >
                  {(
                    [
                      ['cell_tier', t.overallRiskToggle],
                      ['max_risk', t.worstCaseHotspotsToggle],
                    ] as const
                  ).map(([mKey, mLabel], idx) => (
                    <button
                      key={mKey}
                      type="button"
                      onClick={() => onChangeGridMetric(mKey)}
                      className={`px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        activeRiskMetric === mKey
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {mLabel}
                    </button>
                  ))}
                </div>
              )}

              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showHighRiskLayer}
                  onChange={(e) => onToggleHighRiskLayer(e.target.checked)}
                  className="rounded border-slate-300 text-red-600 focus:ring-red-600"
                />
                {t.highRiskHotspots}
              </label>
            </>
          )}

          {cells.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={showMlLayer}
                onChange={(e) => onToggleMlLayer(e.target.checked)}
                className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
              />
              ROI 30 m
            </label>
          )}

          {(hasVisibleTerritory || (cells.length > 0 && showMlLayer)) && (
            <div className="inline-flex items-center gap-1.5 pl-2 border-l border-slate-300">
              <span className="text-[11px] text-slate-500">{t.opacity}:</span>
              <input
                type="range"
                min={0.2}
                max={1.0}
                step={0.05}
                value={mlLayerOpacity}
                onChange={(e) => setMlLayerOpacity(Number(e.target.value))}
                className="w-16 accent-slate-800 cursor-pointer"
                title="Adjust territory opacity"
              />
              <span className="font-mono text-[11px] text-slate-600 w-8">
                {Math.round(mlLayerOpacity * 100)}%
              </span>
            </div>
          )}

          <div className="inline-flex rounded border border-slate-300 overflow-hidden text-xs">
            {(['map', 'topo', 'satellite'] as BasemapMode[]).map((bMode) => (
              <button
                key={bMode}
                type="button"
                onClick={() => setBasemap(bMode)}
                className={`px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                  basemap === bMode
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {bMode === 'map' ? t.basemapMap : bMode === 'topo' ? t.basemapTopo : t.basemapSat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Desktop Live Drawing Instruction Bar */}
      {drawMode !== 'none' && (
        <div className="hidden md:flex relative z-20 px-3 py-1.5 bg-slate-900 text-slate-100 text-xs font-mono items-center justify-between gap-2 border-b border-slate-800">
          <span>
            {drawMode === 'box'
              ? draftPoints.length === 0
                ? t.drawBoxHintStart
                : t.drawBoxHintEnd
              : `${t.drawPolyHint} (${draftPoints.length} ${t.placedSuffix}) · ${t.finishOrDblClick}`}
          </span>
          {liveDraftAreaKm2 !== null && (
            <span
              className={
                liveDraftAreaKm2 > MAX_AREA_KM2
                  ? 'text-red-400 font-bold whitespace-nowrap'
                  : liveDraftAreaKm2 > WARN_AREA_KM2
                    ? 'text-amber-300 font-semibold whitespace-nowrap'
                    : 'text-emerald-300 font-semibold whitespace-nowrap'
              }
            >
              {liveDraftAreaKm2.toFixed(2)} km²
            </span>
          )}
        </div>
      )}

      {/* Desktop Area Guardrail Banner */}
      {guardrail && guardrail.state === 'blocked' && (
        <div className="hidden md:flex relative z-20 px-3 py-2 bg-red-50 border-b border-red-200 items-center justify-between gap-2 text-xs text-red-900">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
            <span>{guardrail.message}</span>
          </div>
          <button
            type="button"
            onClick={onClearShape}
            className="px-2.5 py-1 rounded bg-red-600 text-white font-medium hover:bg-red-700 shrink-0"
          >
            {t.reset}
          </button>
        </div>
      )}

      {guardrail && guardrail.state === 'warning' && (
        <div className="hidden md:flex relative z-20 px-3 py-1.5 bg-amber-50 border-b border-amber-200 items-center gap-2 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{guardrail.message}</span>
        </div>
      )}

      {/* Full-Height Mobile / Large Desktop Map Canvas */}
      <div
        className={`relative z-0 overflow-hidden h-[calc(100dvh-56px)] md:h-[72vh] md:min-h-[540px] md:max-h-[820px] w-full ${
          drawMode !== 'none' ? 'cursor-crosshair drawing-active touch-none' : ''
        }`}
      >
        <div ref={containerRef} className="w-full h-full" />

        {/* Mobile Top Floating Horizontally Scrollable Pill Bar (< 768px) */}
        <div className="md:hidden absolute top-2.5 left-2.5 right-2.5 z-[450]">
          <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <select
              aria-label="Filter study region"
              value={selectedRegion}
              onChange={(e) => onSelectRegion(e.target.value as RegionId | 'all')}
              className="h-10 px-3 text-xs font-semibold rounded-full border border-slate-300/90 bg-white/95 backdrop-blur-md text-slate-900 shadow-md whitespace-nowrap shrink-0"
            >
              <option value="all">{t.allRegions}</option>
              {REGION_ORDER.map((r) => (
                <option key={r} value={r}>
                  {lang === 'uz' ? REGION_META[r].labelUz : REGION_META[r].label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                if (drawMode === 'box') {
                  cancelDraft();
                } else {
                  dragStartRef.current = null;
                  boxAwaitingSecondCornerRef.current = false;
                  setDraftPoints([]);
                  setHoverPoint(null);
                  setDrawMode('box');
                }
              }}
              className={`h-10 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold rounded-full border shadow-md backdrop-blur-md transition-colors whitespace-nowrap shrink-0 ${
                drawMode === 'box'
                  ? 'bg-sky-700 text-white border-sky-800'
                  : 'bg-white/95 text-slate-800 border-slate-300/90'
              }`}
            >
              <BoxSelect className="w-3.5 h-3.5" />
              {t.drawBox}
            </button>

            <button
              type="button"
              onClick={() => {
                if (drawMode === 'polygon') {
                  cancelDraft();
                } else {
                  dragStartRef.current = null;
                  boxAwaitingSecondCornerRef.current = false;
                  setDraftPoints([]);
                  setHoverPoint(null);
                  setDrawMode('polygon');
                }
              }}
              className={`h-10 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold rounded-full border shadow-md backdrop-blur-md transition-colors whitespace-nowrap shrink-0 ${
                drawMode === 'polygon'
                  ? 'bg-sky-700 text-white border-sky-800'
                  : 'bg-white/95 text-slate-800 border-slate-300/90'
              }`}
            >
              <Pentagon className="w-3.5 h-3.5" />
              {t.drawPolygon}
            </button>

            {drawMode === 'polygon' && draftPoints.length >= 3 && (
              <button
                type="button"
                onClick={finishPolygon}
                className="h-10 inline-flex items-center gap-1 px-3.5 text-xs font-semibold rounded-full bg-emerald-600 text-white shadow-md whitespace-nowrap shrink-0"
              >
                {t.finish} ({draftPoints.length})
              </button>
            )}

            {drawMode !== 'none' && (
              <button
                type="button"
                onClick={cancelDraft}
                className="h-10 inline-flex items-center gap-1 px-3 text-xs font-semibold rounded-full border border-slate-300/90 bg-white/95 backdrop-blur-md text-slate-800 shadow-md whitespace-nowrap shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                {t.cancel}
              </button>
            )}
          </div>
        </div>

        {/* Mobile Floating Right-Side Stack: Layers Popover + Compact Zoom */}
        <div
          ref={mobileLayersRef}
          className="md:hidden absolute top-14 right-2.5 z-[445] flex flex-col items-end gap-2"
        >
          <button
            type="button"
            onClick={() => setMobileLayersOpen((v) => !v)}
            aria-expanded={mobileLayersOpen}
            className={`h-10 px-3 rounded-full border shadow-md backdrop-blur-md inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
              mobileLayersOpen
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white/95 text-slate-800 border-slate-300/90'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{t.layersBtn}</span>
          </button>

          {mobileLayersOpen && (
            <div className="w-64 bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl shadow-xl p-3 space-y-3 text-xs text-slate-800">
              <div>
                <div className="text-[11px] font-semibold text-slate-500 mb-1.5">Basemap</div>
                <div className="grid grid-cols-3 rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
                  {(['map', 'topo', 'satellite'] as BasemapMode[]).map((bMode, idx) => (
                    <button
                      key={bMode}
                      type="button"
                      onClick={() => setBasemap(bMode)}
                      className={`py-2 text-[11px] font-semibold transition-colors ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        basemap === bMode
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-700 hover:bg-white'
                      }`}
                    >
                      {bMode === 'map'
                        ? t.basemapMap
                        : bMode === 'topo'
                          ? t.basemapTopo
                          : t.basemapSat}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between py-1 cursor-pointer">
                <span className="font-medium text-slate-800">{t.uzBorder}</span>
                <input
                  type="checkbox"
                  checked={showUzBoundary}
                  onChange={(e) => setShowUzBoundary(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-slate-800"
                />
              </label>

              {!activeShape && (
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <label className="flex items-center justify-between py-0.5 cursor-pointer">
                    <span className="font-medium text-slate-800">{t.riskCells}</span>
                    <input
                      type="checkbox"
                      checked={showGridLayer}
                      onChange={(e) => onToggleGridLayer(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-emerald-700"
                    />
                  </label>
                  <label className="flex items-center justify-between py-0.5 cursor-pointer">
                    <span className="font-medium text-slate-800">{t.highRiskHotspots}</span>
                    <input
                      type="checkbox"
                      checked={showHighRiskLayer}
                      onChange={(e) => onToggleHighRiskLayer(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-red-600"
                    />
                  </label>
                </div>
              )}

              {(hasVisibleTerritory || (cells.length > 0 && showMlLayer)) && (
                <div className="pt-2 border-t border-slate-200">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1">
                    <span>{t.opacity}</span>
                    <span className="font-mono tabular-nums">{Math.round(mlLayerOpacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.0}
                    step={0.05}
                    value={mlLayerOpacity}
                    onChange={(e) => setMlLayerOpacity(Number(e.target.value))}
                    className="w-full accent-slate-800 cursor-pointer"
                  />
                </div>
              )}

              {activeShape && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      const map = mapRef.current;
                      if (!map || !activeShape) return;
                      const [minLon, minLat, maxLon, maxLat] = activeShape.bbox;
                      map.fitBounds(
                        [
                          [minLat, minLon],
                          [maxLat, maxLon],
                        ],
                        { padding: [36, 36], maxZoom: 15 }
                      );
                      setMobileLayersOpen(false);
                    }}
                    className="h-9 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold text-[11px]"
                  >
                    <LocateFixed className="w-3.5 h-3.5" />
                    {t.focusArea}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClearShape();
                      setMobileLayersOpen(false);
                    }}
                    className="h-9 inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50 text-red-700 font-semibold text-[11px]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t.clearShape}
                  </button>
                </div>
              )}
            </div>
          )}

          {!mobileLayersOpen && (
            <div className="flex flex-col bg-white/95 backdrop-blur-md border border-slate-300/90 rounded-2xl shadow-md overflow-hidden">
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => mapRef.current?.zoomIn()}
                className="w-10 h-10 inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 border-b border-slate-200"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => mapRef.current?.zoomOut()}
                className="w-10 h-10 inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 border-b border-slate-200"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label={t.clearRegionFilter}
                title={t.clearRegionFilter}
                onClick={() => {
                  onSelectRegion('all');
                  mapRef.current?.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: true });
                }}
                className="w-10 h-10 inline-flex items-center justify-center text-slate-700 hover:bg-slate-100"
              >
                <LocateFixed className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Mobile Top-Left Floating Status / Drawing Prompt / Guardrail Stack */}
        <div className="md:hidden absolute top-14 left-2.5 right-24 z-[430] flex flex-col items-start gap-1.5 pointer-events-none">
          {drawMode !== 'none' && (
            <div className="pointer-events-auto rounded-xl bg-slate-900/90 backdrop-blur-md text-slate-100 px-3 py-1.5 text-[11px] font-mono shadow-md flex items-center gap-2 max-w-full">
              <span className="truncate">
                {drawMode === 'box'
                  ? draftPoints.length === 0
                    ? t.drawBoxHintStart
                    : t.drawBoxHintEnd
                  : `${t.drawPolyHint} (${draftPoints.length})`}
              </span>
              {liveDraftAreaKm2 !== null && (
                <span
                  className={`shrink-0 font-bold ${
                    liveDraftAreaKm2 > MAX_AREA_KM2
                      ? 'text-red-400'
                      : liveDraftAreaKm2 > WARN_AREA_KM2
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                  }`}
                >
                  {liveDraftAreaKm2.toFixed(1)} km²
                </span>
              )}
            </div>
          )}

          {guardrail && guardrail.state === 'blocked' && (
            <div className="pointer-events-auto rounded-xl bg-red-50/95 backdrop-blur-md border border-red-200 px-3 py-2 text-[11px] text-red-900 shadow-md flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
              <span className="line-clamp-2">{guardrail.message}</span>
              <button
                type="button"
                onClick={onClearShape}
                className="px-2 py-1 rounded-lg bg-red-600 text-white font-semibold shrink-0"
              >
                {t.reset}
              </button>
            </div>
          )}

          {(isNdviAnalyzing || isPredicting || isLoadingGrid || isLoadingHotspots) && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-full bg-white/95 backdrop-blur-md border border-slate-300 px-3 py-1.5 text-[11px] font-medium text-slate-800 shadow-md flex items-center gap-1.5"
            >
              <Loader2 className="w-3.5 h-3.5 text-emerald-700 animate-spin shrink-0" />
              <span className="truncate">
                {isNdviAnalyzing
                  ? t.analyzingNdviMap
                  : isLoadingHotspots
                    ? t.loadingHotspots
                    : isLoadingGrid
                      ? t.loadingGrid
                      : t.fetchingPixels}
              </span>
            </div>
          )}

          {drawMode === 'none' && (hasVisibleTerritory || hasVisibleNdvi) && (
            <div className="rounded-xl bg-white/90 backdrop-blur-md border border-slate-200/90 px-2.5 py-1.5 text-[10px] shadow-sm flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-800">
              {hasVisibleTerritory ? (
                activeRiskMetric === 'max_risk' ? (
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#dc2626] border border-[#991b1b]" />
                    <span>{t.riskHighLabel}</span>
                  </span>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#dc2626]/70" />
                      High
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#ea580c]/55" />
                      Elev
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#eab308]/45" />
                      Med
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <span className="w-2 h-2 rounded-xs border border-dashed border-slate-400 bg-transparent" />
                      {t.riskLowClearLabel}
                    </span>
                  </>
                )
              ) : (
                <>
                  <span className="font-semibold text-slate-900">NDVI:</span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-xs bg-[#ea580c]" /> &lt;0.3
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-xs bg-[#fde047]" /> 0.3–0.5
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-xs bg-[#16a34a]" /> 0.7+
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Mobile Clean-Load Exploration Prompt (< 768px) */}
        {!activeShape && selectedRegion === 'all' && drawMode === 'none' && !hasVisibleTerritory && (
          <div className="md:hidden absolute bottom-4 left-3 right-3 z-[420] pointer-events-none flex justify-center">
            <div className="rounded-xl bg-white/92 backdrop-blur-md border border-slate-200/90 px-3.5 py-2 text-[11px] font-medium text-slate-700 shadow-md text-center max-w-sm">
              {t.cleanMapNote}
            </div>
          </div>
        )}

        {/* Mobile Floating Bottom Switcher above Bottom Sheet (< 768px) */}
        {(activeShape || (showGridLayer && !isMobileSheetExpanded)) && (
          <div
            className={`md:hidden absolute left-1/2 -translate-x-1/2 z-[450] flex flex-col items-center gap-1.5 transition-all duration-200 max-w-[94vw] ${
              isMobileSheetExpanded
                ? 'opacity-0 pointer-events-none bottom-4'
                : hasMobileSheet
                  ? 'bottom-[136px]'
                  : 'bottom-4'
            }`}
          >
            {showGridLayer && (!activeShape || shapeOverlayMode === 'risk') && (
              <div
                role="group"
                aria-label="Risk view mode"
                className="inline-flex rounded-full bg-white/95 backdrop-blur-md border border-slate-300/90 p-0.5 shadow-md text-[11px]"
              >
                {(
                  [
                    ['cell_tier', t.overallRiskToggle],
                    ['max_risk', t.worstCaseHotspotsToggle],
                  ] as const
                ).map(([mKey, mLabel]) => (
                  <button
                    key={mKey}
                    type="button"
                    onClick={() => onChangeGridMetric(mKey)}
                    className={`px-3 py-1.5 rounded-full font-semibold transition-colors whitespace-nowrap ${
                      activeRiskMetric === mKey
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700'
                    }`}
                  >
                    {mLabel}
                  </button>
                ))}
              </div>
            )}

            {activeShape && (
              <div
                role="group"
                aria-label="Map overlay mode"
                className="inline-flex rounded-full bg-white/95 backdrop-blur-md border border-slate-300/90 p-1 shadow-lg text-xs"
              >
                <button
                  type="button"
                  disabled={!hasNdviForShape}
                  onClick={() => {
                    onToggleNdviLayer?.(true);
                    onToggleGridLayer(false);
                    onToggleHighRiskLayer(false);
                  }}
                  className={`px-3.5 py-2 rounded-full font-semibold transition-colors whitespace-nowrap disabled:opacity-40 ${
                    shapeOverlayMode === 'ndvi'
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-700'
                  }`}
                >
                  {t.overlayCurrentNdvi}
                </button>
                <button
                  type="button"
                  disabled={!hasRiskForShape}
                  onClick={() => {
                    onToggleNdviLayer?.(false);
                    onToggleGridLayer(true);
                    onToggleHighRiskLayer(false);
                  }}
                  className={`px-3.5 py-2 rounded-full font-semibold transition-colors whitespace-nowrap disabled:opacity-40 ${
                    shapeOverlayMode === 'risk'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700'
                  }`}
                >
                  {t.overlayRisk2030}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleNdviLayer?.(false);
                    onToggleGridLayer(false);
                    onToggleHighRiskLayer(false);
                  }}
                  className={`px-3.5 py-2 rounded-full font-semibold transition-colors whitespace-nowrap ${
                    shapeOverlayMode === 'none'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-600'
                  }`}
                >
                  {t.overlayHideShort}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Desktop Loading Indicator */}
        {(isNdviAnalyzing || isPredicting || isLoadingGrid || isLoadingHotspots) && (
          <div
            role="status"
            aria-live="polite"
            className="hidden md:flex absolute top-3 left-3 z-[400] bg-white/95 border border-slate-300 rounded px-3 py-2 text-xs font-medium text-slate-800 shadow-sm items-center gap-2"
          >
            <Loader2 className="w-4 h-4 text-emerald-700 animate-spin shrink-0" />
            <span>
              {isNdviAnalyzing
                ? t.analyzingNdviMap
                : isLoadingHotspots
                  ? t.loadingHotspots
                  : isLoadingGrid
                    ? t.loadingGrid
                    : t.fetchingPixels}
            </span>
          </div>
        )}

        {/* Desktop Zoom Controls + Reset Overview */}
        <div className="hidden md:flex absolute top-3 right-3 z-[400] flex-col bg-white/95 border border-slate-300 rounded shadow-sm overflow-hidden">
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => mapRef.current?.zoomIn()}
            className="p-2 text-slate-700 hover:bg-slate-100 border-b border-slate-200"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => mapRef.current?.zoomOut()}
            className="p-2 text-slate-700 hover:bg-slate-100 border-b border-slate-200"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={t.clearRegionFilter}
            title={t.clearRegionFilter}
            onClick={() => {
              onSelectRegion('all');
              mapRef.current?.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: true });
            }}
            className="p-2 text-slate-700 hover:bg-slate-100"
          >
            <LocateFixed className="w-4 h-4" />
          </button>
        </div>

        {/* Desktop Bottom-Left Legend & Cursor Coordinates */}
        <div className="hidden md:block absolute bottom-3 left-3 z-[400] bg-white/95 border border-slate-300 rounded px-3 py-2 text-xs shadow-sm pointer-events-none max-w-[92%]">
          {hasVisibleTerritory && (
            <>
              <div className="font-semibold text-slate-900 mb-1">
                {activeRiskMetric === 'max_risk'
                  ? t.worstCaseLegendTitle
                  : t.relativeRiskLevel}
              </div>

              {activeRiskMetric === 'max_risk' ? (
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-800 font-medium mb-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-xs inline-block bg-[#dc2626] border border-[#991b1b]" />
                    {t.riskHighLabel}
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-800 font-medium mb-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-xs inline-block bg-[#dc2626]/70 border border-slate-700/30" />
                    {t.riskHighLabel}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-xs inline-block bg-[#ea580c]/55 border border-slate-700/30" />
                    {t.riskElevatedLabel}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-xs inline-block bg-[#eab308]/40 border border-slate-700/30" />
                    {t.riskMedLabel}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-500">
                    <span className="w-3 h-3 rounded-xs inline-block border border-dashed border-slate-400 bg-transparent" />
                    {t.riskLowClearLabel}
                  </span>
                </div>
              )}
            </>
          )}

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-600">
            <Crosshair className="w-3 h-3 text-slate-500" />
            <span>
              {cursorCoords.lon.toFixed(5)}°E, {cursorCoords.lat.toFixed(5)}°N
            </span>
            <span className="text-slate-400">·</span>
            <span>z{currentZoom}</span>
            {activeShape && (
              <>
                <span className="text-slate-400">·</span>
                <span>{(activeShape.areaHa / 100).toFixed(2)} km²</span>
              </>
            )}
            {(() => {
              if (!ndviResult || ndviResult.status !== 'ok') return null;
              const [minLon, minLat, maxLon, maxLat] = ndviResult.raster.bbox;
              if (
                cursorCoords.lon < minLon ||
                cursorCoords.lon > maxLon ||
                cursorCoords.lat < minLat ||
                cursorCoords.lat > maxLat
              ) {
                return null;
              }
              const col = Math.floor(
                ((cursorCoords.lon - minLon) / (maxLon - minLon)) * ndviResult.raster.width
              );
              const row = Math.floor(
                ((maxLat - cursorCoords.lat) / (maxLat - minLat)) * ndviResult.raster.height
              );
              if (
                row < 0 ||
                row >= ndviResult.raster.height ||
                col < 0 ||
                col >= ndviResult.raster.width
              ) {
                return null;
              }
              const pxIdx = row * ndviResult.raster.width + col;
              const pxVal = ndviResult.raster.ndvi[pxIdx];
              if (pxVal === null || pxVal === undefined) return null;
              const mlScore =
                clientMlResult && pxIdx < clientMlResult.scores.length
                  ? clientMlResult.scores[pxIdx]
                  : null;
              const mlTier =
                clientMlResult && pxIdx < clientMlResult.tiers.length
                  ? clientMlResult.tiers[pxIdx]
                  : null;
              return (
                <>
                  <span className="text-slate-400">·</span>
                  <span className="font-semibold text-emerald-800">NDVI: {pxVal.toFixed(3)}</span>
                  {mlScore !== null && mlScore !== undefined && mlTier && (
                    <>
                      <span className="text-slate-400">·</span>
                      <span className="font-semibold" style={{ color: TIER_COLORS[mlTier] }}>
                        Risk: {mlTier} ({mlScore.toFixed(3)})
                      </span>
                    </>
                  )}
                </>
              );
            })()}
          </div>
        </div>

        {/* Desktop Bottom-Right NDVI Legend (when live NDVI raster is visible) */}
        {hasVisibleNdvi && (
          <div className="hidden md:block absolute bottom-3 right-3 z-[400] bg-white/95 border border-slate-300 rounded px-3 py-2 text-xs shadow-sm pointer-events-none">
            <div className="font-bold text-slate-900 mb-1">NDVI</div>
            <div className="space-y-1 text-[11px] text-slate-800">
              {NDVI_LEGEND_ITEMS.map((item) => (
                <div key={item.range} className="flex items-center gap-2">
                  <span
                    className="w-3 h-3 rounded-xs inline-block border border-slate-700/20 shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="font-mono text-slate-600">{item.range}</span>
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

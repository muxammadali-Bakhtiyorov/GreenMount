import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  BoxSelect,
  Crosshair,
  Info,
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
import {
  computeGeodesicAreaHa,
  createBoxVertices,
  getBboxFromVertices,
  MAX_AREA_KM2,
  RELATIVE_RISK_NOTE,
  RISK_COLORS,
  WARN_AREA_KM2,
} from '../lib/predictions';
import type {
  ChoroplethCellFeature,
  DrawnShape,
  GuardrailEvaluation,
  LatLngPoint,
  PredictionRecord,
} from '../types/deforestation';
import { NDVI_LEGEND_ITEMS, type AppMode, type NdviAnalyzeResult } from '../types/ndvi';

export type BasemapMode = 'map' | 'topo' | 'satellite';
export type DrawMode = 'none' | 'box' | 'polygon';

export interface MapViewport {
  center: [number, number];
  zoom: number;
}

// Center on Uzbekistan mountain / Charvak region (no pre-loaded predictions)
export const DEFAULT_CENTER: [number, number] = [41.32, 70.12];
export const DEFAULT_ZOOM = 10;

function ndviToRgba(v: number): [number, number, number, number] {
  if (v < 0.1) return [185, 28, 28, 215];     // 0 - 0.1 Bare / Water (#b91c1c)
  if (v < 0.3) return [234, 88, 12, 215];     // 0.1 - 0.3 Sparse (#ea580c)
  if (v < 0.5) return [253, 224, 71, 215];    // 0.3 - 0.5 Grassland (#fde047)
  if (v < 0.7) return [132, 204, 22, 215];    // 0.5 - 0.7 Shrub/Crop (#84cc16)
  if (v < 0.85) return [22, 163, 74, 215];    // 0.7 - 0.85 Dense (#16a34a)
  return [20, 83, 45, 225];                   // 0.85+ Very Dense (#14532d)
}

interface InteractiveMapProps {
  mode: AppMode;
  records: PredictionRecord[];
  cells: ChoroplethCellFeature[];
  ndviResult?: NdviAnalyzeResult | null;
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
      <span style="font-weight:700; color:${color};">${p.risk_level} Risk Cell</span>
    </div>
    <div class="mono" style="font-size:11.5px; line-height:1.65;">
      <div>risk_score: <strong>${p.risk_score.toFixed(1)}</strong></div>
      <div>n_pixels: <strong>${p.n_pixels}</strong></div>
      <div>share_high: <strong>${(p.share_high * 100).toFixed(1)}%</strong> (${p.share_high.toFixed(3)})</div>
    </div>
  </div>`;
}

export const InteractiveMap: React.FC<InteractiveMapProps> = ({
  mode,
  records,
  cells,
  ndviResult = null,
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
  const cellsLayerRef = useRef<L.GeoJSON | null>(null);
  const ndviOverlayRef = useRef<L.ImageOverlay | null>(null);
  const declineOverlayRef = useRef<L.ImageOverlay | null>(null);
  const shapeLayerRef = useRef<L.LayerGroup | null>(null);
  const draftLayerRef = useRef<L.LayerGroup | null>(null);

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
  const [mlLayerOpacity, setMlLayerOpacity] = useState<number>(0.75);
  const [drawMode, setDrawModeState] = useState<DrawMode>('none');
  const setDrawMode = (next: DrawMode) => {
    setDrawModeState(next);
    onDrawModeChange?.(next);
  };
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
      onViewportChangeRef.current?.({
        center: [c.lat, c.lng],
        zoom: map.getZoom(),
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
      const mode = drawModeRef.current;
      if (mode === 'none') return;
      if (e.originalEvent && e.originalEvent.button !== 0) return;

      const pt = { lat: e.latlng.lat, lon: e.latlng.lng };
      if (mode === 'box') {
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
      const mode = drawModeRef.current;
      if (mode === 'none' || ev.touches.length !== 1) return;
      ev.preventDefault();
      const t = ev.touches[0];
      const { pt, pixel } = getPtFromClient(t.clientX, t.clientY);
      setCursorCoords(pt);

      if (mode === 'box') {
        if (boxAwaitingSecondCornerRef.current && draftPointsRef.current.length >= 1) {
          commitBoxRef.current(draftPointsRef.current[0], pt);
          return;
        }
        boxAwaitingSecondCornerRef.current = false;
        dragStartRef.current = { pt, pixel, active: true };
        setDraftPoints([pt]);
        setHoverPoint(pt);
      } else if (mode === 'polygon') {
        setDraftPoints((prev) => [...prev, pt]);
        setHoverPoint(pt);
      }
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (drawModeRef.current === 'none' || ev.touches.length !== 1) return;
      ev.preventDefault();
      const t = ev.touches[0];
      const { pt } = getPtFromClient(t.clientX, t.clientY);
      setCursorCoords(pt);
      setHoverPoint(pt);
    };

    const onTouchEnd = (ev: TouchEvent) => {
      if (drawModeRef.current !== 'box') return;
      const start = dragStartRef.current;
      if (!start || !start.active) return;
      ev.preventDefault();
      const t = ev.changedTouches[0];
      const { pt, pixel } = getPtFromClient(t.clientX, t.clientY);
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

  // Render Uzbekistan national boundary GeoJSON
  useEffect(() => {
    const group = uzBoundaryLayerRef.current;
    const renderer = canvasRendererRef.current;
    if (!group || !renderer) return;
    group.clearLayers();

    if (!showUzBoundary) return;

    const isSat = basemap === 'satellite';
    // Subtle outer casing for legibility across light/dark basemaps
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

    // Primary Uzbekistan border stroke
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

  // Fit bounds when manual file upload triggers fitBoundsTrigger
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
          fillOpacity: guardrail?.state === 'blocked' ? 0.14 : 0.04,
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

  // Render Option A Risk Cells ONLY when mode === 'risk'
  useEffect(() => {
    const map = mapRef.current;
    const renderer = canvasRendererRef.current;
    if (!map || !renderer) return;

    if (cellsLayerRef.current) {
      map.removeLayer(cellsLayerRef.current);
      cellsLayerRef.current = null;
    }

    if (mode !== 'risk' || !showMlLayer || cells.length === 0) return;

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
            color: '#334155',
            weight: 0.6,
            opacity: Math.min(1, mlLayerOpacity + 0.15),
            fillOpacity: mlLayerOpacity,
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
  }, [mode, cells, showMlLayer, mlLayerOpacity]);

  // Render Option B Live NDVI & Decline Raster Overlays ONLY when mode === 'ndvi'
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

    if (mode !== 'ndvi' || !ndviResult || ndviResult.status !== 'ok') return;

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

    if (showDeclineLayer && diff && diff.length === width * height) {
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
  }, [mode, ndviResult, showNdviLayer, showDeclineLayer]);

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

  return (
    <div className="relative flex flex-col bg-white border border-slate-200 rounded-md overflow-hidden">
      {/* Compact Map Control Bar */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-1.5">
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
            Draw Box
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
            Draw Polygon
          </button>

          {drawMode === 'polygon' && draftPoints.length >= 3 && (
            <button
              type="button"
              onClick={finishPolygon}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
            >
              Finish ({draftPoints.length} pts)
            </button>
          )}

          {drawMode !== 'none' && (
            <button
              type="button"
              onClick={cancelDraft}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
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
                title="Zoom map to drawn area"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                Focus Area
              </button>
              <button
                type="button"
                onClick={onClearShape}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Shape
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={showUzBoundary}
              onChange={(e) => setShowUzBoundary(e.target.checked)}
              className="rounded border-slate-300 text-slate-800 focus:ring-slate-600"
            />
            UZ Border
          </label>

          {mode === 'risk' ? (
            <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 whitespace-nowrap">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showMlLayer}
                  onChange={(e) => onToggleMlLayer(e.target.checked)}
                  className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                />
                <Layers className="w-3.5 h-3.5 text-slate-500" />
                Risk Cells
              </label>
              {showMlLayer && (
                <div className="inline-flex items-center gap-1.5 pl-2 border-l border-slate-300">
                  <span className="text-[11px] text-slate-500">Opacity:</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1.0}
                    step={0.05}
                    value={mlLayerOpacity}
                    onChange={(e) => setMlLayerOpacity(Number(e.target.value))}
                    className="w-20 accent-sky-700 cursor-pointer"
                    title="Adjust heatmap opacity"
                  />
                  <span className="font-mono text-[11px] text-slate-600 w-8">{Math.round(mlLayerOpacity * 100)}%</span>
                </div>
              )}
            </div>
          ) : (
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={showNdviLayer}
                onChange={(e) => onToggleNdviLayer?.(e.target.checked)}
                className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
              />
              <Layers className="w-3.5 h-3.5 text-slate-500" />
              NDVI Layer
            </label>
          )}

          <div className="inline-flex rounded border border-slate-300 overflow-hidden text-xs">
            {(['map', 'topo', 'satellite'] as BasemapMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setBasemap(mode)}
                className={`px-2 py-1 capitalize font-medium transition-colors ${
                  basemap === mode
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Live Drawing Instruction Bar */}
      {drawMode !== 'none' && (
        <div className="relative z-20 px-3 py-1.5 bg-slate-900 text-slate-100 text-xs font-mono flex items-center justify-between gap-2 border-b border-slate-800">
          <span>
            {drawMode === 'box'
              ? draftPoints.length === 0
                ? 'Drag across map or tap two corners to draw box'
                : 'Tap opposite corner to score 30 m Sentinel-2 grid'
              : `Tap vertices (${draftPoints.length} placed) · Finish or double-click`}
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

      {/* Area Guardrail Banner */}
      {guardrail && guardrail.state === 'blocked' && (
        <div className="relative z-20 px-3 py-2 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2 text-xs text-red-900">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
            <span>{guardrail.message}</span>
          </div>
          <button
            type="button"
            onClick={onClearShape}
            className="px-2.5 py-1 rounded bg-red-600 text-white font-medium hover:bg-red-700 shrink-0"
          >
            Reset
          </button>
        </div>
      )}

      {guardrail && guardrail.state === 'warning' && (
        <div className="relative z-20 px-3 py-1.5 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{guardrail.message}</span>
        </div>
      )}

      {/* Large Map Canvas */}
      <div
        className={`relative z-0 overflow-hidden h-[68vh] min-h-[460px] sm:min-h-[500px] max-h-[820px] w-full ${
          drawMode !== 'none' ? 'cursor-crosshair drawing-active' : ''
        }`}
      >
        <div ref={containerRef} className="w-full h-full" />

        {isPredicting && (
          <div
            role="status"
            aria-live="polite"
            className="absolute top-3 left-3 z-[400] bg-white/95 border border-slate-300 rounded px-3 py-2 text-xs font-medium text-slate-800 shadow-sm flex items-center gap-2"
          >
            <Loader2 className="w-4 h-4 text-sky-700 animate-spin shrink-0" />
            <span>
              {mode === 'ndvi'
                ? 'Analyzing Sentinel-2 NDVI & time series...'
                : 'Fetching 30 m pixels & scoring cells...'}
            </span>
          </div>
        )}

        {/* Zoom Controls */}
        <div className="absolute top-3 right-3 z-[400] flex flex-col bg-white/95 border border-slate-300 rounded shadow-sm overflow-hidden">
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
            className="p-2 text-slate-700 hover:bg-slate-100"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
        </div>

        {/* Bottom Legend & Cursor Coordinates */}
        {mode === 'risk' ? (
          <div className="absolute bottom-3 left-3 z-[400] bg-white/95 border border-slate-300 rounded px-3 py-2 text-xs shadow-sm pointer-events-none">
            <div className="font-semibold text-slate-900 mb-1">Relative Risk Level</div>
            <div className="flex flex-wrap items-center gap-3 text-slate-800 font-medium mb-1.5">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 h-3 rounded-sm inline-block border border-slate-700/30"
                  style={{ backgroundColor: RISK_COLORS.High }}
                />
                High (≥ 66.67)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 h-3 rounded-sm inline-block border border-slate-700/30"
                  style={{ backgroundColor: RISK_COLORS.Medium }}
                />
                Medium (33.33–66.67)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 h-3 rounded-sm inline-block border border-slate-700/30"
                  style={{ backgroundColor: RISK_COLORS.Low }}
                />
                Low (&lt; 33.33)
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] text-slate-600">
              <Crosshair className="w-3 h-3 text-slate-500" />
              <span>
                {cursorCoords.lon.toFixed(5)}°E, {cursorCoords.lat.toFixed(5)}°N
              </span>
              {activeShape && (
                <>
                  <span className="text-slate-400">·</span>
                  <span>{(activeShape.areaHa / 100).toFixed(2)} km²</span>
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="absolute bottom-3 left-3 z-[400] bg-white/95 border border-slate-300 rounded px-2.5 py-1.5 text-[11px] shadow-sm pointer-events-none font-mono text-slate-700 flex items-center gap-2">
              <Crosshair className="w-3 h-3 text-slate-500" />
              <span>
                {cursorCoords.lon.toFixed(5)}°E, {cursorCoords.lat.toFixed(5)}°N
              </span>
              {activeShape && (
                <>
                  <span className="text-slate-400">·</span>
                  <span>{activeShape.areaHa.toFixed(1)} ha</span>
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
                const pxVal = ndviResult.raster.ndvi[row * ndviResult.raster.width + col];
                if (pxVal === null || pxVal === undefined) return null;
                return (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-emerald-800">NDVI: {pxVal.toFixed(3)}</span>
                  </>
                );
              })()}
            </div>

            <div className="absolute bottom-3 right-3 z-[400] bg-white/95 border border-slate-300 rounded px-3 py-2 text-xs shadow-sm pointer-events-none">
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
          </>
        )}
      </div>

      {/* Permanent Interpretation Note Near the Map */}
      {mode === 'risk' && (
        <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 text-xs text-slate-700 flex items-start gap-2">
          <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <span>{RELATIVE_RISK_NOTE}</span>
        </div>
      )}
    </div>
  );
};

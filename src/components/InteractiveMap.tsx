import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  BoxSelect,
  Crosshair,
  Layers,
  Pentagon,
  ShieldAlert,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BLOCK_AREA_HA,
  computeGeodesicAreaHa,
  createBoxVertices,
  explainPrediction,
  getBboxFromVertices,
  RISK_COLORS,
  WARN_AREA_HA,
} from '../lib/predictions';
import type {
  ChoroplethCellFeature,
  DrawnShape,
  GuardrailEvaluation,
  LatLngPoint,
  PredictionRecord,
} from '../types/deforestation';

type BasemapMode = 'map' | 'topo' | 'satellite';
type OverlayMode = 'cells' | 'heatmap';
type DrawMode = 'none' | 'box' | 'polygon';

const DEFAULT_CENTER: [number, number] = [41.36, 72.975];
const DEFAULT_ZOOM = 13;

interface InteractiveMapProps {
  records: PredictionRecord[];
  cells: ChoroplethCellFeature[];
  activeShape: DrawnShape | null;
  guardrail: GuardrailEvaluation | null;
  selectedId: string | null;
  showMlLayer: boolean;
  hideLikelyWater: boolean;
  hiddenWaterCount: number;
  isPredicting: boolean;
  fitBoundsTrigger: number;
  onToggleMlLayer: (next: boolean) => void;
  onToggleHideLikelyWater: (next: boolean) => void;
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

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPopupHtml(r: PredictionRecord): string {
  const color = RISK_COLORS[r.risk_level];
  const reasoning = explainPrediction(r);
  const reasonItems = reasoning.reasons
    .map((line) => `<li style="margin:2px 0;">${escapeHtml(line)}</li>`)
    .join('');

  return `<div style="font-family:'DM Sans',sans-serif; font-size:12px; padding:10px 12px; min-width:250px; max-width:300px; color:#0f172a;">
    <div style="display:flex; align-items:center; justify-content:space-between; border-bottom:1px solid #e2e8f0; padding-bottom:6px; margin-bottom:6px;">
      <span style="font-weight:700; color:${color};">risk_level: ${r.risk_level}</span>
      <span class="mono" style="font-weight:600; font-size:11px;">risk_score: ${r.risk_score.toFixed(2)}</span>
    </div>
    <div class="mono" style="font-size:11px; line-height:1.5; display:grid; grid-template-columns:1fr 1fr; gap:2px 10px; margin-bottom:8px;">
      <div>lon: <strong>${r.lon.toFixed(5)}</strong></div>
      <div>lat: <strong>${r.lat.toFixed(5)}</strong></div>
      <div>ndvi2020: <strong>${r.ndvi2020.toFixed(4)}</strong></div>
      <div>ndvi2025: <strong>${r.ndvi2025.toFixed(4)}</strong></div>
      <div>qiyalik: <strong>${r.qiyalik.toFixed(2)}°</strong></div>
      <div>${
        r.predicted_label_lost !== null
          ? `predicted_label_lost: <strong>${r.predicted_label_lost === 1 ? '1 (Loss)' : '0 (Stable)'}</strong>`
          : `predicted_ndvi_2030: <strong>${(r.predicted_ndvi_2030 ?? r.ndvi2025).toFixed(4)}</strong>`
      }</div>
    </div>
    <div style="border-top:1px solid #e2e8f0; padding-top:6px;">
      <div style="font-size:11px; font-weight:700; color:#334155; margin-bottom:3px;">Why this score:</div>
      <ul style="margin:0; padding-left:15px; font-size:11px; line-height:1.4; color:#475569;">
        ${reasonItems}
      </ul>
    </div>
  </div>`;
}

function buildCellPopupHtml(cell: ChoroplethCellFeature): string {
  const p = cell.properties;
  const color = RISK_COLORS[p.risk_level];
  const pctRank = Math.round(p.rank_pct * 100);
  return `<div style="font-family:'DM Sans',sans-serif; font-size:12px; padding:10px 12px; min-width:240px; max-width:290px; color:#0f172a;">
    <div style="display:flex; align-items:center; justify-content:space-between; border-bottom:1px solid #e2e8f0; padding-bottom:6px; margin-bottom:6px;">
      <span style="font-weight:700; color:${color};">${p.risk_level} Risk Zone</span>
      <span class="mono" style="font-weight:600; font-size:11px;">score: ${p.risk_score.toFixed(1)}</span>
    </div>
    <div class="mono" style="font-size:11px; line-height:1.55; display:grid; grid-template-columns:1fr 1fr; gap:2px 10px;">
      <div>n_pixels: <strong>${p.n_pixels}</strong></div>
      <div>rank_pct: <strong>${pctRank}%</strong></div>
      <div>share_high: <strong>${Math.round(p.share_high * 100)}%</strong></div>
      <div>median_ndvi: <strong>${p.median_ndvi2020.toFixed(3)}</strong></div>
      <div>ood_share: <strong>${Math.round(p.out_of_range_share * 100)}%</strong></div>
    </div>
  </div>`;
}

function estimateGridStep(values: number[]): number {
  if (values.length < 2) return 0.0008;
  const sorted = Array.from(new Set(values.map((v) => Math.round(v * 100000) / 100000))).sort(
    (a, b) => a - b
  );
  if (sorted.length < 2) return 0.0008;
  const diffs: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i] - sorted[i - 1];
    if (d > 0.00008) diffs.push(d);
  }
  if (diffs.length === 0) return 0.0008;
  diffs.sort((a, b) => a - b);
  return Math.max(0.00025, Math.min(0.01, diffs[Math.floor(diffs.length * 0.25)]));
}

function renderRiskHeatmapOverlay(
  records: PredictionRecord[],
  activeShape: DrawnShape | null
): { dataUrl: string; bounds: L.LatLngBoundsExpression } | null {
  if (records.length === 0) return null;

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  const lons: number[] = [];
  const lats: number[] = [];

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r.lon < minLon) minLon = r.lon;
    if (r.lon > maxLon) maxLon = r.lon;
    if (r.lat < minLat) minLat = r.lat;
    if (r.lat > maxLat) maxLat = r.lat;
    if (i < 1500) {
      lons.push(r.lon);
      lats.push(r.lat);
    }
  }

  if (activeShape && activeShape.vertices.length >= 3) {
    const [bMinLon, bMinLat, bMaxLon, bMaxLat] = activeShape.bbox;
    minLon = Math.min(minLon, bMinLon);
    minLat = Math.min(minLat, bMinLat);
    maxLon = Math.max(maxLon, bMaxLon);
    maxLat = Math.max(maxLat, bMaxLat);
  }

  const stepLon = estimateGridStep(lons);
  const stepLat = estimateGridStep(lats);
  const padLon = stepLon * 0.75;
  const padLat = stepLat * 0.75;
  minLon -= padLon;
  maxLon += padLon;
  minLat -= padLat;
  maxLat += padLat;

  const lonSpan = Math.max(1e-5, maxLon - minLon);
  const latSpan = Math.max(1e-5, maxLat - minLat);
  const midLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const aspect = (lonSpan * Math.cos(midLatRad)) / latSpan;

  const width = Math.max(
    180,
    Math.min(360, Math.round(280 * Math.sqrt(Math.max(0.3, Math.min(3, aspect)))))
  );
  const height = Math.max(
    140,
    Math.min(360, Math.round(width / Math.max(0.3, Math.min(3, aspect))))
  );

  const sumR = new Float32Array(width * height);
  const sumG = new Float32Array(width * height);
  const sumB = new Float32Array(width * height);
  const sumW = new Float32Array(width * height);

  const rx = Math.max(1.6, Math.min(14, (stepLon / lonSpan) * width * 0.9));
  const ry = Math.max(1.6, Math.min(14, (stepLat / latSpan) * height * 0.9));
  const radX = Math.ceil(rx);
  const radY = Math.ceil(ry);

  const rgbForLevel = (level: PredictionRecord['risk_level']): [number, number, number] => {
    if (level === 'High') return [220, 38, 38];
    if (level === 'Medium') return [234, 179, 8];
    return [22, 163, 74];
  };

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const [cr, cg, cb] = rgbForLevel(rec.risk_level);
    const fx = ((rec.lon - minLon) / lonSpan) * (width - 1);
    const fy = ((maxLat - rec.lat) / latSpan) * (height - 1);
    const cx = Math.round(fx);
    const cy = Math.round(fy);

    const x0 = Math.max(0, cx - radX);
    const x1 = Math.min(width - 1, cx + radX);
    const y0 = Math.max(0, cy - radY);
    const y1 = Math.min(height - 1, cy + radY);

    for (let y = y0; y <= y1; y++) {
      const dy = (y - fy) / ry;
      const dy2 = dy * dy;
      if (dy2 > 1.25) continue;
      for (let x = x0; x <= x1; x++) {
        const dx = (x - fx) / rx;
        const d2 = dx * dx + dy2;
        if (d2 > 1.25) continue;
        const w = Math.exp(-d2 * 2.0);
        const idx = y * width + x;
        sumR[idx] += cr * w;
        sumG[idx] += cg * w;
        sumB[idx] += cb * w;
        sumW[idx] += w;
      }
    }
  }

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = width;
  rawCanvas.height = height;
  const rawCtx = rawCanvas.getContext('2d');
  if (!rawCtx) return null;

  const img = rawCtx.createImageData(width, height);
  const data = img.data;
  for (let idx = 0; idx < width * height; idx++) {
    const w = sumW[idx];
    if (w <= 0.08) continue;
    const off = idx * 4;
    data[off] = Math.round(sumR[idx] / w);
    data[off + 1] = Math.round(sumG[idx] / w);
    data[off + 2] = Math.round(sumB[idx] / w);
    data[off + 3] = Math.min(185, Math.round(170 * Math.min(1, w * 2.2)));
  }
  rawCtx.putImageData(img, 0, 0);

  let finalCanvas = rawCanvas;
  if (activeShape && activeShape.vertices.length >= 3) {
    const clipped = document.createElement('canvas');
    clipped.width = width;
    clipped.height = height;
    const cctx = clipped.getContext('2d');
    if (cctx) {
      cctx.beginPath();
      activeShape.vertices.forEach((v, idx) => {
        const vx = ((v.lon - minLon) / lonSpan) * (width - 1);
        const vy = ((maxLat - v.lat) / latSpan) * (height - 1);
        if (idx === 0) cctx.moveTo(vx, vy);
        else cctx.lineTo(vx, vy);
      });
      cctx.closePath();
      cctx.clip();
      cctx.drawImage(rawCanvas, 0, 0);
      finalCanvas = clipped;
    }
  }

  return {
    dataUrl: finalCanvas.toDataURL('image/png'),
    bounds: [
      [minLat, minLon],
      [maxLat, maxLon],
    ],
  };
}

export const InteractiveMap: React.FC<InteractiveMapProps> = ({
  records,
  cells,
  activeShape,
  guardrail,
  selectedId,
  showMlLayer,
  hideLikelyWater,
  hiddenWaterCount,
  isPredicting,
  fitBoundsTrigger,
  onToggleMlLayer,
  onToggleHideLikelyWater,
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
  const mlOverlayGroupRef = useRef<L.LayerGroup | null>(null);
  const selectionLayerRef = useRef<L.LayerGroup | null>(null);
  const shapeLayerRef = useRef<L.LayerGroup | null>(null);
  const draftLayerRef = useRef<L.LayerGroup | null>(null);

  const [basemap, setBasemap] = useState<BasemapMode>('topo');
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('cells');
  const [drawMode, setDrawMode] = useState<DrawMode>('none');
  const [cursorCoords, setCursorCoords] = useState<LatLngPoint>({
    lat: DEFAULT_CENTER[0],
    lon: DEFAULT_CENTER[1],
  });
  const [draftPoints, setDraftPoints] = useState<LatLngPoint[]>([]);
  const [hoverPoint, setHoverPoint] = useState<LatLngPoint | null>(null);

  const drawModeRef = useRef<DrawMode>(drawMode);
  drawModeRef.current = drawMode;
  const overlayModeRef = useRef<OverlayMode>(overlayMode);
  overlayModeRef.current = overlayMode;
  const draftPointsRef = useRef<LatLngPoint[]>(draftPoints);
  draftPointsRef.current = draftPoints;
  const recordsRef = useRef<PredictionRecord[]>(records);
  recordsRef.current = records;
  const showMlLayerRef = useRef<boolean>(showMlLayer);
  showMlLayerRef.current = showMlLayer;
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

  // Mount Leaflet map once synchronously with persistent OSM underlay so tiles never go white
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const mapEl = containerRef.current;

    const map = L.map(mapEl, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
      preferCanvas: false,
    });

    // Always-present OpenStreetMap underlay guarantees zero blank white voids if overlays fail/stall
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
    topo.addTo(map);

    const canvasRenderer = L.canvas({ padding: 0.5 });
    const shapeGroup = L.layerGroup().addTo(map);
    const mlOverlayGroup = L.layerGroup().addTo(map);
    const selectionGroup = L.layerGroup().addTo(map);
    const draftGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    osmBaseLayerRef.current = osmBase;
    topoLayerRef.current = topo;
    satLayerRef.current = sat;
    canvasRendererRef.current = canvasRenderer;
    shapeLayerRef.current = shapeGroup;
    mlOverlayGroupRef.current = mlOverlayGroup;
    selectionLayerRef.current = selectionGroup;
    draftLayerRef.current = draftGroup;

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
        return;
      }

      if (
        drawModeRef.current !== 'none' ||
        !showMlLayerRef.current ||
        overlayModeRef.current !== 'heatmap'
      ) {
        return;
      }
      const recs = recordsRef.current;
      if (recs.length === 0) return;

      const clickPt = e.containerPoint;
      let nearest: PredictionRecord | null = null;
      let bestDistSq = 28 * 28;
      for (let i = 0; i < recs.length; i++) {
        const r = recs[i];
        const pt = map.latLngToContainerPoint([r.lat, r.lon]);
        const dx = pt.x - clickPt.x;
        const dy = pt.y - clickPt.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          nearest = r;
        }
      }
      if (nearest) {
        onSelectRecordRef.current(nearest);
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

  // Swap basemap overlays cleanly above persistent OSM base layer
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

  // Fit bounds ONLY when fitBoundsTrigger advances
  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      fitBoundsTrigger === 0 ||
      fitBoundsTrigger === lastFitTriggerRef.current ||
      records.length === 0
    ) {
      return;
    }
    lastFitTriggerRef.current = fitBoundsTrigger;
    const latlngs = records.map((r) => [r.lat, r.lon] as [number, number]);
    map.fitBounds(L.latLngBounds(latlngs), { padding: [32, 32], maxZoom: 15 });
  }, [fitBoundsTrigger, records]);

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
            ? '#eab308'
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
      const areaHa = computeGeodesicAreaHa(verts);
      const previewColor =
        areaHa > BLOCK_AREA_HA ? '#dc2626' : areaHa > WARN_AREA_HA ? '#eab308' : '#0284c7';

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
        const areaHa = computeGeodesicAreaHa(previewVerts);
        const previewColor =
          areaHa > BLOCK_AREA_HA ? '#dc2626' : areaHa > WARN_AREA_HA ? '#eab308' : '#0284c7';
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

  // Render Choropleth Grid-Cell Polygons OR Smooth Heatmap Overlay (ZERO dots!)
  useEffect(() => {
    const map = mapRef.current;
    const overlayGroup = mlOverlayGroupRef.current;
    const renderer = canvasRendererRef.current;
    if (!map || !overlayGroup || !renderer) return;

    overlayGroup.clearLayers();

    if (!showMlLayer || (cells.length === 0 && records.length === 0)) {
      if (map.hasLayer(overlayGroup)) {
        map.removeLayer(overlayGroup);
      }
      return;
    }

    if (!map.hasLayer(overlayGroup)) {
      overlayGroup.addTo(map);
    }

    if (overlayMode === 'cells' && cells.length > 0) {
      cells.forEach((cell) => {
        const ring = cell.geometry.coordinates[0] ?? [];
        if (ring.length < 3) return;
        const latlngs = ring.map(([lon, lat]) => [lat, lon] as [number, number]);
        const fillColor = RISK_COLORS[cell.properties.risk_level];
        const poly = L.polygon(latlngs, {
          renderer,
          color: '#0f172a',
          weight: 0.7,
          opacity: 0.35,
          fillColor,
          fillOpacity: 0.58,
        });

        poly.bindPopup(() => buildCellPopupHtml(cell), { maxWidth: 300 });
        poly.on('click', () => {
          if (drawModeRef.current !== 'none') return;
          const recs = recordsRef.current;
          if (recs.length === 0) return;
          const center = poly.getBounds().getCenter();
          let nearest = recs[0];
          let bestD2 = Infinity;
          for (let i = 0; i < recs.length; i++) {
            const dLon = recs[i].lon - center.lng;
            const dLat = recs[i].lat - center.lat;
            const d2 = dLon * dLon + dLat * dLat;
            if (d2 < bestD2) {
              bestD2 = d2;
              nearest = recs[i];
            }
          }
          onSelectRecordRef.current(nearest);
        });
        poly.addTo(overlayGroup);
      });
    } else {
      const overlay = renderRiskHeatmapOverlay(records, activeShape);
      if (overlay) {
        L.imageOverlay(overlay.dataUrl, overlay.bounds, {
          opacity: 0.88,
          interactive: false,
          className: 'risk-area-overlay',
        }).addTo(overlayGroup);
      }
    }
  }, [records, cells, activeShape, showMlLayer, overlayMode]);

  // Render single highlight marker when user picks a row from the table or clicks in heatmap mode
  useEffect(() => {
    const map = mapRef.current;
    const selectionGroup = selectionLayerRef.current;
    if (!map || !selectionGroup) return;

    selectionGroup.clearLayers();
    if (!showMlLayer || !selectedId) return;

    const record = records.find((r) => r.id === selectedId);
    if (!record) return;

    const marker = L.circleMarker([record.lat, record.lon], {
      radius: 6.5,
      color: '#0f172a',
      weight: 2.5,
      fillColor: RISK_COLORS[record.risk_level],
      fillOpacity: 1,
    });

    marker.bindPopup(() => buildPopupHtml(record), { maxWidth: 310 });
    marker.addTo(selectionGroup);
    if (overlayMode === 'heatmap') {
      map.panTo(marker.getLatLng(), { animate: true });
      marker.openPopup();
    }
  }, [selectedId, records, showMlLayer, overlayMode]);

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

  const liveDraftAreaHa = (() => {
    if (drawMode === 'box' && draftPoints.length === 1 && hoverPoint) {
      const p0 = draftPoints[0];
      return computeGeodesicAreaHa(
        createBoxVertices(
          Math.min(p0.lat, hoverPoint.lat),
          Math.min(p0.lon, hoverPoint.lon),
          Math.max(p0.lat, hoverPoint.lat),
          Math.max(p0.lon, hoverPoint.lon)
        )
      );
    }
    if (drawMode === 'polygon') {
      const verts = hoverPoint ? [...draftPoints, hoverPoint] : draftPoints;
      if (verts.length >= 3) {
        return computeGeodesicAreaHa(verts);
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
            <button
              type="button"
              onClick={onClearShape}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Shape
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={hideLikelyWater}
              onChange={(e) => onToggleHideLikelyWater(e.target.checked)}
              className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
            />
            Mask water/bare
            {hiddenWaterCount > 0 && (
              <span className="font-mono text-[11px] text-slate-500">({hiddenWaterCount})</span>
            )}
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={showMlLayer}
              onChange={(e) => onToggleMlLayer(e.target.checked)}
              className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
            />
            <Layers className="w-3.5 h-3.5 text-slate-500" />
            Risk Layer
          </label>

          <div className="inline-flex rounded border border-slate-300 overflow-hidden text-xs">
            {(['cells', 'heatmap'] as OverlayMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setOverlayMode(mode)}
                className={`px-2 py-1 capitalize font-medium transition-colors ${
                  overlayMode === mode
                    ? 'bg-sky-700 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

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
                : 'Tap opposite corner to score area with v4 Arslanbob ML'
              : `Tap vertices (${draftPoints.length} placed) · Finish or double-click`}
          </span>
          {liveDraftAreaHa !== null && (
            <span
              className={
                liveDraftAreaHa > BLOCK_AREA_HA
                  ? 'text-red-400 font-bold whitespace-nowrap'
                  : liveDraftAreaHa > WARN_AREA_HA
                    ? 'text-yellow-300 font-semibold whitespace-nowrap'
                    : 'text-emerald-300 font-semibold whitespace-nowrap'
              }
            >
              {liveDraftAreaHa.toFixed(1)} ha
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
        <div className="relative z-20 px-3 py-1.5 bg-yellow-50 border-b border-yellow-200 flex items-center gap-2 text-xs text-yellow-900">
          <AlertTriangle className="w-4 h-4 text-yellow-600 shrink-0" />
          <span>{guardrail.message}</span>
        </div>
      )}

      {/* Large Map Canvas */}
      <div
        className={`relative z-0 overflow-hidden h-[74vh] min-h-[480px] sm:min-h-[520px] max-h-[860px] w-full ${
          drawMode !== 'none' ? 'cursor-crosshair drawing-active' : ''
        }`}
      >
        <div ref={containerRef} className="w-full h-full" />

        {isPredicting && (
          <div className="absolute top-3 left-3 z-[400] bg-white/95 border border-slate-300 rounded px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm">
            Scoring risk zones with v4 ML + Sentinel-2...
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

        {/* Bottom-Left Legend & Cursor Coordinates */}
        <div className="absolute bottom-3 left-3 z-[400] bg-white/95 border border-slate-300 rounded px-2.5 py-1.5 text-xs shadow-sm pointer-events-none">
          <div className="flex items-center gap-3 text-slate-800 font-medium mb-1">
            <span className="inline-flex items-center gap-1">
              <span
                className="w-2.5 h-2.5 rounded-sm inline-block"
                style={{ backgroundColor: RISK_COLORS.High }}
              />
              High
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className="w-2.5 h-2.5 rounded-sm inline-block"
                style={{ backgroundColor: RISK_COLORS.Medium }}
              />
              Medium
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className="w-2.5 h-2.5 rounded-sm inline-block"
                style={{ backgroundColor: RISK_COLORS.Low }}
              />
              Low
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
                <span>{activeShape.areaHa.toFixed(1)} ha</span>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

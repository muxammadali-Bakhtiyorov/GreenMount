import type { DrawnShape } from '../types/deforestation';
import type { DroughtDiagnosis } from '../types/ndvi';
import type { RiskTier } from '../types/risk2030';

export type WatchlistStatus = 'monitoring' | 'field_check' | 'verified_clear';

export interface WatchlistItem {
  id: string;
  name: string;
  regionLabel: string;
  shape: DrawnShape;
  status: WatchlistStatus;
  overallTier?: RiskTier;
  meanRisk?: number;
  meanNdvi?: number;
  meanNdmi?: number;
  droughtDiagnosis?: DroughtDiagnosis;
  hotspotCount?: number;
  isFull10Feature?: boolean;
  savedAt: string;
  lastCheckedAt: string;
}

const STORAGE_KEY = 'greenmount_watchlist_v1';
const VALID_STATUSES = new Set<WatchlistStatus>(['monitoring', 'field_check', 'verified_clear']);
const VALID_TIERS = new Set<RiskTier>(['Low', 'Medium', 'Elevated', 'High']);
const VALID_DIAGNOSES = new Set<DroughtDiagnosis>([
  'healthy_canopy',
  'moisture_stress',
  'drought_warning',
  'canopy_loss_alert',
]);

function sanitizeStoredItem(raw: unknown): WatchlistItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.id !== 'string' || obj.id.length === 0 || obj.id.length > 120) return null;
  if (typeof obj.name !== 'string' || typeof obj.regionLabel !== 'string') return null;
  if (typeof obj.status !== 'string' || !VALID_STATUSES.has(obj.status as WatchlistStatus)) {
    return null;
  }

  const shape = obj.shape as Record<string, unknown> | undefined;
  if (!shape || typeof shape !== 'object' || Array.isArray(shape)) return null;
  if (shape.kind !== 'box' && shape.kind !== 'polygon') return null;
  if (typeof shape.id !== 'string' || shape.id.length === 0 || shape.id.length > 120) return null;
  if (
    typeof shape.areaHa !== 'number' ||
    !Number.isFinite(shape.areaHa) ||
    shape.areaHa <= 0 ||
    shape.areaHa > 40_000
  ) {
    return null;
  }
  if (
    !Array.isArray(shape.bbox) ||
    shape.bbox.length !== 4 ||
    !shape.bbox.every((v) => typeof v === 'number' && Number.isFinite(v))
  ) {
    return null;
  }
  const [bMinLon, bMinLat, bMaxLon, bMaxLat] = shape.bbox as [number, number, number, number];
  if (bMinLon < -180 || bMaxLon > 180 || bMinLat < -85 || bMaxLat > 85 || bMaxLon <= bMinLon || bMaxLat <= bMinLat) {
    return null;
  }

  if (
    !Array.isArray(shape.vertices) ||
    shape.vertices.length < 3 ||
    shape.vertices.length > 2000
  ) {
    return null;
  }
  const cleanVertices: { lat: number; lon: number }[] = [];
  for (const v of shape.vertices) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const pt = v as Record<string, unknown>;
    if (
      typeof pt.lat !== 'number' ||
      typeof pt.lon !== 'number' ||
      !Number.isFinite(pt.lat) ||
      !Number.isFinite(pt.lon) ||
      pt.lon < -180 ||
      pt.lon > 180 ||
      pt.lat < -85 ||
      pt.lat > 85
    ) {
      return null;
    }
    cleanVertices.push({ lat: pt.lat, lon: pt.lon });
  }

  const item: WatchlistItem = {
    id: obj.id,
    name: obj.name.slice(0, 140),
    regionLabel: obj.regionLabel.slice(0, 140),
    shape: {
      id: shape.id,
      kind: shape.kind,
      vertices: cleanVertices,
      bbox: [bMinLon, bMinLat, bMaxLon, bMaxLat],
      areaHa: shape.areaHa,
    },
    status: obj.status as WatchlistStatus,
    savedAt: typeof obj.savedAt === 'string' ? obj.savedAt.slice(0, 40) : new Date().toISOString(),
    lastCheckedAt:
      typeof obj.lastCheckedAt === 'string' ? obj.lastCheckedAt.slice(0, 40) : new Date().toISOString(),
  };

  if (typeof obj.overallTier === 'string' && VALID_TIERS.has(obj.overallTier as RiskTier)) {
    item.overallTier = obj.overallTier as RiskTier;
  }
  if (typeof obj.meanRisk === 'number' && Number.isFinite(obj.meanRisk)) {
    item.meanRisk = obj.meanRisk;
  }
  if (typeof obj.meanNdvi === 'number' && Number.isFinite(obj.meanNdvi)) {
    item.meanNdvi = obj.meanNdvi;
  }
  if (typeof obj.meanNdmi === 'number' && Number.isFinite(obj.meanNdmi)) {
    item.meanNdmi = obj.meanNdmi;
  }
  if (
    typeof obj.droughtDiagnosis === 'string' &&
    VALID_DIAGNOSES.has(obj.droughtDiagnosis as DroughtDiagnosis)
  ) {
    item.droughtDiagnosis = obj.droughtDiagnosis as DroughtDiagnosis;
  }
  if (typeof obj.hotspotCount === 'number' && Number.isFinite(obj.hotspotCount) && obj.hotspotCount >= 0) {
    item.hotspotCount = Math.round(obj.hotspotCount);
  }
  if (typeof obj.isFull10Feature === 'boolean') {
    item.isFull10Feature = obj.isFull10Feature;
  }
  return item;
}

export function loadWatchlist(): WatchlistItem[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw || raw.length > 512_000) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: WatchlistItem[] = [];
    for (const entry of parsed.slice(0, 200)) {
      const clean = sanitizeStoredItem(entry);
      if (clean) valid.push(clean);
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveWatchlist(items: WatchlistItem[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function shapeSignature(shape: DrawnShape): string {
  const bboxPart = shape.bbox.map((v) => v.toFixed(4)).join(',');
  let hash = 2166136261;
  for (const v of shape.vertices) {
    const seg = `${v.lon.toFixed(5)},${v.lat.toFixed(5)};`;
    for (let i = 0; i < seg.length; i++) {
      hash ^= seg.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `${shape.kind}|${shape.vertices.length}|${bboxPart}|${(hash >>> 0).toString(16)}`;
}

export function upsertWatchlistItem(
  existing: WatchlistItem[],
  incoming: Omit<WatchlistItem, 'id' | 'savedAt'> & { id?: string }
): WatchlistItem[] {
  const sig = shapeSignature(incoming.shape);
  const now = new Date().toISOString();
  const matchIdx = existing.findIndex(
    (item) => item.id === incoming.id || shapeSignature(item.shape) === sig
  );

  if (matchIdx >= 0) {
    const prev = existing[matchIdx];
    const updated: WatchlistItem = {
      ...prev,
      ...incoming,
      id: prev.id,
      savedAt: prev.savedAt,
      lastCheckedAt: incoming.lastCheckedAt || now,
    };
    const next = [...existing];
    next[matchIdx] = updated;
    saveWatchlist(next);
    return next;
  }

  const created: WatchlistItem = {
    ...incoming,
    id: incoming.id || `wl-${Date.now()}`,
    savedAt: now,
    lastCheckedAt: incoming.lastCheckedAt || now,
  };
  const next = [created, ...existing];
  saveWatchlist(next);
  return next;
}

export function updateWatchlistItemStatus(
  existing: WatchlistItem[],
  id: string,
  status: WatchlistStatus
): WatchlistItem[] {
  const next = existing.map((item) => (item.id === id ? { ...item, status } : item));
  saveWatchlist(next);
  return next;
}

export function removeWatchlistItem(existing: WatchlistItem[], id: string): WatchlistItem[] {
  const next = existing.filter((item) => item.id !== id);
  saveWatchlist(next);
  return next;
}

export function serializeWatchlistToGeoJson(items: WatchlistItem[]): string {
  const features = items.map((item) => {
    const ring = item.shape.vertices.map((v) => [
      Number(v.lon.toFixed(6)),
      Number(v.lat.toFixed(6)),
    ]);
    if (ring.length > 0) ring.push(ring[0]);
    return {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [ring],
      },
      properties: {
        id: item.id,
        name: item.name,
        region: item.regionLabel,
        area_ha: Number(item.shape.areaHa.toFixed(2)),
        status: item.status,
        overall_tier: item.overallTier ?? null,
        mean_risk: item.meanRisk ?? null,
        mean_ndvi: item.meanNdvi ?? null,
        mean_ndmi: item.meanNdmi ?? null,
        drought_diagnosis: item.droughtDiagnosis ?? null,
        hotspot_count: item.hotspotCount ?? null,
        saved_at: item.savedAt,
        last_checked_at: item.lastCheckedAt,
      },
    };
  });
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

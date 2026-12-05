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

export function loadWatchlist(): WatchlistItem[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is WatchlistItem =>
        Boolean(item && typeof item.id === 'string' && item.shape && Array.isArray(item.shape.vertices))
    );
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
  return shape.bbox.map((v) => v.toFixed(4)).join(',');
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

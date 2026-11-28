import { pixelsToCsv, scorePixels, type RawPixelRow, type ScoredPixelRow } from './risk_model.js';
import type {
  ChoroplethCellFeature,
  GuardrailEvaluation,
  LatLngPoint,
  PredictionRecord,
  PredictionSummary,
  RiskLevel,
} from '../types/deforestation';

export const RISK_COLORS: Record<RiskLevel, string> = {
  High: '#dc2626',   // red
  Medium: '#f59e0b', // amber
  Low: '#16a34a',    // green
};

export const RELATIVE_RISK_NOTE =
  'Relative risk ranking from 2020 vegetation, water and slope. Compare cells within one area. Not a probability, not a forecast, and a drop in vegetation is not proof of logging.';

export const EMPTY_AREA_MESSAGE = 'No vegetated land in this area (water or bare ground)';

export const MAX_AREA_KM2 = 200;
export const MAX_AREA_HA = MAX_AREA_KM2 * 100; // 20,000 ha
export const WARN_AREA_KM2 = 100;
export const MAX_PIXELS = 250_000;
const SCALE_M = 30;

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;

export type CompactPixelTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  0 | 1 | 2,
  0 | 1
];

export interface PredictionReasoning {
  headline: string;
  reasons: string[];
}

export function explainPrediction(r: PredictionRecord): PredictionReasoning {
  const reasons: string[] = [];

  reasons.push(
    `Relative risk ranking score ${r.risk_score.toFixed(1)}/100 (${r.risk_level} tier) derived from 2020 NDVI (${r.ndvi2020.toFixed(3)}) and terrain slope (${r.qiyalik.toFixed(1)}°).`
  );

  if (r.ndvi2020 >= 0.65) {
    reasons.push(
      `Dense 2020 baseline canopy (ndvi2020 = ${r.ndvi2020.toFixed(3)}) within the vegetated land mask.`
    );
  } else if (r.ndvi2020 >= 0.45) {
    reasons.push(
      `Moderate 2020 vegetation density (ndvi2020 = ${r.ndvi2020.toFixed(3)}).`
    );
  } else {
    reasons.push(
      `Sparse 2020 vegetation cover (ndvi2020 = ${r.ndvi2020.toFixed(3)}) near the 0.30 baseline threshold.`
    );
  }

  if (r.qiyalik >= 25) {
    reasons.push(`Steep terrain slope (${r.qiyalik.toFixed(1)}°) increases relative vulnerability.`);
  } else if (r.qiyalik >= 10) {
    reasons.push(`Moderate mountain slope (${r.qiyalik.toFixed(1)}°).`);
  } else {
    reasons.push(`Gentle terrain (${r.qiyalik.toFixed(1)}°).`);
  }

  if (r.out_of_range) {
    reasons.push(
      'One or more pixel inputs lie outside the 1st–99th percentile range seen during training.'
    );
  }

  return {
    headline: `${r.risk_level} Risk (${r.risk_score.toFixed(1)}/100)`,
    reasons,
  };
}

export function computeGeodesicAreaHa(vertices: LatLngPoint[]): number {
  if (vertices.length < 3) return 0;
  let total = 0;
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const p1 = vertices[i];
    const p2 = vertices[(i + 1) % n];
    const lon1 = p1.lon * DEG_TO_RAD;
    const lat1 = p1.lat * DEG_TO_RAD;
    const lon2 = p2.lon * DEG_TO_RAD;
    const lat2 = p2.lat * DEG_TO_RAD;
    total += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2));
  }
  const areaM2 = Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
  return areaM2 / 10_000;
}

export function estimateAreaPixelsAt30m(areaHa: number): number {
  return Math.round((areaHa * 10_000) / (SCALE_M * SCALE_M));
}

export function evaluateAreaGuardrail(
  areaHa: number,
  bbox?: [number, number, number, number]
): GuardrailEvaluation {
  const areaKm2 = areaHa / 100;
  let estimatedPixels = estimateAreaPixelsAt30m(areaHa);
  if (bbox) {
    const [minLon, minLat, maxLon, maxLat] = bbox;
    const midLat = (minLat + maxLat) / 2;
    const w = Math.max(1, Math.round(((maxLon - minLon) * 111320 * Math.cos(midLat * DEG_TO_RAD)) / SCALE_M));
    const h = Math.max(1, Math.round(((maxLat - minLat) * 110540) / SCALE_M));
    estimatedPixels = Math.min(w * h, Math.max(estimatedPixels, Math.round(areaHa * 11.2)));
  }

  if (areaKm2 > MAX_AREA_KM2) {
    return {
      state: 'blocked',
      areaKm2,
      estimatedPixels,
      message: `Area too large (${areaKm2.toFixed(1)} km² > ${MAX_AREA_KM2} km² limit). Draw a smaller box or polygon.`,
    };
  }
  if (estimatedPixels > MAX_PIXELS) {
    return {
      state: 'blocked',
      areaKm2,
      estimatedPixels,
      message: `Area exceeds ${MAX_PIXELS.toLocaleString()} pixels at 30 m scale (~${estimatedPixels.toLocaleString()} pixels). Draw a smaller area.`,
    };
  }
  if (areaKm2 > WARN_AREA_KM2) {
    return {
      state: 'warning',
      areaKm2,
      estimatedPixels,
      message: `Large area (${areaKm2.toFixed(1)} km² · ~${estimatedPixels.toLocaleString()} pixels at 30 m). Processing within the ${MAX_AREA_KM2} km² limit.`,
    };
  }
  return {
    state: 'nominal',
    areaKm2,
    estimatedPixels,
    message: `Area ${areaKm2.toFixed(2)} km² (~${estimatedPixels.toLocaleString()} pixels at 30 m).`,
  };
}

export function createBoxVertices(
  south: number,
  west: number,
  north: number,
  east: number
): LatLngPoint[] {
  return [
    { lat: south, lon: west },
    { lat: north, lon: west },
    { lat: north, lon: east },
    { lat: south, lon: east },
  ];
}

export function getBboxFromVertices(
  vertices: LatLngPoint[]
): [number, number, number, number] {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const v of vertices) {
    if (v.lon < minLon) minLon = v.lon;
    if (v.lon > maxLon) maxLon = v.lon;
    if (v.lat < minLat) minLat = v.lat;
    if (v.lat > maxLat) maxLat = v.lat;
  }
  return [minLon, minLat, maxLon, maxLat];
}

export function pointInPolygon(
  lat: number,
  lon: number,
  vertices: LatLngPoint[]
): boolean {
  if (vertices.length < 3) return false;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i].lon;
    const yi = vertices[i].lat;
    const xj = vertices[j].lon;
    const yj = vertices[j].lat;
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function filterRecordsInShape(
  records: PredictionRecord[],
  vertices: LatLngPoint[]
): PredictionRecord[] {
  if (vertices.length < 3) return records;
  const [minLon, minLat, maxLon, maxLat] = getBboxFromVertices(vertices);
  return records.filter((r) => {
    if (r.lon < minLon || r.lon > maxLon || r.lat < minLat || r.lat > maxLat) {
      return false;
    }
    return pointInPolygon(r.lat, r.lon, vertices);
  });
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function normalizeRiskLevel(raw: unknown, score: number): RiskLevel {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'high') return 'High';
  if (val === 'medium' || val === 'med') return 'Medium';
  if (val === 'low') return 'Low';
  if (score >= 66.67) return 'High';
  if (score >= 33.33) return 'Medium';
  return 'Low';
}

export function decodeCompactPixels(tuples: CompactPixelTuple[]): PredictionRecord[] {
  return tuples.map((t, idx) => ({
    id: `px-${idx}-${t[0].toFixed(5)}-${t[1].toFixed(5)}`,
    lon: t[0],
    lat: t[1],
    ndvi2020: t[2],
    ndvi2025: null,
    qiyalik: t[3],
    predicted_label_lost: t[4],
    risk_score: t[5],
    risk_level: t[6] === 2 ? 'High' : t[6] === 1 ? 'Medium' : 'Low',
    out_of_range: t[7] === 1,
  }));
}

export function toPredictionRecords(pixels: ScoredPixelRow[]): PredictionRecord[] {
  return pixels.map((p, idx) => ({
    id: `px-${idx}-${p.lon.toFixed(5)}-${p.lat.toFixed(5)}`,
    lon: p.lon,
    lat: p.lat,
    ndvi2020: p.ndvi2020,
    ndvi2025: p.ndvi2025 ?? null,
    qiyalik: p.qiyalik,
    predicted_label_lost: p.predicted_label_lost,
    risk_score: p.risk_score,
    risk_level: p.risk_level,
    out_of_range: p.out_of_range,
  }));
}

export interface ParsedUploadResult {
  records: PredictionRecord[];
  cells: ChoroplethCellFeature[];
  summary: PredictionSummary | null;
}

export function parseUploadedFileContent(text: string): ParsedUploadResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { records: [], cells: [], summary: null };
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    const cells = extractCellsFromPayload(obj);
    if (cells.length > 0) {
      return {
        records: cellsToSummaryRecords(cells),
        cells,
        summary: null,
      };
    }
    throw new Error('GeoJSON contains no grid-cell Polygon features.');
  }

  const lines = trimmed
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV contains no data rows.');
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const hasScoredCols = headers.includes('risk_score') && headers.includes('risk_level');
  const hasRawModelCols =
    headers.includes('lon') &&
    headers.includes('lat') &&
    headers.includes('ndvi2020') &&
    headers.includes('ndwi') &&
    headers.includes('qiyalik');

  const rawRows: Record<string, unknown>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const row: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? '';
    });
    rawRows.push(row);
  }

  if (!hasScoredCols && hasRawModelCols) {
    const inputRows: RawPixelRow[] = [];
    for (const r of rawRows) {
      const lon = toFiniteNumber(r.lon);
      const lat = toFiniteNumber(r.lat);
      const ndvi2020 = toFiniteNumber(r.ndvi2020);
      const ndwi = toFiniteNumber(r.ndwi);
      const qiyalik = toFiniteNumber(r.qiyalik);
      const ndvi2025 = toFiniteNumber(r.ndvi2025);
      if (lon !== null && lat !== null && ndvi2020 !== null && ndwi !== null && qiyalik !== null) {
        inputRows.push({ lon, lat, ndvi2020, ndwi, qiyalik, ndvi2025 });
      }
    }
    const scored = scorePixels(inputRows);
    return {
      records: toPredictionRecords(scored.pixels),
      cells: scored.cells.features as ChoroplethCellFeature[],
      summary: scored.summary,
    };
  }

  const records: PredictionRecord[] = [];
  rawRows.forEach((r, idx) => {
    const lon = toFiniteNumber(r.lon ?? r.longitude);
    const lat = toFiniteNumber(r.lat ?? r.latitude);
    const ndvi2020 = toFiniteNumber(r.ndvi2020 ?? r.ndvi_2020);
    const ndvi2025 = toFiniteNumber(r.ndvi2025 ?? r.ndvi_2025);
    const qiyalik = toFiniteNumber(r.qiyalik ?? r.slope ?? r.slope_deg);
    const riskScore = toFiniteNumber(r.risk_score);
    if (lon === null || lat === null || ndvi2020 === null || qiyalik === null || riskScore === null) {
      return;
    }
    const riskLevel = normalizeRiskLevel(r.risk_level, riskScore);
    const predLost = toFiniteNumber(r.predicted_label_lost) ?? (riskScore >= 50 ? 1 : 0);
    records.push({
      id: `csv-${idx}-${lon.toFixed(5)}-${lat.toFixed(5)}`,
      lon,
      lat,
      ndvi2020,
      ndvi2025,
      qiyalik,
      predicted_label_lost: predLost,
      risk_score: riskScore,
      risk_level: riskLevel,
    });
  });

  return { records, cells: [], summary: null };
}

export function extractCellsFromPayload(payload: unknown): ChoroplethCellFeature[] {
  let obj: unknown = payload;
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed.startsWith('{')) return [];
    obj = JSON.parse(trimmed);
  }
  if (!obj || typeof obj !== 'object') return [];
  const root = obj as Record<string, unknown>;
  const fc =
    root.cells && typeof root.cells === 'object'
      ? (root.cells as { features?: unknown[] })
      : Array.isArray(root.features)
        ? (root as { features?: unknown[] })
        : null;
  if (!fc || !Array.isArray(fc.features)) return [];

  const cells: ChoroplethCellFeature[] = [];
  for (const rawFeat of fc.features) {
    const feat = rawFeat as {
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    };
    if (feat?.geometry?.type !== 'Polygon' || !Array.isArray(feat.geometry.coordinates)) continue;
    const props = feat.properties ?? {};
    const score = toFiniteNumber(props.risk_score) ?? 0;
    const riskLevel = normalizeRiskLevel(props.risk_level, score);
    cells.push({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: feat.geometry.coordinates as [number, number][][],
      },
      properties: {
        risk_score: score,
        risk_level: riskLevel,
        n_pixels: toFiniteNumber(props.n_pixels) ?? 1,
        share_high: toFiniteNumber(props.share_high) ?? (riskLevel === 'High' ? 1 : 0),
        out_of_range_share: toFiniteNumber(props.out_of_range_share) ?? 0,
        rank_pct: toFiniteNumber(props.rank_pct) ?? 0.5,
        median_ndvi2020: toFiniteNumber(props.median_ndvi2020) ?? 0.5,
      },
    });
  }
  return cells;
}

export function cellsToSummaryRecords(cells: ChoroplethCellFeature[]): PredictionRecord[] {
  return cells.map((cell, idx) => {
    const ring = cell.geometry.coordinates[0] ?? [];
    let sumLon = 0;
    let sumLat = 0;
    const n = Math.max(1, ring.length > 1 ? ring.length - 1 : ring.length);
    for (let i = 0; i < n; i++) {
      sumLon += ring[i]?.[0] ?? 0;
      sumLat += ring[i]?.[1] ?? 0;
    }
    const lon = sumLon / n;
    const lat = sumLat / n;
    const score = cell.properties.risk_score;
    return {
      id: `cell-${idx}-${lon.toFixed(5)}-${lat.toFixed(5)}`,
      lon,
      lat,
      ndvi2020: cell.properties.median_ndvi2020,
      ndvi2025: null,
      qiyalik: 0,
      predicted_label_lost: score >= 50 ? 1 : 0,
      risk_score: score,
      risk_level: cell.properties.risk_level,
      out_of_range: cell.properties.out_of_range_share > 0.2,
    };
  });
}

export function serializeCellsToGeoJson(cells: ChoroplethCellFeature[]): string {
  return JSON.stringify(
    {
      type: 'FeatureCollection',
      features: cells,
    },
    null,
    2
  );
}

export function serializePixelsCsv(records: PredictionRecord[]): string {
  const rows: ScoredPixelRow[] = records.map((r) => ({
    lon: r.lon,
    lat: r.lat,
    ndvi2020: r.ndvi2020,
    ndvi2025: r.ndvi2025,
    qiyalik: r.qiyalik,
    predicted_label_lost: r.predicted_label_lost,
    risk_score: r.risk_score,
    risk_level: r.risk_level,
    out_of_range: Boolean(r.out_of_range),
  }));
  return pixelsToCsv(rows);
}

export function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

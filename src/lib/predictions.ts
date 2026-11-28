import type {
  ChoroplethCellFeature,
  GuardrailEvaluation,
  LatLngPoint,
  PredictionRecord,
  RiskLevel,
} from '../types/deforestation';

export const SCHEMA_FIELDS = [
  'lon',
  'lat',
  'ndvi2020',
  'ndvi2025',
  'qiyalik',
  'predicted_label_lost',
  'risk_score',
  'risk_level',
] as const;

export const LEGACY_2030_SCHEMA_FIELDS = [
  'lon',
  'lat',
  'ndvi2020',
  'ndvi2025',
  'qiyalik',
  'predicted_ndvi_2030',
  'risk_score',
  'risk_level',
] as const;

export function usesClassifierSchema(records: PredictionRecord[]): boolean {
  return records.length === 0 || records.some((r) => r.predicted_label_lost !== null);
}

export const RISK_COLORS: Record<RiskLevel, string> = {
  High: '#dc2626',
  Medium: '#eab308',
  Low: '#16a34a',
};

export const WARN_AREA_HA = 2500;
export const BLOCK_AREA_HA = 15000;

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;

export interface PredictionReasoning {
  deltaNdvi: number;
  lossPct: number;
  projDelta: number | null;
  suspectNonForest: boolean;
  headline: string;
  reasons: string[];
}

export function isLikelyNonForestOrWater(r: PredictionRecord): boolean {
  return r.ndvi2020 < 0.25 || r.ndvi2025 < 0.05;
}

export function explainPrediction(r: PredictionRecord): PredictionReasoning {
  const deltaNdvi = r.ndvi2025 - r.ndvi2020;
  const lossPct = r.ndvi2020 > 0 ? ((r.ndvi2020 - r.ndvi2025) / r.ndvi2020) * 100 : 0;
  const projDelta =
    r.predicted_ndvi_2030 !== null ? r.predicted_ndvi_2030 - r.ndvi2025 : null;
  const suspectNonForest = isLikelyNonForestOrWater(r) || r.ndvi2025 < 0.15;

  const reasons: string[] = [];

  if (r.predicted_label_lost !== null) {
    if (r.predicted_label_lost === 1) {
      reasons.push(
        `Classifier predicts forest loss (predicted_label_lost = 1, ${r.risk_score.toFixed(1)}% loss probability) from 2020 vegetation, water, and slope inputs.`
      );
    } else {
      reasons.push(
        `Classifier predicts stable canopy (predicted_label_lost = 0, ${r.risk_score.toFixed(1)}% loss probability) from 2020 vegetation, water, and slope inputs.`
      );
    }
  }

  if (deltaNdvi <= -0.25) {
    reasons.push(
      `Observed 2020–2025 NDVI dropped sharply (${deltaNdvi.toFixed(3)}, -${lossPct.toFixed(1)}% cover loss).`
    );
  } else if (deltaNdvi <= -0.1) {
    reasons.push(
      `Observed 2020–2025 NDVI declined moderately (${deltaNdvi.toFixed(3)}, -${lossPct.toFixed(1)}% loss).`
    );
  } else if (deltaNdvi < 0) {
    reasons.push(
      `Observed 2020–2025 NDVI dipped slightly (${deltaNdvi.toFixed(3)}).`
    );
  } else {
    reasons.push(
      `Observed vegetation stayed stable or gained (+${deltaNdvi.toFixed(3)}) between 2020 and 2025.`
    );
  }

  if (r.qiyalik >= 25) {
    reasons.push(
      `Very steep terrain (${r.qiyalik.toFixed(1)}°) amplifies erosion and disturbance sensitivity.`
    );
  } else if (r.qiyalik >= 15) {
    reasons.push(
      `Steep slope (${r.qiyalik.toFixed(1)}°) contributes meaningfully to terrain vulnerability.`
    );
  } else if (r.qiyalik >= 5) {
    reasons.push(`Moderate slope (${r.qiyalik.toFixed(1)}°) adds baseline terrain risk.`);
  } else {
    reasons.push(`Gentle terrain (${r.qiyalik.toFixed(1)}°) keeps slope risk low.`);
  }

  if (r.predicted_ndvi_2030 !== null && projDelta !== null) {
    if (projDelta < -0.1) {
      reasons.push(
        `2030 projection (${r.predicted_ndvi_2030.toFixed(3)}) anticipates further canopy decline (${projDelta.toFixed(3)} vs 2025).`
      );
    } else if (r.predicted_ndvi_2030 < 0.2 && r.ndvi2025 >= 0.3) {
      reasons.push(
        `Model outputs low predicted_ndvi_2030 (${r.predicted_ndvi_2030.toFixed(3)}), pushing the combined risk score up.`
      );
    } else {
      reasons.push(
        `Projected 2030 NDVI is ${r.predicted_ndvi_2030.toFixed(3)} (${projDelta >= 0 ? '+' : ''}${projDelta.toFixed(3)} vs 2025).`
      );
    }
  }

  if (isLikelyNonForestOrWater(r)) {
    reasons.push(
      `Data warning: NDVI is too low (${r.ndvi2020.toFixed(2)} → ${r.ndvi2025.toFixed(2)}) — likely water, bare rock, or unmasked non-forest.`
    );
  } else if (r.ndvi2025 < 0.15) {
    reasons.push(
      `Near-bare 2025 surface (NDVI ${r.ndvi2025.toFixed(3)}) — verify on Satellite view that this is not water shoreline, road, or rock.`
    );
  }

  const headline =
    r.risk_level === 'High'
      ? `High Risk (${r.risk_score.toFixed(1)}/100)`
      : r.risk_level === 'Medium'
        ? `Medium Risk (${r.risk_score.toFixed(1)}/100)`
        : `Low Risk (${r.risk_score.toFixed(1)}/100)`;

  return {
    deltaNdvi,
    lossPct,
    projDelta,
    suspectNonForest,
    headline,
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

export function evaluateAreaGuardrail(areaHa: number): GuardrailEvaluation {
  if (areaHa > BLOCK_AREA_HA) {
    return {
      state: 'blocked',
      areaHa,
      message: `Blocked: Drawn area (${areaHa.toFixed(1)} ha) exceeds the 15,000 ha limit. Draw a smaller region.`,
    };
  }
  if (areaHa > WARN_AREA_HA) {
    return {
      state: 'warning',
      areaHa,
      message: `Large region (${areaHa.toFixed(1)} ha > 2,500 ha). Scoring within the 15,000 ha limit.`,
    };
  }
  return {
    state: 'nominal',
    areaHa,
    message: `Area within nominal guardrail (${areaHa.toFixed(1)} ha <= 2,500 ha).`,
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

function normalizeRiskLevel(raw: unknown, score: number): RiskLevel {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'high') return 'High';
  if (val === 'medium' || val === 'med') return 'Medium';
  if (val === 'low') return 'Low';
  if (score >= 66.67) return 'High';
  if (score >= 33.33) return 'Medium';
  return 'Low';
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

export function normalizeRowsToSchema(rawRows: Record<string, unknown>[]): PredictionRecord[] {
  const out: PredictionRecord[] = [];
  rawRows.forEach((row, idx) => {
    const lowerMap: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      lowerMap[k.trim().toLowerCase()] = v;
    }

    const lon = toFiniteNumber(lowerMap.lon ?? lowerMap.longitude ?? lowerMap.x);
    const lat = toFiniteNumber(lowerMap.lat ?? lowerMap.latitude ?? lowerMap.y);
    const ndvi2020 = toFiniteNumber(lowerMap.ndvi2020 ?? lowerMap.ndvi_2020);
    const ndvi2025 = toFiniteNumber(lowerMap.ndvi2025 ?? lowerMap.ndvi_2025);
    const qiyalik = toFiniteNumber(lowerMap.qiyalik ?? lowerMap.slope ?? lowerMap.slope_deg);

    if (
      lon === null ||
      lat === null ||
      ndvi2020 === null ||
      ndvi2025 === null ||
      qiyalik === null
    ) {
      return;
    }

    const rawLabelLost = toFiniteNumber(
      lowerMap.predicted_label_lost ?? lowerMap.label_lost
    );
    const rawPred2030 = toFiniteNumber(
      lowerMap.predicted_ndvi_2030 ??
        lowerMap.ndvi2030 ??
        lowerMap.ndvi2030_linear_proj ??
        lowerMap.predicted_ndvi
    );

    const riskScore =
      toFiniteNumber(lowerMap.risk_score ?? lowerMap.diag_risk_score) ??
      Math.max(0, Math.min(100, Math.max(0, ndvi2020 - ndvi2025) * 140 + qiyalik * 0.8));

    const riskLevel = normalizeRiskLevel(
      lowerMap.risk_level ?? lowerMap.diag_risk_level,
      riskScore
    );

    const predictedLabelLost =
      rawLabelLost !== null
        ? rawLabelLost >= 0.5
          ? 1
          : 0
        : rawPred2030 === null
          ? riskScore >= 50
            ? 1
            : 0
          : null;

    const outOfRange =
      lowerMap.out_of_range === true ||
      String(lowerMap.out_of_range ?? '').toLowerCase() === 'true';

    out.push({
      id: `pt-${idx}-${lon.toFixed(5)}-${lat.toFixed(5)}`,
      lon,
      lat,
      ndvi2020,
      ndvi2025,
      qiyalik,
      predicted_label_lost: predictedLabelLost,
      predicted_ndvi_2030: rawPred2030,
      risk_score: riskScore,
      risk_level: riskLevel,
      out_of_range: outOfRange,
    });
  });

  return out;
}

export function parseCsvToRecords(csvText: string): PredictionRecord[] {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV contains no data rows.');
  }
  const headers = splitCsvLine(lines[0]);
  const rawRows: Record<string, unknown>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    rawRows.push(obj);
  }
  return normalizeRowsToSchema(rawRows);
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
      ndvi2025: cell.properties.median_ndvi2020,
      qiyalik: 0,
      predicted_label_lost: score >= 50 ? 1 : 0,
      predicted_ndvi_2030: null,
      risk_score: score,
      risk_level: cell.properties.risk_level,
      out_of_range: cell.properties.out_of_range_share > 0.2,
    };
  });
}

export function buildChoroplethCells(
  records: PredictionRecord[],
  cellDeg?: number,
  minPoints?: number
): ChoroplethCellFeature[] {
  if (records.length === 0) return [];

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const r of records) {
    if (r.lon < minLon) minLon = r.lon;
    if (r.lon > maxLon) maxLon = r.lon;
    if (r.lat < minLat) minLat = r.lat;
    if (r.lat > maxLat) maxLat = r.lat;
  }
  const spanDeg = Math.max(0.002, maxLon - minLon, maxLat - minLat);
  const resolvedCellDeg =
    cellDeg ?? Number(Math.max(0.001, Math.min(0.005, spanDeg / 16)).toFixed(4));
  const resolvedMinPts = minPoints ?? (records.length > 1200 ? 3 : 2);

  const buckets = new Map<
    string,
    {
      cx: number;
      cy: number;
      scores: number[];
      highCount: number;
      oodCount: number;
      ndvi2020s: number[];
    }
  >();

  for (const r of records) {
    const cx = Math.floor(r.lon / resolvedCellDeg);
    const cy = Math.floor(r.lat / resolvedCellDeg);
    const key = `${cx}:${cy}`;
    let b = buckets.get(key);
    if (!b) {
      b = { cx, cy, scores: [], highCount: 0, oodCount: 0, ndvi2020s: [] };
      buckets.set(key, b);
    }
    b.scores.push(r.risk_score);
    if (r.risk_level === 'High') b.highCount++;
    if (r.out_of_range) b.oodCount++;
    b.ndvi2020s.push(r.ndvi2020);
  }

  const kept: Array<{
    cx: number;
    cy: number;
    meanScore: number;
    n: number;
    shareHigh: number;
    oodShare: number;
    medianNdvi2020: number;
  }> = [];

  for (const b of buckets.values()) {
    if (b.scores.length < resolvedMinPts) continue;
    const n = b.scores.length;
    const meanScore = b.scores.reduce((a, c) => a + c, 0) / n;
    const sortedNdvi = b.ndvi2020s.slice().sort((a, c) => a - c);
    kept.push({
      cx: b.cx,
      cy: b.cy,
      meanScore,
      n,
      shareHigh: b.highCount / n,
      oodShare: b.oodCount / n,
      medianNdvi2020: sortedNdvi[Math.floor(sortedNdvi.length / 2)],
    });
  }

  if (kept.length === 0 && resolvedMinPts > 1) {
    return buildChoroplethCells(records, resolvedCellDeg, 1);
  }

  const sortedScores = kept.map((k) => k.meanScore).sort((a, b) => a - b);
  return kept.map((k) => {
    const x0 = Number((k.cx * resolvedCellDeg).toFixed(6));
    const y0 = Number((k.cy * resolvedCellDeg).toFixed(6));
    const x1 = Number(((k.cx + 1) * resolvedCellDeg).toFixed(6));
    const y1 = Number(((k.cy + 1) * resolvedCellDeg).toFixed(6));
    const score = Number(k.meanScore.toFixed(1));
    let le = 0;
    for (const s of sortedScores) {
      if (s <= k.meanScore) le++;
    }
    return {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
            [x0, y0],
          ],
        ],
      },
      properties: {
        risk_score: score,
        risk_level: normalizeRiskLevel(undefined, score),
        n_pixels: k.n,
        share_high: Number(k.shareHigh.toFixed(3)),
        out_of_range_share: Number(k.oodShare.toFixed(3)),
        rank_pct: Number((le / Math.max(1, sortedScores.length)).toFixed(3)),
        median_ndvi2020: Number(k.medianNdvi2020.toFixed(3)),
      },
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

export function normalizePayload(payload: unknown): PredictionRecord[] {
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return normalizePayload(JSON.parse(trimmed));
    }
    return parseCsvToRecords(trimmed);
  }

  if (Array.isArray(payload)) {
    return normalizeRowsToSchema(payload as Record<string, unknown>[]);
  }

  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.features)) {
      const pointFeatures = obj.features.filter((f: unknown) => {
        const feat = f as { geometry?: { type?: string } };
        return feat?.geometry?.type !== 'Polygon';
      });
      if (pointFeatures.length > 0) {
        const rows = pointFeatures.map((f: unknown) => {
          const feat = (f ?? {}) as {
            properties?: Record<string, unknown>;
            geometry?: { coordinates?: number[] };
          };
          return {
            ...(feat.properties ?? {}),
            lon: feat.properties?.lon ?? feat.geometry?.coordinates?.[0],
            lat: feat.properties?.lat ?? feat.geometry?.coordinates?.[1],
          };
        });
        return normalizeRowsToSchema(rows);
      }
      const cells = extractCellsFromPayload(obj);
      if (cells.length > 0) {
        return cellsToSummaryRecords(cells);
      }
    }
    for (const key of ['predictions', 'rows', 'data', 'results']) {
      if (Array.isArray(obj[key])) {
        return normalizeRowsToSchema(obj[key] as Record<string, unknown>[]);
      }
    }
  }

  return [];
}

export function serializeToCsv(records: PredictionRecord[]): string {
  const classifierMode = usesClassifierSchema(records);
  const header = (classifierMode ? SCHEMA_FIELDS : LEGACY_2030_SCHEMA_FIELDS).join(',');
  const rows = records.map((r) =>
    [
      r.lon.toFixed(6),
      r.lat.toFixed(6),
      r.ndvi2020.toFixed(4),
      r.ndvi2025.toFixed(4),
      r.qiyalik.toFixed(2),
      classifierMode
        ? String(r.predicted_label_lost ?? (r.risk_score >= 50 ? 1 : 0))
        : (r.predicted_ndvi_2030 ?? r.ndvi2025).toFixed(4),
      r.risk_score.toFixed(2),
      r.risk_level,
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

export function serializeToGeoJson(records: PredictionRecord[]): string {
  const classifierMode = usesClassifierSchema(records);
  return JSON.stringify(
    {
      type: 'FeatureCollection',
      features: records.map((r) => ({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [Number(r.lon.toFixed(6)), Number(r.lat.toFixed(6))],
        },
        properties: {
          lon: Number(r.lon.toFixed(6)),
          lat: Number(r.lat.toFixed(6)),
          ndvi2020: Number(r.ndvi2020.toFixed(4)),
          ndvi2025: Number(r.ndvi2025.toFixed(4)),
          qiyalik: Number(r.qiyalik.toFixed(2)),
          ...(classifierMode
            ? {
                predicted_label_lost: r.predicted_label_lost ?? (r.risk_score >= 50 ? 1 : 0),
              }
            : {
                predicted_ndvi_2030: Number((r.predicted_ndvi_2030 ?? r.ndvi2025).toFixed(4)),
              }),
          risk_score: Number(r.risk_score.toFixed(2)),
          risk_level: r.risk_level,
        },
      })),
    },
    null,
    2
  );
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

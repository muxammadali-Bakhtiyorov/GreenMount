import type { DrawnShape } from './deforestation';

export type AppMode = 'risk' | 'ndvi';
export type AppPage = 'workbench' | 'area-info';

export type DroughtDiagnosis =
  | 'healthy_canopy'
  | 'moisture_stress'
  | 'drought_warning'
  | 'canopy_loss_alert';

export interface NdviTimePoint {
  date: string;
  sceneId: string;
  cloudCover: number;
  meanNdvi: number;
  meanNdmi?: number;
  validPixels: number;
}

export interface NdviVegClassStat {
  id: 'bare' | 'sparse' | 'grassland' | 'shrub' | 'dense' | 'very_dense';
  label: string;
  range: string;
  color: string;
  pixelCount: number;
  areaHa: number;
  pct: number;
}

export interface AridVegHealthClassStat {
  id: 'severely_degraded' | 'moderately_degraded' | 'low_degraded_sparse' | 'healthy_dense_arid';
  range: string;
  color: string;
  pixelCount: number;
  areaHa: number;
  pct: number;
}

export interface SeasonalBaselineStats {
  yearsUsed: number[];
  monthsWindow: string;
  sampleCount: number;
  ndvi: { median: number; p25: number; p75: number; min: number; max: number };
  ndmi?: { median: number; p25: number; p75: number; min: number; max: number };
  ndviAnomalyVsNorm?: number;
  ndmiAnomalyVsNorm?: number;
  ndviTrendPerYear?: number;
  consecutiveDeficitYears?: number;
  priorYearAnomalies?: Array<{ year: number; meanNdvi: number; anomalyVsMedian: number }>;
  springEphemeralWindow?: boolean;
}

export interface NdviDroughtAnalysis {
  diagnosis: DroughtDiagnosis;
  ndviSlopePer30d: number;
  ndmiSlopePer30d: number;
  moistureStressSharePct: number;
  structuralLossHa?: number;
  droughtStressHa?: number;
  recoveryHa?: number;
  meanNdmiDiff?: number;
  seasonalNormDiff?: number;
  ndmiNormDiff?: number;
  isAridRegime?: boolean;
  consecutiveDeficitYears?: number;
  springEphemeralRisk?: boolean;
}

export interface NdviAnalyzeResult {
  status: 'ok' | 'empty';
  message?: string;
  meta: {
    startDate: string;
    endDate: string;
    maxCloud: number;
    effectiveMaxCloud?: number;
    cloudRelaxed?: boolean;
    baselineYear: number | null;
    baselineWindowUsed?: string;
    scaleM: number;
    areaHa: number;
    areaKm2: number;
    perimeterKm: number;
    centroid: { lon: number; lat: number };
    bbox: [number, number, number, number];
    regionLabel: string;
    scenesUsed: string[];
  };
  stats: {
    mean: number;
    min: number;
    max: number;
    std: number;
    median: number;
    validPixels: number;
  };
  msavi2Stats?: {
    mean: number;
    median: number;
    validPixels: number;
  };
  ndmiStats?: {
    mean: number;
    median: number;
    stressedVegPct: number;
    validPixels: number;
  };
  droughtAnalysis?: NdviDroughtAnalysis;
  seasonalBaseline?: SeasonalBaselineStats;
  classes: NdviVegClassStat[];
  aridHealthClasses?: AridVegHealthClassStat[];
  timeSeries: NdviTimePoint[];
  change?: {
    baselineYear: number;
    meanDiff: number;
    declineHa: number;
    gainHa: number;
    declinePct: number;
  };
  raster: {
    width: number;
    height: number;
    bbox: [number, number, number, number];
    ndvi: (number | null)[];
    msavi2?: (number | null)[];
    ndmi?: (number | null)[];
    diff?: (number | null)[];
  };
}

export interface NdviQueryParams {
  startDate: string;
  endDate: string;
  maxCloud: number;
  baselineYear: number | null;
}

export const NDVI_LEGEND_ITEMS: Array<{
  id: 'bare' | 'sparse' | 'grassland' | 'shrub' | 'dense' | 'very_dense';
  range: string;
  label: string;
  color: string;
}> = [
  { id: 'bare', range: '0 - 0.1', label: 'Bare / Water', color: '#b91c1c' },
  { id: 'sparse', range: '0.1 - 0.3', label: 'Sparse', color: '#ea580c' },
  { id: 'grassland', range: '0.3 - 0.5', label: 'Grassland', color: '#fde047' },
  { id: 'shrub', range: '0.5 - 0.7', label: 'Shrub / Crop', color: '#84cc16' },
  { id: 'dense', range: '0.7 - 0.85', label: 'Dense', color: '#16a34a' },
  { id: 'very_dense', range: '0.85+', label: 'Very Dense', color: '#14532d' },
];

export function parseGeoJsonToDrawnShape(
  rawText: string,
  computeAreaHa: (vertices: { lat: number; lon: number }[]) => number,
  getBbox: (vertices: { lat: number; lon: number }[]) => [number, number, number, number]
): DrawnShape {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Paste a valid GeoJSON Polygon or FeatureCollection.');
  }
  const parsed = JSON.parse(trimmed) as Record<string, unknown>;

  let geom: { type?: string; coordinates?: unknown } | null = null;
  if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features) && parsed.features.length > 0) {
    const first = parsed.features[0] as { geometry?: { type?: string; coordinates?: unknown } };
    geom = first?.geometry ?? null;
  } else if (parsed.type === 'Feature') {
    geom = (parsed.geometry as { type?: string; coordinates?: unknown }) ?? null;
  } else if (parsed.type === 'Polygon' || parsed.type === 'MultiPolygon') {
    geom = parsed as { type?: string; coordinates?: unknown };
  }

  if (!geom || !Array.isArray(geom.coordinates)) {
    throw new Error('GeoJSON must contain a Polygon or MultiPolygon geometry.');
  }

  let ringRaw: unknown[] | undefined;
  if (geom.type === 'Polygon') {
    ringRaw = geom.coordinates[0] as unknown[];
  } else if (geom.type === 'MultiPolygon') {
    ringRaw = (geom.coordinates[0] as unknown[][])?.[0];
  }

  if (!Array.isArray(ringRaw) || ringRaw.length < 3) {
    throw new Error('GeoJSON Polygon must have at least 3 coordinate pairs.');
  }

  const vertices: { lat: number; lon: number }[] = [];
  for (const pt of ringRaw) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const lon = Number(pt[0]);
      const lat = Number(pt[1]);
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        vertices.push({ lat, lon });
      }
    }
  }

  if (vertices.length > 3) {
    const first = vertices[0];
    const last = vertices[vertices.length - 1];
    if (Math.abs(first.lat - last.lat) < 1e-6 && Math.abs(first.lon - last.lon) < 1e-6) {
      vertices.pop();
    }
  }

  if (vertices.length < 3) {
    throw new Error('Could not extract at least 3 valid [lon, lat] coordinates.');
  }

  return {
    id: `geojson-${Date.now()}`,
    kind: 'polygon',
    vertices,
    areaHa: computeAreaHa(vertices),
    bbox: getBbox(vertices),
  };
}

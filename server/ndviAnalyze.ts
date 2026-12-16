import { fromUrl, writeArrayBuffer, type GeoTIFF } from 'geotiff';
import proj4 from 'proj4';

export interface NdviAnalyzeInput {
  polygon?: [number, number][];
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  startDate?: string;
  endDate?: string;
  maxCloud?: number;
  baselineYear?: number | null;
}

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

export interface NdviAnalyzeResponse {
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

interface StacAssetMetadata {
  href: string;
  'raster:bands'?: Array<{
    scale?: number;
    offset?: number;
    nodata?: number;
  }>;
}

interface StacFeature {
  id: string;
  properties: {
    datetime: string;
    'eo:cloud_cover': number;
    'proj:code'?: string;
    'proj:epsg'?: number;
    's2:processing_baseline'?: string;
    'earthsearch:boa_offset_applied'?: boolean;
  };
  assets: {
    blue?: StacAssetMetadata;
    green?: StacAssetMetadata;
    red?: StacAssetMetadata;
    nir?: StacAssetMetadata;
    swir16?: StacAssetMetadata;
    swir22?: StacAssetMetadata;
    scl?: StacAssetMetadata;
  };
}

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;
export const NDVI_MAX_AREA_KM2 = 400;
const MAX_POLYGON_VERTICES = 2000;
const MAX_BBOX_SPAN_KM2 = NDVI_MAX_AREA_KM2 * 4;
const MAX_DATE_SPAN_DAYS = 366;
const STAC_API_URL = 'https://earth-search.aws.element84.com/v1/search';

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function isValidationError(err: unknown): boolean {
  if (err instanceof ValidationError) return true;
  if (!(err instanceof Error)) return false;
  const msg = err.message;
  return (
    msg.includes('Invalid') ||
    msg.includes('exceeds') ||
    msg.includes('positive area') ||
    msg.includes('must be')
  );
}

const ALLOWED_GEOTIFF_HOST_SUFFIXES = [
  '.amazonaws.com',
  '.element84.com',
  '.r2.dev',
  '.cloudfront.net',
];

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
    return true; // Reject raw IPv4 addresses altogether for external GeoTIFF URLs
  }
  if (lower.includes(':')) {
    return true; // Reject raw IPv6 literals
  }
  return false;
}

function assertSafeRemoteGeoTiffUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError('Invalid remote raster URL.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new ValidationError('Invalid remote raster URL protocol.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || isPrivateOrLoopbackHost(host)) {
    throw new ValidationError('Untrusted raster host.');
  }
  const allowed = ALLOWED_GEOTIFF_HOST_SUFFIXES.some(
    (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
  );
  if (!allowed) {
    throw new ValidationError('Untrusted raster host domain.');
  }
  return parsed.toString();
}

const ANALYZE_CACHE_TTL_MS = 15 * 60 * 1000;
const COG_READ_TIMEOUT_MS = 12_000;

const tiffCache = new Map<string, Promise<GeoTIFF>>();
const analyzeCache = new Map<string, { value: NdviAnalyzeResponse; expiresAt: number }>();

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function getTiff(url: string): Promise<GeoTIFF> {
  const safeUrl = assertSafeRemoteGeoTiffUrl(url);
  let p = tiffCache.get(safeUrl);
  if (!p) {
    if (tiffCache.size > 64) {
      const oldest = tiffCache.keys().next().value;
      if (oldest) tiffCache.delete(oldest);
    }
    p = withTimeout(fromUrl(safeUrl), COG_READ_TIMEOUT_MS, 'GeoTIFF header read').catch((err) => {
      tiffCache.delete(safeUrl);
      throw err;
    });
    tiffCache.set(safeUrl, p);
  }
  return p;
}

async function readTiffWindowResilient(
  url: string,
  utmBox: [number, number, number, number],
  width: number,
  height: number,
  resampleMethod: 'bilinear' | 'nearest'
): Promise<ArrayLike<number>> {
  const safeUrl = assertSafeRemoteGeoTiffUrl(url);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const tiff = await getTiff(safeUrl);
      const rasters = await withTimeout(
        tiff.readRasters({ bbox: utmBox, width, height, resampleMethod }),
        COG_READ_TIMEOUT_MS,
        'COG raster window read'
      );
      return rasters[0] as ArrayLike<number>;
    } catch (err) {
      tiffCache.delete(safeUrl);
      if (attempt === 1) throw err;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  throw new Error('COG raster window read failed.');
}

function projectWgs84BboxToUtm(
  bbox: [number, number, number, number],
  utm: string
): [number, number, number, number] {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const corners: [number, number][] = [
    proj4('EPSG:4326', utm, [minLon, minLat]),
    proj4('EPSG:4326', utm, [minLon, maxLat]),
    proj4('EPSG:4326', utm, [maxLon, minLat]),
    proj4('EPSG:4326', utm, [maxLon, maxLat]),
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of corners) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

interface BandCalibration {
  scale: number;
  offset: number;
  nodata: number;
}

function getStacBandCalibration(
  feat: StacFeature,
  bandKey: keyof StacFeature['assets']
): BandCalibration {
  const meta = feat.assets[bandKey]?.['raster:bands']?.[0];
  const scale = typeof meta?.scale === 'number' && Number.isFinite(meta.scale) ? meta.scale : 0.0001;
  const nodata = typeof meta?.nodata === 'number' && Number.isFinite(meta.nodata) ? meta.nodata : 0;
  if (typeof meta?.offset === 'number' && Number.isFinite(meta.offset)) {
    return { scale, offset: meta.offset, nodata };
  }
  const pbNum = Number.parseFloat(feat.properties['s2:processing_baseline'] ?? '');
  const hasBoaOffset =
    feat.properties['earthsearch:boa_offset_applied'] === true ||
    (Number.isFinite(pbNum) && pbNum >= 4.0);
  return {
    scale,
    offset: hasBoaOffset ? -0.1 : 0,
    nodata,
  };
}

function rawDnToReflectance(dn: number, cal: BandCalibration): number {
  if (!Number.isFinite(dn) || dn <= 0 || dn === cal.nodata) return Number.NaN;
  if (dn <= 2 && cal.scale === 0.0001 && cal.offset === 0) {
    return Math.max(0, Math.min(1.5, dn));
  }
  return Math.max(0, Math.min(1.5, dn * cal.scale + cal.offset));
}

function computeGeodesicAreaHa(coords: [number, number][]): number {
  if (coords.length < 3) return 0;
  let total = 0;
  const n = coords.length;
  for (let i = 0; i < n; i++) {
    const [lon1Deg, lat1Deg] = coords[i];
    const [lon2Deg, lat2Deg] = coords[(i + 1) % n];
    const lon1 = lon1Deg * DEG_TO_RAD;
    const lat1 = lat1Deg * DEG_TO_RAD;
    const lon2 = lon2Deg * DEG_TO_RAD;
    const lat2 = lat2Deg * DEG_TO_RAD;
    total += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2) / 10_000;
}

function computePerimeterKm(coords: [number, number][]): number {
  if (coords.length < 2) return 0;
  let totalM = 0;
  for (let i = 0; i < coords.length; i++) {
    const [lon1, lat1] = coords[i];
    const [lon2, lat2] = coords[(i + 1) % coords.length];
    const dLat = (lat2 - lat1) * DEG_TO_RAD;
    const dLon = (lon2 - lon1) * DEG_TO_RAD;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLon / 2) ** 2;
    totalM += 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  return totalM / 1000;
}

function pointInRing(lon: number, lat: number, ring: [number, number][]): boolean {
  if (ring.length < 3) return true;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function inferRegionLabel(lon: number, lat: number): string {
  if (lon >= 69.85 && lon <= 70.65 && lat >= 41.05 && lat <= 41.80) {
    if (lat >= 41.45) return 'Tashkent Region · Bostanliq (Charvak)';
    return 'Tashkent Region · Bostanliq (Chimgan / Amirsoy)';
  }
  if (lon >= 72.80 && lon <= 73.15 && lat >= 41.22 && lat <= 41.48) {
    return 'Jalal-Abad · Bazar-Korgon (Arslanbob)';
  }
  if (lon >= 69.10 && lon <= 69.50 && lat >= 41.15 && lat <= 41.45) {
    return 'Tashkent City / Metro';
  }
  if (lon >= 56.0 && lon <= 73.3 && lat >= 37.1 && lat <= 45.6) {
    return `Uzbekistan / Central Asia (${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E)`;
  }
  return `ROI (${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E)`;
}

function getUtmProj(feat: StacFeature, lon: number, lat: number): string {
  const code = feat.properties['proj:code'];
  const epsg =
    feat.properties['proj:epsg'] ??
    (code && code.includes(':') ? Number(code.split(':')[1]) : undefined);
  if (epsg && epsg >= 32601 && epsg <= 32660) {
    return `+proj=utm +zone=${epsg - 32600} +datum=WGS84 +units=m +no_defs`;
  }
  if (epsg && epsg >= 32701 && epsg <= 32760) {
    return `+proj=utm +zone=${epsg - 32700} +south +datum=WGS84 +units=m +no_defs`;
  }
  const zone = Math.floor((lon + 180) / 6) + 1;
  return `+proj=utm +zone=${zone}${lat < 0 ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
}

function medianOf(arr: number[]): number {
  const n = arr.length;
  if (n === 0) return NaN;
  if (n === 1) return arr[0];
  if (n === 2) return (arr[0] + arr[1]) / 2;
  arr.sort((a, b) => a - b);
  const mid = n >> 1;
  return n % 2 === 1 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = Math.min(sorted.length - 1, base + 1);
  return sorted[base] + rest * (sorted[next] - sorted[base]);
}

function clampDateForYear(year: number, mmdd: string): string {
  const [mm, dd] = mmdd.split('-').map(Number);
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const maxDay =
    mm === 2 ? (isLeap ? 29 : 28) : [4, 6, 9, 11].includes(mm) ? 30 : 31;
  const safeDay = Math.max(1, Math.min(maxDay, Number.isFinite(dd) ? dd : 1));
  return `${year}-${String(mm || 1).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function isSpringEphemeralWindow(startMmDd: string, endMmDd: string): boolean {
  const sMon = Number(startMmDd.slice(0, 2));
  const eMon = Number(endMmDd.slice(0, 2));
  if (!Number.isFinite(sMon) || !Number.isFinite(eMon)) return false;
  if (startMmDd <= endMmDd) {
    return sMon <= 5 && eMon >= 3;
  }
  return eMon >= 3 || sMon <= 5;
}

async function computeSeasonalBaseline(
  bbox: [number, number, number, number],
  ring: [number, number][],
  startDate: string,
  endDate: string,
  maxCloud: number,
  gridW: number,
  gridH: number
): Promise<Omit<SeasonalBaselineStats, 'ndviAnomalyVsNorm' | 'ndmiAnomalyVsNorm'> | undefined> {
  const startMmDd = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate.slice(5) : '03-01';
  const endMmDd = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate.slice(5) : '04-30';
  const wrapsYear = startMmDd > endMmDd;
  const springEphemeralWindow = isSpringEphemeralWindow(startMmDd, endMmDd);

  const sW = Math.max(8, Math.min(gridW, 48));
  const sH = Math.max(8, Math.min(gridH, 48));
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const sInside = new Uint8Array(sW * sH);
  for (let r = 0; r < sH; r++) {
    const lat = maxLat - ((r + 0.5) / sH) * (maxLat - minLat);
    for (let c = 0; c < sW; c++) {
      const lon = minLon + ((c + 0.5) / sW) * (maxLon - minLon);
      if (pointInRing(lon, lat, ring)) {
        sInside[r * sW + c] = 1;
      }
    }
  }

  // Strictly exclude queried year from its own historical norm (up to 5 preceding Sentinel-2 years)
  const queryYear = Number(endDate.slice(0, 4)) || 2025;
  const candidateYears: number[] = [];
  for (let y = Math.max(2017, queryYear - 5); y < queryYear; y++) {
    candidateYears.push(y);
  }
  if (candidateYears.length < 3) {
    for (const fallbackYr of [2019, 2020, 2021, 2022, 2023, 2024]) {
      if (fallbackYr !== queryYear && !candidateYears.includes(fallbackYr) && candidateYears.length < 5) {
        candidateYears.push(fallbackYr);
      }
    }
    candidateYears.sort((a, b) => a - b);
  }
  const seasonalCloudCap = Math.max(maxCloud, 30);

  const perYearResults = await Promise.all(
    candidateYears.map(async (yr) => {
      try {
        const yrStart = clampDateForYear(wrapsYear ? yr - 1 : yr, startMmDd);
        const yrEnd = clampDateForYear(yr, endMmDd);
        const found = await searchStacScenes(bbox, yrStart, yrEnd, seasonalCloudCap, 2);
        if (found.scenes.length === 0) return { yr, ndviSamples: [] as number[], ndmiSamples: [] as number[] };
        const readings = await Promise.all(
          found.scenes.map((s) => readSceneNdvi(s, bbox, sW, sH).catch(() => null))
        );
        const ndviSamples: number[] = [];
        const ndmiSamples: number[] = [];
        for (const sr of readings) {
          if (!sr) continue;
          let sum = 0;
          let cnt = 0;
          let mSum = 0;
          let mCnt = 0;
          for (let i = 0; i < sW * sH; i++) {
            if (!sInside[i]) continue;
            const v = sr.ndvi[i];
            if (Number.isFinite(v)) {
              sum += v;
              cnt++;
            }
            const mv = sr.ndmi[i];
            if (Number.isFinite(mv)) {
              mSum += mv;
              mCnt++;
            }
          }
          if (cnt >= 4) ndviSamples.push(sum / cnt);
          if (mCnt >= 4) ndmiSamples.push(mSum / mCnt);
        }
        return { yr, ndviSamples, ndmiSamples };
      } catch {
        return { yr, ndviSamples: [] as number[], ndmiSamples: [] as number[] };
      }
    })
  );

  const yearsUsed: number[] = [];
  const perYearMeans: Array<{ yr: number; mean: number }> = [];
  const allNdvi: number[] = [];
  const allNdmi: number[] = [];
  for (const res of perYearResults) {
    if (res.ndviSamples.length > 0) {
      yearsUsed.push(res.yr);
      const yrMean =
        res.ndviSamples.reduce((acc, v) => acc + v, 0) / res.ndviSamples.length;
      perYearMeans.push({ yr: res.yr, mean: yrMean });
      allNdvi.push(...res.ndviSamples);
      allNdmi.push(...res.ndmiSamples);
    }
  }

  if (allNdvi.length < 2) return undefined;
  allNdvi.sort((a, b) => a - b);
  const ndviSummary = {
    median: Number(quantileSorted(allNdvi, 0.5).toFixed(4)),
    p25: Number(quantileSorted(allNdvi, 0.25).toFixed(4)),
    p75: Number(quantileSorted(allNdvi, 0.75).toFixed(4)),
    min: Number(allNdvi[0].toFixed(4)),
    max: Number(allNdvi[allNdvi.length - 1].toFixed(4)),
  };

  let ndviTrendPerYear: number | undefined;
  if (perYearMeans.length >= 2) {
    let mx = 0;
    let my = 0;
    for (const pt of perYearMeans) {
      mx += pt.yr;
      my += pt.mean;
    }
    mx /= perYearMeans.length;
    my /= perYearMeans.length;
    let num = 0;
    let den = 0;
    for (const pt of perYearMeans) {
      const dx = pt.yr - mx;
      num += dx * (pt.mean - my);
      den += dx * dx;
    }
    if (den > 1e-6) {
      ndviTrendPerYear = Number((num / den).toFixed(5));
    }
  }

  const sortedYears = [...perYearMeans].sort((a, b) => a.yr - b.yr);
  const priorYearAnomalies = sortedYears.map((pt) => ({
    year: pt.yr,
    meanNdvi: Number(pt.mean.toFixed(4)),
    anomalyVsMedian: Number((pt.mean - ndviSummary.median).toFixed(4)),
  }));
  let consecutiveDeficitYears = 0;
  for (let i = sortedYears.length - 1; i >= 0; i--) {
    const pt = sortedYears[i];
    if (pt.mean < ndviSummary.median - 0.02 || pt.mean < ndviSummary.p25) {
      consecutiveDeficitYears++;
    } else {
      break;
    }
  }

  let ndmiSummary: SeasonalBaselineStats['ndmi'];
  if (allNdmi.length >= 2) {
    allNdmi.sort((a, b) => a - b);
    ndmiSummary = {
      median: Number(quantileSorted(allNdmi, 0.5).toFixed(4)),
      p25: Number(quantileSorted(allNdmi, 0.25).toFixed(4)),
      p75: Number(quantileSorted(allNdmi, 0.75).toFixed(4)),
      min: Number(allNdmi[0].toFixed(4)),
      max: Number(allNdmi[allNdmi.length - 1].toFixed(4)),
    };
  }

  return {
    yearsUsed,
    monthsWindow: `${startMmDd}..${endMmDd}`,
    sampleCount: allNdvi.length,
    ndvi: ndviSummary,
    ...(ndmiSummary ? { ndmi: ndmiSummary } : {}),
    ...(ndviTrendPerYear !== undefined ? { ndviTrendPerYear } : {}),
    consecutiveDeficitYears,
    priorYearAnomalies,
    springEphemeralWindow,
  };
}

function pickGridScaleM(areaKm2: number): number {
  if (areaKm2 <= 8) return 10;
  if (areaKm2 <= 40) return 20;
  if (areaKm2 <= 160) return 30;
  return 50;
}

interface StacSearchResult {
  scenes: StacFeature[];
  effectiveMaxCloud: number;
  cloudRelaxed: boolean;
}

async function searchStacScenes(
  bbox: [number, number, number, number],
  startDate: string,
  endDate: string,
  maxCloud: number,
  maxScenes: number
): Promise<StacSearchResult> {
  const cleanStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : '2025-03-01';
  const cleanEnd = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : '2025-04-30';
  const cloudCap = Math.max(5, Math.min(95, Number.isFinite(maxCloud) ? maxCloud : 20));
  const relaxedCap = Math.min(95, cloudCap + 25);
  const thresholds = relaxedCap > cloudCap ? [cloudCap, relaxedCap] : [cloudCap];

  for (const threshold of thresholds) {
    let data: { features?: StacFeature[] } | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await fetch(STAC_API_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            collections: ['sentinel-2-l2a'],
            bbox,
            datetime: `${cleanStart}T00:00:00Z/${cleanEnd}T23:59:59Z`,
            query: { 'eo:cloud_cover': { lt: threshold } },
            limit: 40,
          }),
        });
        if (!resp.ok) {
          if ((resp.status === 429 || resp.status >= 500) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 250));
            continue;
          }
          throw new Error(`Sentinel-2 STAC search failed (${resp.status}).`);
        }
        data = (await resp.json()) as { features?: StacFeature[] };
        break;
      } catch (err) {
        if (attempt === 1) throw err;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    const candidates = (data?.features ?? []).filter((f) => {
      if (!f.assets?.red?.href || !f.assets?.nir?.href) return false;
      try {
        assertSafeRemoteGeoTiffUrl(f.assets.red.href);
        assertSafeRemoteGeoTiffUrl(f.assets.nir.href);
        return true;
      } catch {
        return false;
      }
    });
    if (candidates.length === 0) continue;

    // Deduplicate by calendar day (prefer lowest cloud cover, breaking ties in favor of reprocessed PB04+ scenes)
    const bestByDay = new Map<string, StacFeature>();
    for (const c of candidates) {
      const day = c.properties.datetime.slice(0, 10);
      const existing = bestByDay.get(day);
      const cCloud = c.properties['eo:cloud_cover'] ?? 100;
      const eCloud = existing?.properties['eo:cloud_cover'] ?? 100;
      if (
        !existing ||
        cCloud < eCloud ||
        (Math.abs(cCloud - eCloud) < 0.05 &&
          c.properties['earthsearch:boa_offset_applied'] === true &&
          existing.properties['earthsearch:boa_offset_applied'] !== true)
      ) {
        bestByDay.set(day, c);
      }
    }

    const deduped = Array.from(bestByDay.values());
    deduped.sort(
      (a, b) => (a.properties['eo:cloud_cover'] ?? 100) - (b.properties['eo:cloud_cover'] ?? 100)
    );
    const chosen = deduped.slice(0, maxScenes);
    chosen.sort((a, b) => a.properties.datetime.localeCompare(b.properties.datetime));
    return {
      scenes: chosen,
      effectiveMaxCloud: threshold,
      cloudRelaxed: threshold > cloudCap,
    };
  }

  return { scenes: [], effectiveMaxCloud: cloudCap, cloudRelaxed: false };
}

function isSclClear(sclVal: number): boolean {
  // Exclude 0=no data, 1=saturated/defective, 2=dark area/topographic shadows,
  // 3=cloud shadow, 7=unclassified, 8=cloud med, 9=cloud high, 10=thin cirrus, 11=snow/ice
  return (
    sclVal !== 0 &&
    sclVal !== 1 &&
    sclVal !== 2 &&
    sclVal !== 3 &&
    sclVal !== 7 &&
    sclVal !== 8 &&
    sclVal !== 9 &&
    sclVal !== 10 &&
    sclVal !== 11
  );
}

function buildSclClearMask(
  sclArr: ArrayLike<number> | null,
  width: number,
  height: number
): Uint8Array {
  const total = width * height;
  const clear = new Uint8Array(total);
  clear.fill(1);
  if (!sclArr) return clear;

  // Step 1: mark invalid SCL pixels and identify core cloud/cloud-shadow pixels for 1-px halo dilation
  const cloudCore = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const v = Number(sclArr[i]);
    if (!isSclClear(v)) {
      clear[i] = 0;
    }
    if (v === 3 || v === 8 || v === 9 || v === 10) {
      cloudCore[i] = 1;
    }
  }

  // Step 2: 1-pixel morphological dilation around cloud/shadow pixels to suppress thin cloud edges
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const idx = r * width + c;
      if (!cloudCore[idx]) continue;
      for (let dr = -1; dr <= 1; dr++) {
        const nr = r + dr;
        if (nr < 0 || nr >= height) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const nc = c + dc;
          if (nc < 0 || nc >= width) continue;
          clear[nr * width + nc] = 0;
        }
      }
    }
  }
  return clear;
}

async function readSceneNdvi(
  feat: StacFeature,
  bbox: [number, number, number, number],
  width: number,
  height: number
): Promise<{ feat: StacFeature; ndvi: Float32Array; msavi2: Float32Array; ndmi: Float32Array }> {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  const utm = getUtmProj(feat, centerLon, centerLat);
  const utmBox = projectWgs84BboxToUtm(bbox, utm);

  const [redArr, nirArr, swirArr, sclArr] = await Promise.all([
    readTiffWindowResilient(feat.assets.red!.href, utmBox, width, height, 'bilinear'),
    readTiffWindowResilient(feat.assets.nir!.href, utmBox, width, height, 'bilinear'),
    feat.assets.swir16?.href
      ? readTiffWindowResilient(feat.assets.swir16.href, utmBox, width, height, 'bilinear').catch(
          () => null
        )
      : Promise.resolve(null),
    feat.assets.scl?.href
      ? readTiffWindowResilient(feat.assets.scl.href, utmBox, width, height, 'nearest').catch(
          () => null
        )
      : Promise.resolve(null),
  ]);

  const redCal = getStacBandCalibration(feat, 'red');
  const nirCal = getStacBandCalibration(feat, 'nir');
  const swirCal = getStacBandCalibration(feat, 'swir16');
  const clearMask = buildSclClearMask(sclArr, width, height);

  const out = new Float32Array(width * height);
  const outMsavi2 = new Float32Array(width * height);
  const outNdmi = new Float32Array(width * height);
  out.fill(Number.NaN);
  outMsavi2.fill(Number.NaN);
  outNdmi.fill(Number.NaN);

  for (let i = 0; i < out.length; i++) {
    if (!clearMask[i]) continue;
    const rRef = rawDnToReflectance(Number(redArr[i]), redCal);
    const nRef = rawDnToReflectance(Number(nirArr[i]), nirCal);
    if (Number.isFinite(rRef) && Number.isFinite(nRef) && nRef + rRef > 1e-4) {
      out[i] = Math.max(-1, Math.min(1, (nRef - rRef) / (nRef + rRef)));
      const term = (2 * nRef + 1) ** 2 - 8 * (nRef - rRef);
      const safeRadicand = Math.max(0, term);
      const msaviVal = (2 * nRef + 1 - Math.sqrt(safeRadicand)) / 2;
      outMsavi2[i] = Math.max(-1, Math.min(1, msaviVal));
    }
    if (swirArr) {
      const sRef = rawDnToReflectance(Number(swirArr[i]), swirCal);
      if (Number.isFinite(nRef) && Number.isFinite(sRef) && nRef + sRef > 1e-4) {
        outNdmi[i] = Math.max(-1, Math.min(1, (nRef - sRef) / (nRef + sRef)));
      }
    }
  }

  return { feat, ndvi: out, msavi2: outMsavi2, ndmi: outNdmi };
}

function computeSlopePer30Days(points: Array<{ date: string; val: number }>): number {
  if (points.length < 2) return 0;
  const t0 = Date.parse(points[0].date);
  if (!Number.isFinite(t0)) return 0;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of points) {
    const t = Date.parse(p.date);
    if (!Number.isFinite(t) || !Number.isFinite(p.val)) continue;
    xs.push((t - t0) / 86_400_000 / 30);
    ys.push(p.val);
  }
  if (xs.length < 2) return 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < xs.length; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= xs.length;
  my /= ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx;
    num += dx * (ys[i] - my);
    den += dx * dx;
  }
  return den > 1e-6 ? num / den : 0;
}

function parseStrictIsoDate(raw: unknown, fieldName: string): { iso: string; ms: number } {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new ValidationError(`Invalid ${fieldName} parameter: expected YYYY-MM-DD.`);
  }
  const [y, m, d] = raw.split('-').map(Number);
  if (y < 2015 || y > 2035) {
    throw new ValidationError(`Invalid ${fieldName} year: must be between 2015 and 2035.`);
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new ValidationError(`Invalid ${fieldName} calendar date.`);
  }
  return { iso: raw, ms: dt.getTime() };
}

function orientation(a: [number, number], b: [number, number], c: [number, number]): number {
  const val = (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);
  if (Math.abs(val) <= 1e-12) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(p: [number, number], q: [number, number], r: [number, number]): boolean {
  return (
    q[0] <= Math.max(p[0], r[0]) + 1e-12 &&
    q[0] >= Math.min(p[0], r[0]) - 1e-12 &&
    q[1] <= Math.max(p[1], r[1]) + 1e-12 &&
    q[1] >= Math.min(p[1], r[1]) - 1e-12
  );
}

function segmentsIntersect(
  p1: [number, number],
  q1: [number, number],
  p2: [number, number],
  q2: [number, number]
): boolean {
  if (
    Math.max(p1[0], q1[0]) < Math.min(p2[0], q2[0]) - 1e-12 ||
    Math.max(p2[0], q2[0]) < Math.min(p1[0], q1[0]) - 1e-12 ||
    Math.max(p1[1], q1[1]) < Math.min(p2[1], q2[1]) - 1e-12 ||
    Math.max(p2[1], q2[1]) < Math.min(p1[1], q1[1]) - 1e-12
  ) {
    return false;
  }
  const o1 = orientation(p1, q1, p2);
  const o2 = orientation(p1, q1, q2);
  const o3 = orientation(p2, q2, p1);
  const o4 = orientation(p2, q2, q1);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, q2, q1)) return true;
  if (o3 === 0 && onSegment(p2, p1, q2)) return true;
  if (o4 === 0 && onSegment(p2, q1, q2)) return true;
  return false;
}

function hasSelfIntersection(openRing: [number, number][]): boolean {
  const n = openRing.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = openRing[i];
    const a2 = openRing[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const b1 = openRing[j];
      const b2 = openRing[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) {
        return true;
      }
    }
  }
  return false;
}

export async function runNdviAnalyze(input: NdviAnalyzeInput): Promise<NdviAnalyzeResponse> {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Invalid request payload.');
  }

  const rawBbox = input.bbox;
  const rawPolygon = input.polygon;
  const rawStartDate = input.startDate ?? '2025-03-01';
  const rawEndDate = input.endDate ?? '2025-04-30';
  const rawMaxCloud = input.maxCloud ?? 20;
  const rawBaselineYear = input.baselineYear ?? null;

  const { iso: startDate, ms: startMs } = parseStrictIsoDate(rawStartDate, 'startDate');
  const { iso: endDate, ms: endMs } = parseStrictIsoDate(rawEndDate, 'endDate');
  if (endMs < startMs) {
    throw new ValidationError('Invalid date range: endDate must be on or after startDate.');
  }
  if (endMs - startMs > MAX_DATE_SPAN_DAYS * 86_400_000) {
    throw new ValidationError(`Invalid date range: window exceeds ${MAX_DATE_SPAN_DAYS} days.`);
  }

  if (typeof rawMaxCloud !== 'number' || !Number.isFinite(rawMaxCloud) || rawMaxCloud < 0 || rawMaxCloud > 100) {
    throw new ValidationError('Invalid maxCloud parameter: must be between 0 and 100.');
  }
  const maxCloud = rawMaxCloud;

  let baselineYear: number | null = null;
  if (rawBaselineYear !== null && rawBaselineYear !== undefined) {
    const maxYear = new Date().getUTCFullYear();
    if (
      typeof rawBaselineYear !== 'number' ||
      !Number.isInteger(rawBaselineYear) ||
      rawBaselineYear < 2015 ||
      rawBaselineYear > maxYear
    ) {
      throw new ValidationError(`Invalid baselineYear parameter: must be an integer between 2015 and ${maxYear}.`);
    }
    baselineYear = rawBaselineYear;
  }

  if (!Array.isArray(rawBbox) || rawBbox.length !== 4 || !rawBbox.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    throw new ValidationError('Invalid bbox parameter.');
  }
  const [reqMinLon, reqMinLat, reqMaxLon, reqMaxLat] = rawBbox;
  if (
    reqMinLon < -180 ||
    reqMaxLon > 180 ||
    reqMinLat < -85 ||
    reqMaxLat > 85 ||
    reqMaxLon <= reqMinLon ||
    reqMaxLat <= reqMinLat
  ) {
    throw new ValidationError('Invalid bbox bounds: coordinates must be valid WGS84 with positive area.');
  }

  const reqBboxAreaKm2 =
    computeGeodesicAreaHa([
      [reqMinLon, reqMinLat],
      [reqMinLon, reqMaxLat],
      [reqMaxLon, reqMaxLat],
      [reqMaxLon, reqMinLat],
    ]) / 100;
  if (reqBboxAreaKm2 > MAX_BBOX_SPAN_KM2) {
    throw new ValidationError(
      `Bounding box (${reqBboxAreaKm2.toFixed(1)} km²) exceeds maximum permitted span.`
    );
  }

  let ring: [number, number][];
  let bbox: [number, number, number, number] = [reqMinLon, reqMinLat, reqMaxLon, reqMaxLat];

  if (rawPolygon !== undefined) {
    if (!Array.isArray(rawPolygon) || rawPolygon.length < 3 || rawPolygon.length > MAX_POLYGON_VERTICES) {
      throw new ValidationError(
        `Invalid polygon parameter: must have between 3 and ${MAX_POLYGON_VERTICES} vertices.`
      );
    }
    const cleanRing: [number, number][] = [];
    for (const pt of rawPolygon) {
      if (
        !Array.isArray(pt) ||
        pt.length !== 2 ||
        typeof pt[0] !== 'number' ||
        typeof pt[1] !== 'number' ||
        !Number.isFinite(pt[0]) ||
        !Number.isFinite(pt[1]) ||
        pt[0] < -180 ||
        pt[0] > 180 ||
        pt[1] < -85 ||
        pt[1] > 85
      ) {
        throw new ValidationError('Invalid polygon vertex coordinates.');
      }
      cleanRing.push([pt[0], pt[1]]);
    }
    const first = cleanRing[0];
    const last = cleanRing[cleanRing.length - 1];
    if (
      cleanRing.length > 3 &&
      Math.abs(first[0] - last[0]) <= 1e-9 &&
      Math.abs(first[1] - last[1]) <= 1e-9
    ) {
      cleanRing.pop();
    }
    if (cleanRing.length < 3) {
      throw new ValidationError('Polygon must contain at least 3 distinct vertices.');
    }
    if (hasSelfIntersection(cleanRing)) {
      throw new ValidationError('Invalid polygon geometry: self-intersecting edges are not allowed.');
    }
    ring = cleanRing;
    let pMinLon = Infinity;
    let pMinLat = Infinity;
    let pMaxLon = -Infinity;
    let pMaxLat = -Infinity;
    for (const [lon, lat] of ring) {
      if (lon < pMinLon) pMinLon = lon;
      if (lon > pMaxLon) pMaxLon = lon;
      if (lat < pMinLat) pMinLat = lat;
      if (lat > pMaxLat) pMaxLat = lat;
    }
    if (pMaxLon <= pMinLon || pMaxLat <= pMinLat) {
      throw new ValidationError('Polygon must have positive area.');
    }
    bbox = [pMinLon, pMinLat, pMaxLon, pMaxLat];
  } else {
    ring = [
      [reqMinLon, reqMinLat],
      [reqMinLon, reqMaxLat],
      [reqMaxLon, reqMaxLat],
      [reqMaxLon, reqMinLat],
    ];
  }

  const [minLon, minLat, maxLon, maxLat] = bbox;
  const areaHa = computeGeodesicAreaHa(ring);
  const areaKm2 = areaHa / 100;
  if (!Number.isFinite(areaKm2) || areaKm2 <= 0) {
    throw new ValidationError('Polygon must have positive area.');
  }
  if (areaKm2 > NDVI_MAX_AREA_KM2) {
    throw new ValidationError(
      `Drawn area (${areaKm2.toFixed(1)} km²) exceeds the ${NDVI_MAX_AREA_KM2} km² live NDVI limit. Draw a smaller region.`
    );
  }

  const cacheKey = JSON.stringify({
    bbox: bbox.map((v) => Number(v.toFixed(5))),
    ring: ring.map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))]),
    startDate,
    endDate,
    maxCloud,
    baselineYear,
  });

  const cached = analyzeCache.get(cacheKey);
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return cached.value;
    }
    analyzeCache.delete(cacheKey);
  }

  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  const spanLonM = (maxLon - minLon) * 111320 * Math.cos(centerLat * DEG_TO_RAD);
  const spanLatM = (maxLat - minLat) * 110540;
  const scaleM = pickGridScaleM(areaKm2);

  let width = Math.max(8, Math.round(spanLonM / scaleM));
  let height = Math.max(8, Math.round(spanLatM / scaleM));
  const maxDim = 320;
  if (width > maxDim || height > maxDim) {
    const ratio = maxDim / Math.max(width, height);
    width = Math.max(8, Math.round(width * ratio));
    height = Math.max(8, Math.round(height * ratio));
  }

  const stacSearch = await searchStacScenes(bbox, startDate, endDate, maxCloud, 8);
  const scenes = stacSearch.scenes;
  const perimeterKm = computePerimeterKm(ring);
  const regionLabel = inferRegionLabel(centerLon, centerLat);

  const startMmDd = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate.slice(5) : '03-01';
  const endMmDd = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate.slice(5) : '04-30';
  const wrapsYear = startMmDd > endMmDd;
  const baseStartDate = baselineYear
    ? clampDateForYear(wrapsYear ? baselineYear - 1 : baselineYear, startMmDd)
    : null;
  const baseEndDate = baselineYear ? clampDateForYear(baselineYear, endMmDd) : null;

  if (scenes.length === 0) {
    return {
      status: 'empty',
      message: `No Sentinel-2 scenes found between ${startDate} and ${endDate} with cloud cover < ${maxCloud}%.`,
      meta: {
        startDate,
        endDate,
        maxCloud,
        effectiveMaxCloud: stacSearch.effectiveMaxCloud,
        cloudRelaxed: stacSearch.cloudRelaxed,
        baselineYear,
        ...(baseStartDate && baseEndDate
          ? { baselineWindowUsed: `${baseStartDate}..${baseEndDate}` }
          : {}),
        scaleM,
        areaHa: Number(areaHa.toFixed(2)),
        areaKm2: Number(areaKm2.toFixed(3)),
        perimeterKm: Number(perimeterKm.toFixed(2)),
        centroid: { lon: Number(centerLon.toFixed(5)), lat: Number(centerLat.toFixed(5)) },
        bbox,
        regionLabel,
        scenesUsed: [],
      },
      stats: { mean: 0, min: 0, max: 0, std: 0, median: 0, validPixels: 0 },
      classes: [],
      timeSeries: [],
      raster: { width, height, bbox, ndvi: [] },
    };
  }

  // Precompute inside-polygon mask on grid
  const totalPixels = width * height;
  const insideMask = new Uint8Array(totalPixels);
  let insideCount = 0;
  for (let r = 0; r < height; r++) {
    const lat = maxLat - ((r + 0.5) / height) * (maxLat - minLat);
    for (let c = 0; c < width; c++) {
      const lon = minLon + ((c + 0.5) / width) * (maxLon - minLon);
      if (pointInRing(lon, lat, ring)) {
        insideMask[r * width + c] = 1;
        insideCount++;
      }
    }
  }

  const [rawSceneReadings, baselineReadings, rawSeasonalBaseline] = await Promise.all([
    Promise.all(scenes.map((s) => readSceneNdvi(s, bbox, width, height).catch(() => null))),
    baselineYear && baseStartDate && baseEndDate
      ? searchStacScenes(
          bbox,
          baseStartDate,
          baseEndDate,
          Math.max(maxCloud, 25),
          3
        )
          .then((bRes) =>
            Promise.all(
              bRes.scenes.map((s) => readSceneNdvi(s, bbox, width, height).catch(() => null))
            )
          )
          .then((list) => list.filter((x): x is NonNullable<typeof x> => x !== null))
          .catch(() => [])
      : Promise.resolve([]),
    computeSeasonalBaseline(bbox, ring, startDate, endDate, maxCloud, width, height).catch(
      () => undefined
    ),
  ]);

  const sceneReadings = rawSceneReadings.filter((x): x is NonNullable<typeof x> => x !== null);
  if (sceneReadings.length === 0) {
    throw new Error('Failed to read Sentinel-2 raster bands from STAC COGs.');
  }

  // Build time-series per scene (NDVI + SWIR NDMI moisture index)
  const timeSeries: NdviTimePoint[] = [];
  for (const sr of sceneReadings) {
    let sum = 0;
    let cnt = 0;
    let ndmiSum = 0;
    let ndmiCnt = 0;
    for (let i = 0; i < totalPixels; i++) {
      if (!insideMask[i]) continue;
      const val = sr.ndvi[i];
      if (Number.isFinite(val)) {
        sum += val;
        cnt++;
      }
      const mVal = sr.ndmi[i];
      if (Number.isFinite(mVal)) {
        ndmiSum += mVal;
        ndmiCnt++;
      }
    }
    if (cnt > 0) {
      timeSeries.push({
        date: sr.feat.properties.datetime.slice(0, 10),
        sceneId: sr.feat.id,
        cloudCover: Number((sr.feat.properties['eo:cloud_cover'] ?? 0).toFixed(1)),
        meanNdvi: Number((sum / cnt).toFixed(4)),
        ...(ndmiCnt > 0 ? { meanNdmi: Number((ndmiSum / ndmiCnt).toFixed(4)) } : {}),
        validPixels: cnt,
      });
    }
  }

  // Median NDVI, MSAVI2 & NDMI composite across scenes
  const ndviRaster: (number | null)[] = new Array(totalPixels).fill(null);
  const msavi2Raster: (number | null)[] = new Array(totalPixels).fill(null);
  const ndmiRaster: (number | null)[] = new Array(totalPixels).fill(null);
  const validValues: number[] = [];
  const validMsavi2Values: number[] = [];
  const validNdmiValues: number[] = [];
  const counts = [0, 0, 0, 0, 0, 0]; // Bare, Sparse, Grassland, Shrub/Crop, Dense, Very Dense
  const aridHealthCounts = [0, 0, 0, 0]; // <0.05, 0.05-0.145, 0.145-0.246, >0.246

  let sum = 0;
  let msavi2SumAll = 0;
  let ndmiSumAll = 0;
  let min = Infinity;
  let max = -Infinity;

  for (let i = 0; i < totalPixels; i++) {
    if (!insideMask[i]) continue;
    const vals: number[] = [];
    const msVals: number[] = [];
    const mVals: number[] = [];
    for (const sr of sceneReadings) {
      const v = sr.ndvi[i];
      if (Number.isFinite(v)) vals.push(v);
      const msv = sr.msavi2[i];
      if (Number.isFinite(msv)) msVals.push(msv);
      const mv = sr.ndmi[i];
      if (Number.isFinite(mv)) mVals.push(mv);
    }
    if (vals.length === 0) continue;

    const med = medianOf(vals);
    const rounded = Number(med.toFixed(4));
    ndviRaster[i] = rounded;
    validValues.push(med);
    sum += med;
    if (med < min) min = med;
    if (med > max) max = med;

    if (msVals.length > 0) {
      const medMs = medianOf(msVals);
      msavi2Raster[i] = Number(medMs.toFixed(4));
      validMsavi2Values.push(medMs);
      msavi2SumAll += medMs;
    }

    if (mVals.length > 0) {
      const medM = medianOf(mVals);
      ndmiRaster[i] = Number(medM.toFixed(4));
      validNdmiValues.push(medM);
      ndmiSumAll += medM;
    }

    if (med < 0.05) aridHealthCounts[0]++;
    else if (med < 0.145) aridHealthCounts[1]++;
    else if (med <= 0.246) aridHealthCounts[2]++;
    else aridHealthCounts[3]++;

    if (med < 0.1) counts[0]++;
    else if (med < 0.3) counts[1]++;
    else if (med < 0.5) counts[2]++;
    else if (med < 0.7) counts[3]++;
    else if (med < 0.85) counts[4]++;
    else counts[5]++;
  }

  if (validValues.length === 0) {
    return {
      status: 'empty',
      message: 'All pixels inside the drawn boundary were masked by clouds or snow in this window.',
      meta: {
        startDate,
        endDate,
        maxCloud,
        effectiveMaxCloud: stacSearch.effectiveMaxCloud,
        cloudRelaxed: stacSearch.cloudRelaxed,
        baselineYear,
        ...(baseStartDate && baseEndDate
          ? { baselineWindowUsed: `${baseStartDate}..${baseEndDate}` }
          : {}),
        scaleM,
        areaHa: Number(areaHa.toFixed(2)),
        areaKm2: Number(areaKm2.toFixed(3)),
        perimeterKm: Number(perimeterKm.toFixed(2)),
        centroid: { lon: Number(centerLon.toFixed(5)), lat: Number(centerLat.toFixed(5)) },
        bbox,
        regionLabel,
        scenesUsed: scenes.map((s) => s.id),
      },
      stats: { mean: 0, min: 0, max: 0, std: 0, median: 0, validPixels: 0 },
      classes: [],
      timeSeries,
      raster: { width, height, bbox, ndvi: [] },
    };
  }

  const validCount = validValues.length;
  const mean = sum / validCount;
  let sqDiff = 0;
  for (let i = 0; i < validCount; i++) {
    const d = validValues[i] - mean;
    sqDiff += d * d;
  }
  const std = Math.sqrt(sqDiff / validCount);
  const median = medianOf([...validValues]);

  const hasMsavi2 = validMsavi2Values.length > 0;
  const meanMsavi2Val = hasMsavi2 ? msavi2SumAll / validMsavi2Values.length : 0;
  const medianMsavi2Val = hasMsavi2 ? medianOf([...validMsavi2Values]) : 0;

  // Scale hectare per pixel proportionally to true geodesic polygon area
  const haPerValidPixel = areaHa / Math.max(1, insideCount);
  const classDefs: Array<{
    id: NdviVegClassStat['id'];
    label: string;
    range: string;
    color: string;
  }> = [
    { id: 'bare', label: 'Bare / Water', range: '0 - 0.1', color: '#b91c1c' },
    { id: 'sparse', label: 'Sparse', range: '0.1 - 0.3', color: '#ea580c' },
    { id: 'grassland', label: 'Grassland', range: '0.3 - 0.5', color: '#eab308' },
    { id: 'shrub', label: 'Shrub / Crop', range: '0.5 - 0.7', color: '#84cc16' },
    { id: 'dense', label: 'Dense', range: '0.7 - 0.85', color: '#16a34a' },
    { id: 'very_dense', label: 'Very Dense', range: '0.85+', color: '#14532d' },
  ];

  const classes: NdviVegClassStat[] = classDefs.map((def, idx) => ({
    ...def,
    pixelCount: counts[idx],
    areaHa: Number((counts[idx] * haPerValidPixel).toFixed(2)),
    pct: Number(((counts[idx] / validCount) * 100).toFixed(1)),
  }));

  const aridClassDefs: Array<{
    id: AridVegHealthClassStat['id'];
    range: string;
    color: string;
  }> = [
    { id: 'severely_degraded', range: '< 0.05', color: '#991b1b' },
    { id: 'moderately_degraded', range: '0.05–0.145', color: '#dc2626' },
    { id: 'low_degraded_sparse', range: '0.145–0.246', color: '#ea580c' },
    { id: 'healthy_dense_arid', range: '> 0.246', color: '#16a34a' },
  ];
  const aridHealthClasses: AridVegHealthClassStat[] = aridClassDefs.map((def, idx) => ({
    ...def,
    pixelCount: aridHealthCounts[idx],
    areaHa: Number((aridHealthCounts[idx] * haPerValidPixel).toFixed(2)),
    pct: Number(((aridHealthCounts[idx] / validCount) * 100).toFixed(1)),
  }));

  const hasNdmi = validNdmiValues.length > 0;
  const meanNdmiVal = hasNdmi ? ndmiSumAll / validNdmiValues.length : 0;
  const medianNdmiVal = hasNdmi ? medianOf([...validNdmiValues]) : 0;
  const isAridRegime =
    mean >= 0.06 && mean < 0.45 && (!hasMsavi2 || meanMsavi2Val >= 0.03);

  // Calibrated SWIR stress share: in arid scrub, background soil causes negative NDMI by default,
  // so compare against the site's 5-year NDMI p25 (or -0.08 fallback) instead of a fixed 0.0 threshold.
  const aridNdmiStressCutoff = rawSeasonalBaseline?.ndmi
    ? Math.min(-0.02, rawSeasonalBaseline.ndmi.p25 - 0.015)
    : -0.08;
  let activeVegPixelCount = 0;
  let activeStressedVegCount = 0;
  if (hasNdmi) {
    for (let i = 0; i < totalPixels; i++) {
      const nv = ndviRaster[i];
      const mv = ndmiRaster[i];
      if (nv === null || mv === null) continue;
      if (isAridRegime) {
        const msv = msavi2Raster[i];
        const msOk = msv === null || msv >= 0.035;
        if (nv >= 0.06 && msOk) {
          activeVegPixelCount++;
          if (mv < aridNdmiStressCutoff) activeStressedVegCount++;
        }
      } else if (nv >= 0.45) {
        activeVegPixelCount++;
        if (mv < 0.0) activeStressedVegCount++;
      }
    }
  }
  const stressedVegPct =
    activeVegPixelCount > 0 ? (activeStressedVegCount / activeVegPixelCount) * 100 : 0;

  const ndviSlopePer30d = computeSlopePer30Days(
    timeSeries.map((pt) => ({ date: pt.date, val: pt.meanNdvi }))
  );
  const ndmiSlopePer30d = computeSlopePer30Days(
    timeSeries
      .filter((pt) => pt.meanNdmi !== undefined)
      .map((pt) => ({ date: pt.date, val: pt.meanNdmi! }))
  );

  // Optional baseline comparison (NDVI + NDMI separation, biome-aware structural floor)
  let changeObj: NdviAnalyzeResponse['change'] | undefined;
  let diffRaster: (number | null)[] | undefined;
  let structuralLossHa: number | undefined;
  let droughtStressHa: number | undefined;
  let recoveryHa: number | undefined;
  let meanNdmiDiff: number | undefined;

  if (baselineYear && baselineReadings.length > 0) {
    diffRaster = new Array(totalPixels).fill(null);
    let diffSum = 0;
    let diffCount = 0;
    let declineCount = 0;
    let gainCount = 0;
    let structuralCount = 0;
    let droughtCount = 0;
    let ndmiDiffSum = 0;
    let ndmiDiffCount = 0;

    for (let i = 0; i < totalPixels; i++) {
      const currVal = ndviRaster[i];
      if (currVal === null) continue;
      const bVals: number[] = [];
      const bNdmiVals: number[] = [];
      for (const br of baselineReadings) {
        const v = br.ndvi[i];
        if (Number.isFinite(v)) bVals.push(v);
        const mv = br.ndmi[i];
        if (Number.isFinite(mv)) bNdmiVals.push(mv);
      }
      if (bVals.length === 0) continue;
      const baseMed = medianOf(bVals);
      const diff = currVal - baseMed;
      diffRaster[i] = Number(diff.toFixed(4));
      diffSum += diff;
      diffCount++;
      if (diff <= -0.15) declineCount++;
      if (diff >= 0.15) gainCount++;

      const currNdmi = ndmiRaster[i];
      let dNdmi: number | null = null;
      if (currNdmi !== null && bNdmiVals.length > 0) {
        dNdmi = currNdmi - medianOf(bNdmiVals);
        ndmiDiffSum += dNdmi;
        ndmiDiffCount++;
      }

      // Separate structural canopy clearing vs moisture/drought stress with biome-aware floor
      const baseIsArid = baseMed < 0.45;
      const structuralFloor = baseIsArid ? 0.08 : 0.38;
      const severeMoistureCollapse =
        dNdmi !== null && dNdmi <= -0.15 && (!baseIsArid || currVal < 0.145);

      if (diff <= -0.20 && (currVal < structuralFloor || severeMoistureCollapse)) {
        structuralCount++;
      } else if (
        (diff <= -0.05 && diff > -0.20 && dNdmi !== null && dNdmi <= -0.05) ||
        (diff <= -0.20 && currVal >= structuralFloor && !severeMoistureCollapse)
      ) {
        droughtCount++;
      }
    }

    if (diffCount > 0) {
      const declineHa = declineCount * haPerValidPixel;
      changeObj = {
        baselineYear,
        meanDiff: Number((diffSum / diffCount).toFixed(4)),
        declineHa: Number(declineHa.toFixed(2)),
        gainHa: Number((gainCount * haPerValidPixel).toFixed(2)),
        declinePct: Number(((declineCount / diffCount) * 100).toFixed(1)),
      };
      structuralLossHa = Number((structuralCount * haPerValidPixel).toFixed(2));
      droughtStressHa = Number((droughtCount * haPerValidPixel).toFixed(2));
      recoveryHa = changeObj.gainHa;
      if (ndmiDiffCount > 0) {
        meanNdmiDiff = Number((ndmiDiffSum / ndmiDiffCount).toFixed(4));
      }
    }
  }

  const seasonalNormDiff = rawSeasonalBaseline
    ? Number((mean - rawSeasonalBaseline.ndvi.median).toFixed(4))
    : undefined;
  const ndmiNormDiff =
    hasNdmi && rawSeasonalBaseline?.ndmi
      ? Number((meanNdmiVal - rawSeasonalBaseline.ndmi.median).toFixed(4))
      : undefined;

  const springEphemeralWindow =
    rawSeasonalBaseline?.springEphemeralWindow ??
    isSpringEphemeralWindow(startMmDd, endMmDd);

  const seasonalBaseline: SeasonalBaselineStats | undefined = rawSeasonalBaseline
    ? {
        ...rawSeasonalBaseline,
        springEphemeralWindow,
        ...(seasonalNormDiff !== undefined ? { ndviAnomalyVsNorm: seasonalNormDiff } : {}),
        ...(ndmiNormDiff !== undefined ? { ndmiAnomalyVsNorm: ndmiNormDiff } : {}),
      }
    : undefined;

  const baselineWasDense = Boolean(seasonalBaseline && seasonalBaseline.ndvi.median >= 0.45);
  const consecutiveDeficitYears = seasonalBaseline?.consecutiveDeficitYears ?? 0;
  const springEphemeralRisk = Boolean(isAridRegime && springEphemeralWindow);

  let diagnosis: DroughtDiagnosis = 'healthy_canopy';
  if (structuralLossHa !== undefined && droughtStressHa !== undefined) {
    if (
      structuralLossHa > droughtStressHa &&
      (structuralLossHa >= areaHa * 0.03 || (changeObj?.declinePct ?? 0) >= 8)
    ) {
      diagnosis = 'canopy_loss_alert';
    } else if (droughtStressHa >= areaHa * 0.05 || stressedVegPct >= 35) {
      diagnosis = 'drought_warning';
    } else if (stressedVegPct >= 15 || (meanNdmiDiff !== undefined && meanNdmiDiff <= -0.04)) {
      diagnosis = 'moisture_stress';
    }
  } else if (hasNdmi) {
    if (
      seasonalBaseline &&
      seasonalNormDiff !== undefined &&
      mean < seasonalBaseline.ndvi.p25 - 0.04 &&
      seasonalNormDiff <= -0.1 &&
      meanNdmiVal < 0.0
    ) {
      if (!isAridRegime || baselineWasDense) {
        diagnosis = mean < 0.35 ? 'canopy_loss_alert' : 'drought_warning';
      } else {
        diagnosis =
          mean < 0.08 || (seasonalNormDiff <= -0.18 && (ndmiNormDiff ?? 0) <= -0.10)
            ? 'canopy_loss_alert'
            : 'drought_warning';
      }
    } else if (
      (mean >= 0.06 &&
        stressedVegPct >= 50 &&
        meanNdmiVal < (isAridRegime ? aridNdmiStressCutoff : -0.05)) ||
      (ndmiNormDiff !== undefined && ndmiNormDiff <= -0.08 && meanNdmiVal < 0.0)
    ) {
      diagnosis = 'drought_warning';
    } else if (
      (mean >= 0.06 &&
        (stressedVegPct >= 25 ||
          ndmiSlopePer30d <= -0.06 ||
          (!isAridRegime && meanNdmiVal < 0.03) ||
          (isAridRegime && meanNdmiVal < aridNdmiStressCutoff))) ||
      (seasonalNormDiff !== undefined &&
        seasonalNormDiff <= -0.05 &&
        meanNdmiVal < (isAridRegime ? 0.0 : 0.04))
    ) {
      diagnosis = 'moisture_stress';
    } else if (baselineWasDense && mean < 0.35 && meanNdmiVal < -0.08) {
      diagnosis = 'canopy_loss_alert';
    } else if (isAridRegime && meanNdmiVal < -0.12 && stressedVegPct >= 35) {
      diagnosis = 'drought_warning';
    }
  }

  const result: NdviAnalyzeResponse = {
    status: 'ok',
    meta: {
      startDate,
      endDate,
      maxCloud,
      effectiveMaxCloud: stacSearch.effectiveMaxCloud,
      cloudRelaxed: stacSearch.cloudRelaxed,
      baselineYear,
      ...(baseStartDate && baseEndDate
        ? { baselineWindowUsed: `${baseStartDate}..${baseEndDate}` }
        : {}),
      scaleM,
      areaHa: Number(areaHa.toFixed(2)),
      areaKm2: Number(areaKm2.toFixed(3)),
      perimeterKm: Number(perimeterKm.toFixed(2)),
      centroid: { lon: Number(centerLon.toFixed(5)), lat: Number(centerLat.toFixed(5)) },
      bbox,
      regionLabel,
      scenesUsed: scenes.map((s) => s.id),
    },
    stats: {
      mean: Number(mean.toFixed(3)),
      min: Number(min.toFixed(3)),
      max: Number(max.toFixed(3)),
      std: Number(std.toFixed(3)),
      median: Number(median.toFixed(3)),
      validPixels: validCount,
    },
    ...(hasMsavi2
      ? {
          msavi2Stats: {
            mean: Number(meanMsavi2Val.toFixed(3)),
            median: Number(medianMsavi2Val.toFixed(3)),
            validPixels: validMsavi2Values.length,
          },
        }
      : {}),
    ...(hasNdmi
      ? {
          ndmiStats: {
            mean: Number(meanNdmiVal.toFixed(3)),
            median: Number(medianNdmiVal.toFixed(3)),
            stressedVegPct: Number(stressedVegPct.toFixed(1)),
            validPixels: validNdmiValues.length,
          },
          droughtAnalysis: {
            diagnosis,
            ndviSlopePer30d: Number(ndviSlopePer30d.toFixed(4)),
            ndmiSlopePer30d: Number(ndmiSlopePer30d.toFixed(4)),
            moistureStressSharePct: Number(stressedVegPct.toFixed(1)),
            isAridRegime,
            ...(seasonalBaseline ? { consecutiveDeficitYears } : {}),
            ...(springEphemeralRisk ? { springEphemeralRisk } : {}),
            ...(structuralLossHa !== undefined ? { structuralLossHa } : {}),
            ...(droughtStressHa !== undefined ? { droughtStressHa } : {}),
            ...(recoveryHa !== undefined ? { recoveryHa } : {}),
            ...(meanNdmiDiff !== undefined ? { meanNdmiDiff } : {}),
            ...(seasonalNormDiff !== undefined ? { seasonalNormDiff } : {}),
            ...(ndmiNormDiff !== undefined ? { ndmiNormDiff } : {}),
          },
        }
      : {}),
    ...(seasonalBaseline ? { seasonalBaseline } : {}),
    classes,
    ...(isAridRegime ? { aridHealthClasses } : {}),
    timeSeries,
    ...(changeObj ? { change: changeObj } : {}),
    raster: {
      width,
      height,
      bbox,
      ndvi: ndviRaster,
      ...(hasMsavi2 ? { msavi2: msavi2Raster } : {}),
      ...(hasNdmi ? { ndmi: ndmiRaster } : {}),
      ...(diffRaster ? { diff: diffRaster } : {}),
    },
  };

  const now = Date.now();
  for (const [k, entry] of analyzeCache.entries()) {
    if (entry.expiresAt <= now) analyzeCache.delete(k);
  }
  if (analyzeCache.size >= 20) {
    const oldest = analyzeCache.keys().next().value;
    if (oldest) analyzeCache.delete(oldest);
  }
  analyzeCache.set(cacheKey, { value: result, expiresAt: now + ANALYZE_CACHE_TTL_MS });
  return result;
}

export async function generateNdviGeoTiff(
  input: NdviAnalyzeInput & { format: 'ndvi' | 's2' | 'diff' }
): Promise<{ buffer: Buffer; filename: string }> {
  if (input.format !== 'ndvi' && input.format !== 's2' && input.format !== 'diff') {
    throw new ValidationError('Invalid format parameter: must be ndvi, s2, or diff.');
  }
  const analysis = await runNdviAnalyze(input);
  if (analysis.status !== 'ok') {
    throw new ValidationError(analysis.message || 'No valid Sentinel-2 pixels to export.');
  }

  const { width, height, bbox, ndvi, diff } = analysis.raster;
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const pixelScaleX = (maxLon - minLon) / Math.max(1, width);
  const pixelScaleY = (maxLat - minLat) / Math.max(1, height);

  if (input.format === 'ndvi' || input.format === 'diff') {
    const sourceArr = input.format === 'diff' && diff ? diff : ndvi;
    const data = new Float32Array(width * height);
    for (let i = 0; i < data.length; i++) {
      data[i] = sourceArr[i] === null || sourceArr[i] === undefined ? Number.NaN : Number(sourceArr[i]);
    }
    const ab = await writeArrayBuffer(data, {
      width,
      height,
      BitsPerSample: [32],
      SampleFormat: [3],
      SamplesPerPixel: 1,
      ModelPixelScale: [pixelScaleX, pixelScaleY, 0],
      ModelTiepoint: [0, 0, 0, minLon, maxLat, 0],
      GeographicTypeGeoKey: 4326,
    });
    const rawName =
      input.format === 'diff'
        ? `ndvi_change_${analysis.meta.startDate}_${analysis.meta.endDate}.tif`
        : `ndvi_${analysis.meta.startDate}_${analysis.meta.endDate}.tif`;
    return {
      buffer: Buffer.from(ab),
      filename: rawName.replace(/[^a-zA-Z0-9._-]/g, '_'),
    };
  }

  // format === 's2': lowest-cloud SCL-masked 6-band Sentinel-2 GeoTIFF (B2, B3, B4, B8, B11, B12)
  const searchRes = await searchStacScenes(
    bbox,
    analysis.meta.startDate,
    analysis.meta.endDate,
    analysis.meta.maxCloud,
    8
  );
  if (searchRes.scenes.length === 0) {
    throw new Error('No Sentinel-2 scene available for 6-band export.');
  }
  const sortedByCloud = [...searchRes.scenes].sort(
    (a, b) => (a.properties['eo:cloud_cover'] ?? 100) - (b.properties['eo:cloud_cover'] ?? 100)
  );
  const feat = sortedByCloud[0];
  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  const utm = getUtmProj(feat, centerLon, centerLat);
  const utmBox = projectWgs84BboxToUtm(bbox, utm);

  const bandSpecs: Array<{
    key: keyof StacFeature['assets'];
    href?: string;
    required: boolean;
  }> = [
    { key: 'blue', href: feat.assets.blue?.href, required: false },
    { key: 'green', href: feat.assets.green?.href, required: false },
    { key: 'red', href: feat.assets.red?.href, required: true },
    { key: 'nir', href: feat.assets.nir?.href, required: true },
    { key: 'swir16', href: feat.assets.swir16?.href, required: false },
    { key: 'swir22', href: feat.assets.swir22?.href, required: false },
  ];

  const [bandArrays, sclRaw] = await Promise.all([
    Promise.all(
      bandSpecs.map(({ href, required }) => {
        if (!href) return Promise.resolve(null);
        const readPromise = readTiffWindowResilient(href, utmBox, width, height, 'bilinear');
        return required ? readPromise : readPromise.catch(() => null);
      })
    ),
    feat.assets.scl?.href
      ? readTiffWindowResilient(feat.assets.scl.href, utmBox, width, height, 'nearest').catch(
          () => null
        )
      : Promise.resolve(null),
  ]);

  const bandCals = bandSpecs.map(({ key }) => getStacBandCalibration(feat, key));
  const clearMask = buildSclClearMask(sclRaw, width, height);
  const numBands = 6;
  const interleaved = new Float32Array(width * height * numBands);
  for (let i = 0; i < width * height; i++) {
    const inside = ndvi[i] !== null && clearMask[i] === 1;
    for (let b = 0; b < numBands; b++) {
      const arr = bandArrays[b];
      if (!inside || !arr) {
        interleaved[i * numBands + b] = Number.NaN;
        continue;
      }
      const refl = rawDnToReflectance(Number(arr[i]), bandCals[b]);
      interleaved[i * numBands + b] = Number.isFinite(refl) ? refl : Number.NaN;
    }
  }

  const ab = await writeArrayBuffer(interleaved, {
    width,
    height,
    BitsPerSample: [32, 32, 32, 32, 32, 32],
    SampleFormat: [3, 3, 3, 3, 3, 3],
    SamplesPerPixel: 6,
    ModelPixelScale: [pixelScaleX, pixelScaleY, 0],
    ModelTiepoint: [0, 0, 0, minLon, maxLat, 0],
    GeographicTypeGeoKey: 4326,
  });

  const rawName = `sentinel2_6band_${analysis.meta.startDate}_${analysis.meta.endDate}.tif`;
  return {
    buffer: Buffer.from(ab),
    filename: rawName.replace(/[^a-zA-Z0-9._-]/g, '_'),
  };
}

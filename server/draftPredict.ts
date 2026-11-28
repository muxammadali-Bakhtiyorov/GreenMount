import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromUrl, type GeoTIFF } from 'geotiff';
import proj4 from 'proj4';
import { predictProbability, type GbdtModelArtifact } from './gbdt.js';

export interface DraftPredictInput {
  polygon?: [number, number][];
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
}

export interface ScoredPixel {
  lon: number;
  lat: number;
  ndvi2020: number;
  ndvi2025: number;
  qiyalik: number;
  predicted_label_lost: number;
  risk_score: number;
  risk_level: 'High' | 'Medium' | 'Low';
  out_of_range?: boolean;
}

export interface ChoroplethCellFeature {
  type: 'Feature';
  geometry: {
    type: 'Polygon';
    coordinates: [number, number][][];
  };
  properties: {
    risk_score: number;
    risk_level: 'High' | 'Medium' | 'Low';
    n_pixels: number;
    share_high: number;
    out_of_range_share: number;
    rank_pct: number;
    median_ndvi2020: number;
  };
}

export interface DraftPredictResponse {
  predictions: ScoredPixel[];
  cells: {
    type: 'FeatureCollection';
    features: ChoroplethCellFeature[];
  };
  summary: {
    status: 'ok' | 'empty';
    input_rows: number;
    valid_rows: number;
    masked_nonvegetated_or_water: number;
    scored_rows: number;
    cells: number;
    cells_dropped_too_few_pixels: number;
    share_high: number;
    out_of_range_share: number;
    cell_deg: number;
    model: string;
    warnings: string[];
    message?: string;
  };
  context: {
    source: 'live-arslanbob-ml';
    areaHa: number;
    totalSampled: number;
    maskedNonForestWater: number;
    tile2020: string;
    tile2025: string;
    modelTrainedOn: GbdtModelArtifact['trainedOn'];
    message?: string;
  };
}

interface StacFeature {
  id: string;
  properties: {
    datetime: string;
    'eo:cloud_cover': number;
    'proj:code'?: string;
    'proj:epsg'?: number;
  };
  assets: {
    green?: { href: string };
    red?: { href: string };
    nir?: { href: string };
    scl?: { href: string };
  };
}

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;
const BLOCK_AREA_HA = 15000;
const RISK_HIGH = 66.67;
const RISK_MEDIUM = 33.33;
const FAR_DEG = 0.25;

let cachedModel: GbdtModelArtifact | null = null;
const tiffCache = new Map<string, Promise<GeoTIFF>>();
const stacCache = new Map<string, StacFeature>();

function getModel(): GbdtModelArtifact {
  if (!cachedModel) {
    try {
      const require = createRequire(import.meta.url);
      cachedModel = require('./arslanbob_model.json') as GbdtModelArtifact;
      return cachedModel;
    } catch {
      const localDir = path.dirname(fileURLToPath(import.meta.url));
      const candidates = [
        path.resolve(localDir, 'arslanbob_model.json'),
        path.resolve(process.cwd(), 'server/arslanbob_model.json'),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          cachedModel = JSON.parse(fs.readFileSync(candidate, 'utf8')) as GbdtModelArtifact;
          return cachedModel;
        }
      }
      throw new Error('Could not locate server/arslanbob_model.json');
    }
  }
  return cachedModel;
}

function getTiff(url: string): Promise<GeoTIFF> {
  let p = tiffCache.get(url);
  if (!p) {
    if (tiffCache.size > 40) {
      const oldestKey = tiffCache.keys().next().value;
      if (oldestKey) tiffCache.delete(oldestKey);
    }
    p = fromUrl(url).catch((err) => {
      tiffCache.delete(url);
      throw err;
    });
    tiffCache.set(url, p);
  }
  return p;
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

function distanceToBoxes(
  lon: number,
  lat: number,
  boxes: Record<string, [number, number, number, number]> | undefined
): number {
  if (!boxes) return 0;
  let best = Infinity;
  for (const [x0, y0, x1, y1] of Object.values(boxes)) {
    const dx = Math.max(x0 - lon, 0, lon - x1);
    const dy = Math.max(y0 - lat, 0, lat - y1);
    best = Math.min(best, Math.hypot(dx, dy));
  }
  return Number.isFinite(best) ? best : 0;
}

function riskLevelForScore(score: number): 'High' | 'Medium' | 'Low' {
  if (score >= RISK_HIGH) return 'High';
  if (score >= RISK_MEDIUM) return 'Medium';
  return 'Low';
}

function buildCellsGeoJson(
  pixels: ScoredPixel[],
  cellDeg: number,
  minPoints: number
): { fc: { type: 'FeatureCollection'; features: ChoroplethCellFeature[] }; dropped: number } {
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

  for (const p of pixels) {
    const cx = Math.floor(p.lon / cellDeg);
    const cy = Math.floor(p.lat / cellDeg);
    const key = `${cx}:${cy}`;
    let b = buckets.get(key);
    if (!b) {
      b = { cx, cy, scores: [], highCount: 0, oodCount: 0, ndvi2020s: [] };
      buckets.set(key, b);
    }
    b.scores.push(p.risk_score);
    if (p.risk_level === 'High') b.highCount++;
    if (p.out_of_range) b.oodCount++;
    b.ndvi2020s.push(p.ndvi2020);
  }

  let dropped = 0;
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
    if (b.scores.length < minPoints) {
      dropped++;
      continue;
    }
    const n = b.scores.length;
    const meanScore = b.scores.reduce((a, c) => a + c, 0) / n;
    const sortedNdvi = b.ndvi2020s.slice().sort((a, c) => a - c);
    const medianNdvi2020 = sortedNdvi[Math.floor(sortedNdvi.length / 2)];
    kept.push({
      cx: b.cx,
      cy: b.cy,
      meanScore,
      n,
      shareHigh: b.highCount / n,
      oodShare: b.oodCount / n,
      medianNdvi2020,
    });
  }

  // Fallback to minPoints=1 if filtering dropped every single bucket
  if (kept.length === 0 && pixels.length > 0 && minPoints > 1) {
    return buildCellsGeoJson(pixels, cellDeg, 1);
  }

  const sortedScores = kept.map((k) => k.meanScore).sort((a, b) => a - b);
  const rankPctFor = (score: number): number => {
    if (sortedScores.length <= 1) return 1;
    let leCount = 0;
    for (const s of sortedScores) {
      if (s <= score) leCount++;
    }
    return Number((leCount / sortedScores.length).toFixed(3));
  };

  const features: ChoroplethCellFeature[] = kept.map((k) => {
    const x0 = Number((k.cx * cellDeg).toFixed(6));
    const y0 = Number((k.cy * cellDeg).toFixed(6));
    const x1 = Number(((k.cx + 1) * cellDeg).toFixed(6));
    const y1 = Number(((k.cy + 1) * cellDeg).toFixed(6));
    const score = Number(k.meanScore.toFixed(1));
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
        risk_level: riskLevelForScore(score),
        n_pixels: k.n,
        share_high: Number(k.shareHigh.toFixed(3)),
        out_of_range_share: Number(k.oodShare.toFixed(3)),
        rank_pct: rankPctFor(k.meanScore),
        median_ndvi2020: Number(k.medianNdvi2020.toFixed(3)),
      },
    };
  });

  return { fc: { type: 'FeatureCollection', features }, dropped };
}

async function findCleanSummerTile(
  bbox: [number, number, number, number],
  year: number
): Promise<StacFeature> {
  const centerLon = ((bbox[0] + bbox[2]) / 2).toFixed(2);
  const centerLat = ((bbox[1] + bbox[3]) / 2).toFixed(2);
  const cacheKey = `${year}:${centerLon}:${centerLat}`;
  const hit = stacCache.get(cacheKey);
  if (hit) return hit;

  for (const maxCloud of [15, 40, 80]) {
    const resp = await fetch('https://earth-search.aws.element84.com/v1/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        collections: ['sentinel-2-l2a'],
        bbox,
        datetime: `${year}-06-01T00:00:00Z/${year}-09-20T23:59:59Z`,
        query: { 'eo:cloud_cover': { lt: maxCloud } },
        limit: 8,
      }),
    });
    if (!resp.ok) {
      throw new Error(`EarthSearch STAC error (${resp.status})`);
    }
    const data = (await resp.json()) as { features?: StacFeature[] };
    const candidates = (data.features ?? []).filter(
      (f) => f.assets?.red?.href && f.assets?.nir?.href && f.assets?.green?.href
    );
    if (candidates.length > 0) {
      candidates.sort(
        (a, b) => (a.properties['eo:cloud_cover'] ?? 100) - (b.properties['eo:cloud_cover'] ?? 100)
      );
      const chosen = candidates[0];
      if (stacCache.size > 60) {
        const oldestKey = stacCache.keys().next().value;
        if (oldestKey) stacCache.delete(oldestKey);
      }
      stacCache.set(cacheKey, chosen);
      return chosen;
    }
  }

  throw new Error(`No cloud-clear Sentinel-2 L2A imagery found for ${year} over this region.`);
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

function buildCopernicusDemUrl(lat: number, lon: number): string {
  const latFloor = Math.floor(lat);
  const lonFloor = Math.floor(lon);
  const ns = latFloor >= 0 ? 'N' : 'S';
  const ew = lonFloor >= 0 ? 'E' : 'W';
  const latStr = String(Math.abs(latFloor)).padStart(2, '0');
  const lonStr = String(Math.abs(lonFloor)).padStart(3, '0');
  const name = `Copernicus_DSM_COG_10_${ns}${latStr}_00_${ew}${lonStr}_00_DEM`;
  return `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
}

async function readElevationGrid(
  bbox: [number, number, number, number],
  width: number,
  height: number
): Promise<Float32Array> {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const centerLat = (minLat + maxLat) / 2;
  const centerLon = (minLon + maxLon) / 2;
  const demUrl = buildCopernicusDemUrl(centerLat, centerLon);

  try {
    const demTiff = await getTiff(demUrl);
    const ras = await demTiff.readRasters({
      bbox: [minLon, minLat, maxLon, maxLat],
      width,
      height,
      resampleMethod: 'bilinear',
    });
    const band = ras[0] as ArrayLike<number>;
    const out = new Float32Array(width * height);
    for (let i = 0; i < out.length; i++) {
      const val = Number(band[i]);
      out[i] = Number.isFinite(val) ? val : 0;
    }
    return out;
  } catch {
    const lats: string[] = [];
    const lons: string[] = [];
    const stepR = Math.max(1, Math.floor(height / 8));
    const stepC = Math.max(1, Math.floor(width / 8));
    const sampleCoords: { r: number; c: number }[] = [];
    for (let r = 0; r < height; r += stepR) {
      const lat = maxLat - ((r + 0.5) / height) * (maxLat - minLat);
      for (let c = 0; c < width; c += stepC) {
        const lon = minLon + ((c + 0.5) / width) * (maxLon - minLon);
        lats.push(lat.toFixed(5));
        lons.push(lon.toFixed(5));
        sampleCoords.push({ r, c });
      }
    }
    const resp = await fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${lats.join(',')}&longitude=${lons.join(',')}`
    );
    const out = new Float32Array(width * height);
    if (!resp.ok) return out;
    const j = (await resp.json()) as { elevation?: number[] };
    const elevs = j.elevation ?? [];
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        let bestD = Infinity;
        let bestZ = 0;
        for (let k = 0; k < sampleCoords.length; k++) {
          const d = Math.abs(sampleCoords[k].r - r) + Math.abs(sampleCoords[k].c - c);
          if (d < bestD) {
            bestD = d;
            bestZ = elevs[k] ?? 0;
          }
        }
        out[r * width + c] = bestZ;
      }
    }
    return out;
  }
}

function isBadScl(sclValue: number | undefined): boolean {
  if (sclValue === undefined || !Number.isFinite(sclValue)) return false;
  return (
    sclValue === 0 ||
    sclValue === 1 ||
    sclValue === 3 ||
    sclValue === 6 ||
    sclValue === 8 ||
    sclValue === 9 ||
    sclValue === 10 ||
    sclValue === 11
  );
}

export async function runDraftPredict(input: DraftPredictInput): Promise<DraftPredictResponse> {
  const { bbox, polygon } = input;
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) {
    throw new Error('Invalid bbox parameter.');
  }
  const [minLon, minLat, maxLon, maxLat] = bbox;
  if (maxLon <= minLon || maxLat <= minLat) {
    throw new Error('Bounding box must have positive area.');
  }

  const ring: [number, number][] =
    Array.isArray(polygon) && polygon.length >= 3
      ? polygon
      : [
          [minLon, minLat],
          [minLon, maxLat],
          [maxLon, maxLat],
          [maxLon, minLat],
        ];
  const areaHa = computeGeodesicAreaHa(ring);
  if (areaHa > BLOCK_AREA_HA) {
    throw new Error(`Drawn area (${areaHa.toFixed(1)} ha) exceeds 15,000 ha limit.`);
  }

  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  const spanLonM = (maxLon - minLon) * 111320 * Math.cos(centerLat * DEG_TO_RAD);
  const spanLatM = (maxLat - minLat) * 110540;
  const aspect = Math.max(0.25, Math.min(4, spanLonM / Math.max(1, spanLatM)));

  const targetSamples = 900;
  const width = Math.max(16, Math.min(42, Math.round(Math.sqrt(targetSamples * aspect))));
  const height = Math.max(16, Math.min(42, Math.round(targetSamples / width)));

  const model = getModel();
  const ndviMin = model.masks?.ndvi2020_min ?? 0.3;
  const ndwiMax = model.masks?.ndwi_max ?? 0.0;
  const ranges = model.train_ranges_p01_p99;

  const [tile2020, tile2025] = await Promise.all([
    findCleanSummerTile(bbox, 2020),
    findCleanSummerTile(bbox, 2025),
  ]);

  const utm2020 = getUtmProj(tile2020, centerLon, centerLat);
  const utm2025 = getUtmProj(tile2025, centerLon, centerLat);

  const [minX20, minY20] = proj4('EPSG:4326', utm2020, [minLon, minLat]);
  const [maxX20, maxY20] = proj4('EPSG:4326', utm2020, [maxLon, maxLat]);
  const [minX25, minY25] = proj4('EPSG:4326', utm2025, [minLon, minLat]);
  const [maxX25, maxY25] = proj4('EPSG:4326', utm2025, [maxLon, maxLat]);

  const readBand = async (
    url: string | undefined,
    box: [number, number, number, number],
    bilinear = true
  ) => {
    if (!url) return null;
    const tiff = await getTiff(url);
    const ras = await tiff.readRasters({
      bbox: box,
      width,
      height,
      resampleMethod: bilinear ? 'bilinear' : 'nearest',
    });
    return ras[0] as ArrayLike<number>;
  };

  const [g20, r20, n20, scl20, r25, n25, scl25, elev] = await Promise.all([
    readBand(tile2020.assets.green?.href, [minX20, minY20, maxX20, maxY20], true),
    readBand(tile2020.assets.red?.href, [minX20, minY20, maxX20, maxY20], true),
    readBand(tile2020.assets.nir?.href, [minX20, minY20, maxX20, maxY20], true),
    readBand(tile2020.assets.scl?.href, [minX20, minY20, maxX20, maxY20], false),
    readBand(tile2025.assets.red?.href, [minX25, minY25, maxX25, maxY25], true),
    readBand(tile2025.assets.nir?.href, [minX25, minY25, maxX25, maxY25], true),
    readBand(tile2025.assets.scl?.href, [minX25, minY25, maxX25, maxY25], false),
    readElevationGrid(bbox, width, height),
  ]);

  if (!g20 || !r20 || !n20 || !r25 || !n25) {
    throw new Error('Sentinel-2 spectral bands unavailable for this bounding box.');
  }

  const dxM = spanLonM / width;
  const dyM = spanLatM / height;

  const predictions: ScoredPixel[] = [];
  let totalSampled = 0;
  let maskedNonForestWater = 0;
  let oodCount = 0;

  for (let row = 0; row < height; row++) {
    const lat = maxLat - ((row + 0.5) / height) * (maxLat - minLat);
    const rPrev = Math.max(0, row - 1);
    const rNext = Math.min(height - 1, row + 1);
    const spanY = Math.max(1, rNext - rPrev) * dyM;

    for (let col = 0; col < width; col++) {
      const lon = minLon + ((col + 0.5) / width) * (maxLon - minLon);
      if (!pointInRing(lon, lat, ring)) continue;

      totalSampled++;
      const idx = row * width + col;

      const s20 = scl20 ? Number(scl20[idx]) : undefined;
      const s25 = scl25 ? Number(scl25[idx]) : undefined;
      if (isBadScl(s20) || isBadScl(s25)) {
        maskedNonForestWater++;
        continue;
      }

      const green20 = Number(g20[idx]);
      const red20 = Number(r20[idx]);
      const nir20 = Number(n20[idx]);
      const red25 = Number(r25[idx]);
      const nir25 = Number(n25[idx]);

      if (
        green20 + nir20 <= 0 ||
        nir20 + red20 <= 0 ||
        nir25 + red25 <= 0 ||
        red20 <= 0 ||
        nir20 <= 0 ||
        red25 <= 0 ||
        nir25 <= 0
      ) {
        maskedNonForestWater++;
        continue;
      }

      const ndvi2020 = Math.max(-1, Math.min(1, (nir20 - red20) / (nir20 + red20)));
      const ndwi = Math.max(-1, Math.min(1, (green20 - nir20) / (green20 + nir20)));
      const ndvi2025 = Math.max(-1, Math.min(1, (nir25 - red25) / (nir25 + red25)));

      if (ndvi2020 < ndviMin || ndwi > ndwiMax) {
        maskedNonForestWater++;
        continue;
      }

      const cPrev = Math.max(0, col - 1);
      const cNext = Math.min(width - 1, col + 1);
      const spanX = Math.max(1, cNext - cPrev) * dxM;

      const dzdx = (elev[row * width + cNext] - elev[row * width + cPrev]) / spanX;
      const dzdy = (elev[rNext * width + col] - elev[rPrev * width + col]) / spanY;
      const qiyalik = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy)) * (180 / Math.PI);

      const prob = predictProbability(model, [ndvi2020, ndwi, qiyalik]);
      const riskScore = Math.round(prob * 10000) / 100;
      const predictedLabelLost = prob >= 0.5 ? 1 : 0;
      const riskLevel = riskLevelForScore(riskScore);

      let outOfRange = false;
      if (ranges) {
        outOfRange =
          ndvi2020 < ranges.ndvi2020[0] ||
          ndvi2020 > ranges.ndvi2020[1] ||
          ndwi < ranges.ndwi[0] ||
          ndwi > ranges.ndwi[1] ||
          qiyalik < ranges.qiyalik[0] ||
          qiyalik > ranges.qiyalik[1];
      }
      if (outOfRange) oodCount++;

      predictions.push({
        lon: Number(lon.toFixed(6)),
        lat: Number(lat.toFixed(6)),
        ndvi2020: Number(ndvi2020.toFixed(4)),
        ndvi2025: Number(ndvi2025.toFixed(4)),
        qiyalik: Number(qiyalik.toFixed(2)),
        predicted_label_lost: predictedLabelLost,
        risk_score: riskScore,
        risk_level: riskLevel,
        out_of_range: outOfRange,
      });
    }
  }

  // Adaptive cell size (~1/8th of bbox span, clamped between 0.001 deg ~110m and 0.005 deg ~550m)
  const spanDeg = Math.max(maxLon - minLon, maxLat - minLat);
  const cellDeg = Number(Math.max(0.001, Math.min(0.005, spanDeg / 8)).toFixed(4));
  const minPoints = areaHa < 250 ? 2 : 3;

  if (predictions.length === 0) {
    const emptyMsg =
      'No vegetated land pixels in this area (all water, bare ground or invalid). Nothing to score.';
    return {
      predictions: [],
      cells: { type: 'FeatureCollection', features: [] },
      summary: {
        status: 'empty',
        input_rows: totalSampled,
        valid_rows: totalSampled,
        masked_nonvegetated_or_water: maskedNonForestWater,
        scored_rows: 0,
        cells: 0,
        cells_dropped_too_few_pixels: 0,
        share_high: 0,
        out_of_range_share: 0,
        cell_deg: cellDeg,
        model: model.kind ?? 'v4 Arslanbob GBDT',
        warnings: [],
        message: emptyMsg,
      },
      context: {
        source: 'live-arslanbob-ml',
        areaHa: Number(areaHa.toFixed(2)),
        totalSampled,
        maskedNonForestWater,
        tile2020: tile2020.id,
        tile2025: tile2025.id,
        modelTrainedOn: model.trainedOn,
        message: emptyMsg,
      },
    };
  }

  const { fc, dropped } = buildCellsGeoJson(predictions, cellDeg, minPoints);
  const oodShare = oodCount / predictions.length;
  const highShare = predictions.filter((p) => p.risk_level === 'High').length / predictions.length;
  const meanLon = predictions.reduce((a, p) => a + p.lon, 0) / predictions.length;
  const meanLat = predictions.reduce((a, p) => a + p.lat, 0) / predictions.length;
  const distDeg = distanceToBoxes(meanLon, meanLat, model.train_area_boxes);

  const warnings: string[] = [];
  if (oodShare > 0.2) {
    warnings.push(
      `${Math.round(oodShare * 100)}% of pixels have inputs outside the range seen in training; scores are less reliable`
    );
  }
  if (distDeg > FAR_DEG) {
    warnings.push(
      `area is about ${Math.round(distDeg * 111)} km from every training area; treat as untested`
    );
  }
  warnings.push(
    'scores rank pixels well in new areas but absolute levels shift between areas; compare within an area'
  );

  return {
    predictions,
    cells: fc,
    summary: {
      status: 'ok',
      input_rows: totalSampled,
      valid_rows: totalSampled,
      masked_nonvegetated_or_water: maskedNonForestWater,
      scored_rows: predictions.length,
      cells: fc.features.length,
      cells_dropped_too_few_pixels: dropped,
      share_high: Number(highShare.toFixed(3)),
      out_of_range_share: Number(oodShare.toFixed(3)),
      cell_deg: cellDeg,
      model: model.kind ?? 'v4 Arslanbob GBDT',
      warnings,
    },
    context: {
      source: 'live-arslanbob-ml',
      areaHa: Number(areaHa.toFixed(2)),
      totalSampled,
      maskedNonForestWater,
      tile2020: tile2020.id,
      tile2025: tile2025.id,
      modelTrainedOn: model.trainedOn,
    },
  };
}

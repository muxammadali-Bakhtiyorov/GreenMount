import { fromUrl, type GeoTIFF } from 'geotiff';
import proj4 from 'proj4';
import { fetchGeeGridPixels, hasGeeCredentials } from './geeClient.js';
import {
  MODEL_INFO,
  scorePixels,
  type CellFeature,
  type RawPixelRow,
  type RiskSummary,
  type ScoredPixelRow,
} from './risk_model.js';

export interface DraftPredictInput {
  polygon?: [number, number][];
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
}

export type CompactPixelTuple = [
  number, // lon
  number, // lat
  number, // ndvi2020
  number, // qiyalik
  number, // predicted_label_lost
  number, // risk_score
  0 | 1 | 2, // risk_level: 0=Low, 1=Medium, 2=High
  0 | 1 // out_of_range
];

export interface DraftPredictResponse {
  status: 'ok' | 'empty';
  summary: RiskSummary;
  cells: {
    type: 'FeatureCollection';
    features: CellFeature[];
  };
  pixels?: ScoredPixelRow[];
  pixelsCompact?: CompactPixelTuple[];
  cached?: boolean;
  context: {
    source: 'google-earth-engine' | 'sentinel2-2020-median-cog';
    scaleM: number;
    areaKm2: number;
    areaHa: number;
    gridWidth: number;
    gridHeight: number;
    totalSampled: number;
    scenesUsed: string[];
    modelInfo: typeof MODEL_INFO;
  };
}

interface StacFeature {
  id: string;
  properties: {
    datetime: string;
    'eo:cloud_cover': number;
    'proj:code'?: string;
    'proj:epsg'?: number;
    'grid:code'?: string;
  };
  assets: {
    green?: { href: string };
    red?: { href: string };
    nir?: { href: string };
  };
}

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;
export const MAX_AREA_KM2 = 200;
export const MAX_AREA_HA = MAX_AREA_KM2 * 100; // 20,000 ha
export const MAX_PIXELS = 250_000;
const SCALE_M = 30;
const INLINE_PIXELS_LIMIT = 12_000;

const tiffCache = new Map<string, Promise<GeoTIFF>>();
const stacCache = new Map<string, StacFeature[]>();
const areaResultCache = new Map<string, DraftPredictResponse>();

function getTiff(url: string): Promise<GeoTIFF> {
  let p = tiffCache.get(url);
  if (!p) {
    if (tiffCache.size > 48) {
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

function buildAreaCacheKey(
  bbox: [number, number, number, number],
  ring: [number, number][]
): string {
  const bKey = bbox.map((v) => v.toFixed(5)).join(',');
  const rKey = ring.map(([lon, lat]) => `${lon.toFixed(5)},${lat.toFixed(5)}`).join(';');
  return `${hasGeeCredentials() ? 'gee' : 'cog'}|${bKey}|${rKey}`;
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

function medianOf(arr: number[]): number {
  const n = arr.length;
  if (n === 0) return NaN;
  if (n === 1) return arr[0];
  if (n === 2) return (arr[0] + arr[1]) / 2;
  arr.sort((a, b) => a - b);
  const mid = n >> 1;
  return n % 2 === 1 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

async function findSummer2020Scenes(
  bbox: [number, number, number, number]
): Promise<StacFeature[]> {
  const key = bbox.map((v) => v.toFixed(2)).join(':');
  const cached = stacCache.get(key);
  if (cached) return cached;

  // Match arslanbobtahlil_hybrid_app.js:
  // COPERNICUS/S2_SR_HARMONIZED, 2020-06-01 to 2020-09-30, CLOUDY_PIXEL_PERCENTAGE < 20
  for (const maxCloud of [20, 45]) {
    const resp = await fetch('https://earth-search.aws.element84.com/v1/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        collections: ['sentinel-2-l2a'],
        bbox,
        datetime: '2020-06-01T00:00:00Z/2020-09-30T23:59:59Z',
        query: { 'eo:cloud_cover': { lt: maxCloud } },
        limit: 16,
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
      // Pick up to 3 cleanest distinct-date scenes for fast, genuine summer 2020 median
      candidates.sort(
        (a, b) => (a.properties['eo:cloud_cover'] ?? 100) - (b.properties['eo:cloud_cover'] ?? 100)
      );
      const selected: StacFeature[] = [];
      const seenDates = new Set<string>();
      for (const c of candidates) {
        const day = c.properties.datetime.slice(0, 10);
        if (!seenDates.has(day)) {
          seenDates.add(day);
          selected.push(c);
          if (selected.length >= 3) break;
        }
      }
      if (selected.length === 0) selected.push(candidates[0]);

      if (stacCache.size > 40) {
        const oldest = stacCache.keys().next().value;
        if (oldest) stacCache.delete(oldest);
      }
      stacCache.set(key, selected);
      return selected;
    }
  }

  throw new Error('No cloud-clear Sentinel-2 L2A imagery found for Summer 2020 over this area.');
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

function buildCopernicusDemUrl(latFloor: number, lonFloor: number): string {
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
  const latMinFloor = Math.floor(minLat);
  const latMaxFloor = Math.floor(maxLat - 1e-9);
  const lonMinFloor = Math.floor(minLon);
  const lonMaxFloor = Math.floor(maxLon - 1e-9);

  // Fast path: bbox lies inside a single 1°x1° DEM tile
  if (latMinFloor === latMaxFloor && lonMinFloor === lonMaxFloor) {
    const demUrl = buildCopernicusDemUrl(latMinFloor, lonMinFloor);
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
  }

  // Multi-tile path: mosaic across 1° tile edges
  const out = new Float32Array(width * height);
  const tileCoords: Array<{ latF: number; lonF: number }> = [];
  for (let lf = latMinFloor; lf <= latMaxFloor; lf++) {
    for (let xf = lonMinFloor; xf <= lonMaxFloor; xf++) {
      tileCoords.push({ latF: lf, lonF: xf });
    }
  }

  await Promise.all(
    tileCoords.map(async ({ latF, lonF }) => {
      const subMinLon = Math.max(minLon, lonF);
      const subMaxLon = Math.min(maxLon, lonF + 1);
      const subMinLat = Math.max(minLat, latF);
      const subMaxLat = Math.min(maxLat, latF + 1);
      const cStart = Math.max(0, Math.floor(((subMinLon - minLon) / (maxLon - minLon)) * width));
      const cEnd = Math.min(width, Math.ceil(((subMaxLon - minLon) / (maxLon - minLon)) * width));
      const rStart = Math.max(0, Math.floor(((maxLat - subMaxLat) / (maxLat - minLat)) * height));
      const rEnd = Math.min(height, Math.ceil(((maxLat - subMinLat) / (maxLat - minLat)) * height));
      const subW = Math.max(1, cEnd - cStart);
      const subH = Math.max(1, rEnd - rStart);

      const demTiff = await getTiff(buildCopernicusDemUrl(latF, lonF));
      const ras = await demTiff.readRasters({
        bbox: [subMinLon, subMinLat, subMaxLon, subMaxLat],
        width: subW,
        height: subH,
        resampleMethod: 'bilinear',
      });
      const band = ras[0] as ArrayLike<number>;
      for (let sr = 0; sr < subH && rStart + sr < height; sr++) {
        for (let sc = 0; sc < subW && cStart + sc < width; sc++) {
          const val = Number(band[sr * subW + sc]);
          out[(rStart + sr) * width + (cStart + sc)] = Number.isFinite(val) ? val : 0;
        }
      }
    })
  );

  return out;
}

async function fetchStacCogGridPixels(
  ring: [number, number][],
  bbox: [number, number, number, number],
  width: number,
  height: number,
  spanLonM: number,
  spanLatM: number
): Promise<{ rows: RawPixelRow[]; scenesUsed: string[] }> {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;

  const scenes = await findSummer2020Scenes(bbox);
  const [elev, ...sceneBands] = await Promise.all([
    readElevationGrid(bbox, width, height),
    ...scenes.map(async (feat) => {
      const utm = getUtmProj(feat, centerLon, centerLat);
      const [minX, minY] = proj4('EPSG:4326', utm, [minLon, minLat]);
      const [maxX, maxY] = proj4('EPSG:4326', utm, [maxLon, maxLat]);
      const utmBox: [number, number, number, number] = [minX, minY, maxX, maxY];

      const [gRas, rRas, nRas] = await Promise.all([
        getTiff(feat.assets.green!.href).then((t) =>
          t.readRasters({ bbox: utmBox, width, height, resampleMethod: 'bilinear' })
        ),
        getTiff(feat.assets.red!.href).then((t) =>
          t.readRasters({ bbox: utmBox, width, height, resampleMethod: 'bilinear' })
        ),
        getTiff(feat.assets.nir!.href).then((t) =>
          t.readRasters({ bbox: utmBox, width, height, resampleMethod: 'bilinear' })
        ),
      ]);

      return {
        id: feat.id,
        g: gRas[0] as ArrayLike<number>,
        r: rRas[0] as ArrayLike<number>,
        n: nRas[0] as ArrayLike<number>,
      };
    }),
  ]);

  const dxM = spanLonM / width;
  const dyM = spanLatM / height;
  const rows: RawPixelRow[] = [];

  for (let row = 0; row < height; row++) {
    const lat = maxLat - ((row + 0.5) / height) * (maxLat - minLat);
    const rPrev = Math.max(0, row - 1);
    const rNext = Math.min(height - 1, row + 1);
    const spanY = Math.max(1, rNext - rPrev) * dyM;

    for (let col = 0; col < width; col++) {
      const lon = minLon + ((col + 0.5) / width) * (maxLon - minLon);
      if (!pointInRing(lon, lat, ring)) continue;

      const idx = row * width + col;
      const ndvis: number[] = [];
      const ndwis: number[] = [];

      for (const s of sceneBands) {
        const green = Number(s.g[idx]);
        const red = Number(s.r[idx]);
        const nir = Number(s.n[idx]);
        if (
          Number.isFinite(green) &&
          Number.isFinite(red) &&
          Number.isFinite(nir) &&
          green > 0 &&
          red > 0 &&
          nir > 0 &&
          nir + red > 0 &&
          green + nir > 0
        ) {
          ndvis.push(Math.max(-1, Math.min(1, (nir - red) / (nir + red))));
          ndwis.push(Math.max(-1, Math.min(1, (green - nir) / (green + nir))));
        }
      }

      if (ndvis.length === 0) continue;

      const cPrev = Math.max(0, col - 1);
      const cNext = Math.min(width - 1, col + 1);
      const spanX = Math.max(1, cNext - cPrev) * dxM;

      const dzdx = (elev[row * width + cNext] - elev[row * width + cPrev]) / spanX;
      const dzdy = (elev[rNext * width + col] - elev[rPrev * width + col]) / spanY;
      const qiyalik = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy)) * (180 / Math.PI);

      rows.push({
        lon: Number(lon.toFixed(6)),
        lat: Number(lat.toFixed(6)),
        ndvi2020: Number(medianOf(ndvis).toFixed(5)),
        ndwi: Number(medianOf(ndwis).toFixed(5)),
        qiyalik: Number(qiyalik.toFixed(3)),
      });
    }
  }

  return {
    rows,
    scenesUsed: sceneBands.map((s) => s.id),
  };
}

function encodePixelsCompact(pixels: ScoredPixelRow[]): CompactPixelTuple[] {
  return pixels.map((p) => [
    p.lon,
    p.lat,
    p.ndvi2020,
    p.qiyalik,
    p.predicted_label_lost,
    p.risk_score,
    p.risk_level === 'High' ? 2 : p.risk_level === 'Medium' ? 1 : 0,
    p.out_of_range ? 1 : 0,
  ]);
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
  const areaKm2 = areaHa / 100;
  if (areaKm2 > MAX_AREA_KM2) {
    throw new Error(
      `Drawn area (${areaKm2.toFixed(1)} km²) exceeds the ${MAX_AREA_KM2} km² limit. Draw a smaller box or polygon.`
    );
  }

  const cacheKey = buildAreaCacheKey(bbox, ring);
  const cachedHit = areaResultCache.get(cacheKey);
  if (cachedHit) {
    return { ...cachedHit, cached: true };
  }

  const centerLat = (minLat + maxLat) / 2;
  const spanLonM = (maxLon - minLon) * 111320 * Math.cos(centerLat * DEG_TO_RAD);
  const spanLatM = (maxLat - minLat) * 110540;
  const width = Math.max(1, Math.round(spanLonM / SCALE_M));
  const height = Math.max(1, Math.round(spanLatM / SCALE_M));

  let insideGridPixels = width * height;
  if (Array.isArray(polygon) && polygon.length >= 3 && insideGridPixels > MAX_PIXELS) {
    let count = 0;
    for (let r = 0; r < height; r++) {
      const lat = maxLat - ((r + 0.5) / height) * (maxLat - minLat);
      for (let c = 0; c < width; c++) {
        const lon = minLon + ((c + 0.5) / width) * (maxLon - minLon);
        if (pointInRing(lon, lat, ring)) {
          count++;
          if (count > MAX_PIXELS) break;
        }
      }
      if (count > MAX_PIXELS) break;
    }
    insideGridPixels = count;
  }

  if (insideGridPixels > MAX_PIXELS) {
    throw new Error(
      `Area exceeds the ${MAX_PIXELS.toLocaleString()} pixel limit at 30 m scale. Draw a smaller box or polygon.`
    );
  }

  let rows: RawPixelRow[];
  let source: DraftPredictResponse['context']['source'];
  let scenesUsed: string[];

  if (hasGeeCredentials()) {
    rows = await fetchGeeGridPixels(ring, bbox);
    source = 'google-earth-engine';
    scenesUsed = ['COPERNICUS/S2_SR_HARMONIZED (2020-06-01..2020-09-30)'];
  } else {
    const cog = await fetchStacCogGridPixels(ring, bbox, width, height, spanLonM, spanLatM);
    rows = cog.rows;
    source = 'sentinel2-2020-median-cog';
    scenesUsed = cog.scenesUsed;
  }

  if (rows.length > MAX_PIXELS) {
    throw new Error(
      `Area returned ${rows.length.toLocaleString()} pixels, exceeding the ${MAX_PIXELS.toLocaleString()} pixel limit.`
    );
  }

  const scored = scorePixels(rows);

  const summary: RiskSummary =
    scored.status === 'empty'
      ? {
          ...scored.summary,
          message: 'No vegetated land in this area (water or bare ground)',
        }
      : scored.summary;

  const response: DraftPredictResponse = {
    status: scored.status,
    summary,
    cells: scored.cells,
    ...(scored.pixels.length <= INLINE_PIXELS_LIMIT
      ? { pixels: scored.pixels }
      : { pixelsCompact: encodePixelsCompact(scored.pixels) }),
    context: {
      source,
      scaleM: SCALE_M,
      areaKm2: Number(areaKm2.toFixed(3)),
      areaHa: Number(areaHa.toFixed(1)),
      gridWidth: width,
      gridHeight: height,
      totalSampled: rows.length,
      scenesUsed,
      modelInfo: MODEL_INFO,
    },
  };

  if (areaResultCache.size >= 24) {
    const oldest = areaResultCache.keys().next().value;
    if (oldest) areaResultCache.delete(oldest);
  }
  areaResultCache.set(cacheKey, response);

  return response;
}

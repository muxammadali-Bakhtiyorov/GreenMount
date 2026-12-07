import { fromUrl, type GeoTIFF } from 'geotiff';
import {
  COG_BAND_SPECS,
  getCogBandUrls,
  getCogBaseUrl,
  getCogManifestUrl,
  getOptionalHansenLossyearUrl,
  isCogCovariatesConfigured,
  OPTIONAL_HANSEN_LOSSYEAR_SPEC,
  QIYALIK_SLOPE_THRESHOLD_DEG,
  UZ_COG_BBOX,
  type CogBandKey,
} from './cogConfig';

export interface CogCovariateGrid {
  width: number;
  height: number;
  bbox: [number, number, number, number];
  elevation: Float32Array;
  slope: Float32Array;
  aspect: Float32Array;
  treecover2000: Float32Array;
  protected_flag: Float32Array;
  landcover: Float32Array;
  dist_settlement_m: Float32Array;
  dist_cropland_m: Float32Array;
  hansen_lossyear?: Float32Array;
  qiyalikThresholdDeg: number;
}

const tiffPromiseCache = new Map<string, Promise<GeoTIFF>>();
const manifestOptionalBandCache = new Map<string, Promise<boolean>>();

function getCachedTiff(url: string): Promise<GeoTIFF> {
  let promise = tiffPromiseCache.get(url);
  if (!promise) {
    promise = fromUrl(url, { allowFullFile: false }).catch((err) => {
      tiffPromiseCache.delete(url);
      throw err;
    });
    tiffPromiseCache.set(url, promise);
  }
  return promise;
}

async function hasOptionalHansenBandInManifest(baseUrl: string): Promise<boolean> {
  let cached = manifestOptionalBandCache.get(baseUrl);
  if (!cached) {
    cached = (async () => {
      const manifestUrl = getCogManifestUrl(baseUrl);
      if (!manifestUrl) return false;
      try {
        const timeoutSignal =
          typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(10_000)
            : undefined;
        const res = await fetch(manifestUrl, {
          method: 'GET',
          ...(timeoutSignal ? { signal: timeoutSignal } : {}),
        });
        if (!res.ok) return false;
        const json = (await res.json()) as {
          bands?: Record<string, unknown>;
          layers?: Record<string, unknown> | string[];
        };
        if (json?.bands && typeof json.bands === 'object' && 'hansen_lossyear' in json.bands) {
          return true;
        }
        if (Array.isArray(json?.layers)) {
          return json.layers.includes('hansen_lossyear') || json.layers.includes(OPTIONAL_HANSEN_LOSSYEAR_SPEC.filename);
        }
        if (json?.layers && typeof json.layers === 'object' && 'hansen_lossyear' in json.layers) {
          return true;
        }
        return false;
      } catch {
        return false;
      }
    })();
    manifestOptionalBandCache.set(baseUrl, cached);
  }
  return cached;
}

export function intersectsUzCogCoverage(bbox: [number, number, number, number]): boolean {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const [uzMinLon, uzMinLat, uzMaxLon, uzMaxLat] = UZ_COG_BBOX;
  return maxLon > uzMinLon && minLon < uzMaxLon && maxLat > uzMinLat && minLat < uzMaxLat;
}

function normalizeBandArray(
  raw: ArrayLike<number>,
  nodata: number,
  expectedLength: number
): Float32Array {
  const out = new Float32Array(expectedLength);
  const len = Math.min(expectedLength, raw.length);
  for (let i = 0; i < len; i++) {
    const v = Number(raw[i]);
    out[i] = Number.isFinite(v) && v !== nodata ? v : Number.NaN;
  }
  for (let i = len; i < expectedLength; i++) {
    out[i] = Number.NaN;
  }
  return out;
}

async function readCogBandRaster(
  url: string,
  bbox: [number, number, number, number],
  width: number,
  height: number,
  nodata: number
): Promise<ArrayLike<number>> {
  const tiff = await getCachedTiff(url);
  const firstImage = await tiff.getImage(0);
  const [oX, oY] = firstImage.getOrigin();
  const [baseResX] = firstImage.getResolution();
  const reqResX = (bbox[2] - bbox[0]) / Math.max(1, width);
  const overviewLevel = Math.max(
    0,
    Math.min(4, Math.floor(Math.log2(Math.max(1, reqResX / Math.abs(baseResX || 0.0002695)))))
  );

  let usedImage = firstImage;
  if (overviewLevel > 0) {
    try {
      usedImage = await tiff.getImage(overviewLevel);
    } catch {
      usedImage = firstImage;
    }
  }

  const [imageResX, imageResY] = usedImage.getResolution(firstImage);
  const imgW = usedImage.getWidth();
  const imgH = usedImage.getHeight();

  const rawX0 = Math.round((bbox[0] - oX) / imageResX);
  const rawX1 = Math.round((bbox[2] - oX) / imageResX);
  const rawY0 = Math.round((bbox[1] - oY) / imageResY);
  const rawY1 = Math.round((bbox[3] - oY) / imageResY);

  const wX0 = Math.max(0, Math.min(imgW - 1, Math.min(rawX0, rawX1)));
  const wX1 = Math.max(wX0 + 1, Math.min(imgW, Math.max(rawX0, rawX1)));
  const wY0 = Math.max(0, Math.min(imgH - 1, Math.min(rawY0, rawY1)));
  const wY1 = Math.max(wY0 + 1, Math.min(imgH, Math.max(rawY0, rawY1)));

  const rasters = await usedImage.readRasters({
    window: [wX0, wY0, wX1, wY1],
    width,
    height,
    resampleMethod: 'nearest',
    interleave: false,
    fillValue: nodata,
  });

  return rasters[0] as ArrayLike<number>;
}

async function readCogBandWithRetry(
  url: string,
  bbox: [number, number, number, number],
  width: number,
  height: number,
  nodata: number
): Promise<ArrayLike<number>> {
  try {
    return await readCogBandRaster(url, bbox, width, height, nodata);
  } catch (err) {
    // Evict potentially poisoned GeoTIFF IFD cache & retry once cleanly
    tiffPromiseCache.delete(url);
    try {
      return await readCogBandRaster(url, bbox, width, height, nodata);
    } catch {
      throw err;
    }
  }
}

export type CogFallbackReason = 'outside_coverage' | 'error';

export type CogCovariateFetchResult =
  | { status: 'ok'; grid: CogCovariateGrid }
  | { status: 'outside_coverage' }
  | { status: 'error'; message: string };

export async function fetchCogCovariatesDetailed(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  signal?: AbortSignal
): Promise<CogCovariateFetchResult> {
  if (width <= 0 || height <= 0) {
    return { status: 'error', message: 'Invalid raster dimensions' };
  }
  if (!isCogCovariatesConfigured()) {
    return { status: 'error', message: 'R2 COG base URL is not configured' };
  }
  if (!intersectsUzCogCoverage(bbox)) {
    return { status: 'outside_coverage' };
  }
  const baseUrl = getCogBaseUrl();
  const urls = getCogBandUrls(baseUrl);
  if (!urls) {
    return { status: 'error', message: 'R2 COG band URLs unavailable' };
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const expectedLength = width * height;
  const bandKeys = Object.keys(COG_BAND_SPECS) as CogBandKey[];
  const hansenLossUrl = getOptionalHansenLossyearUrl(baseUrl);

  let entries: (readonly [CogBandKey, Float32Array])[];
  let hansenLossArr: Float32Array | undefined;
  try {
    const [coreEntries, hasHansen] = await Promise.all([
      Promise.all(
        bandKeys.map(async (key) => {
          const spec = COG_BAND_SPECS[key];
          const bandData = await readCogBandWithRetry(urls[key], bbox, width, height, spec.nodata);
          return [key, normalizeBandArray(bandData, spec.nodata, expectedLength)] as const;
        })
      ),
      hansenLossUrl ? hasOptionalHansenBandInManifest(baseUrl) : Promise.resolve(false),
    ]);
    entries = coreEntries;

    if (hasHansen && hansenLossUrl && !signal?.aborted) {
      try {
        const rawLoss = await readCogBandWithRetry(
          hansenLossUrl,
          bbox,
          width,
          height,
          OPTIONAL_HANSEN_LOSSYEAR_SPEC.nodata
        );
        hansenLossArr = normalizeBandArray(
          rawLoss,
          OPTIONAL_HANSEN_LOSSYEAR_SPEC.nodata,
          expectedLength
        );
      } catch {
        hansenLossArr = undefined;
      }
    }
  } catch (err: unknown) {
    const isAbort =
      signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' &&
        err instanceof DOMException &&
        err.name === 'AbortError');
    if (isAbort) {
      throw err;
    }
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Failed to read R2 COG covariates',
    };
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const byKey = Object.fromEntries(entries) as Record<CogBandKey, Float32Array>;

  // Confirm we have at least some valid terrain/landcover data inside the bbox
  let hasAnyValid = false;
  for (let i = 0; i < expectedLength; i++) {
    if (Number.isFinite(byKey.elevation[i]) || Number.isFinite(byKey.landcover[i])) {
      hasAnyValid = true;
      break;
    }
  }
  if (!hasAnyValid) {
    return { status: 'outside_coverage' };
  }

  return {
    status: 'ok',
    grid: {
      width,
      height,
      bbox,
      elevation: byKey.elevation,
      slope: byKey.slope,
      aspect: byKey.aspect,
      treecover2000: byKey.treecover2000,
      protected_flag: byKey.protected_flag,
      landcover: byKey.landcover,
      dist_settlement_m: byKey.dist_settlement_m,
      dist_cropland_m: byKey.dist_cropland_m,
      ...(hansenLossArr ? { hansen_lossyear: hansenLossArr } : {}),
      qiyalikThresholdDeg: QIYALIK_SLOPE_THRESHOLD_DEG,
    },
  };
}

export async function fetchCogCovariatesForRaster(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  signal?: AbortSignal
): Promise<CogCovariateGrid | null> {
  const result = await fetchCogCovariatesDetailed(bbox, width, height, signal);
  return result.status === 'ok' ? result.grid : null;
}

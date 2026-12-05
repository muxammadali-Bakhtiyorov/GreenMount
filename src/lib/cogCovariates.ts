import { fromUrl, type GeoTIFF } from 'geotiff';
import {
  COG_BAND_SPECS,
  getCogBandUrls,
  isCogCovariatesConfigured,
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
  qiyalikThresholdDeg: number;
}

const tiffPromiseCache = new Map<string, Promise<GeoTIFF>>();

function getCachedTiff(url: string): Promise<GeoTIFF> {
  let promise = tiffPromiseCache.get(url);
  if (!promise) {
    promise = fromUrl(url).catch((err) => {
      tiffPromiseCache.delete(url);
      throw err;
    });
    tiffPromiseCache.set(url, promise);
  }
  return promise;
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

export async function fetchCogCovariatesForRaster(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  signal?: AbortSignal
): Promise<CogCovariateGrid | null> {
  if (width <= 0 || height <= 0) return null;
  if (!isCogCovariatesConfigured() || !intersectsUzCogCoverage(bbox)) {
    return null;
  }
  const urls = getCogBandUrls();
  if (!urls) return null;

  const expectedLength = width * height;
  const bandKeys = Object.keys(COG_BAND_SPECS) as CogBandKey[];

  const entries = await Promise.all(
    bandKeys.map(async (key) => {
      const spec = COG_BAND_SPECS[key];
      const tiff = await getCachedTiff(urls[key]);
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const rasters = await tiff.readRasters({
        bbox,
        width,
        height,
        resampleMethod: 'nearest',
        interleave: false,
        fillValue: spec.nodata,
        signal,
      });
      const bandData = rasters[0] as ArrayLike<number>;
      return [key, normalizeBandArray(bandData, spec.nodata, expectedLength)] as const;
    })
  );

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
    return null;
  }

  return {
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
    qiyalikThresholdDeg: QIYALIK_SLOPE_THRESHOLD_DEG,
  };
}

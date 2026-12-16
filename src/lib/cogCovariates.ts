import {
  BaseClient,
  BaseResponse,
  fromCustomClient,
  type GeoTIFF,
} from 'geotiff';
import {
  COG_BAND_SPECS,
  getCogBandUrls,
  getCogBaseUrl,
  getCogManifestUrl,
  getOptionalHansenLossyearUrl,
  getOptionalV3BandUrls,
  isCogCovariatesConfigured,
  OPTIONAL_HANSEN_LOSSYEAR_SPEC,
  OPTIONAL_V3_BAND_SPECS,
  QIYALIK_SLOPE_THRESHOLD_DEG,
  UZ_COG_BBOX,
  type CogBandKey,
  type OptionalV3BandKey,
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
  dist_water_m?: Float32Array;
  dist_roads_m?: Float32Array;
  s1_vh_vv_db?: Float32Array;
  spring_vpd_kpa?: Float32Array;
  spring_precip_mm?: Float32Array;
  qiyalikThresholdDeg: number;
}

interface ManifestBandEntry {
  filename?: string;
  scale?: number;
  nodata?: number;
}

interface CovariatesManifest {
  bands?: Record<string, ManifestBandEntry>;
  layers?: Record<string, unknown> | string[];
}

class NoCacheFetchResponse extends BaseResponse {
  private readonly response: Response;

  constructor(response: Response) {
    super();
    this.response = response;
  }

  get status(): number {
    return this.response.status;
  }

  getHeader(name: string): string | undefined {
    return this.response.headers.get(name) ?? undefined;
  }

  async getData(): Promise<ArrayBuffer> {
    return this.response.arrayBuffer();
  }
}

class NoCacheRangeFetchClient extends BaseClient {
  async request(options: RequestInit = {}): Promise<BaseResponse> {
    // Bypass Chromium's sparse 206 HTTP disk cache (`ERR_CACHE_OPERATION_NOT_SUPPORTED`
    // on immutable COG Range requests) while relying on GeoTIFF's in-memory BlockedSource.
    const response = await fetch(this.url, {
      headers: options.headers,
      signal: options.signal,
      cache: 'no-store',
    });
    return new NoCacheFetchResponse(response);
  }
}

const tiffPromiseCache = new Map<string, Promise<GeoTIFF>>();
const manifestCache = new Map<string, Promise<CovariatesManifest | null>>();

function getCachedTiff(url: string): Promise<GeoTIFF> {
  let promise = tiffPromiseCache.get(url);
  if (!promise) {
    const client = new NoCacheRangeFetchClient(url);
    const options = {
      allowFullFile: false,
      blockSize: 65536,
      cacheSize: 128,
    } as Parameters<typeof fromCustomClient>[1];
    promise = fromCustomClient(client, options).catch((err) => {
      tiffPromiseCache.delete(url);
      throw err;
    });
    tiffPromiseCache.set(url, promise);
  }
  return promise;
}

async function fetchCovariatesManifest(baseUrl: string): Promise<CovariatesManifest | null> {
  let cached = manifestCache.get(baseUrl);
  if (!cached) {
    cached = (async () => {
      const manifestUrl = getCogManifestUrl(baseUrl);
      if (!manifestUrl) return null;
      try {
        const timeoutSignal =
          typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(10_000)
            : undefined;
        const res = await fetch(manifestUrl, {
          method: 'GET',
          cache: 'no-cache',
          ...(timeoutSignal ? { signal: timeoutSignal } : {}),
        });
        if (!res.ok) return null;
        return (await res.json()) as CovariatesManifest;
      } catch {
        return null;
      }
    })();
    manifestCache.set(baseUrl, cached);
  }
  return cached;
}

function manifestHasBand(
  manifest: CovariatesManifest | null,
  bandKey: string,
  filename: string
): boolean {
  if (!manifest) return false;
  if (manifest.bands && typeof manifest.bands === 'object' && bandKey in manifest.bands) {
    return true;
  }
  if (Array.isArray(manifest.layers)) {
    return manifest.layers.includes(bandKey) || manifest.layers.includes(filename);
  }
  if (manifest.layers && typeof manifest.layers === 'object' && bandKey in manifest.layers) {
    return true;
  }
  return false;
}

export function intersectsUzCogCoverage(bbox: [number, number, number, number]): boolean {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const [uzMinLon, uzMinLat, uzMaxLon, uzMaxLat] = UZ_COG_BBOX;
  return maxLon > uzMinLon && minLon < uzMaxLon && maxLat > uzMinLat && minLat < uzMaxLat;
}

function normalizeBandArray(
  raw: ArrayLike<number>,
  nodata: number,
  expectedLength: number,
  scale = 1,
  minValid?: number,
  maxValid?: number
): Float32Array {
  const out = new Float32Array(expectedLength);
  const len = Math.min(expectedLength, raw.length);
  const hasScale = Number.isFinite(scale) && scale !== 1;
  for (let i = 0; i < len; i++) {
    const v = Number(raw[i]);
    if (Number.isFinite(v) && v !== nodata) {
      const scaled = hasScale ? v * scale : v;
      if (
        (minValid !== undefined && scaled < minValid) ||
        (maxValid !== undefined && scaled > maxValid)
      ) {
        out[i] = Number.NaN;
      } else {
        out[i] = scaled;
      }
    } else {
      out[i] = Number.NaN;
    }
  }
  for (let i = len; i < expectedLength; i++) {
    out[i] = Number.NaN;
  }
  return out;
}

/**
 * Bilinear resampling that strictly masks out NoData / non-finite neighbor pixels
 * so sentinel values (e.g. 65535 or -32768) never bleed into valid coastal/border cells.
 */
function resampleMaskedBilinear(
  raw: ArrayLike<number>,
  inW: number,
  inH: number,
  outW: number,
  outH: number,
  nodata: number
): Float32Array {
  const out = new Float32Array(outW * outH);
  if (inW <= 0 || inH <= 0) {
    out.fill(Number.NaN);
    return out;
  }
  const relX = inW / outW;
  const relY = inH / outH;
  for (let y = 0; y < outH; y++) {
    const rawY = relY * y;
    const yl = Math.min(inH - 1, Math.floor(rawY));
    const yh = Math.min(inH - 1, Math.ceil(rawY));
    const ty = rawY - yl;
    for (let x = 0; x < outW; x++) {
      const rawX = relX * x;
      const xl = Math.min(inW - 1, Math.floor(rawX));
      const xh = Math.min(inW - 1, Math.ceil(rawX));
      const tx = rawX - xl;

      const c00 = Number(raw[yl * inW + xl]);
      const c10 = Number(raw[yl * inW + xh]);
      const c01 = Number(raw[yh * inW + xl]);
      const c11 = Number(raw[yh * inW + xh]);

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      let wSum = 0;
      let vSum = 0;
      if (Number.isFinite(c00) && c00 !== nodata) {
        wSum += w00;
        vSum += w00 * c00;
      }
      if (Number.isFinite(c10) && c10 !== nodata) {
        wSum += w10;
        vSum += w10 * c10;
      }
      if (Number.isFinite(c01) && c01 !== nodata) {
        wSum += w01;
        vSum += w01 * c01;
      }
      if (Number.isFinite(c11) && c11 !== nodata) {
        wSum += w11;
        vSum += w11 * c11;
      }
      out[y * outW + x] = wSum > 1e-6 ? vSum / wSum : Number.NaN;
    }
  }
  return out;
}

async function readCogBandRaster(
  url: string,
  bbox: [number, number, number, number],
  width: number,
  height: number,
  nodata: number,
  resampleMethod: 'nearest' | 'bilinear' = 'nearest'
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

  const rawX0 = Math.floor((bbox[0] - oX) / imageResX);
  const rawX1 = Math.ceil((bbox[2] - oX) / imageResX);
  const rawY0 = Math.floor((bbox[1] - oY) / imageResY);
  const rawY1 = Math.ceil((bbox[3] - oY) / imageResY);

  const wX0 = Math.max(0, Math.min(imgW - 1, Math.min(rawX0, rawX1)));
  const wX1 = Math.max(wX0 + 1, Math.min(imgW, Math.max(rawX0, rawX1)));
  const wY0 = Math.max(0, Math.min(imgH - 1, Math.min(rawY0, rawY1)));
  const wY1 = Math.max(wY0 + 1, Math.min(imgH, Math.max(rawY0, rawY1)));

  const winW = wX1 - wX0;
  const winH = wY1 - wY0;

  if (resampleMethod === 'bilinear' && winW * winH <= 2_000_000) {
    const nativeRasters = await usedImage.readRasters({
      window: [wX0, wY0, wX1, wY1],
      interleave: false,
      fillValue: nodata,
    });
    const nativeArr = nativeRasters[0] as ArrayLike<number>;
    if (winW === width && winH === height) {
      return nativeArr;
    }
    return resampleMaskedBilinear(nativeArr, winW, winH, width, height, nodata);
  }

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
  nodata: number,
  resampleMethod: 'nearest' | 'bilinear' = 'nearest'
): Promise<ArrayLike<number>> {
  try {
    return await readCogBandRaster(url, bbox, width, height, nodata, resampleMethod);
  } catch (err) {
    // Evict potentially poisoned GeoTIFF IFD cache & retry once cleanly
    tiffPromiseCache.delete(url);
    await new Promise((resolve) => setTimeout(resolve, 150));
    try {
      return await readCogBandRaster(url, bbox, width, height, nodata, resampleMethod);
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
  const optionalV3Urls = getOptionalV3BandUrls(baseUrl);
  if (!urls) {
    return { status: 'error', message: 'R2 COG band URLs unavailable' };
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const expectedLength = width * height;
  const bandKeys = Object.keys(COG_BAND_SPECS) as CogBandKey[];
  const v3Keys = Object.keys(OPTIONAL_V3_BAND_SPECS) as OptionalV3BandKey[];
  const hansenLossUrl = getOptionalHansenLossyearUrl(baseUrl);

  let entries: (readonly [CogBandKey, Float32Array])[];
  let hansenLossArr: Float32Array | undefined;
  const optionalV3Arrays: Partial<Record<OptionalV3BandKey, Float32Array>> = {};

  try {
    const [coreEntries, manifest] = await Promise.all([
      Promise.all(
        bandKeys.map(async (key) => {
          const spec = COG_BAND_SPECS[key];
          const bandData = await readCogBandWithRetry(
            urls[key],
            bbox,
            width,
            height,
            spec.nodata,
            spec.resampleMethod ?? 'nearest'
          );
          return [
            key,
            normalizeBandArray(
              bandData,
              spec.nodata,
              expectedLength,
              spec.scale ?? 1,
              spec.minValid,
              spec.maxValid
            ),
          ] as const;
        })
      ),
      fetchCovariatesManifest(baseUrl),
    ]);
    entries = coreEntries;

    const optionalFetches: Promise<void>[] = [];
    if (
      hansenLossUrl &&
      manifestHasBand(manifest, 'hansen_lossyear', OPTIONAL_HANSEN_LOSSYEAR_SPEC.filename) &&
      !signal?.aborted
    ) {
      optionalFetches.push(
        readCogBandWithRetry(
          hansenLossUrl,
          bbox,
          width,
          height,
          OPTIONAL_HANSEN_LOSSYEAR_SPEC.nodata,
          'nearest'
        )
          .then((rawLoss) => {
            hansenLossArr = normalizeBandArray(
              rawLoss,
              OPTIONAL_HANSEN_LOSSYEAR_SPEC.nodata,
              expectedLength,
              1,
              OPTIONAL_HANSEN_LOSSYEAR_SPEC.minValid,
              OPTIONAL_HANSEN_LOSSYEAR_SPEC.maxValid
            );
          })
          .catch(() => {
            hansenLossArr = undefined;
          })
      );
    }

    if (optionalV3Urls && !signal?.aborted) {
      for (const v3Key of v3Keys) {
        const spec = OPTIONAL_V3_BAND_SPECS[v3Key];
        if (!manifestHasBand(manifest, v3Key, spec.filename)) continue;
        const manifestEntry = manifest?.bands?.[v3Key];
        const nodata =
          typeof manifestEntry?.nodata === 'number' ? manifestEntry.nodata : spec.nodata;
        const scale =
          typeof manifestEntry?.scale === 'number' ? manifestEntry.scale : spec.scale ?? 1;
        optionalFetches.push(
          readCogBandWithRetry(
            optionalV3Urls[v3Key],
            bbox,
            width,
            height,
            nodata,
            spec.resampleMethod ?? 'nearest'
          )
            .then((rawBand) => {
              optionalV3Arrays[v3Key] = normalizeBandArray(
                rawBand,
                nodata,
                expectedLength,
                scale,
                spec.minValid,
                spec.maxValid
              );
            })
            .catch(() => {
              optionalV3Arrays[v3Key] = undefined;
            })
        );
      }
    }

    if (optionalFetches.length > 0) {
      await Promise.all(optionalFetches);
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
      ...(optionalV3Arrays.dist_water_m ? { dist_water_m: optionalV3Arrays.dist_water_m } : {}),
      ...(optionalV3Arrays.dist_roads_m ? { dist_roads_m: optionalV3Arrays.dist_roads_m } : {}),
      ...(optionalV3Arrays.s1_vh_vv_db ? { s1_vh_vv_db: optionalV3Arrays.s1_vh_vv_db } : {}),
      ...(optionalV3Arrays.spring_vpd_kpa
        ? { spring_vpd_kpa: optionalV3Arrays.spring_vpd_kpa }
        : {}),
      ...(optionalV3Arrays.spring_precip_mm
        ? { spring_precip_mm: optionalV3Arrays.spring_precip_mm }
        : {}),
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

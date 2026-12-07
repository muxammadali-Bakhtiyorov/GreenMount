export const UZ_COVARIATES_VERSION = 'uz-covariates-30m-v1';
export const DEFAULT_UZ_COG_BASE_URL =
  'https://pub-6ff67ba87a584b38a0122e92617ea1cc.r2.dev/greenmount-uz-v1';
export const UZ_COG_BBOX: readonly [number, number, number, number] = [
  55.499984, 36.799755, 73.600049, 46.000031,
];
export const QIYALIK_SLOPE_THRESHOLD_DEG = 15;
export const MAX_DISTANCE_COVARIATE_M = 50000;

export type CogBandKey =
  | 'elevation'
  | 'slope'
  | 'aspect'
  | 'treecover2000'
  | 'protected_flag'
  | 'landcover'
  | 'dist_settlement_m'
  | 'dist_cropland_m';

export interface CogBandSpec {
  key: CogBandKey;
  filename: string;
  dtype: 'int16' | 'uint8' | 'uint16';
  nodata: number;
  units: string;
}

export const COG_BAND_SPECS: Record<CogBandKey, CogBandSpec> = {
  elevation: {
    key: 'elevation',
    filename: 'uz_elevation_m.tif',
    dtype: 'int16',
    nodata: -32768,
    units: 'meters',
  },
  slope: {
    key: 'slope',
    filename: 'uz_slope_deg.tif',
    dtype: 'uint8',
    nodata: 255,
    units: 'degrees',
  },
  aspect: {
    key: 'aspect',
    filename: 'uz_aspect_deg.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'degrees',
  },
  treecover2000: {
    key: 'treecover2000',
    filename: 'uz_treecover2000_pct.tif',
    dtype: 'uint8',
    nodata: 255,
    units: 'percent',
  },
  protected_flag: {
    key: 'protected_flag',
    filename: 'uz_protected_flag.tif',
    dtype: 'uint8',
    nodata: 255,
    units: 'binary',
  },
  landcover: {
    key: 'landcover',
    filename: 'uz_landcover_esa.tif',
    dtype: 'uint8',
    nodata: 255,
    units: 'esa_worldcover_code',
  },
  dist_settlement_m: {
    key: 'dist_settlement_m',
    filename: 'uz_dist_settlement_m.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'meters',
  },
  dist_cropland_m: {
    key: 'dist_cropland_m',
    filename: 'uz_dist_cropland_m.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'meters',
  },
};

export const OPTIONAL_HANSEN_LOSSYEAR_SPEC = {
  key: 'hansen_lossyear',
  filename: 'uz_hansen_lossyear.tif',
  dtype: 'uint8',
  nodata: 255,
  units: 'year_offset_2000',
} as const;

function sanitizeCogBaseUrl(candidate: string): string {
  const trimmed = candidate.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.username || u.password) return '';
    if (u.protocol === 'https:') {
      return u.toString().replace(/\/+$/, '');
    }
    if (
      u.protocol === 'http:' &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    ) {
      return u.toString().replace(/\/+$/, '');
    }
    return '';
  } catch {
    return '';
  }
}

export function getCogBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const raw = env?.VITE_COG_BASE_URL;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const validated = sanitizeCogBaseUrl(raw);
    if (validated) return validated;
  }
  return DEFAULT_UZ_COG_BASE_URL;
}

export function isCogCovariatesConfigured(): boolean {
  return sanitizeCogBaseUrl(getCogBaseUrl()).length > 0;
}

export function getCogManifestUrl(baseUrl = getCogBaseUrl()): string | null {
  const clean = sanitizeCogBaseUrl(baseUrl);
  if (!clean) return null;
  return `${clean}/uz_covariates_manifest.json`;
}

export function getOptionalHansenLossyearUrl(baseUrl = getCogBaseUrl()): string | null {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) return null;
  return `${clean}/${OPTIONAL_HANSEN_LOSSYEAR_SPEC.filename}`;
}

export function getCogBandUrls(baseUrl = getCogBaseUrl()): Record<CogBandKey, string> | null {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) return null;
  return {
    elevation: `${clean}/${COG_BAND_SPECS.elevation.filename}`,
    slope: `${clean}/${COG_BAND_SPECS.slope.filename}`,
    aspect: `${clean}/${COG_BAND_SPECS.aspect.filename}`,
    treecover2000: `${clean}/${COG_BAND_SPECS.treecover2000.filename}`,
    protected_flag: `${clean}/${COG_BAND_SPECS.protected_flag.filename}`,
    landcover: `${clean}/${COG_BAND_SPECS.landcover.filename}`,
    dist_settlement_m: `${clean}/${COG_BAND_SPECS.dist_settlement_m.filename}`,
    dist_cropland_m: `${clean}/${COG_BAND_SPECS.dist_cropland_m.filename}`,
  };
}

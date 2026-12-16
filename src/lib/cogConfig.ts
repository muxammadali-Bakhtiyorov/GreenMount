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

export type OptionalV3BandKey =
  | 'dist_water_m'
  | 'dist_roads_m'
  | 's1_vh_vv_db'
  | 'spring_vpd_kpa'
  | 'spring_precip_mm';

export interface CogBandSpec {
  key: CogBandKey | OptionalV3BandKey | 'hansen_lossyear';
  filename: string;
  dtype: 'int16' | 'uint8' | 'uint16';
  nodata: number;
  units: string;
  scale?: number;
  resampleMethod?: 'nearest' | 'bilinear';
  minValid?: number;
  maxValid?: number;
}

export const COG_BAND_SPECS: Record<CogBandKey, CogBandSpec> = {
  elevation: {
    key: 'elevation',
    filename: 'uz_elevation_m.tif',
    dtype: 'int16',
    nodata: -32768,
    units: 'meters',
    minValid: -500,
    maxValid: 8000,
  },
  slope: {
    key: 'slope',
    filename: 'uz_slope_deg.tif',
    dtype: 'uint8',
    nodata: 255,
    units: 'degrees',
    minValid: 0,
    maxValid: 90,
  },
  aspect: {
    key: 'aspect',
    filename: 'uz_aspect_deg.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'degrees',
    minValid: 0,
    maxValid: 360,
  },
  treecover2000: {
    key: 'treecover2000',
    filename: 'uz_treecover2000_pct.tif',
    dtype: 'uint8',
    nodata: 255,
    units: 'percent',
    minValid: 0,
    maxValid: 100,
  },
  protected_flag: {
    key: 'protected_flag',
    filename: 'uz_protected_flag.tif',
    dtype: 'uint8',
    nodata: 255,
    units: 'binary',
    minValid: 0,
    maxValid: 1,
  },
  landcover: {
    key: 'landcover',
    filename: 'uz_landcover_esa.tif',
    dtype: 'uint8',
    nodata: 255,
    units: 'esa_worldcover_code',
    minValid: 10,
    maxValid: 100,
  },
  dist_settlement_m: {
    key: 'dist_settlement_m',
    filename: 'uz_dist_settlement_m.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'meters',
    minValid: 0,
    maxValid: MAX_DISTANCE_COVARIATE_M,
  },
  dist_cropland_m: {
    key: 'dist_cropland_m',
    filename: 'uz_dist_cropland_m.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'meters',
    minValid: 0,
    maxValid: MAX_DISTANCE_COVARIATE_M,
  },
};

export const OPTIONAL_HANSEN_LOSSYEAR_SPEC: CogBandSpec = {
  key: 'hansen_lossyear',
  filename: 'uz_hansen_lossyear.tif',
  dtype: 'uint8',
  nodata: 255,
  units: 'year_offset_2000',
  resampleMethod: 'nearest',
  minValid: 0,
  maxValid: 30,
};

export const OPTIONAL_V3_BAND_SPECS: Record<OptionalV3BandKey, CogBandSpec> = {
  dist_water_m: {
    key: 'dist_water_m',
    filename: 'uz_dist_water_m.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'meters',
    scale: 1,
    resampleMethod: 'nearest',
    minValid: 0,
    maxValid: MAX_DISTANCE_COVARIATE_M,
  },
  dist_roads_m: {
    key: 'dist_roads_m',
    filename: 'uz_dist_roads_m.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'meters',
    scale: 1,
    resampleMethod: 'nearest',
    minValid: 0,
    maxValid: MAX_DISTANCE_COVARIATE_M,
  },
  s1_vh_vv_db: {
    key: 's1_vh_vv_db',
    filename: 'uz_s1_vh_vv_2025.tif',
    dtype: 'int16',
    nodata: -32768,
    units: 'dB',
    scale: 0.01,
    resampleMethod: 'bilinear',
    minValid: -45,
    maxValid: 45,
  },
  spring_vpd_kpa: {
    key: 'spring_vpd_kpa',
    filename: 'uz_spring_vpd_2025.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'kPa',
    scale: 0.01,
    resampleMethod: 'bilinear',
    minValid: 0,
    maxValid: 15,
  },
  spring_precip_mm: {
    key: 'spring_precip_mm',
    filename: 'uz_spring_precip_2025.tif',
    dtype: 'uint16',
    nodata: 65535,
    units: 'mm',
    scale: 1,
    resampleMethod: 'bilinear',
    minValid: 0,
    maxValid: 5000,
  },
};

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

export function getOptionalV3BandUrls(
  baseUrl = getCogBaseUrl()
): Record<OptionalV3BandKey, string> | null {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) return null;
  return {
    dist_water_m: `${clean}/${OPTIONAL_V3_BAND_SPECS.dist_water_m.filename}`,
    dist_roads_m: `${clean}/${OPTIONAL_V3_BAND_SPECS.dist_roads_m.filename}`,
    s1_vh_vv_db: `${clean}/${OPTIONAL_V3_BAND_SPECS.s1_vh_vv_db.filename}`,
    spring_vpd_kpa: `${clean}/${OPTIONAL_V3_BAND_SPECS.spring_vpd_kpa.filename}`,
    spring_precip_mm: `${clean}/${OPTIONAL_V3_BAND_SPECS.spring_precip_mm.filename}`,
  };
}

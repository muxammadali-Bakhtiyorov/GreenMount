export const UZ_COVARIATES_VERSION = 'uz-covariates-30m-v1';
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

export function getCogBaseUrl(): string {
  const raw = import.meta.env.VITE_COG_BASE_URL;
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\/+$/, '');
}

export function isCogCovariatesConfigured(): boolean {
  const base = getCogBaseUrl();
  return base.startsWith('https://') || base.startsWith('http://');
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

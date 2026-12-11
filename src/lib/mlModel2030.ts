import modelParamsV2Json from '../data/model_params_2025_v2.json';
import type { DrawnShape } from '../types/deforestation';
import type { NdviAnalyzeResult } from '../types/ndvi';
import type { RiskTier } from '../types/risk2030';
import type { OptionalV3BandKey } from './cogConfig';
import type { CogCovariateGrid } from './cogCovariates';

export interface MlModelParams2030 {
  num: readonly string[];
  median: readonly number[];
  ind_feature: number;
  degree: number;
  knots: readonly (readonly number[])[];
  sc_mean: readonly number[];
  sc_scale: readonly number[];
  bin: readonly string[];
  bin_fill: readonly number[];
  bin_mean: readonly number[];
  bin_scale: readonly number[];
  cat_map: Readonly<Record<string, number>>;
  coef: readonly number[];
  intercept: number;
  version?: string;
  calibration?: {
    preferred?: 'sigmoid' | 'isotonic' | 'none';
    platt_space?: 'logit' | 'prob';
    platt_a?: number;
    platt_b?: number;
    isotonic_x?: readonly number[];
    isotonic_y?: readonly number[];
  };
  loro_cv_metrics?: {
    macro_roc_auc?: number;
    macro_pr_auc?: number;
    per_region?: Readonly<Record<string, { roc_auc?: number; pr_auc?: number }>>;
  };
  biome_models?: Partial<Record<'montane' | 'tugai' | 'arid', MlModelParams2030>>;
}

export type VegetationMode = 'forest' | 'arid_saxaul';
export type BiomeModelKey = 'montane' | 'tugai' | 'arid';

export const MIN_FOREST_PIXEL_NDVI = 0.45;
export const MIN_ARID_PIXEL_NDVI = 0.06;

export const OPTIONAL_V3_KEYS: readonly OptionalV3BandKey[] = [
  'dist_water_m',
  'dist_roads_m',
  's1_vh_vv_db',
  'spring_vpd_kpa',
  'spring_precip_mm',
];

export function determineVegetationMode(
  meanNdvi: number,
  meanMsavi2?: number
): VegetationMode | 'bare' {
  if (!Number.isFinite(meanNdvi) || meanNdvi < MIN_ARID_PIXEL_NDVI) return 'bare';
  if (meanNdvi >= MIN_FOREST_PIXEL_NDVI) return 'forest';
  if (meanMsavi2 !== undefined && Number.isFinite(meanMsavi2) && meanMsavi2 < 0.03) {
    return 'bare';
  }
  return 'arid_saxaul';
}

export const P: MlModelParams2030 = modelParamsV2Json as MlModelParams2030;

export interface PixelRowInput {
  ndvi?: number;
  ndvi2025?: number;
  ndmi2025?: number;
  msavi2025?: number;
  ndvi_trend_5yr?: number;
  elevation?: number;
  aspect?: number;
  dist_settlement_m?: number;
  dist_cropland_m?: number;
  dist_water_m?: number;
  dist_roads_m?: number;
  s1_vh_vv_db?: number;
  spring_vpd_kpa?: number;
  spring_precip_mm?: number;
  treecover2000?: number;
  qiyalik?: number;
  protected_flag?: number;
  landcover?: number;
}

export interface ModelFeatureRow {
  ndvi2020: number;
  ndvi2025: number;
  ndmi2025: number;
  msavi2025: number;
  ndvi_trend_5yr: number;
  elevation: number;
  aspect_sin: number;
  aspect_cos: number;
  dist_settlement_m: number;
  dist_cropland_m: number;
  dist_water_m: number;
  dist_roads_m: number;
  s1_vh_vv_db: number;
  spring_vpd_kpa: number;
  spring_precip_mm: number;
  treecover2000: number;
  qiyalik: number;
  protected_flag: number;
  landcover: number;
  [key: string]: number;
}

/**
 * All B-spline basis values at x (clamped), Cox-de Boor.
 */
export function basis(t: readonly number[], k: number, x: number): number[] {
  const nb = t.length - k - 1;
  const xc = Math.min(Math.max(x, t[k]), t[nb]);
  let s = k;
  while (s < nb - 1 && xc >= t[s + 1]) s++;
  const N = new Array<number>(nb).fill(0);
  const left: number[] = [];
  const right: number[] = [];
  const v: number[] = [1];
  for (let j = 1; j <= k; j++) {
    left[j] = xc - t[s + 1 - j];
    right[j] = t[s + j] - xc;
    let saved = 0;
    const nv: number[] = [];
    for (let r = 0; r < j; r++) {
      const d = right[r + 1] + left[j - r];
      const tmp = d === 0 ? 0 : v[r] / d;
      nv[r] = saved + right[r + 1] * tmp;
      saved = left[j - r] * tmp;
    }
    nv[j] = saved;
    v.length = 0;
    nv.forEach((a) => v.push(a));
  }
  for (let r = 0; r <= k; r++) N[s - k + r] = v[r];
  return N;
}

export function isNum(v: unknown): v is number {
  return typeof v === 'number' && isFinite(v);
}

function applyCalibration(
  rawProb: number,
  cal?: MlModelParams2030['calibration']
): number {
  if (!cal || !cal.preferred || cal.preferred === 'none') return rawProb;
  if (
    cal.preferred === 'sigmoid' &&
    isNum(cal.platt_a) &&
    isNum(cal.platt_b)
  ) {
    const xIn =
      cal.platt_space === 'logit'
        ? Math.log(
            Math.min(1 - 1e-6, Math.max(1e-6, rawProb)) /
              (1 - Math.min(1 - 1e-6, Math.max(1e-6, rawProb)))
          )
        : rawProb;
    const z = cal.platt_a * xIn + cal.platt_b;
    return Math.min(0.9999, Math.max(0.0001, 1 / (1 + Math.exp(-z))));
  }
  if (
    cal.preferred === 'isotonic' &&
    Array.isArray(cal.isotonic_x) &&
    Array.isArray(cal.isotonic_y) &&
    cal.isotonic_x.length >= 2 &&
    cal.isotonic_x.length === cal.isotonic_y.length
  ) {
    const xs = cal.isotonic_x;
    const ys = cal.isotonic_y;
    if (rawProb <= xs[0]) return ys[0];
    const last = xs.length - 1;
    if (rawProb >= xs[last]) return ys[last];
    for (let i = 0; i < last; i++) {
      if (rawProb >= xs[i] && rawProb <= xs[i + 1]) {
        const span = xs[i + 1] - xs[i];
        const frac = span > 1e-12 ? (rawProb - xs[i]) / span : 0;
        return ys[i] + frac * (ys[i + 1] - ys[i]);
      }
    }
  }
  return rawProb;
}

export function riskScore(params: MlModelParams2030, r: Partial<ModelFeatureRow>): number {
  const raw: number[] = [];
  params.num.forEach((k, i) => {
    const v =
      k === 'ndvi2020' && !isNum(r[k]) && isNum(r.ndvi2025)
        ? r.ndvi2025
        : k === 'ndvi2025' && !isNum(r[k]) && isNum(r.ndvi2020)
          ? r.ndvi2020
          : r[k];
    raw.push(isNum(v) ? v : params.median[i]);
  });
  raw.push(isNum(r[params.num[params.ind_feature]]) ? 0 : 1);
  let feats: number[] = [];
  raw.forEach((v, j) => {
    feats = feats.concat(basis(params.knots[j], params.degree, v));
  });
  let z = params.intercept;
  let idx = 0;
  for (let i = 0; i < feats.length; i++, idx++) {
    z += ((feats[i] - params.sc_mean[i]) / params.sc_scale[i]) * params.coef[idx];
  }
  params.bin.forEach((k, j) => {
    const v = isNum(r[k]) ? (r[k] as number) : params.bin_fill[j];
    z += ((v - params.bin_mean[j]) / params.bin_scale[j]) * params.coef[idx++];
  });
  const c = r.landcover;
  const col = isNum(c) ? params.cat_map[String(Math.trunc(c))] : undefined;
  if (col !== undefined) z += params.coef[idx + col];
  const rawProb = 1 / (1 + Math.exp(-z));
  return applyCalibration(rawProb, params.calibration);
}

export function pixelRow(o: PixelRowInput): ModelFeatureRow {
  const aspectVal = isNum(o.aspect) ? o.aspect : NaN;
  const a = (aspectVal * Math.PI) / 180;
  const ndvi = isNum(o.ndvi) ? o.ndvi : isNum(o.ndvi2025) ? o.ndvi2025 : NaN;
  return {
    ndvi2020: ndvi,
    ndvi2025: ndvi,
    ndmi2025: isNum(o.ndmi2025) ? o.ndmi2025 : NaN,
    msavi2025: isNum(o.msavi2025) ? o.msavi2025 : NaN,
    ndvi_trend_5yr: isNum(o.ndvi_trend_5yr) ? o.ndvi_trend_5yr : NaN,
    elevation: isNum(o.elevation) ? o.elevation : NaN,
    aspect_sin: isNum(o.aspect) ? Math.sin(a) : NaN,
    aspect_cos: isNum(o.aspect) ? Math.cos(a) : NaN,
    dist_settlement_m: isNum(o.dist_settlement_m) ? o.dist_settlement_m : NaN,
    dist_cropland_m: isNum(o.dist_cropland_m) ? o.dist_cropland_m : NaN,
    dist_water_m: isNum(o.dist_water_m) ? o.dist_water_m : NaN,
    dist_roads_m: isNum(o.dist_roads_m) ? o.dist_roads_m : NaN,
    s1_vh_vv_db: isNum(o.s1_vh_vv_db) ? o.s1_vh_vv_db : NaN,
    spring_vpd_kpa: isNum(o.spring_vpd_kpa) ? o.spring_vpd_kpa : NaN,
    spring_precip_mm: isNum(o.spring_precip_mm) ? o.spring_precip_mm : NaN,
    treecover2000: isNum(o.treecover2000) ? o.treecover2000 : NaN,
    qiyalik: isNum(o.qiyalik) ? o.qiyalik : NaN,
    protected_flag: isNum(o.protected_flag) ? o.protected_flag : NaN,
    landcover: isNum(o.landcover) ? o.landcover : NaN,
  };
}

export function classifyPixelBiome(params: {
  vegetationMode: VegetationMode;
  ndvi: number;
  elevation?: number;
  landcover?: number;
  distWaterM?: number;
}): BiomeModelKey {
  const { vegetationMode, ndvi, elevation, landcover, distWaterM } = params;
  const isLowland = Number.isFinite(elevation) && (elevation as number) < 520;
  const nearWater =
    (Number.isFinite(distWaterM) && (distWaterM as number) <= 2500) ||
    landcover === 90 ||
    (landcover === 10 && Number.isFinite(elevation) && (elevation as number) < 420);
  if (isLowland && nearWater && ndvi >= 0.25) {
    return 'tugai';
  }
  if (
    vegetationMode === 'arid_saxaul' ||
    (ndvi < 0.35 && (!Number.isFinite(elevation) || (elevation as number) < 700))
  ) {
    return 'arid';
  }
  return 'montane';
}

const BIOME_REGIONS: Record<BiomeModelKey, readonly string[]> = {
  montane: ['arslanbob', 'baysun', 'charvak', 'chatkal_west', 'nuratau', 'zaamin'],
  tugai: ['tugai_amudarya', 'tugai_syrdarya', 'tugai_zarafshan'],
  arid: ['kyzylkum_saxaul', 'aralkum_saxaul'],
};

/**
 * Selects a biome-specific sub-model only when it has >= 3 held-out LORO regions,
 * valid calibration, and strictly outperforms the global pooled model across that
 * biome's regions (prevents 2-region desert/tugai overfitting from degrading inference).
 */
export function selectModelParamsForBiome(
  activeParams: MlModelParams2030,
  biome: BiomeModelKey
): { params: MlModelParams2030; isBiomeSubmodel: boolean } {
  const sub = activeParams.biome_models?.[biome];
  if (!sub || !sub.calibration?.preferred || sub.calibration.preferred === 'none') {
    return { params: activeParams, isBiomeSubmodel: false };
  }
  const subPerRegion = sub.loro_cv_metrics?.per_region;
  const subRoc = sub.loro_cv_metrics?.macro_roc_auc;
  const nSubRegions = subPerRegion ? Object.keys(subPerRegion).length : 0;
  if (nSubRegions < 3 || !isNum(subRoc)) {
    return { params: activeParams, isBiomeSubmodel: false };
  }
  const globalPerRegion = activeParams.loro_cv_metrics?.per_region;
  if (globalPerRegion) {
    const biomeRocs = BIOME_REGIONS[biome]
      .map((r) => globalPerRegion[r]?.roc_auc)
      .filter((v): v is number => isNum(v));
    if (biomeRocs.length > 0) {
      const globalBiomeMeanRoc =
        biomeRocs.reduce((acc, v) => acc + v, 0) / biomeRocs.length;
      if (subRoc <= globalBiomeMeanRoc) {
        return { params: activeParams, isBiomeSubmodel: false };
      }
    }
  }
  return { params: sub, isBiomeSubmodel: true };
}

/**
 * Raw score cutoffs used strictly to derive the aggregate summary Overall Risk Level badge,
 * separate from within-polygon quantile pixel coloring.
 * - Calibrated (5-yr loss probability): <5% Low, 5-10% Medium, 10-15% Elevated, >=15% High.
 * - Uncalibrated fallback: <0.15 Low, 0.15-0.30 Medium, 0.30-0.45 Elevated, >=0.45 High.
 */
export function classifyRawOverallTier(score: number, isCalibrated = false): RiskTier {
  if (isCalibrated) {
    if (score >= 0.15) return 'High';
    if (score >= 0.10) return 'Elevated';
    if (score >= 0.05) return 'Medium';
    return 'Low';
  }
  if (score >= 0.45) return 'High';
  if (score >= 0.30) return 'Elevated';
  if (score >= 0.15) return 'Medium';
  return 'Low';
}

export interface ClientScoredPixel {
  lon: number;
  lat: number;
  ndvi2025: number;
  ndmi2025?: number;
  msavi2?: number;
  risk_score: number;
  tier: RiskTier;
  elevation?: number;
  slope?: number;
  qiyalik?: number;
  treecover2000?: number;
  landcover?: number;
  protected_flag?: number;
  dist_settlement_m?: number;
  dist_cropland_m?: number;
  dist_water_m?: number;
  dist_roads_m?: number;
  s1_vh_vv_db?: number;
  spring_vpd_kpa?: number;
  spring_precip_mm?: number;
}

export interface ClientMlRiskResult {
  shapeId: string;
  width: number;
  height: number;
  bbox: [number, number, number, number];
  /** Per-pixel calibrated 5-year v3 loss probability (or null when masked by boundary, clouds, Hansen prior loss, or biome NDVI floor) */
  scores: (number | null)[];
  /** Per-pixel relative within-polygon RiskTier (p90=High Top 10%, p70-p90=Elevated, p40-p70=Medium, <p40=Low) for map visualization & hotspot triage */
  tiers: (RiskTier | null)[];
  scoredPixels: number;
  totalValidPixels: number;
  priorLossPixels: number;
  recoveredLossPixels?: number;
  meanRisk: number;
  maxRisk: number;
  tierCounts: Record<RiskTier, number>;
  highSharePct: number;
  highElevPct: number;
  overallTier: RiskTier;
  samplePixels: ClientScoredPixel[];
  /** True when only Sentinel-2 NDVI is available and R2 terrain/landcover covariates are median-imputed */
  isRelativeFallback: boolean;
  imputedCovariates: number;
  v3LayersLoaded: number;
  v3LayersTotal: number;
  missingV3Layers: OptionalV3BandKey[];
  minForestNdvi: number;
  vegetationMode: VegetationMode;
  springEphemeralWarning?: boolean;
  consecutiveDeficitYears?: number;
  modelVersion: string;
}

export function scoreNdviRasterClientSide(
  ndviResult: NdviAnalyzeResult,
  shape: DrawnShape,
  covariates?: CogCovariateGrid | null
): ClientMlRiskResult | null {
  if (ndviResult.status !== 'ok') return null;
  const { width, height, bbox, ndvi, ndmi, msavi2 } = ndviResult.raster;
  if (width <= 0 || height <= 0 || ndvi.length === 0) return null;

  const detectedMode = determineVegetationMode(
    ndviResult.stats.mean,
    ndviResult.msavi2Stats?.mean
  );
  if (detectedMode === 'bare') return null;
  const vegetationMode: VegetationMode = detectedMode;
  const minPixelNdvi =
    vegetationMode === 'arid_saxaul' ? MIN_ARID_PIXEL_NDVI : MIN_FOREST_PIXEL_NDVI;

  const activeParams = P;
  const isCalibrated = Boolean(
    activeParams.calibration?.preferred && activeParams.calibration.preferred !== 'none'
  );
  const ndviSlopePer30d = ndviResult.droughtAnalysis?.ndviSlopePer30d ?? 0;
  const consecutiveDeficitYears =
    ndviResult.droughtAnalysis?.consecutiveDeficitYears ??
    ndviResult.seasonalBaseline?.consecutiveDeficitYears ??
    0;
  const springEphemeralWarning = Boolean(
    vegetationMode === 'arid_saxaul' &&
      (ndviResult.droughtAnalysis?.springEphemeralRisk ||
        ndviResult.seasonalBaseline?.springEphemeralWindow)
  );
  const currentYear = Number(ndviResult.meta.endDate.slice(0, 4)) || 2025;
  const ndviTrend5yrApprox =
    ndviResult.seasonalBaseline?.ndviTrendPerYear !== undefined
      ? ndviResult.seasonalBaseline.ndviTrendPerYear
      : ndviResult.change
        ? ndviResult.change.meanDiff / Math.max(1, currentYear - ndviResult.change.baselineYear)
        : 0;

  const hasRealTrend = Boolean(
    ndviResult.seasonalBaseline?.ndviTrendPerYear !== undefined || ndviResult.change
  );
  const ndviTrend5yrValue = hasRealTrend ? ndviTrend5yrApprox : Number.NaN;

  const total = width * height;
  const hasFullCovariates = Boolean(
    covariates && covariates.width === width && covariates.height === height
  );
  const hasHansenLoss = Boolean(
    hasFullCovariates && covariates?.hansen_lossyear && covariates.hansen_lossyear.length === total
  );

  const [minLon, minLat, maxLon, maxLat] = bbox;
  const scores = new Array<number | null>(total).fill(null);
  const tiers = new Array<RiskTier | null>(total).fill(null);
  const tierCounts: Record<RiskTier, number> = {
    Low: 0,
    Medium: 0,
    Elevated: 0,
    High: 0,
  };

  let totalValidPixels = 0;
  let priorLossPixels = 0;
  let recoveredLossPixels = 0;
  let calibratedPixelCount = 0;
  let sumRisk = 0;
  let minRisk = Infinity;
  let maxRisk = -Infinity;
  let validNdmiSeen = false;
  let validMsavi2Seen = false;
  let pixelUsesSpectralFallback = false;
  const v3FiniteSeen: Record<OptionalV3BandKey, boolean> = {
    dist_water_m: false,
    dist_roads_m: false,
    s1_vh_vv_db: false,
    spring_vpd_kpa: false,
    spring_precip_mm: false,
  };

  const scoreMemo = new Map<number, number>();
  const forestEntries: Array<{ idx: number; ndvi: number; score: number; calibrated: boolean }> = [];

  for (let i = 0; i < total; i++) {
    const val = ndvi[i];
    if (val === null || val === undefined || !Number.isFinite(val)) continue;
    totalValidPixels++;
    if (val < minPixelNdvi) continue;

    // For degraded arid shrublands in 0.06–0.12, guard against bright sandy soil background using MSAVI2
    if (vegetationMode === 'arid_saxaul' && val < 0.12 && msavi2 && i < msavi2.length) {
      const msv = msavi2[i];
      if (msv !== null && msv !== undefined && Number.isFinite(msv) && msv < 0.035) {
        continue;
      }
    }

    if (hasHansenLoss && covariates?.hansen_lossyear) {
      const lossYear = covariates.hansen_lossyear[i];
      if (Number.isFinite(lossYear) && lossYear >= 1 && lossYear <= 24) {
        // Exempt pre-2021 events if live 2025 canopy has actively recovered (NDVI >= 0.45)
        if (lossYear <= 20 && val >= MIN_FOREST_PIXEL_NDVI) {
          recoveredLossPixels++;
        } else {
          priorLossPixels++;
          continue;
        }
      }
    }

    const ndmiVal = ndmi && i < ndmi.length ? ndmi[i] : null;
    const validNdmi =
      ndmiVal !== null && ndmiVal !== undefined && Number.isFinite(ndmiVal) ? ndmiVal : NaN;
    if (Number.isFinite(validNdmi)) validNdmiSeen = true;
    const msvVal = msavi2 && i < msavi2.length ? msavi2[i] : null;
    const validMsavi2 =
      msvVal !== null && msvVal !== undefined && Number.isFinite(msvVal) ? msvVal : NaN;
    if (Number.isFinite(validMsavi2)) validMsavi2Seen = true;

    const elevVal = hasFullCovariates && covariates ? covariates.elevation[i] : undefined;
    const lcVal = hasFullCovariates && covariates ? covariates.landcover[i] : undefined;
    const distWaterVal =
      hasFullCovariates && covariates?.dist_water_m ? covariates.dist_water_m[i] : undefined;
    if (hasFullCovariates && covariates) {
      for (const k of OPTIONAL_V3_KEYS) {
        const arr = covariates[k];
        if (arr && i < arr.length && Number.isFinite(arr[i])) {
          v3FiniteSeen[k] = true;
        }
      }
    }

    const pixelBiome = classifyPixelBiome({
      vegetationMode,
      ndvi: val,
      elevation: elevVal,
      landcover: lcVal,
      distWaterM: distWaterVal,
    });
    const { params: pixelParams } = selectModelParamsForBiome(activeParams, pixelBiome);
    const pixelIsCalibrated = Boolean(
      pixelParams.calibration?.preferred && pixelParams.calibration.preferred !== 'none'
    );
    const pixelUsesSpectral = pixelParams.num.includes('ndmi2025');
    if (pixelUsesSpectral) pixelUsesSpectralFallback = true;
    const isV3NativelyAridTrained = Boolean(
      activeParams.version?.includes('v3') && activeParams.num.includes('msavi2025')
    );
    const hasNativeAridModel = Boolean(
      pixelBiome === 'arid' &&
        (pixelParams !== activeParams || isV3NativelyAridTrained)
    );

    let s: number;
    if (hasFullCovariates && covariates) {
      const slopeVal = covariates.slope[i];
      const qiyalikVal = Number.isFinite(slopeVal)
        ? slopeVal >= covariates.qiyalikThresholdDeg
          ? 1
          : 0
        : NaN;

      s = riskScore(
        pixelParams,
        pixelRow({
          ndvi: val,
          ndmi2025: validNdmi,
          msavi2025: validMsavi2,
          ndvi_trend_5yr: ndviTrend5yrValue,
          elevation: covariates.elevation[i],
          aspect: covariates.aspect[i],
          dist_settlement_m: covariates.dist_settlement_m[i],
          dist_cropland_m: covariates.dist_cropland_m[i],
          dist_water_m: covariates.dist_water_m ? covariates.dist_water_m[i] : NaN,
          dist_roads_m: covariates.dist_roads_m ? covariates.dist_roads_m[i] : NaN,
          s1_vh_vv_db: covariates.s1_vh_vv_db ? covariates.s1_vh_vv_db[i] : NaN,
          spring_vpd_kpa: covariates.spring_vpd_kpa ? covariates.spring_vpd_kpa[i] : NaN,
          spring_precip_mm: covariates.spring_precip_mm ? covariates.spring_precip_mm[i] : NaN,
          treecover2000: covariates.treecover2000[i],
          qiyalik: qiyalikVal,
          protected_flag: covariates.protected_flag[i],
          landcover: covariates.landcover[i],
        })
      );
    } else if (pixelUsesSpectral && Number.isFinite(validNdmi)) {
      s = riskScore(
        pixelParams,
        pixelRow({
          ndvi: val,
          ndmi2025: validNdmi,
          msavi2025: validMsavi2,
          ndvi_trend_5yr: ndviTrend5yrValue,
        })
      );
    } else {
      const msvBucket = Number.isFinite(validMsavi2)
        ? Math.round((validMsavi2 + 1) * 2000) * 10000
        : 0;
      const biomeOffset =
        pixelBiome === 'montane' ? 0 : pixelBiome === 'tugai' ? 100_000_000 : 200_000_000;
      const memoKey = biomeOffset + msvBucket + Math.round((val + 1) * 5000);
      let cached = scoreMemo.get(memoKey);
      if (cached === undefined) {
        cached = riskScore(pixelParams, pixelRow({ ndvi: val, msavi2025: validMsavi2 }));
        scoreMemo.set(memoKey, cached);
      }
      s = cached;
    }

    if (vegetationMode === 'arid_saxaul' && !hasNativeAridModel) {
      const aridDeficitNorm = Math.max(
        0,
        Math.min(1, (0.246 - val) / (0.246 - MIN_ARID_PIXEL_NDVI))
      );
      const droughtLagPenalty =
        consecutiveDeficitYears >= 2
          ? Math.min(0.03, (consecutiveDeficitYears - 1) * 0.012)
          : 0;
      if (pixelIsCalibrated) {
        const moistureDeficit = Number.isFinite(validNdmi)
          ? Math.max(0, Math.min(0.06, (-0.02 - validNdmi) * 0.25))
          : 0.015;
        const slopePenalty =
          ndviSlopePer30d < 0 ? Math.max(0, Math.min(0.04, -ndviSlopePer30d * 0.25)) : 0;
        const multiYearPenalty =
          ndviTrend5yrApprox < 0 ? Math.max(0, Math.min(0.03, -ndviTrend5yrApprox * 0.3)) : 0;
        const trendPenalty = Math.max(slopePenalty, multiYearPenalty);
        const sparseEdgeBonus = 0.025 * aridDeficitNorm;
        s = Math.max(
          0.005,
          Math.min(
            0.35,
            s * 0.85 + moistureDeficit + trendPenalty + droughtLagPenalty + sparseEdgeBonus
          )
        );
      } else {
        const moistureDeficit = Number.isFinite(validNdmi)
          ? Math.max(0, Math.min(0.28, (0.0 - validNdmi) * 0.55))
          : 0.04;
        const trendPenalty =
          ndviSlopePer30d < 0 ? Math.max(0, Math.min(0.18, -ndviSlopePer30d * 1.1)) : 0;
        const sparseEdgeBonus = 0.08 * aridDeficitNorm;
        s = Math.max(
          0.02,
          Math.min(
            0.95,
            s * 0.65 + moistureDeficit + trendPenalty + droughtLagPenalty * 2 + sparseEdgeBonus
          )
        );
      }
    } else if (hasNativeAridModel && consecutiveDeficitYears >= 2) {
      s = Math.min(0.95, s + Math.min(0.03, (consecutiveDeficitYears - 1) * 0.01));
    }

    scores[i] = s;
    if (pixelIsCalibrated) calibratedPixelCount++;
    forestEntries.push({ idx: i, ndvi: val, score: s, calibrated: pixelIsCalibrated });
    sumRisk += s;
    if (s < minRisk) minRisk = s;
    if (s > maxRisk) maxRisk = s;
  }

  const scoredPixels = forestEntries.length;
  if (scoredPixels === 0) return null;

  let p90 = Infinity;
  let p70 = Infinity;
  let p40 = Infinity;
  let strictHigh = false;
  const hasVariance = scoredPixels >= 2 && maxRisk - minRisk >= 1e-6;

  // Always compute relative within-polygon quantiles (p90 Top 10%, p70, p40)
  // for map visualization & hotspot triage across BOTH R2 and NDVI-only modes.
  if (hasVariance) {
    const sorted = forestEntries.map((e) => e.score).sort((a, b) => a - b);
    p90 = sorted[Math.floor((scoredPixels - 1) * 0.9)];
    p70 = sorted[Math.floor((scoredPixels - 1) * 0.7)];
    p40 = sorted[Math.floor((scoredPixels - 1) * 0.4)];

    let gteP90 = 0;
    let gtP90 = 0;
    for (let k = 0; k < scoredPixels; k++) {
      const sc = sorted[k];
      if (sc >= p90) gteP90++;
      if (sc > p90) gtP90++;
    }
    if (gteP90 / scoredPixels > 0.15 && gtP90 > 0) {
      strictHigh = true;
    }
  }

  let rawHighCount = 0;
  let rawElevCount = 0;
  let rawMedCount = 0;

  const entryTiers: RiskTier[] = new Array<RiskTier>(scoredPixels);
  for (let k = 0; k < scoredPixels; k++) {
    const entry = forestEntries[k];
    let tier: RiskTier = 'Low';
    if (hasVariance) {
      const isHigh = strictHigh ? entry.score > p90 : entry.score >= p90;
      if (isHigh) {
        tier = 'High';
      } else if (entry.score >= p70) {
        tier = 'Elevated';
      } else if (entry.score >= p40) {
        tier = 'Medium';
      }
    }

    entryTiers[k] = tier;
    tiers[entry.idx] = tier;
    tierCounts[tier] += 1;

    const rawTier = classifyRawOverallTier(entry.score, entry.calibrated);
    if (rawTier === 'High') rawHighCount++;
    else if (rawTier === 'Elevated') rawElevCount++;
    else if (rawTier === 'Medium') rawMedCount++;
  }

  const pushSamplePixel = (
    target: ClientScoredPixel[],
    entry: { idx: number; ndvi: number; score: number },
    tier: RiskTier
  ) => {
    const row = Math.floor(entry.idx / width);
    const col = entry.idx % width;
    const lon = minLon + ((col + 0.5) / width) * (maxLon - minLon);
    const lat = maxLat - ((row + 0.5) / height) * (maxLat - minLat);
    const px: ClientScoredPixel = {
      lon: Number(lon.toFixed(6)),
      lat: Number(lat.toFixed(6)),
      ndvi2025: entry.ndvi,
      risk_score: Number(entry.score.toFixed(4)),
      tier,
    };
    const rawNdmi = ndmi && entry.idx < ndmi.length ? ndmi[entry.idx] : null;
    if (rawNdmi !== null && rawNdmi !== undefined && Number.isFinite(rawNdmi)) {
      px.ndmi2025 = Number(rawNdmi.toFixed(4));
    }
    const rawMsavi2 = msavi2 && entry.idx < msavi2.length ? msavi2[entry.idx] : null;
    if (rawMsavi2 !== null && rawMsavi2 !== undefined && Number.isFinite(rawMsavi2)) {
      px.msavi2 = Number(rawMsavi2.toFixed(4));
    }
    if (hasFullCovariates && covariates) {
      const i = entry.idx;
      if (Number.isFinite(covariates.elevation[i])) px.elevation = Math.round(covariates.elevation[i]);
      if (Number.isFinite(covariates.slope[i])) {
        px.slope = Math.round(covariates.slope[i]);
        px.qiyalik = px.slope >= covariates.qiyalikThresholdDeg ? 1 : 0;
      }
      if (Number.isFinite(covariates.treecover2000[i])) px.treecover2000 = Math.round(covariates.treecover2000[i]);
      if (Number.isFinite(covariates.landcover[i])) px.landcover = Math.round(covariates.landcover[i]);
      if (Number.isFinite(covariates.protected_flag[i])) px.protected_flag = Math.round(covariates.protected_flag[i]);
      if (Number.isFinite(covariates.dist_settlement_m[i])) px.dist_settlement_m = Math.round(covariates.dist_settlement_m[i]);
      if (Number.isFinite(covariates.dist_cropland_m[i])) px.dist_cropland_m = Math.round(covariates.dist_cropland_m[i]);
      if (covariates.dist_water_m && Number.isFinite(covariates.dist_water_m[i])) {
        px.dist_water_m = Math.round(covariates.dist_water_m[i]);
      }
      if (covariates.dist_roads_m && Number.isFinite(covariates.dist_roads_m[i])) {
        px.dist_roads_m = Math.round(covariates.dist_roads_m[i]);
      }
      if (covariates.s1_vh_vv_db && Number.isFinite(covariates.s1_vh_vv_db[i])) {
        px.s1_vh_vv_db = Number(covariates.s1_vh_vv_db[i].toFixed(2));
      }
      if (covariates.spring_vpd_kpa && Number.isFinite(covariates.spring_vpd_kpa[i])) {
        px.spring_vpd_kpa = Number(covariates.spring_vpd_kpa[i].toFixed(2));
      }
      if (covariates.spring_precip_mm && Number.isFinite(covariates.spring_precip_mm[i])) {
        px.spring_precip_mm = Math.round(covariates.spring_precip_mm[i]);
      }
    }
    target.push(px);
  };

  // Prioritize High & Elevated pixels first so hotspot enrichment & CSV export retain priority sites on large 400 km² polygons
  const samplePixels: ClientScoredPixel[] = [];
  const highElevIndices: number[] = [];
  const restIndices: number[] = [];
  for (let k = 0; k < scoredPixels; k++) {
    if (entryTiers[k] === 'High' || entryTiers[k] === 'Elevated') {
      highElevIndices.push(k);
    } else {
      restIndices.push(k);
    }
  }

  const maxHighElevBudget = 4200;
  const highElevStride = Math.max(1, Math.ceil(highElevIndices.length / maxHighElevBudget));
  for (let i = 0; i < highElevIndices.length && samplePixels.length < maxHighElevBudget; i += highElevStride) {
    const k = highElevIndices[i];
    pushSamplePixel(samplePixels, forestEntries[k], entryTiers[k]);
  }

  const remainingBudget = 5000 - samplePixels.length;
  if (remainingBudget > 0 && restIndices.length > 0) {
    const restStride = Math.max(1, Math.ceil(restIndices.length / remainingBudget));
    for (let i = 0; i < restIndices.length && samplePixels.length < 5000; i += restStride) {
      const k = restIndices[i];
      pushSamplePixel(samplePixels, forestEntries[k], entryTiers[k]);
    }
  }

  const meanRisk = sumRisk / scoredPixels;
  const highSharePct = (tierCounts.High / scoredPixels) * 100;
  const highElevPct = ((tierCounts.High + tierCounts.Elevated) / scoredPixels) * 100;

  // Overall Risk Level badge reflects calibrated 5-year loss probabilities (NOT the forced p90 top-10% map coloring)
  const rawHighSharePct = (rawHighCount / scoredPixels) * 100;
  const rawHighElevPct = ((rawHighCount + rawElevCount) / scoredPixels) * 100;
  const rawMedPlusPct = ((rawHighCount + rawElevCount + rawMedCount) / scoredPixels) * 100;

  const majorityCalibrated = calibratedPixelCount > 0 ? calibratedPixelCount >= scoredPixels / 2 : isCalibrated;
  let overallTier: RiskTier = 'Low';
  if (majorityCalibrated) {
    if (meanRisk >= 0.15 || rawHighSharePct >= 15) {
      overallTier = 'High';
    } else if (meanRisk >= 0.10 || rawHighElevPct >= 25 || rawHighSharePct >= 5) {
      overallTier = 'Elevated';
    } else if (meanRisk >= 0.05 || rawMedPlusPct >= 25 || maxRisk >= 0.14) {
      overallTier = 'Medium';
    }
  } else {
    if (meanRisk >= 0.45 || rawHighSharePct >= 15) {
      overallTier = 'High';
    } else if (meanRisk >= 0.30 || rawHighElevPct >= 25 || rawHighSharePct >= 5) {
      overallTier = 'Elevated';
    } else if (meanRisk >= 0.15 || rawMedPlusPct >= 25 || maxRisk >= 0.35) {
      overallTier = 'Medium';
    }
  }

  const missingV3Layers: OptionalV3BandKey[] = OPTIONAL_V3_KEYS.filter(
    (k) => !(hasFullCovariates && covariates?.[k] && v3FiniteSeen[k])
  );
  const v3LoadedTotal = OPTIONAL_V3_KEYS.length;
  const v3LayersLoaded = v3LoadedTotal - missingV3Layers.length;

  const featureAvailable: Record<string, boolean> = {
    ndvi2020: true,
    ndvi2025: true,
    ndmi2025: Boolean(ndmi && ndmi.length === total && validNdmiSeen),
    msavi2025: Boolean(msavi2 && msavi2.length === total && validMsavi2Seen),
    ndvi_trend_5yr:
      hasRealTrend && (hasFullCovariates || (pixelUsesSpectralFallback && validNdmiSeen)),
    elevation: hasFullCovariates,
    aspect_sin: hasFullCovariates,
    aspect_cos: hasFullCovariates,
    dist_settlement_m: hasFullCovariates,
    dist_cropland_m: hasFullCovariates,
    treecover2000: hasFullCovariates,
    dist_water_m: !missingV3Layers.includes('dist_water_m'),
    dist_roads_m: !missingV3Layers.includes('dist_roads_m'),
    s1_vh_vv_db: !missingV3Layers.includes('s1_vh_vv_db'),
    spring_vpd_kpa: !missingV3Layers.includes('spring_vpd_kpa'),
    spring_precip_mm: !missingV3Layers.includes('spring_precip_mm'),
  };
  const imputedCovariates = activeParams.num.reduce(
    (acc, k) => acc + (featureAvailable[k] ? 0 : 1),
    0
  );

  return {
    shapeId: shape.id,
    width,
    height,
    bbox,
    scores,
    tiers,
    scoredPixels,
    totalValidPixels,
    priorLossPixels,
    recoveredLossPixels,
    meanRisk,
    maxRisk,
    tierCounts,
    highSharePct,
    highElevPct,
    overallTier,
    samplePixels,
    isRelativeFallback: !hasFullCovariates,
    imputedCovariates,
    v3LayersLoaded,
    v3LayersTotal: v3LoadedTotal,
    missingV3Layers,
    minForestNdvi: minPixelNdvi,
    vegetationMode,
    springEphemeralWarning,
    consecutiveDeficitYears,
    modelVersion: activeParams.version ?? 'greenmount_30m_2025',
  };
}

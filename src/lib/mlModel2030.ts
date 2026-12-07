import modelParamsV2Json from '../data/model_params_2025_v2.json';
import type { DrawnShape } from '../types/deforestation';
import type { NdviAnalyzeResult } from '../types/ndvi';
import type { RiskTier } from '../types/risk2030';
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
}

export type VegetationMode = 'forest' | 'arid_saxaul';

export const MIN_FOREST_PIXEL_NDVI = 0.45;
export const MIN_ARID_PIXEL_NDVI = 0.12;

export function determineVegetationMode(meanNdvi: number): VegetationMode | 'bare' {
  if (!Number.isFinite(meanNdvi) || meanNdvi < MIN_ARID_PIXEL_NDVI) return 'bare';
  if (meanNdvi >= MIN_FOREST_PIXEL_NDVI) return 'forest';
  return 'arid_saxaul';
}

export const P: MlModelParams2030 = modelParamsV2Json as MlModelParams2030;

export async function loadOptionalV2ModelParams(): Promise<MlModelParams2030 | null> {
  return P;
}

export interface PixelRowInput {
  ndvi?: number;
  ndvi2025?: number;
  ndmi2025?: number;
  ndvi_trend_5yr?: number;
  elevation?: number;
  aspect?: number;
  dist_settlement_m?: number;
  dist_cropland_m?: number;
  treecover2000?: number;
  qiyalik?: number;
  protected_flag?: number;
  landcover?: number;
}

export interface ModelFeatureRow {
  ndvi2020: number;
  ndvi2025: number;
  ndmi2025: number;
  ndvi_trend_5yr: number;
  elevation: number;
  aspect_sin: number;
  aspect_cos: number;
  dist_settlement_m: number;
  dist_cropland_m: number;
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
    ndvi_trend_5yr: isNum(o.ndvi_trend_5yr) ? o.ndvi_trend_5yr : NaN,
    elevation: isNum(o.elevation) ? o.elevation : NaN,
    aspect_sin: isNum(o.aspect) ? Math.sin(a) : NaN,
    aspect_cos: isNum(o.aspect) ? Math.cos(a) : NaN,
    dist_settlement_m: isNum(o.dist_settlement_m) ? o.dist_settlement_m : NaN,
    dist_cropland_m: isNum(o.dist_cropland_m) ? o.dist_cropland_m : NaN,
    treecover2000: isNum(o.treecover2000) ? o.treecover2000 : NaN,
    qiyalik: isNum(o.qiyalik) ? o.qiyalik : NaN,
    protected_flag: isNum(o.protected_flag) ? o.protected_flag : NaN,
    landcover: isNum(o.landcover) ? o.landcover : NaN,
  };
}

/**
 * Raw score cutoffs used strictly to derive the aggregate summary Overall Risk Level badge,
 * separate from within-polygon quantile pixel coloring.
 * - Calibrated v2 (isotonic 5-yr loss probability): <5% Low, 5-10% Medium, 10-15% Elevated, >=15% High.
 * - Uncalibrated v1 fallback: <0.15 Low, 0.15-0.30 Medium, 0.30-0.45 Elevated, >=0.45 High.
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
}

export interface ClientMlRiskResult {
  shapeId: string;
  width: number;
  height: number;
  bbox: [number, number, number, number];
  /** Per-pixel isotonically calibrated 5-year v2 loss probability (or null when masked by boundary, clouds, Hansen prior loss, or biome NDVI floor) */
  scores: (number | null)[];
  /** Per-pixel relative within-polygon RiskTier (p90=High Top 10%, p70-p90=Elevated, p40-p70=Medium, <p40=Low) for map visualization & hotspot triage */
  tiers: (RiskTier | null)[];
  scoredPixels: number;
  totalValidPixels: number;
  priorLossPixels: number;
  meanRisk: number;
  maxRisk: number;
  tierCounts: Record<RiskTier, number>;
  highSharePct: number;
  highElevPct: number;
  overallTier: RiskTier;
  samplePixels: ClientScoredPixel[];
  /** True when only Sentinel-2 NDVI is available and 9 covariates are median-imputed */
  isRelativeFallback: boolean;
  imputedCovariates: number;
  minForestNdvi: number;
  vegetationMode: VegetationMode;
  modelVersion: string;
}

export function scoreNdviRasterClientSide(
  ndviResult: NdviAnalyzeResult,
  shape: DrawnShape,
  covariates?: CogCovariateGrid | null
): ClientMlRiskResult | null {
  if (ndviResult.status !== 'ok') return null;
  const { width, height, bbox, ndvi, ndmi } = ndviResult.raster;
  if (width <= 0 || height <= 0 || ndvi.length === 0) return null;

  const detectedMode = determineVegetationMode(ndviResult.stats.mean);
  if (detectedMode === 'bare') return null;
  const vegetationMode: VegetationMode = detectedMode;
  const minPixelNdvi =
    vegetationMode === 'arid_saxaul' ? MIN_ARID_PIXEL_NDVI : MIN_FOREST_PIXEL_NDVI;

  const activeParams = P;
  const usesV2Spectral = activeParams.num.includes('ndmi2025');
  const isCalibrated = Boolean(
    activeParams.calibration?.preferred && activeParams.calibration.preferred !== 'none'
  );
  const ndviSlopePer30d = ndviResult.droughtAnalysis?.ndviSlopePer30d ?? 0;
  const currentYear = Number(ndviResult.meta.endDate.slice(0, 4)) || 2025;
  const ndviTrend5yrApprox =
    ndviResult.seasonalBaseline?.ndviTrendPerYear !== undefined
      ? ndviResult.seasonalBaseline.ndviTrendPerYear
      : ndviResult.change
        ? ndviResult.change.meanDiff / Math.max(1, currentYear - ndviResult.change.baselineYear)
        : 0;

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
  let sumRisk = 0;
  let minRisk = Infinity;
  let maxRisk = -Infinity;

  const scoreMemo = new Map<number, number>();
  const forestEntries: Array<{ idx: number; ndvi: number; score: number }> = [];

  for (let i = 0; i < total; i++) {
    const val = ndvi[i];
    if (val === null || val === undefined || !Number.isFinite(val)) continue;
    totalValidPixels++;
    if (val < minPixelNdvi) continue;

    if (hasHansenLoss && covariates?.hansen_lossyear) {
      const lossYear = covariates.hansen_lossyear[i];
      if (Number.isFinite(lossYear) && lossYear >= 1 && lossYear <= 25) {
        priorLossPixels++;
        continue;
      }
    }

    const ndmiVal = ndmi && i < ndmi.length ? ndmi[i] : null;
    const validNdmi =
      ndmiVal !== null && ndmiVal !== undefined && Number.isFinite(ndmiVal) ? ndmiVal : NaN;

    let s: number;
    if (hasFullCovariates && covariates) {
      const slopeVal = covariates.slope[i];
      const qiyalikVal = Number.isFinite(slopeVal)
        ? slopeVal >= covariates.qiyalikThresholdDeg
          ? 1
          : 0
        : NaN;

      s = riskScore(
        activeParams,
        pixelRow({
          ndvi: val,
          ndmi2025: validNdmi,
          ndvi_trend_5yr: ndviTrend5yrApprox,
          elevation: covariates.elevation[i],
          aspect: covariates.aspect[i],
          dist_settlement_m: covariates.dist_settlement_m[i],
          dist_cropland_m: covariates.dist_cropland_m[i],
          treecover2000: covariates.treecover2000[i],
          qiyalik: qiyalikVal,
          protected_flag: covariates.protected_flag[i],
          landcover: covariates.landcover[i],
        })
      );
    } else if (usesV2Spectral && Number.isFinite(validNdmi)) {
      s = riskScore(
        activeParams,
        pixelRow({
          ndvi: val,
          ndmi2025: validNdmi,
          ndvi_trend_5yr: ndviTrend5yrApprox,
        })
      );
    } else {
      const key = Math.round(val * 10000);
      let cached = scoreMemo.get(key);
      if (cached === undefined) {
        cached = riskScore(activeParams, pixelRow({ ndvi: val }));
        scoreMemo.set(key, cached);
      }
      s = cached;
    }

    if (vegetationMode === 'arid_saxaul') {
      if (isCalibrated) {
        const moistureDeficit = Number.isFinite(validNdmi)
          ? Math.max(0, Math.min(0.06, (0.04 - validNdmi) * 0.22))
          : 0.015;
        const slopePenalty =
          ndviSlopePer30d < 0 ? Math.max(0, Math.min(0.04, -ndviSlopePer30d * 0.25)) : 0;
        const multiYearPenalty =
          ndviTrend5yrApprox < 0 ? Math.max(0, Math.min(0.03, -ndviTrend5yrApprox * 0.3)) : 0;
        const trendPenalty = Math.max(slopePenalty, multiYearPenalty);
        const sparseEdgeBonus = val < 0.24 ? 0.015 : 0;
        s = Math.max(
          0.005,
          Math.min(0.32, s * 0.85 + moistureDeficit + trendPenalty + sparseEdgeBonus)
        );
      } else {
        const moistureDeficit = Number.isFinite(validNdmi)
          ? Math.max(0, Math.min(0.28, (0.05 - validNdmi) * 0.55))
          : 0.04;
        const trendPenalty =
          ndviSlopePer30d < 0 ? Math.max(0, Math.min(0.18, -ndviSlopePer30d * 1.1)) : 0;
        const sparseEdgeBonus = val < 0.24 ? 0.06 : 0;
        s = Math.max(
          0.02,
          Math.min(0.95, s * 0.65 + moistureDeficit + trendPenalty + sparseEdgeBonus)
        );
      }
    }

    scores[i] = s;
    forestEntries.push({ idx: i, ndvi: val, score: s });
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

    const rawTier = classifyRawOverallTier(entry.score, isCalibrated);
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

  // Overall Risk Level badge reflects calibrated v2 5-year loss probabilities (NOT the forced p90 top-10% map coloring)
  const rawHighSharePct = (rawHighCount / scoredPixels) * 100;
  const rawHighElevPct = ((rawHighCount + rawElevCount) / scoredPixels) * 100;
  const rawMedPlusPct = ((rawHighCount + rawElevCount + rawMedCount) / scoredPixels) * 100;

  let overallTier: RiskTier = 'Low';
  if (isCalibrated) {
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
    meanRisk,
    maxRisk,
    tierCounts,
    highSharePct,
    highElevPct,
    overallTier,
    samplePixels,
    isRelativeFallback: !hasFullCovariates,
    imputedCovariates: hasFullCovariates ? 0 : 9,
    minForestNdvi: minPixelNdvi,
    vegetationMode,
    modelVersion: activeParams.version ?? 'v1_logit_spline_2020_baseline',
  };
}

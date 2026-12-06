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

export const P: MlModelParams2030 = {
  version: 'v1_logit_spline_2020_baseline',
  num: [
    'ndvi2020',
    'elevation',
    'aspect_sin',
    'aspect_cos',
    'dist_settlement_m',
    'dist_cropland_m',
    'treecover2000',
  ],
  median: [
    0.480730905,
    1608.75415,
    -0.9271838545667873,
    -0.3746065934159123,
    1720.4185354511696,
    753.4614470701604,
    0.0,
  ],
  ind_feature: 4,
  degree: 3,
  knots: [
    [
      -0.19574550000000007, -0.030497000000000052, 0.13475149999999997, 0.3, 0.4652485,
      0.6304970000000001, 0.7957455, 0.960994, 1.1262425, 1.2914910000000002, 1.4567395,
    ],
    [
      -2901.6081000000004, -1927.4054, -953.2027, 21.0, 995.2027, 1969.4054, 2943.6081000000004,
      3917.8108, 4892.0135, 5866.2162, 6840.4189,
    ],
    [
      -2.4139919810959682, -1.9418493374839203, -1.4697066938718721, -0.9975640502598242,
      -0.5254214066477763, -0.053278763035728205, 0.41886388057631985, 0.8910065241883678,
      1.3631491678004157, 1.8352918114124637, 2.3074344550245116,
    ],
    [
      -2.4903027373766817, -1.9930783365026459, -1.4958539356286098, -0.9986295347545738,
      -0.5014051338805379, -0.004180733006501791, 0.4930436678675342, 0.9902680687415703,
      1.4874924696156064, 1.9847168704896425, 2.4819412713636786,
    ],
    [
      -9612.29869484512, -6408.199129896747, -3204.0995649483734, 0.0, 3204.0995649483734,
      6408.199129896747, 9612.29869484512, 12816.398259793494, 16020.497824741868,
      19224.597389690243, 22428.696954638617,
    ],
    [
      -5849.67168338581, -3899.7811222572063, -1949.8905611286032, 0.0, 1949.8905611286032,
      3899.7811222572063, 5849.67168338581, 7799.562244514413, 9749.452805643015,
      11699.343366771618, 13649.23392790022,
    ],
    [-75.0, -50.0, -25.0, 0.0, 25.0, 50.0, 75.0, 100.0, 125.0, 150.0, 175.0],
    [-0.75, -0.5, -0.25, 0.0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75],
  ],
  sc_mean: [
    0.022900023913702806, 0.23981948770622158, 0.35023806109668404, 0.23724547937580182,
    0.1220068892806267, 0.02716037832263984, 0.0006296803043330625, 0.017421488474663134,
    0.13298105928882026, 0.3128296000133608, 0.3819056819217513, 0.13972391423165817,
    0.014961075184068136, 0.00017718088568171819, 0.08901234933198929, 0.45134284409159936,
    0.2183227800332243, 0.14513370177071766, 0.07285079525787112, 0.020900017234807843,
    0.002437512275990739, 0.0377167876485288, 0.19504964558483393, 0.24928816474428314,
    0.31697800232549417, 0.16513884870554177, 0.032706226142071367, 0.0031223248479127926,
    0.04831580556160857, 0.38129736587923074, 0.3741206639120997, 0.14912703508122355,
    0.04187717973085105, 0.005156325496716, 0.00010562433822417438, 0.06702106387423797,
    0.4202649688575292, 0.34443957093378436, 0.12681707925006827, 0.03553559828384164,
    0.005803181323149383, 0.00011853748058488772, 0.13772412782828983, 0.580977839570734,
    0.19764909235357336, 0.037540754307997734, 0.027389919035441187, 0.016906466362592288,
    0.0018118005326042126, 0.15958166959394965, 0.6383266783757986, 0.15958166959394965, 0.0,
    0.007084997070575814, 0.028339988282303257, 0.007084997070575814,
  ],
  sc_scale: [
    0.041815944315109155, 0.25439541508471075, 0.22643381601195484, 0.23915918717702092,
    0.20876753894422068, 0.09028123923890073, 0.004068485382210846, 0.04382047325404266,
    0.224702715524016, 0.22407502222482448, 0.2417698461338091, 0.1909429807431017,
    0.059218569336172, 0.0019655053095316444, 0.06675775746093913, 0.2984520237636499,
    0.13196544229799775, 0.2414694704432641, 0.15409444272125422, 0.09528465097102476,
    0.019780082486507977, 0.06514172207883857, 0.2780407919287838, 0.2386892087679952,
    0.2527740990838077, 0.1977245492904631, 0.12300143483466197, 0.015900939019023282,
    0.05787802193469189, 0.25929991953230896, 0.19024320116242305, 0.21454314522691165,
    0.12431864628356668, 0.037299938068649646, 0.002243277508456606, 0.06874114529071515,
    0.2632070656436422, 0.19424867307270086, 0.20164204095656632, 0.11815261461363825,
    0.04112443150998068, 0.0022301877295324035, 0.060675835480522765, 0.2055494688344015,
    0.12391810306630481, 0.1270184194432106, 0.10949137428141398, 0.09196344286429506,
    0.014136781499310818, 0.03362492619517398, 0.13449970478069592, 0.03362492619517398, 1.0,
    0.03362492619447738, 0.1344997047779095, 0.03362492619447738,
  ],
  bin: ['qiyalik', 'protected_flag'],
  bin_fill: [0.0, 0.0],
  bin_mean: [0.38409852238279435, 0.30410254969358097],
  bin_scale: [0.4863813806943563, 0.4600262916002128],
  cat_map: { '10': 0, '20': 1, '30': 2, '40': 3, '50': 4, '60': 5, '70': 8, '90': 6, '100': 7 },
  coef: [
    -0.5226992893842755, -0.5031945051917298, 0.008865041237463058, 0.30807986796947234,
    0.3435802532332188, 0.02501981909671892, 0.04739830200971427, -0.38474699151458436,
    0.2170953497185401, -0.1801084511575739, -0.1505090418552174, 0.3195884045604169,
    -0.27429091151353213, 0.022480993698030336, 0.792640330509317, -0.36692879638791154,
    -0.3278382617522076, 0.4612059498268614, -0.19499757718353078, 0.18593059731035474,
    0.041639188267199624, 0.6780304718881863, -0.5700616034682805, 0.16954228591299914,
    0.5044155238974065, -0.7260649402240278, 0.7854259152853247, -0.42050586116205574,
    -0.1830299341597341, 0.07258985671621329, 0.006800894717899614, -0.01305228785085265,
    -0.04370183186948164, -0.031020559450722053, -0.05913714672141568, 0.7855348032854165,
    -0.09694945131348227, -0.09393296004323617, -0.06429083765463599, 0.04182430463808434,
    -0.05482687690671459, 0.01900302794131335, 0.4461243650481592, -0.0907007564717301,
    0.057977997316954716, 0.06325246187199307, -0.08261595591727168, -0.14968810121712936,
    -0.05890023553753533, 0.0015002593356485733, 0.0015002593356485733, 0.0015002593356485733, 0.0,
    -0.001500259427358651, -0.001500259427358651, -0.001500259427358651, -0.2171417408533919,
    -0.007932232190197213, -1.6480818678973659, 0.11723432476326456, -0.32704863307386,
    0.1054446073887202, -0.4449430837956743, 2.0761072834590952, 0.8379690025629354,
    -2.153396728016315, -0.0006858454779387957,
  ],
  intercept: -1.4656682991649772,
};

let cachedV2ParamsPromise: Promise<MlModelParams2030 | null> | null = null;
let loadedV2Params: MlModelParams2030 | null = null;

export async function loadOptionalV2ModelParams(): Promise<MlModelParams2030 | null> {
  if (loadedV2Params) return loadedV2Params;
  if (typeof fetch === 'undefined') return null;
  if (!cachedV2ParamsPromise) {
    cachedV2ParamsPromise = (async () => {
      try {
        const res = await fetch('/assets/aistudio/model_params_2025_v2.json', { method: 'GET' });
        if (!res.ok) return null;
        const json = (await res.json()) as Partial<MlModelParams2030>;
        if (
          Array.isArray(json.num) &&
          Array.isArray(json.coef) &&
          typeof json.intercept === 'number' &&
          Array.isArray(json.knots)
        ) {
          loadedV2Params = json as MlModelParams2030;
          return loadedV2Params;
        }
        return null;
      } catch {
        return null;
      }
    })();
  }
  return cachedV2ParamsPromise;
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
    const z = cal.platt_a * rawProb + cal.platt_b;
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
 * Raw relative score cutoffs (uncalibrated v1 spline-logit output) used strictly
 * to derive the aggregate summary Overall Risk Level badge, separate from within-polygon
 * quantile pixel coloring.
 */
export function classifyRawOverallTier(score: number): RiskTier {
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
  /** Per-pixel raw risk_score (null when pixel is outside polygon, cloud-masked, prior Hansen loss, or below biome NDVI mask) */
  scores: (number | null)[];
  /** Per-pixel relative within-polygon RiskTier (p90=High Top 10%, p70-p90=Elevated, p40-p70=Medium, <p40=Low) */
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

  const activeParams = loadedV2Params ?? P;
  const usesV2Spectral = activeParams.num.includes('ndmi2025');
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

    if (vegetationMode === 'arid_saxaul' && !usesV2Spectral) {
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

    const rawTier = classifyRawOverallTier(entry.score);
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

  // Overall Risk Level badge strictly reflects RAW ML scores (NOT forced 10% relative map coloring)
  const rawHighSharePct = (rawHighCount / scoredPixels) * 100;
  const rawHighElevPct = ((rawHighCount + rawElevCount) / scoredPixels) * 100;
  const rawMedPlusPct = ((rawHighCount + rawElevCount + rawMedCount) / scoredPixels) * 100;

  let overallTier: RiskTier = 'Low';
  if (meanRisk >= 0.45 || rawHighSharePct >= 15) {
    overallTier = 'High';
  } else if (meanRisk >= 0.30 || rawHighElevPct >= 25 || rawHighSharePct >= 5) {
    overallTier = 'Elevated';
  } else if (meanRisk >= 0.15 || rawMedPlusPct >= 25 || maxRisk >= 0.35) {
    overallTier = 'Medium';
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

import type { DrawnShape, LatLngPoint } from '../types/deforestation';
import type {
  HighRiskPixel,
  RegionId,
  RegionSummaryRow,
  RegionTierBreakdown,
  RiskGridCell1Km,
  RiskTier,
  ShapeRiskAnalysis,
} from '../types/risk2030';

export const REGION_SUMMARY_URL = '/assets/aistudio/region_summary_bd402cf9.csv';
export const RISK_GRID_1KM_URL = '/assets/aistudio/risk_grid_1km_9d9982a1.csv';
export const HIGH_RISK_PIXELS_URL = '/assets/aistudio/high_risk_pixels_29f6222d.csv';

export const REGION_ORDER: RegionId[] = [
  'arslanbob',
  'baysun',
  'charvak',
  'chatkal_west',
  'nuratau',
  'tugai_amudarya',
];

export interface RegionMetadata {
  id: RegionId;
  label: string;
  labelRu: string;
  labelUz: string;
  ecosystemEn: string;
  ecosystemRu: string;
  ecosystemUz: string;
  center: [number, number];
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  isHeldOutValidation?: boolean;
}

export const REGION_META: Record<RegionId, RegionMetadata> = {
  arslanbob: {
    id: 'arslanbob',
    label: 'Arslanbob',
    labelRu: 'Арсланбоб',
    labelUz: 'Arslonbob',
    ecosystemEn: 'Walnut-fruit montane forest',
    ecosystemRu: 'Горные орехово-плодовые леса',
    ecosystemUz: "Yong'oq-mevali tog' o'rmoni",
    center: [41.375, 72.975],
    bbox: [72.80, 41.25, 73.15, 41.50],
  },
  baysun: {
    id: 'baysun',
    label: 'Baysun',
    labelRu: 'Байсун',
    labelUz: 'Boysun',
    ecosystemEn: 'Juniper & arid mountain woodland (held-out test)',
    ecosystemRu: 'Арчовые и аридные горные редколесья (тестовый регион)',
    ecosystemUz: "Archa va qurg'oqchil tog' o'rmonzori (sinov hududi)",
    center: [38.33, 67.20],
    bbox: [66.90, 38.10, 67.50, 38.56],
    isHeldOutValidation: true,
  },
  charvak: {
    id: 'charvak',
    label: 'Charvak',
    labelRu: 'Чарвак',
    labelUz: 'Chorvoq',
    ecosystemEn: 'Western Tien Shan reservoir watershed',
    ecosystemRu: 'Водосбор Чарвакского водохранилища (Западный Тянь-Шань)',
    ecosystemUz: "G'arbiy Tyan-Shan suv ombori havzasi",
    center: [41.70, 70.05],
    bbox: [69.85, 41.55, 70.25, 41.85],
  },
  chatkal_west: {
    id: 'chatkal_west',
    label: 'Chatkal West',
    labelRu: 'Западный Чаткал',
    labelUz: "G'arbiy Chotqol",
    ecosystemEn: 'Montane broadleaf & alpine scrub',
    ecosystemRu: 'Горные широколиственные леса и субальпийское редколесье',
    ecosystemUz: "Tog'li keng bargli va subalp butazorlar",
    center: [41.305, 69.875],
    bbox: [69.65, 41.15, 70.10, 41.46],
  },
  nuratau: {
    id: 'nuratau',
    label: 'Nuratau',
    labelRu: 'Нурата',
    labelUz: 'Nurota',
    ecosystemEn: 'Semi-arid ridge & pistachio-almond woodland',
    ecosystemRu: 'Полупустынный хребет и фисташково-миндальные насаждения',
    ecosystemUz: "Yarim qurg'oqchil tizma va pista-bodomzorlar",
    center: [40.58, 66.75],
    bbox: [66.40, 40.40, 67.10, 40.76],
  },
  tugai_amudarya: {
    id: 'tugai_amudarya',
    label: 'Tugai Amudarya',
    labelRu: 'Тугай Амударьи',
    labelUz: 'Amudaryo Toʻqayi',
    ecosystemEn: 'Riparian tugai floodplain forest',
    ecosystemRu: 'Пойменные тугайные леса Амударьи',
    ecosystemUz: "Daryo bo'yi to'qay o'rmonlari",
    center: [42.005, 60.575],
    bbox: [60.30, 41.90, 60.85, 42.11],
  },
};

export function getRegionLabel(id: RegionId, lang: 'en' | 'ru' | 'uz'): string {
  const m = REGION_META[id];
  if (lang === 'uz') return m.labelUz;
  if (lang === 'ru') return m.labelRu;
  return m.label;
}

export function getRegionEcosystem(id: RegionId, lang: 'en' | 'ru' | 'uz'): string {
  const m = REGION_META[id];
  if (lang === 'uz') return m.ecosystemUz;
  if (lang === 'ru') return m.ecosystemRu;
  return m.ecosystemEn;
}

const TIER_LABELS: Record<'en' | 'ru' | 'uz', Record<RiskTier, string>> = {
  en: {
    High: 'High',
    Elevated: 'Elevated',
    Medium: 'Medium',
    Low: 'Low',
  },
  ru: {
    High: 'Высокий',
    Elevated: 'Повышенный',
    Medium: 'Средний',
    Low: 'Низкий',
  },
  uz: {
    High: 'Yuqori',
    Elevated: 'Oshgan',
    Medium: "O'rta",
    Low: 'Past',
  },
};

export function getTierLabel(tier: RiskTier, lang: 'en' | 'ru' | 'uz'): string {
  return TIER_LABELS[lang][tier] ?? tier;
}

export const VALIDATION_METRICS = {
  heldOutRegion: 'baysun' as RegionId,
  prAuc: 0.451,
  prBaseline: 0.067,
  rocAuc: 0.882,
  devUnseenPrAuc: 0.27,
  ndviDropThreshold: 0.20,
  excludedRegion: 'kyzylkum_saxaul',
  forecastWindow: '2025→2030',
  phase4ModelVersion: 'phase5_2025_v3_biome_stratified',
  phase4MacroPrAuc: 0.346,
  phase4MacroRocAuc: 0.739,
  phase4MacroTop10Lift: 2.62,
  phase4BrierUncalibrated: 0.323,
  phase4BrierIsotonic: 0.120,
  phase4Regions: 11,
  phase4TrainRows: 77000,
  phase4EvalRows: 29590,
} as const;

export const TIER_ORDER: RiskTier[] = ['Low', 'Medium', 'Elevated', 'High'];

export const TIER_COLORS: Record<RiskTier, string> = {
  Low: '#16a34a',
  Medium: '#eab308',
  Elevated: '#ea580c',
  High: '#dc2626',
};

export function riskScoreToColor(score: number): string {
  const s = Math.max(0, Math.min(1, score));
  if (s >= 0.6) return '#dc2626';
  if (s >= 0.4) return '#ea580c';
  if (s >= 0.2) return '#eab308';
  if (s >= 0.1) return '#65a30d';
  return '#16a34a';
}

function normalizeTier(raw: string): RiskTier {
  const t = raw.trim().toLowerCase();
  if (t === 'high') return 'High';
  if (t === 'elevated') return 'Elevated';
  if (t === 'medium') return 'Medium';
  return 'Low';
}

function isValidRegion(raw: string): raw is RegionId {
  return raw in REGION_META;
}

let regionSummaryPromise: Promise<RegionSummaryRow[]> | null = null;
let riskGridPromise: Promise<RiskGridCell1Km[]> | null = null;
let highRiskPixelsPromise: Promise<HighRiskPixel[]> | null = null;

export function loadRegionSummary(): Promise<RegionSummaryRow[]> {
  if (regionSummaryPromise) return regionSummaryPromise;
  regionSummaryPromise = fetch(REGION_SUMMARY_URL)
    .then((res) => {
      if (!res.ok) throw new Error(`Failed to load regional summary (${res.status})`);
      return res.text();
    })
    .then((text) => {
      const lines = text.trim().split(/\r?\n/);
      const out: RegionSummaryRow[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',');
        if (cols.length < 7) continue;
        const region = cols[0].trim();
        if (!isValidRegion(region)) continue;
        out.push({
          region,
          pixels: Number(cols[1]),
          mean_risk: Number(cols[2]),
          median_risk: Number(cols[3]),
          high_tier_pixels: Number(cols[4]),
          mean_ndvi2025: Number(cols[5]),
          indicative_loss_share: Number(cols[6]),
        });
      }
      return out;
    })
    .catch((err) => {
      regionSummaryPromise = null;
      throw err;
    });
  return regionSummaryPromise;
}

export function loadRiskGrid1Km(): Promise<RiskGridCell1Km[]> {
  if (riskGridPromise) return riskGridPromise;
  riskGridPromise = fetch(RISK_GRID_1KM_URL)
    .then((res) => {
      if (!res.ok) throw new Error(`Failed to load 1 km risk grid (${res.status})`);
      return res.text();
    })
    .then((text) => {
      const lines = text.trim().split(/\r?\n/);
      const out: RiskGridCell1Km[] = new Array(Math.max(0, lines.length - 1));
      let count = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',');
        if (cols.length < 8) continue;
        const region = cols[0].trim();
        if (!isValidRegion(region)) continue;
        const cell_lon = Number(cols[1]);
        const cell_lat = Number(cols[2]);
        out[count++] = {
          id: `${region}-${cell_lon.toFixed(3)}-${cell_lat.toFixed(3)}`,
          region,
          cell_lon,
          cell_lat,
          pixels: Number(cols[3]),
          mean_risk: Number(cols[4]),
          max_risk: Number(cols[5]),
          high_share: Number(cols[6]),
          cell_tier: normalizeTier(cols[7]),
        };
      }
      out.length = count;
      return out;
    })
    .catch((err) => {
      riskGridPromise = null;
      throw err;
    });
  return riskGridPromise;
}

export function loadHighRiskPixels(): Promise<HighRiskPixel[]> {
  if (highRiskPixelsPromise) return highRiskPixelsPromise;
  highRiskPixelsPromise = fetch(HIGH_RISK_PIXELS_URL)
    .then((res) => {
      if (!res.ok) throw new Error(`Failed to load high-risk pixels (${res.status})`);
      return res.text();
    })
    .then((text) => {
      const lines = text.trim().split(/\r?\n/);
      const out: HighRiskPixel[] = new Array(Math.max(0, lines.length - 1));
      let count = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',');
        if (cols.length < 5) continue;
        const region = cols[2].trim();
        if (!isValidRegion(region)) continue;
        const lon = Number(cols[0]);
        const lat = Number(cols[1]);
        out[count++] = {
          id: `hr-${count}-${lon.toFixed(5)}-${lat.toFixed(5)}`,
          lon,
          lat,
          region,
          risk_score: Number(cols[3]),
          ndvi2025: Number(cols[4]),
        };
      }
      out.length = count;
      return out;
    })
    .catch((err) => {
      highRiskPixelsPromise = null;
      throw err;
    });
  return highRiskPixelsPromise;
}

export function computeRegionTierBreakdowns(
  cells: RiskGridCell1Km[]
): Record<RegionId, RegionTierBreakdown> {
  const map = {} as Record<RegionId, RegionTierBreakdown>;
  for (const r of REGION_ORDER) {
    map[r] = {
      region: r,
      Low: 0,
      Medium: 0,
      Elevated: 0,
      High: 0,
      totalCells: 0,
      maxCellRisk: 0,
      meanCellRisk: 0,
    };
  }
  const sumMean = {} as Record<RegionId, number>;
  for (const r of REGION_ORDER) sumMean[r] = 0;

  for (const cell of cells) {
    const entry = map[cell.region];
    if (!entry) continue;
    entry[cell.cell_tier] += 1;
    entry.totalCells += 1;
    sumMean[cell.region] += cell.mean_risk;
    if (cell.max_risk > entry.maxCellRisk) {
      entry.maxCellRisk = cell.max_risk;
    }
  }

  for (const r of REGION_ORDER) {
    if (map[r].totalCells > 0) {
      map[r].meanCellRisk = sumMean[r] / map[r].totalCells;
    }
  }
  return map;
}

export function serializeGrid1KmToCsv(cells: RiskGridCell1Km[]): string {
  const header = 'region,cell_lon,cell_lat,pixels,mean_risk,max_risk,high_share,cell_tier';
  const rows = cells.map(
    (c) =>
      `${c.region},${c.cell_lon.toFixed(3)},${c.cell_lat.toFixed(3)},${c.pixels},${c.mean_risk.toFixed(3)},${c.max_risk.toFixed(3)},${c.high_share.toFixed(3)},${c.cell_tier}`
  );
  return [header, ...rows].join('\n');
}

export function serializeGrid1KmToGeoJson(cells: RiskGridCell1Km[]): string {
  const half = 0.005;
  const features = cells.map((c) => ({
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [Number((c.cell_lon - half).toFixed(4)), Number((c.cell_lat - half).toFixed(4))],
          [Number((c.cell_lon + half).toFixed(4)), Number((c.cell_lat - half).toFixed(4))],
          [Number((c.cell_lon + half).toFixed(4)), Number((c.cell_lat + half).toFixed(4))],
          [Number((c.cell_lon - half).toFixed(4)), Number((c.cell_lat + half).toFixed(4))],
          [Number((c.cell_lon - half).toFixed(4)), Number((c.cell_lat - half).toFixed(4))],
        ],
      ],
    },
    properties: {
      region: c.region,
      cell_lon: c.cell_lon,
      cell_lat: c.cell_lat,
      pixels: c.pixels,
      mean_risk: c.mean_risk,
      max_risk: c.max_risk,
      high_share: c.high_share,
      cell_tier: c.cell_tier,
    },
  }));
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

export function serializeHighRiskPixelsToCsv(pixels: HighRiskPixel[]): string {
  const header = 'lon,lat,region,risk_score,ndvi2025';
  const rows = pixels.map(
    (p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)},${p.region},${p.risk_score.toFixed(3)},${p.ndvi2025.toFixed(3)}`
  );
  return [header, ...rows].join('\n');
}

function pointInPoly(lat: number, lon: number, vertices: LatLngPoint[]): boolean {
  if (vertices.length < 3) return false;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i].lon;
    const yi = vertices[i].lat;
    const xj = vertices[j].lon;
    const yj = vertices[j].lat;
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function cellIntersectsShape(cell: RiskGridCell1Km, shape: DrawnShape): boolean {
  const half = 0.005;
  const cMinLon = cell.cell_lon - half;
  const cMaxLon = cell.cell_lon + half;
  const cMinLat = cell.cell_lat - half;
  const cMaxLat = cell.cell_lat + half;
  const [sMinLon, sMinLat, sMaxLon, sMaxLat] = shape.bbox;

  if (cMaxLon < sMinLon || cMinLon > sMaxLon || cMaxLat < sMinLat || cMinLat > sMaxLat) {
    return false;
  }

  if (shape.kind === 'box') {
    return true;
  }

  // Check cell center or corners inside polygon
  if (
    pointInPoly(cell.cell_lat, cell.cell_lon, shape.vertices) ||
    pointInPoly(cMinLat, cMinLon, shape.vertices) ||
    pointInPoly(cMinLat, cMaxLon, shape.vertices) ||
    pointInPoly(cMaxLat, cMinLon, shape.vertices) ||
    pointInPoly(cMaxLat, cMaxLon, shape.vertices)
  ) {
    return true;
  }

  // Check if any polygon vertex falls inside the 1 km cell
  for (let i = 0; i < shape.vertices.length; i++) {
    const v = shape.vertices[i];
    if (v.lon >= cMinLon && v.lon <= cMaxLon && v.lat >= cMinLat && v.lat <= cMaxLat) {
      return true;
    }
  }

  return false;
}

export function analyzeShapeWith2030Dataset(
  shape: DrawnShape,
  gridCells: RiskGridCell1Km[],
  allHighRiskPixels: HighRiskPixel[]
): ShapeRiskAnalysis {
  const matchedCells: RiskGridCell1Km[] = [];
  const tierCounts: Record<RiskTier, number> = {
    Low: 0,
    Medium: 0,
    Elevated: 0,
    High: 0,
  };
  const regionSet = new Set<RegionId>();

  let totalPixels = 0;
  let weightedMeanSum = 0;
  let weightedHighShareSum = 0;
  let maxRisk = 0;

  for (let i = 0; i < gridCells.length; i++) {
    const c = gridCells[i];
    if (!cellIntersectsShape(c, shape)) continue;
    matchedCells.push(c);
    tierCounts[c.cell_tier] += 1;
    regionSet.add(c.region);
    totalPixels += c.pixels;
    weightedMeanSum += c.mean_risk * c.pixels;
    weightedHighShareSum += c.high_share * c.pixels;
    if (c.max_risk > maxRisk) maxRisk = c.max_risk;
  }

  const [sMinLon, sMinLat, sMaxLon, sMaxLat] = shape.bbox;
  const matchedPixels: HighRiskPixel[] = [];
  let sumHighScore = 0;
  let sumHighNdvi = 0;

  for (let i = 0; i < allHighRiskPixels.length; i++) {
    const p = allHighRiskPixels[i];
    if (p.lon < sMinLon || p.lon > sMaxLon || p.lat < sMinLat || p.lat > sMaxLat) continue;
    if (shape.kind === 'box' || pointInPoly(p.lat, p.lon, shape.vertices)) {
      matchedPixels.push(p);
      regionSet.add(p.region);
      sumHighScore += p.risk_score;
      sumHighNdvi += p.ndvi2025;
      if (p.risk_score > maxRisk) maxRisk = p.risk_score;
    }
  }

  return {
    shapeId: shape.id,
    regions: Array.from(regionSet),
    cells: matchedCells,
    highRiskPixels: matchedPixels,
    cellCount: matchedCells.length,
    totalPixels,
    meanRisk: totalPixels > 0 ? weightedMeanSum / totalPixels : 0,
    maxRisk,
    highSharePct: totalPixels > 0 ? (weightedHighShareSum / totalPixels) * 100 : 0,
    tierCounts,
    highPixelCount: matchedPixels.length,
    meanHighRiskScore: matchedPixels.length > 0 ? sumHighScore / matchedPixels.length : null,
    meanHighRiskNdvi2025: matchedPixels.length > 0 ? sumHighNdvi / matchedPixels.length : null,
  };
}


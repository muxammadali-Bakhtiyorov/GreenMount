export type RiskLevel = 'High' | 'Medium' | 'Low';

export interface RawPixelRow {
  lon: number;
  lat: number;
  ndvi2020: number;
  ndwi: number;
  qiyalik: number;
  ndvi2025?: number | null;
}

export interface ScoredPixelRow {
  lon: number;
  lat: number;
  ndvi2020: number;
  ndvi2025: number | null;
  qiyalik: number;
  predicted_label_lost: number;
  risk_score: number;
  risk_level: RiskLevel;
  out_of_range: boolean;
}

export interface CellFeature {
  type: 'Feature';
  geometry: {
    type: 'Polygon';
    coordinates: [number, number][][];
  };
  properties: {
    risk_score: number;
    risk_level: RiskLevel;
    n_pixels: number;
    share_high: number;
    out_of_range_share: number;
    rank_pct: number;
    median_ndvi2020: number;
  };
}

export interface RiskSummary {
  input_rows: number;
  valid_rows: number;
  masked_nonvegetated_or_water: number;
  model: string;
  warnings: string[];
  status: 'ok' | 'empty';
  scored_rows: number;
  message?: string;
  cells?: number;
  cells_dropped_too_few_pixels?: number;
  share_high?: number;
  out_of_range_share?: number;
  far_from_training_share?: number;
  cell_deg?: number;
}

export interface ScorePixelsResult {
  status: 'ok' | 'empty';
  summary: RiskSummary;
  pixels: ScoredPixelRow[];
  cells: {
    type: 'FeatureCollection';
    features: CellFeature[];
  };
}

export function predictProba(values: [number, number, number]): number;
export function riskLevel(score: number): RiskLevel;
export function scorePixels(
  rows: RawPixelRow[],
  opts?: { cellDeg?: number; minPoints?: number }
): ScorePixelsResult;
export function pixelsToCsv(pixels: ScoredPixelRow[]): string;

export const MODEL_INFO: {
  kind: string;
  created: string;
  trained_on: string[];
  features: string[];
  dev_cv_metrics: Record<string, number>;
};

export type RiskLevel = 'High' | 'Medium' | 'Low';

export interface PredictionRecord {
  id: string;
  lon: number;
  lat: number;
  ndvi2020: number;
  ndvi2025: number | null;
  qiyalik: number;
  predicted_label_lost: number;
  risk_score: number;
  risk_level: RiskLevel;
  out_of_range?: boolean;
}

export interface ChoroplethCellFeature {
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

export interface PredictionSummary {
  status: 'ok' | 'empty';
  input_rows?: number;
  valid_rows?: number;
  masked_nonvegetated_or_water?: number;
  scored_rows?: number;
  cells?: number;
  cells_dropped_too_few_pixels?: number;
  share_high?: number;
  out_of_range_share?: number;
  far_from_training_share?: number;
  cell_deg?: number;
  model?: string;
  warnings: string[];
  message?: string;
}

export interface LatLngPoint {
  lat: number;
  lon: number;
}

export interface DrawnShape {
  id: string;
  kind: 'box' | 'polygon';
  vertices: LatLngPoint[];
  areaHa: number;
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
}

export type GuardrailState = 'nominal' | 'warning' | 'blocked';

export interface GuardrailEvaluation {
  state: GuardrailState;
  areaKm2: number;
  estimatedPixels: number;
  message: string;
}

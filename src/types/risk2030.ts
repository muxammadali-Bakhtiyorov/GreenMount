export type RegionId =
  | 'arslanbob'
  | 'baysun'
  | 'charvak'
  | 'chatkal_west'
  | 'nuratau'
  | 'tugai_amudarya';

export type RiskTier = 'Low' | 'Medium' | 'Elevated' | 'High';

export type GridColorMetric = 'cell_tier' | 'mean_risk' | 'max_risk';

export interface RegionSummaryRow {
  region: RegionId;
  pixels: number;
  mean_risk: number;
  median_risk: number;
  high_tier_pixels: number;
  mean_ndvi2025: number;
  indicative_loss_share: number;
}

export interface RiskGridCell1Km {
  id: string;
  region: RegionId;
  cell_lon: number;
  cell_lat: number;
  pixels: number;
  mean_risk: number;
  max_risk: number;
  high_share: number;
  cell_tier: RiskTier;
}

export interface HighRiskPixel {
  id: string;
  lon: number;
  lat: number;
  region: RegionId;
  risk_score: number;
  ndvi2025: number;
}

export interface RegionTierBreakdown {
  region: RegionId;
  Low: number;
  Medium: number;
  Elevated: number;
  High: number;
  totalCells: number;
  maxCellRisk: number;
  meanCellRisk: number;
}

export interface ShapeRiskAnalysis {
  shapeId: string;
  regions: RegionId[];
  cells: RiskGridCell1Km[];
  highRiskPixels: HighRiskPixel[];
  cellCount: number;
  totalPixels: number;
  meanRisk: number;
  maxRisk: number;
  highSharePct: number;
  tierCounts: Record<RiskTier, number>;
  highPixelCount: number;
  meanHighRiskScore: number | null;
  meanHighRiskNdvi2025: number | null;
}

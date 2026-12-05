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

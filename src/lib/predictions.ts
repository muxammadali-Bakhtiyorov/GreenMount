import type { GuardrailEvaluation, LatLngPoint } from '../types/deforestation';

export const EMPTY_AREA_MESSAGE = 'No vegetated land in this area (water or bare ground)';

export const MAX_AREA_KM2 = 400;
export const MAX_AREA_HA = MAX_AREA_KM2 * 100; // 40,000 ha
export const WARN_AREA_KM2 = 200;
export const MAX_PIXELS = 450_000;
const SCALE_M = 30;

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;

export function computeGeodesicAreaHa(vertices: LatLngPoint[]): number {
  if (vertices.length < 3) return 0;
  let total = 0;
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const p1 = vertices[i];
    const p2 = vertices[(i + 1) % n];
    const lon1 = p1.lon * DEG_TO_RAD;
    const lat1 = p1.lat * DEG_TO_RAD;
    const lon2 = p2.lon * DEG_TO_RAD;
    const lat2 = p2.lat * DEG_TO_RAD;
    total += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2));
  }
  const areaM2 = Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
  return areaM2 / 10_000;
}

export function estimateAreaPixelsAt30m(areaHa: number): number {
  return Math.round((areaHa * 10_000) / (SCALE_M * SCALE_M));
}

export function formatNdviAreaLimitMessage(
  areaKm2: number,
  lang: 'en' | 'ru' | 'uz' = 'en'
): string {
  if (areaKm2 > MAX_AREA_KM2) {
    if (lang === 'ru') {
      return `Площадь слишком велика (${areaKm2.toFixed(1)} км² > лимита ${MAX_AREA_KM2} км² для проверки Sentinel-2 NDVI). Уменьшите участок.`;
    }
    if (lang === 'uz') {
      return `Maydon juda katta (${areaKm2.toFixed(1)} km² > Sentinel-2 NDVI uchun ${MAX_AREA_KM2} km² limiti). Kichikroq shakl chizing.`;
    }
    return `Area too large (${areaKm2.toFixed(1)} km² > ${MAX_AREA_KM2} km² limit for Sentinel-2 NDVI check). Draw a smaller box or polygon.`;
  }
  if (lang === 'ru') return `Площадь ${areaKm2.toFixed(2)} км².`;
  if (lang === 'uz') return `Maydon ${areaKm2.toFixed(2)} km².`;
  return `Area ${areaKm2.toFixed(2)} km².`;
}

export function evaluateAreaGuardrail(
  areaHa: number,
  bbox?: [number, number, number, number],
  lang: 'en' | 'ru' | 'uz' = 'en'
): GuardrailEvaluation {
  const areaKm2 = areaHa / 100;
  let estimatedPixels = estimateAreaPixelsAt30m(areaHa);
  if (bbox) {
    const [minLon, minLat, maxLon, maxLat] = bbox;
    const midLat = (minLat + maxLat) / 2;
    const w = Math.max(
      1,
      Math.round(((maxLon - minLon) * 111320 * Math.cos(midLat * DEG_TO_RAD)) / SCALE_M)
    );
    const h = Math.max(1, Math.round(((maxLat - minLat) * 110540) / SCALE_M));
    estimatedPixels = Math.min(w * h, Math.max(estimatedPixels, Math.round(areaHa * 11.2)));
  }

  if (areaKm2 > MAX_AREA_KM2) {
    const message =
      lang === 'ru'
        ? `Площадь слишком велика (${areaKm2.toFixed(1)} км² > лимита ${MAX_AREA_KM2} км²). Выделите меньший участок.`
        : lang === 'uz'
          ? `Maydon juda katta (${areaKm2.toFixed(1)} km² > ${MAX_AREA_KM2} km² chegarasi). Kichikroq shakl chizing.`
          : `Area too large (${areaKm2.toFixed(1)} km² > ${MAX_AREA_KM2} km² limit). Draw a smaller box or polygon.`;
    return {
      state: 'blocked',
      areaKm2,
      estimatedPixels,
      message,
    };
  }
  if (estimatedPixels > MAX_PIXELS) {
    const message =
      lang === 'ru'
        ? `Участок превышает лимит ${MAX_PIXELS.toLocaleString()} пикселей в масштабе 30 м (~${estimatedPixels.toLocaleString()} пикс.). Уменьшите область.`
        : lang === 'uz'
          ? `Hudud 30 m masshtabda ${MAX_PIXELS.toLocaleString()} piksel chegarasidan oshdi (~${estimatedPixels.toLocaleString()} piksel). Kichikroq hudud chizing.`
          : `Area exceeds ${MAX_PIXELS.toLocaleString()} pixels at 30 m scale (~${estimatedPixels.toLocaleString()} pixels). Draw a smaller area.`;
    return {
      state: 'blocked',
      areaKm2,
      estimatedPixels,
      message,
    };
  }
  if (areaKm2 > WARN_AREA_KM2) {
    const message =
      lang === 'ru'
        ? `Крупный участок (${areaKm2.toFixed(1)} км² · ~${estimatedPixels.toLocaleString()} пикс. 30 м). Обработка в пределах лимита ${MAX_AREA_KM2} км².`
        : lang === 'uz'
          ? `Katta hudud (${areaKm2.toFixed(1)} km² · ~${estimatedPixels.toLocaleString()} piksel, 30 m). ${MAX_AREA_KM2} km² limiti doirasida ishlanmoqda.`
          : `Large area (${areaKm2.toFixed(1)} km² · ~${estimatedPixels.toLocaleString()} pixels at 30 m). Processing within the ${MAX_AREA_KM2} km² limit.`;
    return {
      state: 'warning',
      areaKm2,
      estimatedPixels,
      message,
    };
  }
  const message =
    lang === 'ru'
      ? `Площадь ${areaKm2.toFixed(2)} км² (~${estimatedPixels.toLocaleString()} пикс. 30 м).`
      : lang === 'uz'
        ? `Maydon ${areaKm2.toFixed(2)} km² (~${estimatedPixels.toLocaleString()} piksel, 30 m).`
        : `Area ${areaKm2.toFixed(2)} km² (~${estimatedPixels.toLocaleString()} pixels at 30 m).`;
  return {
    state: 'nominal',
    areaKm2,
    estimatedPixels,
    message,
  };
}

export function createBoxVertices(
  south: number,
  west: number,
  north: number,
  east: number
): LatLngPoint[] {
  return [
    { lat: south, lon: west },
    { lat: north, lon: west },
    { lat: north, lon: east },
    { lat: south, lon: east },
  ];
}

export function getBboxFromVertices(
  vertices: LatLngPoint[]
): [number, number, number, number] {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const v of vertices) {
    if (v.lon < minLon) minLon = v.lon;
    if (v.lon > maxLon) maxLon = v.lon;
    if (v.lat < minLat) minLat = v.lat;
    if (v.lat > maxLat) maxLat = v.lat;
  }
  return [minLon, minLat, maxLon, maxLat];
}

export function pointInPolygon(
  lat: number,
  lon: number,
  vertices: LatLngPoint[]
): boolean {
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

export function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

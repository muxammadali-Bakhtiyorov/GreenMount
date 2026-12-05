import type { NdviAnalyzeResult } from '../types/ndvi';
import type { RiskTier, ShapeRiskAnalysis } from '../types/risk2030';
import type { ClientMlRiskResult, ClientScoredPixel } from './mlModel2030';

export type HotspotCauseHint =
  | 'protected_core_alert'
  | 'settlement_edge'
  | 'cropland_pressure'
  | 'moisture_stress'
  | 'general_risk';

export interface LocalizedHotspot {
  id: string;
  rank: number;
  centerLat: number;
  centerLon: number;
  pixelCount: number;
  estimatedAreaHa: number;
  peakRisk: number;
  meanRisk: number;
  meanNdvi: number;
  meanNdmi?: number;
  dominantTier: 'High' | 'Elevated';
  elevationM?: number;
  slopeDeg?: number;
  distSettlementM?: number;
  distCroplandM?: number;
  protectedFlag?: number;
  causeHint: HotspotCauseHint;
}

export interface FieldRouteResult {
  waypoints: LocalizedHotspot[];
  legDistancesKm: number[];
  totalDistanceKm: number;
}

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLon / 2) ** 2;
  return (2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)))) / 1000;
}

function inferCauseHint(params: {
  protectedFlag?: number;
  distSettlementM?: number;
  distCroplandM?: number;
  meanNdmi?: number;
}): HotspotCauseHint {
  if (params.protectedFlag === 1) return 'protected_core_alert';
  if (
    params.distSettlementM !== undefined &&
    params.distSettlementM <= 1000 &&
    (params.distCroplandM === undefined || params.distSettlementM <= params.distCroplandM)
  ) {
    return 'settlement_edge';
  }
  if (params.distCroplandM !== undefined && params.distCroplandM <= 700) {
    return 'cropland_pressure';
  }
  if (params.meanNdmi !== undefined && params.meanNdmi < -0.03) {
    return 'moisture_stress';
  }
  return 'general_risk';
}

/**
 * Cluster High and Elevated pixels from client-side 30 m ML raster into
 * distinct localized hotspots ranked by peak risk and cluster size.
 */
export function extractHotspotsFromClientMl(
  clientRisk: ClientMlRiskResult,
  ndviResult: NdviAnalyzeResult | null,
  maxHotspots = 10
): LocalizedHotspot[] {
  const { width, height, bbox, scores, tiers, samplePixels, scoredPixels } = clientRisk;
  if (width <= 0 || height <= 0 || scores.length === 0) return [];

  const [minLon, minLat, maxLon, maxLat] = bbox;
  const ndviArr = ndviResult?.status === 'ok' ? ndviResult.raster.ndvi : [];
  const ndmiArr = ndviResult?.status === 'ok' && ndviResult.raster.ndmi ? ndviResult.raster.ndmi : [];
  const areaHaTotal = ndviResult?.status === 'ok' ? ndviResult.meta.areaHa : 0;
  const haPerPixel =
    areaHaTotal > 0 && clientRisk.totalValidPixels > 0
      ? areaHaTotal / clientRisk.totalValidPixels
      : 0.09;

  // Map samplePixels by approximate grid key so we can attach R2 terrain & distances
  const sampleByCell = new Map<number, ClientScoredPixel>();
  for (const sp of samplePixels) {
    const col = Math.min(width - 1, Math.max(0, Math.floor(((sp.lon - minLon) / (maxLon - minLon)) * width)));
    const row = Math.min(height - 1, Math.max(0, Math.floor(((maxLat - sp.lat) / (maxLat - minLat)) * height)));
    sampleByCell.set(row * width + col, sp);
  }

  const preferHighOnly = clientRisk.tierCounts.High >= 4 || scoredPixels === 0;
  const visited = new Uint8Array(width * height);
  const clusters: LocalizedHotspot[] = [];

  const isTargetTier = (t: RiskTier | null): t is 'High' | 'Elevated' =>
    preferHighOnly ? t === 'High' : t === 'High' || t === 'Elevated';

  const dr = [-1, -1, -1, 0, 0, 1, 1, 1];
  const dc = [-1, 0, 1, -1, 1, -1, 0, 1];

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const startIdx = r * width + c;
      if (visited[startIdx] || !isTargetTier(tiers[startIdx])) continue;

      const queue: number[] = [startIdx];
      visited[startIdx] = 1;

      let sumLon = 0;
      let sumLat = 0;
      let sumRisk = 0;
      let peakRisk = -Infinity;
      let sumNdvi = 0;
      let cntNdvi = 0;
      let sumNdmi = 0;
      let cntNdmi = 0;
      let highCount = 0;
      let sumElev = 0;
      let cntElev = 0;
      let sumSlope = 0;
      let cntSlope = 0;
      let sumDs = 0;
      let cntDs = 0;
      let sumDc = 0;
      let cntDc = 0;
      let protMax = 0;
      let hasProt = false;

      let head = 0;
      while (head < queue.length) {
        const idx = queue[head++];
        const row = Math.floor(idx / width);
        const col = idx % width;
        const sc = scores[idx] ?? 0;
        if (tiers[idx] === 'High') highCount++;
        if (sc > peakRisk) peakRisk = sc;
        sumRisk += sc;

        const lon = minLon + ((col + 0.5) / width) * (maxLon - minLon);
        const lat = maxLat - ((row + 0.5) / height) * (maxLat - minLat);
        sumLon += lon;
        sumLat += lat;

        const nv = ndviArr[idx];
        if (typeof nv === 'number' && Number.isFinite(nv)) {
          sumNdvi += nv;
          cntNdvi++;
        }
        const mv = ndmiArr[idx];
        if (typeof mv === 'number' && Number.isFinite(mv)) {
          sumNdmi += mv;
          cntNdmi++;
        }

        const sp = sampleByCell.get(idx);
        if (sp) {
          if (sp.elevation !== undefined) {
            sumElev += sp.elevation;
            cntElev++;
          }
          if (sp.slope !== undefined) {
            sumSlope += sp.slope;
            cntSlope++;
          }
          if (sp.dist_settlement_m !== undefined) {
            sumDs += sp.dist_settlement_m;
            cntDs++;
          }
          if (sp.dist_cropland_m !== undefined) {
            sumDc += sp.dist_cropland_m;
            cntDc++;
          }
          if (sp.protected_flag !== undefined) {
            hasProt = true;
            if (sp.protected_flag > protMax) protMax = sp.protected_flag;
          }
        }

        for (let k = 0; k < 8; k++) {
          const nr = row + dr[k];
          const nc = col + dc[k];
          if (nr < 0 || nr >= height || nc < 0 || nc >= width) continue;
          const nIdx = nr * width + nc;
          if (!visited[nIdx] && isTargetTier(tiers[nIdx])) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }

      const pxCount = queue.length;
      const meanNdmi = cntNdmi > 0 ? Number((sumNdmi / cntNdmi).toFixed(3)) : undefined;
      const distSettlementM = cntDs > 0 ? Math.round(sumDs / cntDs) : undefined;
      const distCroplandM = cntDc > 0 ? Math.round(sumDc / cntDc) : undefined;
      const protectedFlag = hasProt ? protMax : undefined;

      clusters.push({
        id: `hs-${clusters.length + 1}`,
        rank: 0,
        centerLon: Number((sumLon / pxCount).toFixed(5)),
        centerLat: Number((sumLat / pxCount).toFixed(5)),
        pixelCount: pxCount,
        estimatedAreaHa: Number((pxCount * haPerPixel).toFixed(2)),
        peakRisk: Number(peakRisk.toFixed(4)),
        meanRisk: Number((sumRisk / pxCount).toFixed(4)),
        meanNdvi: cntNdvi > 0 ? Number((sumNdvi / cntNdvi).toFixed(3)) : 0,
        ...(meanNdmi !== undefined ? { meanNdmi } : {}),
        dominantTier: highCount > 0 ? 'High' : 'Elevated',
        ...(cntElev > 0 ? { elevationM: Math.round(sumElev / cntElev) } : {}),
        ...(cntSlope > 0 ? { slopeDeg: Math.round(sumSlope / cntSlope) } : {}),
        ...(distSettlementM !== undefined ? { distSettlementM } : {}),
        ...(distCroplandM !== undefined ? { distCroplandM } : {}),
        ...(protectedFlag !== undefined ? { protectedFlag } : {}),
        causeHint: inferCauseHint({
          protectedFlag,
          distSettlementM,
          distCroplandM,
          meanNdmi,
        }),
      });
    }
  }

  // Merge clusters closer than 180 m so scattered 10–30m speckles become clean field stops
  const merged: LocalizedHotspot[] = [];
  clusters.sort((a, b) => b.pixelCount * b.peakRisk - a.pixelCount * a.peakRisk);

  for (const c of clusters) {
    const existing = merged.find(
      (m) => haversineDistanceKm(m.centerLat, m.centerLon, c.centerLat, c.centerLon) < 0.18
    );
    if (!existing) {
      merged.push({ ...c });
    } else {
      const totalPx = existing.pixelCount + c.pixelCount;
      existing.centerLat = Number(
        ((existing.centerLat * existing.pixelCount + c.centerLat * c.pixelCount) / totalPx).toFixed(5)
      );
      existing.centerLon = Number(
        ((existing.centerLon * existing.pixelCount + c.centerLon * c.pixelCount) / totalPx).toFixed(5)
      );
      existing.meanRisk = Number(
        ((existing.meanRisk * existing.pixelCount + c.meanRisk * c.pixelCount) / totalPx).toFixed(4)
      );
      existing.peakRisk = Math.max(existing.peakRisk, c.peakRisk);
      existing.estimatedAreaHa = Number((existing.estimatedAreaHa + c.estimatedAreaHa).toFixed(2));
      existing.pixelCount = totalPx;
      if (c.dominantTier === 'High') existing.dominantTier = 'High';
    }
  }

  merged.sort((a, b) => {
    if (a.dominantTier !== b.dominantTier) return a.dominantTier === 'High' ? -1 : 1;
    const scoreA = a.peakRisk * 0.65 + Math.min(1, a.pixelCount / 25) * 0.35;
    const scoreB = b.peakRisk * 0.65 + Math.min(1, b.pixelCount / 25) * 0.35;
    return scoreB - scoreA;
  });

  return merged.slice(0, maxHotspots).map((h, i) => ({
    ...h,
    id: `hs-roi-${i + 1}`,
    rank: i + 1,
  }));
}

/**
 * Group High-tier hotspot pixels inside an atlas region ROI into distinct
 * localized field inspection stops (~250 m radius clustering).
 */
export function extractHotspotsFromAtlas(
  shapeAnalysis: ShapeRiskAnalysis,
  ndviResult: NdviAnalyzeResult | null,
  maxHotspots = 10
): LocalizedHotspot[] {
  const pixels = shapeAnalysis.highRiskPixels;
  if (pixels.length === 0) return [];

  const sorted = [...pixels].sort((a, b) => b.risk_score - a.risk_score);
  const visited = new Uint8Array(sorted.length);
  const clusters: LocalizedHotspot[] = [];
  const meanNdmiArea = ndviResult?.ndmiStats?.mean;

  for (let i = 0; i < sorted.length; i++) {
    if (visited[i]) continue;
    visited[i] = 1;
    const seed = sorted[i];
    const members = [seed];

    for (let j = i + 1; j < sorted.length; j++) {
      if (visited[j]) continue;
      if (haversineDistanceKm(seed.lat, seed.lon, sorted[j].lat, sorted[j].lon) <= 0.25) {
        visited[j] = 1;
        members.push(sorted[j]);
      }
    }

    let sumLat = 0;
    let sumLon = 0;
    let sumRisk = 0;
    let sumNdvi = 0;
    let peakRisk = 0;
    for (const m of members) {
      sumLat += m.lat;
      sumLon += m.lon;
      sumRisk += m.risk_score;
      sumNdvi += m.ndvi2025;
      if (m.risk_score > peakRisk) peakRisk = m.risk_score;
    }

    const n = members.length;
    clusters.push({
      id: `hs-atlas-${clusters.length + 1}`,
      rank: 0,
      centerLat: Number((sumLat / n).toFixed(5)),
      centerLon: Number((sumLon / n).toFixed(5)),
      pixelCount: n,
      estimatedAreaHa: Number((n * 0.09).toFixed(2)),
      peakRisk: Number(peakRisk.toFixed(4)),
      meanRisk: Number((sumRisk / n).toFixed(4)),
      meanNdvi: Number((sumNdvi / n).toFixed(3)),
      ...(meanNdmiArea !== undefined ? { meanNdmi: meanNdmiArea } : {}),
      dominantTier: 'High',
      causeHint:
        meanNdmiArea !== undefined && meanNdmiArea < -0.03 ? 'moisture_stress' : 'general_risk',
    });
  }

  clusters.sort((a, b) => b.pixelCount * b.peakRisk - a.pixelCount * a.peakRisk);
  return clusters.slice(0, maxHotspots).map((h, i) => ({
    ...h,
    id: `hs-atlas-${i + 1}`,
    rank: i + 1,
  }));
}

/**
 * Nearest-neighbor + 2-opt TSP route builder for field inspection waypoints.
 */
export function buildFieldRoute(hotspots: LocalizedHotspot[]): FieldRouteResult {
  if (hotspots.length <= 1) {
    return {
      waypoints: [...hotspots],
      legDistancesKm: [],
      totalDistanceKm: 0,
    };
  }

  // Start at the hotspot closest to settlement access (if known) else westernmost stop
  let startIdx = 0;
  let bestStartScore = Infinity;
  for (let i = 0; i < hotspots.length; i++) {
    const ds = hotspots[i].distSettlementM;
    const score = ds !== undefined ? ds : hotspots[i].centerLon * 1000;
    if (score < bestStartScore) {
      bestStartScore = score;
      startIdx = i;
    }
  }

  const remaining = new Set<number>(hotspots.map((_, i) => i));
  const order: number[] = [startIdx];
  remaining.delete(startIdx);

  while (remaining.size > 0) {
    const prev = hotspots[order[order.length - 1]];
    let nearest = -1;
    let bestD = Infinity;
    for (const idx of remaining) {
      const d = haversineDistanceKm(
        prev.centerLat,
        prev.centerLon,
        hotspots[idx].centerLat,
        hotspots[idx].centerLon
      );
      if (d < bestD) {
        bestD = d;
        nearest = idx;
      }
    }
    if (nearest === -1) break;
    order.push(nearest);
    remaining.delete(nearest);
  }

  // 2-opt improvement (keep start fixed)
  const distBetween = (aIdx: number, bIdx: number) =>
    haversineDistanceKm(
      hotspots[aIdx].centerLat,
      hotspots[aIdx].centerLon,
      hotspots[bIdx].centerLat,
      hotspots[bIdx].centerLon
    );

  let improved = true;
  let passes = 0;
  while (improved && passes < 20) {
    improved = false;
    passes++;
    for (let i = 1; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const before =
          distBetween(order[i - 1], order[i]) +
          (j + 1 < order.length ? distBetween(order[j], order[j + 1]) : 0);
        const after =
          distBetween(order[i - 1], order[j]) +
          (j + 1 < order.length ? distBetween(order[i], order[j + 1]) : 0);
        if (after + 1e-4 < before) {
          let lo = i;
          let hi = j;
          while (lo < hi) {
            const tmp = order[lo];
            order[lo] = order[hi];
            order[hi] = tmp;
            lo++;
            hi--;
          }
          improved = true;
        }
      }
    }
  }

  const waypoints = order.map((idx) => hotspots[idx]);
  const legDistancesKm: number[] = [];
  let totalDistanceKm = 0;
  for (let i = 1; i < waypoints.length; i++) {
    const d = haversineDistanceKm(
      waypoints[i - 1].centerLat,
      waypoints[i - 1].centerLon,
      waypoints[i].centerLat,
      waypoints[i].centerLon
    );
    legDistancesKm.push(Number(d.toFixed(3)));
    totalDistanceKm += d;
  }

  return {
    waypoints,
    legDistancesKm,
    totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatHotspotDescription(h: LocalizedHotspot, stopNumber: number): string {
  const parts = [
    `Stop #${stopNumber} (Hotspot #${h.rank})`,
    `Tier: ${h.dominantTier}`,
    `Peak Risk: ${h.peakRisk.toFixed(3)} (Mean ${h.meanRisk.toFixed(3)})`,
    `Area: ~${h.estimatedAreaHa.toFixed(2)} ha (${h.pixelCount} px)`,
    `NDVI: ${h.meanNdvi.toFixed(2)}`,
  ];
  if (h.meanNdmi !== undefined) parts.push(`NDMI: ${h.meanNdmi.toFixed(2)}`);
  if (h.elevationM !== undefined) parts.push(`Elev: ${h.elevationM} m`);
  if (h.slopeDeg !== undefined) parts.push(`Slope: ${h.slopeDeg} deg`);
  if (h.distSettlementM !== undefined) parts.push(`Settlement dist: ${h.distSettlementM} m`);
  if (h.distCroplandM !== undefined) parts.push(`Cropland dist: ${h.distCroplandM} m`);
  if (h.protectedFlag === 1) parts.push('Inside Protected Area (WDPA)');
  return parts.join(' | ');
}

export function serializeFieldRouteToGpx(route: FieldRouteResult, areaName: string): string {
  const cleanName = escapeXml(areaName || 'GreenMount Field Check');
  const nowIso = new Date().toISOString();

  const wpts = route.waypoints
    .map((h, idx) => {
      const stopNo = idx + 1;
      const eleTag = h.elevationM !== undefined ? `<ele>${h.elevationM}</ele>` : '';
      return `  <wpt lat="${h.centerLat}" lon="${h.centerLon}">
    ${eleTag}<name>GM-${stopNo} (Rank #${h.rank} ${h.dominantTier})</name>
    <desc>${escapeXml(formatHotspotDescription(h, stopNo))}</desc>
  </wpt>`;
    })
    .join('\n');

  const rtePts = route.waypoints
    .map((h, idx) => {
      const stopNo = idx + 1;
      const eleTag = h.elevationM !== undefined ? `<ele>${h.elevationM}</ele>` : '';
      return `    <rtept lat="${h.centerLat}" lon="${h.centerLon}">
      ${eleTag}<name>Stop ${stopNo}</name>
    </rtept>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="GreenMount" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${cleanName}</name>
    <desc>Optimized field inspection route (${route.waypoints.length} hotspots, ${route.totalDistanceKm.toFixed(2)} km)</desc>
    <time>${nowIso}</time>
  </metadata>
${wpts}
  <rte>
    <name>${cleanName} Inspection Route</name>
${rtePts}
  </rte>
</gpx>`;
}

export function serializeFieldRouteToKml(route: FieldRouteResult, areaName: string): string {
  const cleanName = escapeXml(areaName || 'GreenMount Field Check');
  const placemarks = route.waypoints
    .map((h, idx) => {
      const stopNo = idx + 1;
      const alt = h.elevationM ?? 0;
      return `    <Placemark>
      <name>Stop ${stopNo} · Rank #${h.rank} (${h.dominantTier})</name>
      <description>${escapeXml(formatHotspotDescription(h, stopNo))}</description>
      <Point>
        <coordinates>${h.centerLon},${h.centerLat},${alt}</coordinates>
      </Point>
    </Placemark>`;
    })
    .join('\n');

  const lineCoords = route.waypoints
    .map((h) => `${h.centerLon},${h.centerLat},${h.elevationM ?? 0}`)
    .join(' ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${cleanName}</name>
    <description>GreenMount Field Inspection Route (${route.totalDistanceKm.toFixed(2)} km)</description>
    <Style id="routeLine">
      <LineStyle>
        <color>ff2626dc</color>
        <width>3</width>
      </LineStyle>
    </Style>
${placemarks}
    <Placemark>
      <name>Field Route (${route.totalDistanceKm.toFixed(2)} km)</name>
      <styleUrl>#routeLine</styleUrl>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${lineCoords}</coordinates>
      </LineString>
    </Placemark>
  </Document>
</kml>`;
}

export function serializeFieldRouteToGeoJson(route: FieldRouteResult, areaName: string): string {
  const features: Array<Record<string, unknown>> = route.waypoints.map((h, idx) => ({
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: [h.centerLon, h.centerLat],
    },
    properties: {
      stop_order: idx + 1,
      hotspot_rank: h.rank,
      dominant_tier: h.dominantTier,
      peak_risk: h.peakRisk,
      mean_risk: h.meanRisk,
      estimated_area_ha: h.estimatedAreaHa,
      pixel_count: h.pixelCount,
      mean_ndvi: h.meanNdvi,
      mean_ndmi: h.meanNdmi ?? null,
      elevation_m: h.elevationM ?? null,
      slope_deg: h.slopeDeg ?? null,
      dist_settlement_m: h.distSettlementM ?? null,
      dist_cropland_m: h.distCroplandM ?? null,
      protected_flag: h.protectedFlag ?? null,
      cause_hint: h.causeHint,
    },
  }));

  if (route.waypoints.length >= 2) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: route.waypoints.map((h) => [h.centerLon, h.centerLat]),
      },
      properties: {
        name: `${areaName || 'GreenMount'} Field Route`,
        total_distance_km: route.totalDistanceKm,
        stops: route.waypoints.length,
      },
    });
  }

  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

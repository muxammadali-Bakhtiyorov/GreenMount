import type { NdviAnalyzeResult } from '../types/ndvi';
import type { RiskTier, ShapeRiskAnalysis } from '../types/risk2030';
import type { CogCovariateGrid } from './cogCovariates';
import type { ClientMlRiskResult, ClientScoredPixel } from './mlModel2030';

export type HotspotCauseHint =
  | 'protected_core_alert'
  | 'settlement_edge'
  | 'cropland_pressure'
  | 'riparian_encroachment'
  | 'hydrological_drying'
  | 'road_proximity'
  | 'vpd_drought_lag'
  | 'sar_structural_drop'
  | 'moisture_stress'
  | 'steep_slope_radiation'
  | 'arid_degradation'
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
  distWaterM?: number;
  distRoadsM?: number;
  s1VhVvDb?: number;
  springVpdKpa?: number;
  springPrecipMm?: number;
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
  distWaterM?: number;
  distRoadsM?: number;
  s1VhVvDb?: number;
  springVpdKpa?: number;
  springPrecipMm?: number;
  meanNdmi?: number;
  meanNdvi?: number;
  elevationM?: number;
  slopeDeg?: number;
}): HotspotCauseHint {
  const {
    protectedFlag,
    distSettlementM,
    distCroplandM,
    distWaterM,
    distRoadsM,
    s1VhVvDb,
    springVpdKpa,
    springPrecipMm,
    meanNdmi,
    meanNdvi,
    elevationM,
    slopeDeg,
  } = params;

  const isLowlandFloodplain =
    elevationM !== undefined && elevationM < 520 && (meanNdvi ?? 0) >= 0.25;
  const isMontane = elevationM !== undefined && elevationM >= 900;
  const isAridSparse = (meanNdvi ?? 1) < 0.35 && !isMontane;

  if (isLowlandFloodplain) {
    if (
      distWaterM !== undefined &&
      distWaterM > 1500 &&
      (meanNdmi === undefined || meanNdmi < 0.02)
    ) {
      return 'hydrological_drying';
    }
    if (
      distCroplandM !== undefined &&
      distCroplandM <= 1000 &&
      (distSettlementM === undefined || distCroplandM <= distSettlementM)
    ) {
      return 'riparian_encroachment';
    }
    if (distRoadsM !== undefined && distRoadsM <= 450) {
      return 'road_proximity';
    }
    if (distSettlementM !== undefined && distSettlementM <= 1000) {
      return 'settlement_edge';
    }
    if (meanNdmi !== undefined && meanNdmi < -0.02) {
      return 'moisture_stress';
    }
    if (s1VhVvDb !== undefined && s1VhVvDb <= -9.5) {
      return 'sar_structural_drop';
    }
    if (distCroplandM !== undefined && distCroplandM <= 1500) {
      return 'riparian_encroachment';
    }
  } else if (isMontane) {
    if (
      distSettlementM !== undefined &&
      distSettlementM <= 1000 &&
      (distCroplandM === undefined || distSettlementM <= distCroplandM)
    ) {
      return 'settlement_edge';
    }
    if (distRoadsM !== undefined && distRoadsM <= 500) {
      return 'road_proximity';
    }
    if (distCroplandM !== undefined && distCroplandM <= 700) {
      return 'cropland_pressure';
    }
    if (
      springVpdKpa !== undefined &&
      springVpdKpa >= 0.85 &&
      (springPrecipMm === undefined || springPrecipMm <= 120)
    ) {
      return 'vpd_drought_lag';
    }
    if (meanNdmi !== undefined && meanNdmi < -0.03) {
      return 'moisture_stress';
    }
    if (s1VhVvDb !== undefined && s1VhVvDb <= -9.0) {
      return 'sar_structural_drop';
    }
    if (slopeDeg !== undefined && slopeDeg >= 15) {
      return 'steep_slope_radiation';
    }
  } else if (isAridSparse) {
    if (
      distSettlementM !== undefined &&
      distSettlementM <= 1500 &&
      (distCroplandM === undefined || distSettlementM <= distCroplandM)
    ) {
      return 'settlement_edge';
    }
    if (distRoadsM !== undefined && distRoadsM <= 800) {
      return 'road_proximity';
    }
    if (s1VhVvDb !== undefined && s1VhVvDb <= -10.5) {
      return 'sar_structural_drop';
    }
    if (
      (springVpdKpa !== undefined && springVpdKpa >= 0.9) ||
      (springPrecipMm !== undefined && springPrecipMm <= 65)
    ) {
      return 'vpd_drought_lag';
    }
    if (distCroplandM !== undefined && distCroplandM <= 700) {
      return 'cropland_pressure';
    }
    if (meanNdmi !== undefined && meanNdmi < -0.08) {
      return 'moisture_stress';
    }
    return 'arid_degradation';
  }

  if (
    distSettlementM !== undefined &&
    distSettlementM <= 1000 &&
    (distCroplandM === undefined || distSettlementM <= distCroplandM)
  ) {
    return 'settlement_edge';
  }
  if (distRoadsM !== undefined && distRoadsM <= 500) {
    return 'road_proximity';
  }
  if (distCroplandM !== undefined && distCroplandM <= 700) {
    return 'cropland_pressure';
  }
  if (
    (springVpdKpa !== undefined && springVpdKpa >= 0.9) ||
    (springPrecipMm !== undefined && springPrecipMm <= 70)
  ) {
    return 'vpd_drought_lag';
  }
  if (meanNdmi !== undefined && meanNdmi < -0.03) {
    return 'moisture_stress';
  }
  if (s1VhVvDb !== undefined && s1VhVvDb <= -9.5) {
    return 'sar_structural_drop';
  }
  if (slopeDeg !== undefined && slopeDeg >= 15) {
    return 'steep_slope_radiation';
  }
  if (protectedFlag === 1) return 'protected_core_alert';
  return 'general_risk';
}

/**
 * Cluster High and Elevated pixels from client-side 30 m ML raster into
 * distinct localized hotspots ranked by peak risk and cluster size.
 */
export function extractHotspotsFromClientMl(
  clientRisk: ClientMlRiskResult,
  ndviResult: NdviAnalyzeResult | null,
  maxHotspots = 10,
  covariates: CogCovariateGrid | null = null
): LocalizedHotspot[] {
  const { width, height, bbox, scores, tiers, samplePixels, scoredPixels } = clientRisk;
  if (width <= 0 || height <= 0 || scores.length === 0) return [];
  const hasCov = Boolean(covariates && covariates.width === width && covariates.height === height);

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
      let sumDw = 0;
      let cntDw = 0;
      let sumDr = 0;
      let cntDr = 0;
      let sumS1 = 0;
      let cntS1 = 0;
      let sumVpd = 0;
      let cntVpd = 0;
      let sumPrecip = 0;
      let cntPrecip = 0;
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

        if (hasCov && covariates) {
          const elevV = covariates.elevation[idx];
          if (Number.isFinite(elevV)) {
            sumElev += elevV;
            cntElev++;
          }
          const slopeV = covariates.slope[idx];
          if (Number.isFinite(slopeV)) {
            sumSlope += slopeV;
            cntSlope++;
          }
          const dsV = covariates.dist_settlement_m[idx];
          if (Number.isFinite(dsV)) {
            sumDs += dsV;
            cntDs++;
          }
          const dcV = covariates.dist_cropland_m[idx];
          if (Number.isFinite(dcV)) {
            sumDc += dcV;
            cntDc++;
          }
          const dwV = covariates.dist_water_m?.[idx];
          if (dwV !== undefined && Number.isFinite(dwV)) {
            sumDw += dwV;
            cntDw++;
          }
          const drV = covariates.dist_roads_m?.[idx];
          if (drV !== undefined && Number.isFinite(drV)) {
            sumDr += drV;
            cntDr++;
          }
          const s1V = covariates.s1_vh_vv_db?.[idx];
          if (s1V !== undefined && Number.isFinite(s1V)) {
            sumS1 += s1V;
            cntS1++;
          }
          const vpdV = covariates.spring_vpd_kpa?.[idx];
          if (vpdV !== undefined && Number.isFinite(vpdV)) {
            sumVpd += vpdV;
            cntVpd++;
          }
          const prV = covariates.spring_precip_mm?.[idx];
          if (prV !== undefined && Number.isFinite(prV)) {
            sumPrecip += prV;
            cntPrecip++;
          }
          const pV = covariates.protected_flag[idx];
          if (Number.isFinite(pV)) {
            hasProt = true;
            if (pV > protMax) protMax = pV;
          }
        } else {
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
            if (sp.dist_water_m !== undefined) {
              sumDw += sp.dist_water_m;
              cntDw++;
            }
            if (sp.dist_roads_m !== undefined) {
              sumDr += sp.dist_roads_m;
              cntDr++;
            }
            if (sp.s1_vh_vv_db !== undefined) {
              sumS1 += sp.s1_vh_vv_db;
              cntS1++;
            }
            if (sp.spring_vpd_kpa !== undefined) {
              sumVpd += sp.spring_vpd_kpa;
              cntVpd++;
            }
            if (sp.spring_precip_mm !== undefined) {
              sumPrecip += sp.spring_precip_mm;
              cntPrecip++;
            }
            if (sp.protected_flag !== undefined) {
              hasProt = true;
              if (sp.protected_flag > protMax) protMax = sp.protected_flag;
            }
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
      const clusterMeanNdvi = cntNdvi > 0 ? Number((sumNdvi / cntNdvi).toFixed(3)) : 0;
      const meanNdmi = cntNdmi > 0 ? Number((sumNdmi / cntNdmi).toFixed(3)) : undefined;
      const elevationM = cntElev > 0 ? Math.round(sumElev / cntElev) : undefined;
      const slopeDeg = cntSlope > 0 ? Math.round(sumSlope / cntSlope) : undefined;
      const distSettlementM = cntDs > 0 ? Math.round(sumDs / cntDs) : undefined;
      const distCroplandM = cntDc > 0 ? Math.round(sumDc / cntDc) : undefined;
      const distWaterM = cntDw > 0 ? Math.round(sumDw / cntDw) : undefined;
      const distRoadsM = cntDr > 0 ? Math.round(sumDr / cntDr) : undefined;
      const s1VhVvDb = cntS1 > 0 ? Number((sumS1 / cntS1).toFixed(2)) : undefined;
      const springVpdKpa = cntVpd > 0 ? Number((sumVpd / cntVpd).toFixed(2)) : undefined;
      const springPrecipMm = cntPrecip > 0 ? Math.round(sumPrecip / cntPrecip) : undefined;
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
        meanNdvi: clusterMeanNdvi,
        ...(meanNdmi !== undefined ? { meanNdmi } : {}),
        dominantTier: highCount > 0 ? 'High' : 'Elevated',
        ...(elevationM !== undefined ? { elevationM } : {}),
        ...(slopeDeg !== undefined ? { slopeDeg } : {}),
        ...(distSettlementM !== undefined ? { distSettlementM } : {}),
        ...(distCroplandM !== undefined ? { distCroplandM } : {}),
        ...(distWaterM !== undefined ? { distWaterM } : {}),
        ...(distRoadsM !== undefined ? { distRoadsM } : {}),
        ...(s1VhVvDb !== undefined ? { s1VhVvDb } : {}),
        ...(springVpdKpa !== undefined ? { springVpdKpa } : {}),
        ...(springPrecipMm !== undefined ? { springPrecipMm } : {}),
        ...(protectedFlag !== undefined ? { protectedFlag } : {}),
        causeHint: inferCauseHint({
          protectedFlag,
          distSettlementM,
          distCroplandM,
          distWaterM,
          distRoadsM,
          s1VhVvDb,
          springVpdKpa,
          springPrecipMm,
          meanNdmi,
          meanNdvi: clusterMeanNdvi,
          elevationM,
          slopeDeg,
        }),
      });
    }
  }

  // Merge clusters closer than 180 m so scattered 10–30m speckles become clean field stops
  interface MergeAccum {
    hotspot: LocalizedHotspot;
    elevSum: number;
    elevWeight: number;
    slopeSum: number;
    slopeWeight: number;
    dsSum: number;
    dsWeight: number;
    dcSum: number;
    dcWeight: number;
    dwSum: number;
    dwWeight: number;
    drSum: number;
    drWeight: number;
    s1Sum: number;
    s1Weight: number;
    vpdSum: number;
    vpdWeight: number;
    precipSum: number;
    precipWeight: number;
    ndviSum: number;
    ndviWeight: number;
    ndmiSum: number;
    ndmiWeight: number;
  }

  const accums: MergeAccum[] = [];
  clusters.sort((a, b) => b.pixelCount * b.peakRisk - a.pixelCount * a.peakRisk);

  for (const c of clusters) {
    const match = accums.find(
      (a) =>
        haversineDistanceKm(a.hotspot.centerLat, a.hotspot.centerLon, c.centerLat, c.centerLon) <
        0.18
    );
    if (!match) {
      const w = Math.max(1, c.pixelCount);
      accums.push({
        hotspot: { ...c },
        elevSum: c.elevationM !== undefined ? c.elevationM * w : 0,
        elevWeight: c.elevationM !== undefined ? w : 0,
        slopeSum: c.slopeDeg !== undefined ? c.slopeDeg * w : 0,
        slopeWeight: c.slopeDeg !== undefined ? w : 0,
        dsSum: c.distSettlementM !== undefined ? c.distSettlementM * w : 0,
        dsWeight: c.distSettlementM !== undefined ? w : 0,
        dcSum: c.distCroplandM !== undefined ? c.distCroplandM * w : 0,
        dcWeight: c.distCroplandM !== undefined ? w : 0,
        dwSum: c.distWaterM !== undefined ? c.distWaterM * w : 0,
        dwWeight: c.distWaterM !== undefined ? w : 0,
        drSum: c.distRoadsM !== undefined ? c.distRoadsM * w : 0,
        drWeight: c.distRoadsM !== undefined ? w : 0,
        s1Sum: c.s1VhVvDb !== undefined ? c.s1VhVvDb * w : 0,
        s1Weight: c.s1VhVvDb !== undefined ? w : 0,
        vpdSum: c.springVpdKpa !== undefined ? c.springVpdKpa * w : 0,
        vpdWeight: c.springVpdKpa !== undefined ? w : 0,
        precipSum: c.springPrecipMm !== undefined ? c.springPrecipMm * w : 0,
        precipWeight: c.springPrecipMm !== undefined ? w : 0,
        ndviSum: c.meanNdvi * w,
        ndviWeight: w,
        ndmiSum: c.meanNdmi !== undefined ? c.meanNdmi * w : 0,
        ndmiWeight: c.meanNdmi !== undefined ? w : 0,
      });
    } else {
      const existing = match.hotspot;
      const wOld = Math.max(1, existing.pixelCount);
      const wNew = Math.max(1, c.pixelCount);
      const totalPx = existing.pixelCount + c.pixelCount;

      existing.centerLat = Number(
        ((existing.centerLat * wOld + c.centerLat * wNew) / (wOld + wNew)).toFixed(5)
      );
      existing.centerLon = Number(
        ((existing.centerLon * wOld + c.centerLon * wNew) / (wOld + wNew)).toFixed(5)
      );
      existing.meanRisk = Number(
        ((existing.meanRisk * wOld + c.meanRisk * wNew) / (wOld + wNew)).toFixed(4)
      );
      existing.peakRisk = Math.max(existing.peakRisk, c.peakRisk);
      existing.estimatedAreaHa = Number((existing.estimatedAreaHa + c.estimatedAreaHa).toFixed(2));
      existing.pixelCount = totalPx;
      if (c.dominantTier === 'High') existing.dominantTier = 'High';

      if (c.elevationM !== undefined) {
        match.elevSum += c.elevationM * wNew;
        match.elevWeight += wNew;
      }
      if (match.elevWeight > 0) {
        existing.elevationM = Math.round(match.elevSum / match.elevWeight);
      }

      if (c.slopeDeg !== undefined) {
        match.slopeSum += c.slopeDeg * wNew;
        match.slopeWeight += wNew;
      }
      if (match.slopeWeight > 0) {
        existing.slopeDeg = Math.round(match.slopeSum / match.slopeWeight);
      }

      if (c.distSettlementM !== undefined) {
        match.dsSum += c.distSettlementM * wNew;
        match.dsWeight += wNew;
      }
      if (match.dsWeight > 0) {
        existing.distSettlementM = Math.round(match.dsSum / match.dsWeight);
      }

      if (c.distCroplandM !== undefined) {
        match.dcSum += c.distCroplandM * wNew;
        match.dcWeight += wNew;
      }
      if (match.dcWeight > 0) {
        existing.distCroplandM = Math.round(match.dcSum / match.dcWeight);
      }

      if (c.distWaterM !== undefined) {
        match.dwSum += c.distWaterM * wNew;
        match.dwWeight += wNew;
      }
      if (match.dwWeight > 0) {
        existing.distWaterM = Math.round(match.dwSum / match.dwWeight);
      }

      if (c.distRoadsM !== undefined) {
        match.drSum += c.distRoadsM * wNew;
        match.drWeight += wNew;
      }
      if (match.drWeight > 0) {
        existing.distRoadsM = Math.round(match.drSum / match.drWeight);
      }

      if (c.s1VhVvDb !== undefined) {
        match.s1Sum += c.s1VhVvDb * wNew;
        match.s1Weight += wNew;
      }
      if (match.s1Weight > 0) {
        existing.s1VhVvDb = Number((match.s1Sum / match.s1Weight).toFixed(2));
      }

      if (c.springVpdKpa !== undefined) {
        match.vpdSum += c.springVpdKpa * wNew;
        match.vpdWeight += wNew;
      }
      if (match.vpdWeight > 0) {
        existing.springVpdKpa = Number((match.vpdSum / match.vpdWeight).toFixed(2));
      }

      if (c.springPrecipMm !== undefined) {
        match.precipSum += c.springPrecipMm * wNew;
        match.precipWeight += wNew;
      }
      if (match.precipWeight > 0) {
        existing.springPrecipMm = Math.round(match.precipSum / match.precipWeight);
      }

      match.ndviSum += c.meanNdvi * wNew;
      match.ndviWeight += wNew;
      existing.meanNdvi = Number((match.ndviSum / match.ndviWeight).toFixed(3));

      if (c.meanNdmi !== undefined) {
        match.ndmiSum += c.meanNdmi * wNew;
        match.ndmiWeight += wNew;
      }
      if (match.ndmiWeight > 0) {
        existing.meanNdmi = Number((match.ndmiSum / match.ndmiWeight).toFixed(3));
      }

      if (existing.protectedFlag !== undefined || c.protectedFlag !== undefined) {
        existing.protectedFlag = Math.max(existing.protectedFlag ?? 0, c.protectedFlag ?? 0);
      }

      existing.causeHint = inferCauseHint({
        protectedFlag: existing.protectedFlag,
        distSettlementM: existing.distSettlementM,
        distCroplandM: existing.distCroplandM,
        distWaterM: existing.distWaterM,
        distRoadsM: existing.distRoadsM,
        s1VhVvDb: existing.s1VhVvDb,
        springVpdKpa: existing.springVpdKpa,
        springPrecipMm: existing.springPrecipMm,
        meanNdmi: existing.meanNdmi,
        meanNdvi: existing.meanNdvi,
        elevationM: existing.elevationM,
        slopeDeg: existing.slopeDeg,
      });
    }
  }

  const merged: LocalizedHotspot[] = accums.map((a) => a.hotspot);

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
    const clusterMeanNdvi = Number((sumNdvi / n).toFixed(3));
    const seedRegion: string = seed.region;
    let atlasCause: HotspotCauseHint = 'general_risk';
    if (seedRegion === 'tugai_amudarya') {
      atlasCause =
        meanNdmiArea !== undefined && meanNdmiArea < -0.02
          ? 'moisture_stress'
          : 'riparian_encroachment';
    } else if (seedRegion === 'kyzylkum_saxaul' || clusterMeanNdvi < 0.35) {
      atlasCause =
        meanNdmiArea !== undefined && meanNdmiArea < -0.08
          ? 'moisture_stress'
          : 'arid_degradation';
    } else if (meanNdmiArea !== undefined && meanNdmiArea < -0.03) {
      atlasCause = 'moisture_stress';
    }

    clusters.push({
      id: `hs-atlas-${clusters.length + 1}`,
      rank: 0,
      centerLat: Number((sumLat / n).toFixed(5)),
      centerLon: Number((sumLon / n).toFixed(5)),
      pixelCount: n,
      estimatedAreaHa: Number((n * 0.09).toFixed(2)),
      peakRisk: Number(peakRisk.toFixed(4)),
      meanRisk: Number((sumRisk / n).toFixed(4)),
      meanNdvi: clusterMeanNdvi,
      ...(meanNdmiArea !== undefined ? { meanNdmi: meanNdmiArea } : {}),
      dominantTier: 'High',
      causeHint: atlasCause,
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
 * Field inspection route builder ordered strictly by priority rank (#1 -> #2 -> ...),
 * so waypoint order on the map, sidebar list, and GPS exports use a single unified number.
 */
export function buildFieldRoute(hotspots: LocalizedHotspot[]): FieldRouteResult {
  const waypoints = [...hotspots].sort((a, b) => a.rank - b.rank);
  if (waypoints.length <= 1) {
    return {
      waypoints,
      legDistancesKm: [],
      totalDistanceKm: 0,
    };
  }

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

function formatHotspotDescription(h: LocalizedHotspot): string {
  const parts = [
    `Hotspot #${h.rank}`,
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
  if (h.distWaterM !== undefined) parts.push(`Water dist: ${h.distWaterM} m`);
  if (h.distRoadsM !== undefined) parts.push(`Road/Track dist: ${h.distRoadsM} m`);
  if (h.s1VhVvDb !== undefined) parts.push(`S1 VH-VV: ${h.s1VhVvDb.toFixed(2)} dB`);
  if (h.springVpdKpa !== undefined) parts.push(`Spring VPD: ${h.springVpdKpa.toFixed(2)} kPa`);
  if (h.springPrecipMm !== undefined) parts.push(`Spring Precip: ${h.springPrecipMm} mm`);
  if (h.protectedFlag === 1) parts.push('Inside Protected Area (WDPA)');
  return parts.join(' | ');
}

export function serializeFieldRouteToGpx(route: FieldRouteResult, areaName: string): string {
  const cleanName = escapeXml(areaName || 'GreenMount Field Check');
  const nowIso = new Date().toISOString();

  const wpts = route.waypoints
    .map((h) => {
      const eleTag = h.elevationM !== undefined ? `<ele>${h.elevationM}</ele>` : '';
      return `  <wpt lat="${h.centerLat}" lon="${h.centerLon}">
    ${eleTag}<name>GM-${h.rank} (${h.dominantTier})</name>
    <desc>${escapeXml(formatHotspotDescription(h))}</desc>
  </wpt>`;
    })
    .join('\n');

  const rtePts = route.waypoints
    .map((h) => {
      const eleTag = h.elevationM !== undefined ? `<ele>${h.elevationM}</ele>` : '';
      return `    <rtept lat="${h.centerLat}" lon="${h.centerLon}">
      ${eleTag}<name>#${h.rank}</name>
    </rtept>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="GreenMount" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${cleanName}</name>
    <desc>Priority field inspection route (${route.waypoints.length} hotspots, ${route.totalDistanceKm.toFixed(2)} km)</desc>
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
    .map((h) => {
      const alt = h.elevationM ?? 0;
      return `    <Placemark>
      <name>#${h.rank} (${h.dominantTier})</name>
      <description>${escapeXml(formatHotspotDescription(h))}</description>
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
  const features: Array<Record<string, unknown>> = route.waypoints.map((h) => ({
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: [h.centerLon, h.centerLat],
    },
    properties: {
      rank: h.rank,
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
      dist_water_m: h.distWaterM ?? null,
      dist_roads_m: h.distRoadsM ?? null,
      s1_vh_vv_db: h.s1VhVvDb ?? null,
      spring_vpd_kpa: h.springVpdKpa ?? null,
      spring_precip_mm: h.springPrecipMm ?? null,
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

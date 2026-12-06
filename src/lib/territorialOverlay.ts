import type { DrawnShape } from '../types/deforestation';
import type { GridColorMetric, HighRiskPixel, RiskGridCell1Km } from '../types/risk2030';
import type { ClientMlRiskResult } from './mlModel2030';
import { clipCanvasToUzbekistan, isPointInUzbekistan } from './uzBoundary';

export interface TerritorialImageResult {
  dataUrl: string;
  bounds: [[number, number], [number, number]];
}

const TIER_RGB: Record<number, [number, number, number]> = {
  0: [22, 163, 74],   // Low (kept transparent on map overlays)
  1: [234, 179, 8],   // Medium (#eab308)
  2: [234, 88, 12],   // Elevated (#ea580c)
  3: [220, 38, 38],   // High (#dc2626)
};

// Calibrated alphas when Leaflet ImageOverlay opacity defaults to 1.0:
// Medium = 0.35, Elevated = 0.55, High = 0.70
const TIER_ALPHA: Record<number, number> = {
  0: 0,
  1: 90,
  2: 140,
  3: 179,
};

function tierToIndex(tier: RiskGridCell1Km['cell_tier']): number {
  if (tier === 'High') return 3;
  if (tier === 'Elevated') return 2;
  if (tier === 'Medium') return 1;
  return 0;
}

function clipCanvasToShape(
  ctx: CanvasRenderingContext2D,
  shape: DrawnShape,
  minLon: number,
  maxLon: number,
  minLat: number,
  maxLat: number,
  width: number,
  height: number
) {
  if (shape.vertices.length < 3) return;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.beginPath();
  shape.vertices.forEach((v, idx) => {
    const x = ((v.lon - minLon) / (maxLon - minLon)) * width;
    const y = ((maxLat - v.lat) / (maxLat - minLat)) * height;
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.restore();
}

export function buildTerritorialRiskImage(
  cells: RiskGridCell1Km[],
  metric: GridColorMetric,
  clipShape?: DrawnShape | null
): TerritorialImageResult | null {
  const uzCells = cells.filter(
    (c) => c.region === 'arslanbob' || isPointInUzbekistan(c.cell_lon, c.cell_lat)
  );
  if (uzCells.length === 0) return null;
  const includesArslanbob = uzCells.some((c) => c.region === 'arslanbob');

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (let i = 0; i < uzCells.length; i++) {
    const c = uzCells[i];
    if (c.cell_lon < minLon) minLon = c.cell_lon;
    if (c.cell_lon > maxLon) maxLon = c.cell_lon;
    if (c.cell_lat < minLat) minLat = c.cell_lat;
    if (c.cell_lat > maxLat) maxLat = c.cell_lat;
  }

  if (clipShape) {
    const [sMinLon, sMinLat, sMaxLon, sMaxLat] = clipShape.bbox;
    minLon = Math.min(minLon, sMinLon);
    maxLon = Math.max(maxLon, sMaxLon);
    minLat = Math.min(minLat, sMinLat);
    maxLat = Math.max(maxLat, sMaxLat);
  }

  const pad = 0.016;
  minLon -= pad;
  maxLon += pad;
  minLat -= pad;
  maxLat += pad;

  const lonSpan = Math.max(0.02, maxLon - minLon);
  const latSpan = Math.max(0.02, maxLat - minLat);
  const midLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);

  const width = 260;
  const height = Math.max(
    110,
    Math.min(340, Math.round((width * latSpan) / (lonSpan * Math.cos(midLatRad))))
  );

  const weightSum = new Float32Array(width * height);
  const riskSum = new Float32Array(width * height);
  const tierW0 = new Float32Array(width * height);
  const tierW1 = new Float32Array(width * height);
  const tierW2 = new Float32Array(width * height);
  const tierW3 = new Float32Array(width * height);

  const sigma = 0.0072;
  const inv2Sigma2 = 1 / (2 * sigma * sigma);
  const radiusDeg = 0.016;
  const rxPx = Math.ceil((radiusDeg / lonSpan) * width);
  const ryPx = Math.ceil((radiusDeg / latSpan) * height);

  for (let i = 0; i < uzCells.length; i++) {
    const c = uzCells[i];
    const cx = ((c.cell_lon - minLon) / lonSpan) * width;
    const cy = ((maxLat - c.cell_lat) / latSpan) * height;
    const x0 = Math.max(0, Math.floor(cx - rxPx));
    const x1 = Math.min(width - 1, Math.ceil(cx + rxPx));
    const y0 = Math.max(0, Math.floor(cy - ryPx));
    const y1 = Math.min(height - 1, Math.ceil(cy + ryPx));

    const val = metric === 'max_risk' ? c.max_risk : c.mean_risk;
    const tIdx = tierToIndex(c.cell_tier);

    for (let py = y0; py <= y1; py++) {
      const lat = maxLat - ((py + 0.5) / height) * latSpan;
      const dLat = lat - c.cell_lat;
      const dLat2 = dLat * dLat;
      if (dLat2 > radiusDeg * radiusDeg) continue;

      for (let px = x0; px <= x1; px++) {
        const lon = minLon + ((px + 0.5) / width) * lonSpan;
        const dLon = lon - c.cell_lon;
        const d2 = dLon * dLon + dLat2;
        if (d2 > radiusDeg * radiusDeg) continue;

        const w = Math.exp(-d2 * inv2Sigma2);
        const idx = py * width + px;
        weightSum[idx] += w;
        riskSum[idx] += w * val;
        if (tIdx === 0) tierW0[idx] += w;
        else if (tIdx === 1) tierW1[idx] += w;
        else if (tIdx === 2) tierW2[idx] += w;
        else tierW3[idx] += w;
      }
    }
  }

  const labelGrid = new Int8Array(width * height);
  labelGrid.fill(-1);

  const threshold = 0.24;
  for (let i = 0; i < width * height; i++) {
    const w = weightSum[i];
    if (w < threshold) continue;
    const w0 = tierW0[i];
    const w1 = tierW1[i];
    const w2 = tierW2[i];
    const w3 = tierW3[i];
    let best = 0;
    let bestW = w0;
    if (w1 > bestW) {
      best = 1;
      bestW = w1;
    }
    if (w2 > bestW) {
      best = 2;
      bestW = w2;
    }
    if (w3 > bestW) {
      best = 3;
    }
    labelGrid[i] = best;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(width, height);
  const data = imgData.data;

  if (metric === 'max_risk') {
    const highMask = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      if (labelGrid[i] === 3) {
        highMask[i] = 1;
      }
    }
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const idx = py * width + px;
        if (!highMask[idx]) continue;
        const isEdge =
          px === 0 ||
          px === width - 1 ||
          py === 0 ||
          py === height - 1 ||
          !highMask[idx - 1] ||
          !highMask[idx + 1] ||
          !highMask[idx - width] ||
          !highMask[idx + width];
        const off = idx * 4;
        if (isEdge) {
          data[off] = 153;
          data[off + 1] = 27;
          data[off + 2] = 27;
          data[off + 3] = 225;
        } else {
          data[off] = 220;
          data[off + 1] = 38;
          data[off + 2] = 38;
          data[off + 3] = 179;
        }
      }
    }
  } else {
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const idx = py * width + px;
        const lbl = labelGrid[idx];
        // Leave Low risk (lbl === 0) and outside background (lbl < 0) completely transparent
        if (lbl <= 0) continue;

        const isOuterEdge =
          px === 0 ||
          px === width - 1 ||
          py === 0 ||
          py === height - 1 ||
          labelGrid[idx - 1] <= 0 ||
          labelGrid[idx + 1] <= 0 ||
          labelGrid[idx - width] <= 0 ||
          labelGrid[idx + width] <= 0;

        const isContour =
          !isOuterEdge &&
          (labelGrid[idx - 1] !== lbl ||
            labelGrid[idx + 1] !== lbl ||
            labelGrid[idx - width] !== lbl ||
            labelGrid[idx + width] !== lbl);

        const rgb = TIER_RGB[lbl] ?? TIER_RGB[1];
        const baseAlpha = TIER_ALPHA[lbl] ?? 90;

        const off = idx * 4;
        if (isOuterEdge || isContour) {
          data[off] = Math.round(rgb[0] * 0.8);
          data[off + 1] = Math.round(rgb[1] * 0.8);
          data[off + 2] = Math.round(rgb[2] * 0.8);
          data[off + 3] = Math.min(220, baseAlpha + 35);
        } else {
          data[off] = rgb[0];
          data[off + 1] = rgb[1];
          data[off + 2] = rgb[2];
          data[off + 3] = baseAlpha;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  if (!includesArslanbob) {
    clipCanvasToUzbekistan(ctx, minLon, maxLon, minLat, maxLat, width, height);
  }

  if (clipShape) {
    clipCanvasToShape(ctx, clipShape, minLon, maxLon, minLat, maxLat, width, height);
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    bounds: [
      [minLat, minLon],
      [maxLat, maxLon],
    ],
  };
}

export function buildTerritorialHotspotImage(
  pixels: HighRiskPixel[],
  clipShape?: DrawnShape | null
): TerritorialImageResult | null {
  const uzPixels = pixels.filter(
    (p) => p.region === 'arslanbob' || isPointInUzbekistan(p.lon, p.lat)
  );
  if (uzPixels.length === 0) return null;
  const includesArslanbob = uzPixels.some((p) => p.region === 'arslanbob');

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (let i = 0; i < uzPixels.length; i++) {
    const p = uzPixels[i];
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
  }

  if (clipShape) {
    const [sMinLon, sMinLat, sMaxLon, sMaxLat] = clipShape.bbox;
    minLon = Math.min(minLon, sMinLon);
    maxLon = Math.max(maxLon, sMaxLon);
    minLat = Math.min(minLat, sMinLat);
    maxLat = Math.max(maxLat, sMaxLat);
  }

  const pad = 0.014;
  minLon -= pad;
  maxLon += pad;
  minLat -= pad;
  maxLat += pad;

  const lonSpan = Math.max(0.015, maxLon - minLon);
  const latSpan = Math.max(0.015, maxLat - minLat);
  const midLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);

  const width = 280;
  const height = Math.max(
    120,
    Math.min(340, Math.round((width * latSpan) / (lonSpan * Math.cos(midLatRad))))
  );

  // Stamp pixel coordinates onto a fine raster, then smooth with a radius kernel
  // so pixels merge into solid organic territory patches (never dots).
  const rawCount = new Float32Array(width * height);
  for (let i = 0; i < uzPixels.length; i++) {
    const p = uzPixels[i];
    const px = Math.min(width - 1, Math.max(0, Math.floor(((p.lon - minLon) / lonSpan) * width)));
    const py = Math.min(height - 1, Math.max(0, Math.floor(((maxLat - p.lat) / latSpan) * height)));
    rawCount[py * width + px] += 0.6 + p.risk_score * 0.8;
  }

  const density = new Float32Array(width * height);
  const r = 6;
  const sigma = 2.6;
  const kernel: number[] = [];
  for (let d = -r; d <= r; d++) {
    kernel.push(Math.exp(-(d * d) / (2 * sigma * sigma)));
  }

  // Horizontal pass
  const temp = new Float32Array(width * height);
  for (let py = 0; py < height; py++) {
    const rowOff = py * width;
    for (let px = 0; px < width; px++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) {
        const sx = px + k;
        if (sx >= 0 && sx < width) {
          acc += rawCount[rowOff + sx] * kernel[k + r];
        }
      }
      temp[rowOff + px] = acc;
    }
  }

  // Vertical pass
  let maxVal = 0;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) {
        const sy = py + k;
        if (sy >= 0 && sy < height) {
          acc += temp[sy * width + px] * kernel[k + r];
        }
      }
      const idx = py * width + px;
      density[idx] = acc;
      if (acc > maxVal) maxVal = acc;
    }
  }

  if (maxVal <= 0) return null;

  // Normalize so isolated high-risk pixel clusters form visible organic territories
  const normRef = Math.max(1.0, Math.min(maxVal, 4.5));
  const bandGrid = new Int8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const v = density[i] / normRef;
    if (v >= 0.55) bandGrid[i] = 2;      // Core High-Risk Territory
    else if (v >= 0.16) bandGrid[i] = 1; // Outer High-Risk Territory
    else bandGrid[i] = 0;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(width, height);
  const data = imgData.data;

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const idx = py * width + px;
      const b = bandGrid[idx];
      if (b === 0) continue;

      const isOuterBorder =
        px === 0 ||
        px === width - 1 ||
        py === 0 ||
        py === height - 1 ||
        bandGrid[idx - 1] === 0 ||
        bandGrid[idx + 1] === 0 ||
        bandGrid[idx - width] === 0 ||
        bandGrid[idx + width] === 0;

      const off = idx * 4;
      if (isOuterBorder) {
        data[off] = 127;
        data[off + 1] = 29;
        data[off + 2] = 29;
        data[off + 3] = 235;
      } else if (b === 2) {
        data[off] = 153;
        data[off + 1] = 27;
        data[off + 2] = 27;
        data[off + 3] = 210;
      } else {
        data[off] = 220;
        data[off + 1] = 38;
        data[off + 2] = 38;
        data[off + 3] = 150;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  if (!includesArslanbob) {
    clipCanvasToUzbekistan(ctx, minLon, maxLon, minLat, maxLat, width, height);
  }

  if (clipShape) {
    clipCanvasToShape(ctx, clipShape, minLon, maxLon, minLat, maxLat, width, height);
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    bounds: [
      [minLat, minLon],
      [maxLat, maxLon],
    ],
  };
}

export function buildClientMlRiskImage(
  clientRisk: ClientMlRiskResult,
  metric: GridColorMetric,
  clipShape?: DrawnShape | null
): TerritorialImageResult | null {
  const { width, height, bbox, scores, tiers } = clientRisk;
  if (width <= 0 || height <= 0 || scores.length === 0) return null;

  const [minLon, minLat, maxLon, maxLat] = bbox;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(width, height);
  const data = imgData.data;
  const isHotspotsOnly = metric === 'max_risk';

  if (isHotspotsOnly) {
    // Render ONLY High-risk (Top 10%) pixels in crisp red with subtle dark-red border;
    // leave Low, Medium, and Elevated areas completely transparent.
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const i = py * width + px;
        if (tiers[i] !== 'High') continue;

        const isBorder =
          px === 0 ||
          px === width - 1 ||
          py === 0 ||
          py === height - 1 ||
          tiers[i - 1] !== 'High' ||
          tiers[i + 1] !== 'High' ||
          tiers[i - width] !== 'High' ||
          tiers[i + width] !== 'High';

        const off = i * 4;
        if (isBorder) {
          data[off] = 153;
          data[off + 1] = 27;
          data[off + 2] = 27;
          data[off + 3] = 225;
        } else {
          data[off] = 220;
          data[off + 1] = 38;
          data[off + 2] = 38;
          data[off + 3] = 179;
        }
      }
    }
  } else {
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const i = py * width + px;
        const score = scores[i];
        const tier = tiers[i];
        // Keep Low risk completely transparent so underlying greenery shows cleanly
        if (score === null || tier === null || tier === 'Low') continue;

        const tIdx = tierToIndex(tier);
        const rgb = TIER_RGB[tIdx] ?? TIER_RGB[1];
        const alpha = TIER_ALPHA[tIdx] ?? 90;
        const off = i * 4;
        data[off] = rgb[0];
        data[off + 1] = rgb[1];
        data[off + 2] = rgb[2];
        data[off + 3] = alpha;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  if (clipShape) {
    clipCanvasToShape(ctx, clipShape, minLon, maxLon, minLat, maxLat, width, height);
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    bounds: [
      [minLat, minLon],
      [maxLat, maxLon],
    ],
  };
}


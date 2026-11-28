import React, { useMemo } from 'react';
import type { PredictionRecord, PredictionSummary } from '../types/deforestation';

interface NdviStatsPanelProps {
  records: PredictionRecord[];
  summary: PredictionSummary | null;
  areaHa?: number;
}

interface VegClassBucket {
  id: string;
  label: string;
  range: string;
  color: string;
  count: number;
  areaHa: number;
  pct: number;
}

const PIXEL_HA_30M = 0.09; // 30 m x 30 m = 900 m^2 = 0.09 ha

export const NdviStatsPanel: React.FC<NdviStatsPanelProps> = ({
  records,
  summary,
  areaHa,
}) => {
  const analysis = useMemo(() => {
    if (records.length === 0) return null;

    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    let count = 0;

    let bareWater = 0;
    let sparse = 0;
    let grassland = 0;
    let shrubCrop = 0;
    let dense = 0;
    let veryDense = 0;

    for (let i = 0; i < records.length; i++) {
      const v = records[i].ndvi2020;
      if (!Number.isFinite(v)) continue;
      count++;
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;

      if (v < 0.10) bareWater++;
      else if (v < 0.25) sparse++;
      else if (v < 0.40) grassland++;
      else if (v < 0.55) shrubCrop++;
      else if (v < 0.70) dense++;
      else veryDense++;
    }

    if (count === 0) return null;

    const mean = sum / count;
    let sqDiff = 0;
    for (let i = 0; i < records.length; i++) {
      const v = records[i].ndvi2020;
      if (!Number.isFinite(v)) continue;
      const d = v - mean;
      sqDiff += d * d;
    }
    const std = Math.sqrt(sqDiff / count);

    const maskedCount = summary?.masked_nonvegetated_or_water ?? 0;
    const totalSampledPixels = count + maskedCount;
    const totalHa = areaHa && areaHa > 0 ? areaHa : totalSampledPixels * PIXEL_HA_30M;
    const haPerPixel = totalSampledPixels > 0 ? totalHa / totalSampledPixels : PIXEL_HA_30M;

    const rawBuckets = [
      { id: 'bare', label: 'Bare / Water (incl. masked)', range: '< 0.10 / masked', color: '#8c510a', count: bareWater + maskedCount },
      { id: 'sparse', label: 'Sparse Vegetation', range: '0.10 - 0.25', color: '#d8b365', count: sparse },
      { id: 'grass', label: 'Grassland / Open', range: '0.25 - 0.40', color: '#a3b18a', count: grassland },
      { id: 'shrub', label: 'Shrub / Crop', range: '0.40 - 0.55', color: '#a6d96a', count: shrubCrop },
      { id: 'dense', label: 'Dense Vegetation', range: '0.55 - 0.70', color: '#1a9850', count: dense },
      { id: 'very_dense', label: 'Very Dense / High', range: '>= 0.70', color: '#004529', count: veryDense },
    ];

    const denom = Math.max(1, totalSampledPixels);
    const buckets: VegClassBucket[] = rawBuckets.map((b) => ({
      ...b,
      areaHa: b.count * haPerPixel,
      pct: (b.count / denom) * 100,
    }));

    return {
      mean,
      min,
      max,
      std,
      vegetatedPixels: count,
      vegetatedHa: count * haPerPixel,
      totalHa,
      buckets,
    };
  }, [records, summary, areaHa]);

  if (!analysis) return null;

  return (
    <section
      aria-label="NDVI Summary Statistics and Vegetation Classes"
      className="bg-white border border-slate-200 rounded-md px-4 py-3.5 text-xs space-y-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            NDVI Summary &amp; Vegetation Class Breakdown
          </h2>
          <p className="text-slate-500 mt-0.5">
            Computed across {analysis.vegetatedPixels.toLocaleString()} scored vegetated pixels (30 m grid · {analysis.totalHa.toFixed(1)} ha ROI)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-slate-800">
          <span>
            Mean: <strong className="text-slate-950">{analysis.mean.toFixed(3)}</strong>
          </span>
          <span>
            Min: <strong className="text-slate-950">{analysis.min.toFixed(3)}</strong>
          </span>
          <span>
            Max: <strong className="text-slate-950">{analysis.max.toFixed(3)}</strong>
          </span>
          <span>
            Std: <strong className="text-slate-950">{analysis.std.toFixed(3)}</strong>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2.5">
        {analysis.buckets.map((b) => (
          <div key={b.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: b.color }}
                />
                <span className="font-medium text-slate-800 truncate">{b.label}</span>
                <span className="text-slate-400 font-mono text-[11px] shrink-0">{b.range}</span>
              </div>
              <span className="font-mono tabular-nums text-slate-900 font-semibold shrink-0">
                {b.areaHa.toFixed(1)} ha ({b.pct.toFixed(1)}%)
              </span>
            </div>
            <div className="h-1.5 w-full bg-slate-100 rounded-xs overflow-hidden">
              <div
                className="h-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.max(0, b.pct))}%`,
                  backgroundColor: b.color,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};

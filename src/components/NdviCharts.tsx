import React, { useState } from 'react';
import { getNdviClassLabel, translations, type Language } from '../lib/i18n';
import type { NdviTimePoint, NdviVegClassStat, SeasonalBaselineStats } from '../types/ndvi';

interface NdviClassBarChartProps {
  classes: NdviVegClassStat[];
  height?: number;
  lang?: Language;
}

export const NdviClassBarChart: React.FC<NdviClassBarChartProps> = ({
  classes,
  height = 175,
  lang = 'en',
}) => {
  if (classes.length === 0) return null;
  const t = translations[lang];

  const width = 340;
  const padLeft = 42;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxHa = Math.max(1, ...classes.map((c) => c.areaHa));
  const yTicks = [0, maxHa * 0.5, maxHa];
  const barStep = plotW / classes.length;
  const barW = Math.min(34, barStep * 0.62);

  return (
    <div className="w-full">
      <div className="text-[11px] font-semibold text-slate-800 mb-1">
        {t.areaByNdviClass}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label={t.areaByNdviClass}
      >
        {yTicks.map((tick, idx) => {
          const y = padTop + plotH - (tick / maxHa) * plotH;
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="#e2e8f0"
                strokeWidth={1}
              />
              <text
                x={padLeft - 5}
                y={y + 3}
                textAnchor="end"
                fontSize={9}
                fill="#64748b"
                className="font-mono"
              >
                {tick >= 100 ? Math.round(tick).toLocaleString() : tick.toFixed(0)}
              </text>
            </g>
          );
        })}

        {classes.map((cls, idx) => {
          const barH = Math.max(1.5, (cls.areaHa / maxHa) * plotH);
          const x = padLeft + idx * barStep + (barStep - barW) / 2;
          const y = padTop + plotH - barH;
          const fullLabel = getNdviClassLabel(cls.id, lang);
          const axisRaw = fullLabel.split('/')[0].trim();
          const axisLabel = axisRaw.length > 10 ? `${axisRaw.slice(0, 9)}…` : axisRaw;
          return (
            <g key={cls.id}>
              <title>
                {`${fullLabel} (${cls.range}): ${cls.areaHa.toFixed(2)} ${t.haUnit} (${cls.pct.toFixed(1)}%)`}
              </title>
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={1.5}
                fill={cls.color}
              />
              <text
                x={x + barW / 2}
                y={y - 3}
                textAnchor="middle"
                fontSize={8.5}
                fill="#334155"
                className="font-mono"
              >
                {cls.areaHa >= 10 ? Math.round(cls.areaHa) : cls.areaHa.toFixed(1)}
              </text>
              <text
                x={x + barW / 2}
                y={padTop + plotH + 12}
                textAnchor="middle"
                fontSize={8}
                fill="#475569"
              >
                {axisLabel}
              </text>
              <text
                x={x + barW / 2}
                y={padTop + plotH + 22}
                textAnchor="middle"
                fontSize={7.5}
                fill="#94a3b8"
                className="font-mono"
              >
                {cls.range.replace(' ', '')}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

interface NdviTimeSeriesChartProps {
  points: NdviTimePoint[];
  seasonalBaseline?: SeasonalBaselineStats;
  height?: number;
  lang?: Language;
}

export const NdviTimeSeriesChart: React.FC<NdviTimeSeriesChartProps> = ({
  points,
  seasonalBaseline,
  height = 170,
  lang = 'en',
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const t = translations[lang];

  if (points.length === 0) {
    return (
      <div className="text-[11px] text-slate-500 py-3">
        {t.noTimeSeries}
      </div>
    );
  }

  const width = 340;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const hasNdmi = points.some((p) => typeof p.meanNdmi === 'number' && Number.isFinite(p.meanNdmi));
  const vals = points.flatMap((p) =>
    typeof p.meanNdmi === 'number' && Number.isFinite(p.meanNdmi)
      ? [p.meanNdvi, p.meanNdmi]
      : [p.meanNdvi]
  );
  if (seasonalBaseline) {
    vals.push(seasonalBaseline.ndvi.p25, seasonalBaseline.ndvi.p75, seasonalBaseline.ndvi.median);
    if (hasNdmi && seasonalBaseline.ndmi) {
      vals.push(seasonalBaseline.ndmi.median);
    }
  }
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const yMin = Math.max(-0.6, Math.floor((rawMin - 0.08) * 10) / 10);
  const yMax = Math.min(1.0, Math.ceil((rawMax + 0.08) * 10) / 10);
  const span = Math.max(0.1, yMax - yMin);

  const yFor = (val: number) => padTop + plotH - ((val - yMin) / span) * plotH;

  const coords = points.map((pt, idx) => {
    const x =
      points.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (points.length - 1)) * plotW;
    const y = yFor(pt.meanNdvi);
    const yNdmi =
      typeof pt.meanNdmi === 'number' && Number.isFinite(pt.meanNdmi)
        ? yFor(pt.meanNdmi)
        : null;
    return { x, y, yNdmi, pt };
  });

  const polylinePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const ndmiPolylinePts = coords
    .filter((c) => c.yNdmi !== null)
    .map((c) => `${c.x.toFixed(1)},${c.yNdmi!.toFixed(1)}`)
    .join(' ');
  const yTicks = [yMin, yMin + span * 0.5, yMax];
  const zeroY = yMin <= 0 && yMax >= 0 ? yFor(0) : null;
  const hovered = hoveredIdx !== null ? coords[hoveredIdx] : null;

  const bandTopY = seasonalBaseline ? yFor(seasonalBaseline.ndvi.p75) : null;
  const bandBotY = seasonalBaseline ? yFor(seasonalBaseline.ndvi.p25) : null;
  const normMedY = seasonalBaseline ? yFor(seasonalBaseline.ndvi.median) : null;
  const ndmiNormY = hasNdmi && seasonalBaseline?.ndmi ? yFor(seasonalBaseline.ndmi.median) : null;

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <span className="text-[11px] font-semibold text-slate-800">
          {t.ndviOverTime} ({points.length} {t.scenesUnit})
        </span>
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-600 tabular-nums">
          {hovered ? (
            <span className="text-slate-900 font-semibold">
              {hovered.pt.date} · NDVI {hovered.pt.meanNdvi.toFixed(3)}
              {hovered.pt.meanNdmi !== undefined ? ` · NDMI ${hovered.pt.meanNdmi.toFixed(3)}` : ''}
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1 text-emerald-800">
                <span className="w-3 h-0.5 bg-[#15803d] inline-block" />
                NDVI
              </span>
              {seasonalBaseline && (
                <span className="inline-flex items-center gap-1 text-emerald-700">
                  <span className="w-2.5 h-2 bg-emerald-200 border border-emerald-500/40 inline-block" />
                  2021–2025
                </span>
              )}
              {hasNdmi && (
                <span className="inline-flex items-center gap-1 text-sky-700">
                  <span className="w-3 border-t-2 border-dashed border-[#0284c7] inline-block" />
                  NDMI
                </span>
              )}
            </>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label={t.ndviOverTime}
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {bandTopY !== null && bandBotY !== null && (
          <rect
            x={padLeft}
            y={Math.min(bandTopY, bandBotY)}
            width={plotW}
            height={Math.max(2, Math.abs(bandBotY - bandTopY))}
            fill="#bbf7d0"
            fillOpacity={0.38}
          />
        )}

        {yTicks.map((tick, idx) => {
          const y = yFor(tick);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="#e2e8f0"
                strokeWidth={1}
              />
              <text
                x={padLeft - 5}
                y={y + 3}
                textAnchor="end"
                fontSize={9}
                fill="#64748b"
                className="font-mono"
              >
                {tick.toFixed(2)}
              </text>
            </g>
          );
        })}

        {zeroY !== null && (
          <line
            x1={padLeft}
            x2={width - padRight}
            y1={zeroY}
            y2={zeroY}
            stroke="#94a3b8"
            strokeDasharray="2 3"
            strokeWidth={0.8}
          />
        )}

        {normMedY !== null && (
          <line
            x1={padLeft}
            x2={width - padRight}
            y1={normMedY}
            y2={normMedY}
            stroke="#166534"
            strokeDasharray="3 3"
            strokeWidth={1}
            strokeOpacity={0.75}
          />
        )}

        {ndmiNormY !== null && (
          <line
            x1={padLeft}
            x2={width - padRight}
            y1={ndmiNormY}
            y2={ndmiNormY}
            stroke="#0369a1"
            strokeDasharray="2 3"
            strokeWidth={0.9}
            strokeOpacity={0.55}
          />
        )}

        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke="#15803d"
            strokeWidth={2}
            points={polylinePts}
          />
        )}

        {hasNdmi && coords.filter((c) => c.yNdmi !== null).length > 1 && (
          <polyline
            fill="none"
            stroke="#0284c7"
            strokeWidth={1.75}
            strokeDasharray="4 3"
            points={ndmiPolylinePts}
          />
        )}

        {hovered && (
          <line
            x1={hovered.x}
            x2={hovered.x}
            y1={padTop}
            y2={padTop + plotH}
            stroke="#94a3b8"
            strokeWidth={1}
            strokeDasharray="2 2"
          />
        )}

        {coords.map((c, idx) => {
          const showLabel =
            points.length <= 4 || idx === 0 || idx === points.length - 1 || idx === Math.floor(points.length / 2);
          return (
            <g key={c.pt.sceneId + idx}>
              {showLabel && (
                <text
                  x={c.x}
                  y={padTop + plotH + 14}
                  textAnchor="middle"
                  fontSize={8.5}
                  fill="#64748b"
                  className="font-mono"
                >
                  {c.pt.date.slice(5)}
                </text>
              )}
              {c.yNdmi !== null && (
                <circle
                  cx={c.x}
                  cy={c.yNdmi}
                  r={hoveredIdx === idx ? 4.2 : 2.6}
                  fill={hoveredIdx === idx ? '#0369a1' : '#0284c7'}
                  stroke="#ffffff"
                  strokeWidth={1}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(idx)}
                />
              )}
              <circle
                cx={c.x}
                cy={c.y}
                r={hoveredIdx === idx ? 5 : 3.2}
                fill={hoveredIdx === idx ? '#0f172a' : '#15803d'}
                stroke="#ffffff"
                strokeWidth={1.2}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
              >
                <title>
                  {`${c.pt.date}: NDVI ${c.pt.meanNdvi.toFixed(3)}${c.pt.meanNdmi !== undefined ? `, NDMI ${c.pt.meanNdmi.toFixed(3)}` : ''} (${t.cloudSuffix} ${c.pt.cloudCover}%)`}
                </title>
              </circle>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

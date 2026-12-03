import React, { useState } from 'react';
import { translations, type Language } from '../lib/i18n';
import type { NdviTimePoint, NdviVegClassStat } from '../types/ndvi';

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
          return (
            <g key={cls.id}>
              <title>
                {`${cls.label} (${cls.range}): ${cls.areaHa.toFixed(2)} ha (${cls.pct.toFixed(1)}%)`}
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
                fontSize={8.5}
                fill="#475569"
              >
                {cls.label.split(' ')[0]}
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
  height?: number;
  lang?: Language;
}

export const NdviTimeSeriesChart: React.FC<NdviTimeSeriesChartProps> = ({
  points,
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

  const vals = points.map((p) => p.meanNdvi);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const yMin = Math.max(-0.2, Math.floor((rawMin - 0.08) * 10) / 10);
  const yMax = Math.min(1.0, Math.ceil((rawMax + 0.08) * 10) / 10);
  const span = Math.max(0.1, yMax - yMin);

  const coords = points.map((pt, idx) => {
    const x =
      points.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (points.length - 1)) * plotW;
    const y = padTop + plotH - ((pt.meanNdvi - yMin) / span) * plotH;
    return { x, y, pt };
  });

  const polylinePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const yTicks = [yMin, yMin + span * 0.5, yMax];
  const hovered = hoveredIdx !== null ? coords[hoveredIdx] : null;

  return (
    <div className="w-full">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[11px] font-semibold text-slate-800">
          {t.ndviOverTime} ({points.length} {t.scenesUnit})
        </span>
        {hovered && (
          <span className="text-[10px] font-mono text-emerald-800 tabular-nums">
            {hovered.pt.date} · {hovered.pt.meanNdvi.toFixed(3)} ({hovered.pt.cloudCover}% {t.cloudSuffix})
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label={t.ndviOverTime}
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {yTicks.map((tick, idx) => {
          const y = padTop + plotH - ((tick - yMin) / span) * plotH;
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

        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke="#15803d"
            strokeWidth={2}
            points={polylinePts}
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
                  {`${c.pt.date}: ${t.mean} NDVI ${c.pt.meanNdvi.toFixed(3)} (${t.cloudSuffix} ${c.pt.cloudCover}%)`}
                </title>
              </circle>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

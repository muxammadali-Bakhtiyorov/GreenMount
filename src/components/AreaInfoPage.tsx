import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Loader2,
  Play,
} from 'lucide-react';
import { triggerDownload } from '../lib/predictions';
import type {
  ChoroplethCellFeature,
  DrawnShape,
  PredictionRecord,
  PredictionSummary,
} from '../types/deforestation';
import type { NdviAnalyzeResult } from '../types/ndvi';
import { NdviClassBarChart, NdviTimeSeriesChart } from './NdviCharts';

interface AreaInfoPageProps {
  activeShape: DrawnShape | null;
  ndviResult: NdviAnalyzeResult | null;
  isNdviAnalyzing: boolean;
  riskRecords: PredictionRecord[];
  riskCells: ChoroplethCellFeature[];
  riskSummary: PredictionSummary | null;
  isRiskPredicting: boolean;
  downloadingFormat: 'ndvi' | 's2' | 'diff' | null;
  onBackToMap: () => void;
  onRunNdviForShape: () => void;
  onRunRiskForShape: () => void;
  onDownloadGeoTiff: (format: 'ndvi' | 's2' | 'diff') => void;
}

function computePerimeterKm(vertices: { lat: number; lon: number }[]): number {
  if (vertices.length < 2) return 0;
  const R = 6378137;
  const rad = Math.PI / 180;
  let total = 0;
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const dLat = (b.lat - a.lat) * rad;
    const dLon = (b.lon - a.lon) * rad;
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    total += 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return total / 1000;
}

export const AreaInfoPage: React.FC<AreaInfoPageProps> = ({
  activeShape,
  ndviResult,
  isNdviAnalyzing,
  riskRecords,
  riskCells,
  riskSummary,
  isRiskPredicting,
  downloadingFormat,
  onBackToMap,
  onRunNdviForShape,
  onRunRiskForShape,
  onDownloadGeoTiff,
}) => {
  const miniMapElRef = useRef<HTMLDivElement | null>(null);
  const miniMapRef = useRef<L.Map | null>(null);
  const [copiedGeoJson, setCopiedGeoJson] = useState(false);

  const shapeGeoJson = useMemo(() => {
    if (!activeShape) return '';
    const ring = activeShape.vertices.map((v) => [
      Number(v.lon.toFixed(6)),
      Number(v.lat.toFixed(6)),
    ]);
    if (ring.length > 0) ring.push(ring[0]);
    return JSON.stringify(
      {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              id: activeShape.id,
              kind: activeShape.kind,
              area_ha: Number(activeShape.areaHa.toFixed(2)),
            },
            geometry: {
              type: 'Polygon',
              coordinates: [ring],
            },
          },
        ],
      },
      null,
      2
    );
  }, [activeShape]);

  const geoSummary = useMemo(() => {
    if (!activeShape) return null;
    const [minLon, minLat, maxLon, maxLat] = activeShape.bbox;
    const centroidLon = (minLon + maxLon) / 2;
    const centroidLat = (minLat + maxLat) / 2;
    const perimeterKm = computePerimeterKm(activeShape.vertices);
    return {
      areaHa: activeShape.areaHa,
      areaKm2: activeShape.areaHa / 100,
      perimeterKm,
      centroidLon,
      centroidLat,
      minLon,
      minLat,
      maxLon,
      maxLat,
      verticesCount: activeShape.vertices.length,
    };
  }, [activeShape]);

  const riskStats = useMemo(() => {
    if (riskRecords.length === 0) return null;
    let sumScore = 0;
    let sumNdvi20 = 0;
    let sumSlope = 0;
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const c of riskCells) {
      if (c.properties.risk_level === 'High') high++;
      else if (c.properties.risk_level === 'Medium') medium++;
      else low++;
    }
    for (const r of riskRecords) {
      sumScore += r.risk_score;
      sumNdvi20 += r.ndvi2020;
      sumSlope += r.qiyalik;
    }
    const n = riskRecords.length;
    return {
      totalPixels: n,
      meanScore: sumScore / n,
      meanNdvi20: sumNdvi20 / n,
      meanSlope: sumSlope / n,
      cells: { high, medium, low, total: riskCells.length },
    };
  }, [riskRecords, riskCells]);

  useEffect(() => {
    if (!miniMapElRef.current || !activeShape) return;
    if (miniMapRef.current) {
      miniMapRef.current.remove();
      miniMapRef.current = null;
    }

    const map = L.map(miniMapElRef.current, {
      zoomControl: false,
      attributionControl: false,
    });
    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 18 }
    ).addTo(map);

    const poly = L.polygon(
      activeShape.vertices.map((v) => [v.lat, v.lon] as [number, number]),
      {
        color: '#0284c7',
        weight: 2.5,
        fillColor: '#0284c7',
        fillOpacity: 0.14,
      }
    ).addTo(map);

    map.fitBounds(poly.getBounds(), { padding: [24, 24], maxZoom: 15 });
    miniMapRef.current = map;

    return () => {
      map.remove();
      miniMapRef.current = null;
    };
  }, [activeShape]);

  const handleCopyGeoJson = async () => {
    if (!shapeGeoJson) return;
    try {
      await navigator.clipboard.writeText(shapeGeoJson);
      setCopiedGeoJson(true);
      window.setTimeout(() => setCopiedGeoJson(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (!activeShape || !geoSummary) {
    return (
      <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 py-8">
        <div className="bg-white border border-slate-200 rounded-md p-8 text-center space-y-4">
          <h1 className="text-lg font-bold text-slate-900">No Drafted Area Selected</h1>
          <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
            Draw a rectangle or polygon in either Option A (Deforestation Risk Prediction) or Option B (Current NDVI Condition), then open this page to inspect its full geographic and vegetation report.
          </p>
          <button
            type="button"
            onClick={onBackToMap}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Map Workbench
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Page Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBackToMap}
            className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Map Workbench
          </button>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Drafted Area Report
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
            <span>{ndviResult?.meta.regionLabel || `${geoSummary.centroidLat.toFixed(4)}°N, ${geoSummary.centroidLon.toFixed(4)}°E`}</span>
            <span aria-hidden="true">·</span>
            <span>{geoSummary.areaHa.toFixed(2)} ha ({geoSummary.areaKm2.toFixed(3)} km²)</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize">{activeShape.kind}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyGeoJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
          >
            {copiedGeoJson ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedGeoJson ? 'Copied GeoJSON' : 'Copy GeoJSON'}
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload('drafted_area.geojson', shapeGeoJson, 'application/geo+json;charset=utf-8')
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            Boundary GeoJSON
          </button>
        </div>
      </div>

      {/* Section 1: Spatial Geometry & Preview Map */}
      <section className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-6 bg-white border border-slate-200 rounded-md p-5">
        <div className="space-y-4">
          <h2 className="text-sm font-bold text-slate-900">01. Geometry &amp; Spatial Metadata</h2>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <dt className="text-slate-500">Area (Hectares)</dt>
              <dd className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                {geoSummary.areaHa.toLocaleString(undefined, { maximumFractionDigits: 2 })} ha
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Area (km²)</dt>
              <dd className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                {geoSummary.areaKm2.toFixed(3)} km²
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Perimeter</dt>
              <dd className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                {geoSummary.perimeterKm.toFixed(2)} km
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Centroid</dt>
              <dd className="font-mono text-slate-800 tabular-nums mt-0.5">
                {geoSummary.centroidLon.toFixed(5)}°E, {geoSummary.centroidLat.toFixed(5)}°N
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Vertices</dt>
              <dd className="font-mono text-slate-800 tabular-nums mt-0.5">
                {geoSummary.verticesCount} points ({activeShape.kind})
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Bounding Box</dt>
              <dd className="font-mono text-slate-800 tabular-nums text-[11px] mt-0.5">
                [{geoSummary.minLon.toFixed(4)}, {geoSummary.minLat.toFixed(4)}, {geoSummary.maxLon.toFixed(4)}, {geoSummary.maxLat.toFixed(4)}]
              </dd>
            </div>
          </dl>

          <details className="pt-2 border-t border-slate-200 text-xs">
            <summary className="cursor-pointer font-semibold text-slate-700 hover:text-slate-900">
              Inspect Polygon GeoJSON
            </summary>
            <pre className="mt-2 p-3 rounded bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-48">
              <code>{shapeGeoJson}</code>
            </pre>
          </details>
        </div>

        <div className="h-[240px] rounded border border-slate-200 overflow-hidden bg-slate-100">
          <div ref={miniMapElRef} className="w-full h-full" />
        </div>
      </section>

      {/* Section 2: Current Vegetation Condition (Option B) */}
      <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              02. Current Vegetation Condition (Option B — Live Sentinel-2 NDVI)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {ndviResult?.status === 'ok'
                ? `Window: ${ndviResult.meta.startDate} to ${ndviResult.meta.endDate} · Cloud < ${ndviResult.meta.maxCloud}% · Scale: ${ndviResult.meta.scaleM} m`
                : 'Live Sentinel-2 vegetation condition and scene time series for this drafted area.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {ndviResult?.status === 'ok' && (
              <>
                <button
                  type="button"
                  onClick={() => onDownloadGeoTiff('ndvi')}
                  disabled={downloadingFormat !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-sky-700" />
                  NDVI GeoTIFF
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadGeoTiff('s2')}
                  disabled={downloadingFormat !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-sky-700" />
                  Sentinel-2 (6-band)
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onRunNdviForShape}
              disabled={isNdviAnalyzing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {isNdviAnalyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {ndviResult?.status === 'ok' ? 'Refresh Live NDVI' : 'Analyze Current NDVI'}
            </button>
          </div>
        </div>

        {ndviResult && ndviResult.status === 'ok' ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs font-mono tabular-nums">
              <div className="p-3 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-500 font-sans">Mean NDVI</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">{ndviResult.stats.mean.toFixed(3)}</div>
              </div>
              <div className="p-3 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-500 font-sans">Min NDVI</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">{ndviResult.stats.min.toFixed(3)}</div>
              </div>
              <div className="p-3 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-500 font-sans">Max NDVI</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">{ndviResult.stats.max.toFixed(3)}</div>
              </div>
              <div className="p-3 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-500 font-sans">Std Dev</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">{ndviResult.stats.std.toFixed(3)}</div>
              </div>
              <div className="p-3 rounded bg-slate-50 border border-slate-200">
                <div className="text-slate-500 font-sans">Median NDVI</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">{ndviResult.stats.median.toFixed(3)}</div>
              </div>
            </div>

            {ndviResult.change && (
              <div className="p-3.5 rounded bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center gap-x-6 gap-y-1 font-mono tabular-nums">
                <span className="font-sans font-semibold text-slate-900">
                  Change vs {ndviResult.change.baselineYear}:
                </span>
                <span>
                  Mean dNDVI: <strong>{ndviResult.change.meanDiff >= 0 ? '+' : ''}{ndviResult.change.meanDiff.toFixed(3)}</strong>
                </span>
                <span className="text-red-700">
                  Decline (&le;-0.15): <strong>{ndviResult.change.declineHa.toFixed(2)} ha ({ndviResult.change.declinePct}%)</strong>
                </span>
                <span className="text-emerald-700">
                  Gain (&ge;+0.15): <strong>{ndviResult.change.gainHa.toFixed(2)} ha</strong>
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <NdviClassBarChart classes={ndviResult.classes} height={200} />
                <table className="w-full mt-3 text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-1.5 font-medium">Vegetation Class</th>
                      <th className="py-1.5 font-medium font-mono">NDVI Range</th>
                      <th className="py-1.5 font-medium text-right font-mono">Area (ha)</th>
                      <th className="py-1.5 font-medium text-right font-mono">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ndviResult.classes.map((c) => (
                      <tr key={c.id} className="border-b border-slate-100">
                        <td className="py-1.5 flex items-center gap-2 text-slate-800 font-medium">
                          <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: c.color }} />
                          {c.label}
                        </td>
                        <td className="py-1.5 font-mono text-slate-600">{c.range}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-slate-900 font-semibold">
                          {c.areaHa.toFixed(2)} ha
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-slate-600">
                          {c.pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <NdviTimeSeriesChart points={ndviResult.timeSeries} height={200} />
                <table className="w-full mt-3 text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-1.5 font-medium">Scene Date</th>
                      <th className="py-1.5 font-medium text-right font-mono">Cloud %</th>
                      <th className="py-1.5 font-medium text-right font-mono">Mean NDVI</th>
                      <th className="py-1.5 font-medium text-right font-mono">Valid Pixels</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ndviResult.timeSeries.map((pt) => (
                      <tr key={pt.sceneId + pt.date} className="border-b border-slate-100">
                        <td className="py-1.5 font-mono text-slate-800">{pt.date}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-slate-600">{pt.cloudCover}%</td>
                        <td className="py-1.5 text-right font-mono tabular-nums font-semibold text-emerald-800">
                          {pt.meanNdvi.toFixed(3)}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-slate-600">
                          {pt.validPixels.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-600 py-2">
            Live NDVI analysis has not been run for this drafted area yet. Click <strong>Analyze Current NDVI</strong> above to fetch Sentinel-2 scenes, class breakdown, time-series trends, and GeoTIFF exports.
          </div>
        )}
      </section>

      {/* Section 3: Deforestation Risk Summary (Option A) */}
      <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              03. Deforestation Risk Prediction (Option A — ML Model)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Relative risk ranking from 2020 Sentinel-2 baseline vegetation, NDWI, and SRTM terrain slope.
            </p>
          </div>
          <button
            type="button"
            onClick={onRunRiskForShape}
            disabled={isRiskPredicting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-900 hover:bg-slate-50 disabled:opacity-50"
          >
            {isRiskPredicting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {riskStats ? 'Refresh Risk Prediction' : 'Predict Deforestation Risk'}
          </button>
        </div>

        {riskStats ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
            <div className="p-3 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-sans">Scored Grid Cells</div>
              <div className="text-base font-bold text-slate-900 mt-0.5">
                {riskStats.cells.total} ({riskStats.cells.high} High)
              </div>
            </div>
            <div className="p-3 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-sans">Mean Risk Score</div>
              <div className="text-base font-bold text-slate-900 mt-0.5">
                {riskStats.meanScore.toFixed(1)} / 100
              </div>
            </div>
            <div className="p-3 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-sans">Mean 2020 NDVI</div>
              <div className="text-base font-bold text-slate-900 mt-0.5">
                {riskStats.meanNdvi20.toFixed(3)}
              </div>
            </div>
            <div className="p-3 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-sans">Mean Slope (Qiyalik)</div>
              <div className="text-base font-bold text-slate-900 mt-0.5">
                {riskStats.meanSlope.toFixed(1)}°
              </div>
            </div>
          </div>
        ) : riskSummary?.status === 'empty' ? (
          <div className="text-xs text-slate-600">
            No vegetated land in this area for ML risk scoring (water or bare ground).
          </div>
        ) : (
          <div className="text-xs text-slate-600">
            Deforestation risk prediction has not been run for this drafted area yet. Click <strong>Predict Deforestation Risk</strong> above to score 30 m grid cells.
          </div>
        )}
      </section>
    </main>
  );
};

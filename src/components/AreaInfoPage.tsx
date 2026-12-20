import React, { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import L from 'leaflet';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Crosshair,
  Download,
  Loader2,
  Play,
  Printer,
} from 'lucide-react';
import type { CogFallbackReason } from '../lib/cogCovariates';
import {
  buildFieldBriefMarkdown,
  buildFieldBriefText,
  type FieldBriefParams,
} from '../lib/fieldBrief';
import type { LocalizedHotspot } from '../lib/hotspotClusters';
import {
  getAridHealthClassLabel,
  getCauseHintLabel,
  getNdviClassLabel,
  getOptionalLayerLabel,
  translations,
  type Language,
} from '../lib/i18n';
import { determineVegetationMode, type ClientMlRiskResult } from '../lib/mlModel2030';
import { triggerDownload } from '../lib/predictions';
import {
  getRegionEcosystem,
  getRegionLabel,
  getTierLabel,
  REGION_META,
  REGION_ORDER,
  serializeGrid1KmToCsv,
  serializeGrid1KmToGeoJson,
  TIER_COLORS,
  VALIDATION_METRICS,
} from '../lib/risk2030Data';
import { MODEL_PROVENANCE } from '../lib/provenance';
import {
  buildClientMlRiskImage,
  buildTerritorialHotspotImage,
  buildTerritorialRiskImage,
} from '../lib/territorialOverlay';
import type { DrawnShape } from '../types/deforestation';
import type { NdviAnalyzeResult } from '../types/ndvi';
import type {
  HighRiskPixel,
  RegionId,
  RegionSummaryRow,
  RegionTierBreakdown,
  RiskGridCell1Km,
  ShapeRiskAnalysis,
} from '../types/risk2030';
import { HighRiskPixelsTable } from './HighRiskPixelsTable';
import { NdviClassBarChart, NdviTimeSeriesChart } from './NdviCharts';
import { RegionalDashboard } from './RegionalDashboard';

interface AreaInfoPageProps {
  lang?: Language;
  // 2025->2030 Regional Report props
  regionSummaries: RegionSummaryRow[];
  gridCells1Km: RiskGridCell1Km[];
  highRiskPixels: HighRiskPixel[];
  isLoadingHotspots: boolean;
  selectedHotspotPixelId: string | null;
  tierBreakdowns: Record<RegionId, RegionTierBreakdown>;
  reportRegion: RegionId;
  onChangeReportRegion: (region: RegionId) => void;
  onFocusRegionOnMap: (region: RegionId) => void;
  onLoadHotspots: () => void;
  onSelectPixelOnMap: (px: HighRiskPixel) => void;
  onOpenMethodology: () => void;
  // Drafted custom ROI props
  activeShape: DrawnShape | null;
  shapeAnalysis?: ShapeRiskAnalysis | null;
  clientMlResult?: ClientMlRiskResult | null;
  cogFallbackReason?: CogFallbackReason | null;
  hotspots?: LocalizedHotspot[];
  isScoringCovariates?: boolean;
  ndviResult: NdviAnalyzeResult | null;
  isNdviAnalyzing: boolean;
  downloadingFormat: 'ndvi' | 's2' | 'diff' | null;
  onBackToMap: () => void;
  onRunNdviForShape: () => void;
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
  lang = 'en',
  regionSummaries,
  gridCells1Km,
  highRiskPixels,
  isLoadingHotspots,
  selectedHotspotPixelId,
  tierBreakdowns,
  reportRegion,
  onChangeReportRegion,
  onFocusRegionOnMap,
  onLoadHotspots,
  onSelectPixelOnMap,
  onOpenMethodology,
  activeShape,
  shapeAnalysis = null,
  clientMlResult = null,
  cogFallbackReason = null,
  hotspots = [],
  isScoringCovariates = false,
  ndviResult,
  isNdviAnalyzing,
  downloadingFormat,
  onBackToMap,
  onRunNdviForShape,
  onDownloadGeoTiff,
}) => {
  const t = translations[lang];
  const miniMapElRef = useRef<HTMLDivElement | null>(null);
  const miniMapRef = useRef<L.Map | null>(null);
  const regionMapElRef = useRef<HTMLDivElement | null>(null);
  const regionMapRef = useRef<L.Map | null>(null);
  const regionDetailRef = useRef<HTMLElement | null>(null);
  const [copiedGeoJson, setCopiedGeoJson] = useState(false);
  const [printTarget, setPrintTarget] = useState<'shape' | 'region'>(() =>
    activeShape ? 'shape' : 'region'
  );

  useEffect(() => {
    if (!activeShape) {
      setPrintTarget('region');
    }
  }, [activeShape]);

  const handlePrintRegion = () => {
    flushSync(() => {
      setPrintTarget('region');
    });
    window.print();
  };

  const handlePrintShape = () => {
    flushSync(() => {
      setPrintTarget('shape');
    });
    window.print();
  };

  const selectedSummary = useMemo(
    () => regionSummaries.find((s) => s.region === reportRegion) ?? null,
    [regionSummaries, reportRegion]
  );

  const regionCells = useMemo(
    () => gridCells1Km.filter((c) => c.region === reportRegion),
    [gridCells1Km, reportRegion]
  );

  const topRegionCells = useMemo(
    () =>
      [...regionCells]
        .sort((a, b) => b.mean_risk - a.mean_risk || b.max_risk - a.max_risk)
        .slice(0, 20),
    [regionCells]
  );

  const regionBreakdown = tierBreakdowns[reportRegion];
  const regionMeta = REGION_META[reportRegion];
  const regionLabel = getRegionLabel(reportRegion, lang);
  const regionEco = getRegionEcosystem(reportRegion, lang);

  // Regional mini-map showing 1 km grid cells
  useEffect(() => {
    if (!regionMapElRef.current) return;
    if (regionMapRef.current) {
      regionMapRef.current.remove();
      regionMapRef.current = null;
    }

    const map = L.map(regionMapElRef.current, {
      zoomControl: false,
      attributionControl: false,
    });
    L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17,
    }).addTo(map);

    const territorialImg = buildTerritorialRiskImage(regionCells, 'cell_tier');
    if (territorialImg) {
      L.imageOverlay(territorialImg.dataUrl, territorialImg.bounds, {
        opacity: 1.0,
        interactive: false,
        className: 'risk-area-overlay',
      }).addTo(map);
    }

    const [minLon, minLat, maxLon, maxLat] = regionMeta.bbox;
    map.fitBounds(
      [
        [minLat, minLon],
        [maxLat, maxLon],
      ],
      { padding: [18, 18], maxZoom: 12 }
    );
    regionMapRef.current = map;

    return () => {
      map.remove();
      regionMapRef.current = null;
    };
  }, [reportRegion, regionCells, regionMeta.bbox]);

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

    const isVegEligible =
      ndviResult?.status === 'ok' &&
      determineVegetationMode(ndviResult.stats.mean, ndviResult.msavi2Stats?.mean) !== 'bare';
    if (isVegEligible && clientMlResult) {
      const clientImg = buildClientMlRiskImage(clientMlResult, 'cell_tier', activeShape);
      if (clientImg) {
        L.imageOverlay(clientImg.dataUrl, clientImg.bounds, {
          opacity: 0.78,
          interactive: false,
          className: 'risk-area-overlay',
        }).addTo(map);
      }
    } else if (isVegEligible && shapeAnalysis && shapeAnalysis.cells.length > 0) {
      const roiRiskImg = buildTerritorialRiskImage(shapeAnalysis.cells, 'cell_tier', activeShape);
      if (roiRiskImg) {
        L.imageOverlay(roiRiskImg.dataUrl, roiRiskImg.bounds, {
          opacity: 0.76,
          interactive: false,
          className: 'risk-area-overlay',
        }).addTo(map);
      }
      if (shapeAnalysis.highRiskPixels.length > 0) {
        const roiHotspotImg = buildTerritorialHotspotImage(shapeAnalysis.highRiskPixels, activeShape);
        if (roiHotspotImg) {
          L.imageOverlay(roiHotspotImg.dataUrl, roiHotspotImg.bounds, {
            opacity: 0.88,
            interactive: false,
            className: 'risk-area-overlay',
          }).addTo(map);
        }
      }
    }

    const poly = L.polygon(
      activeShape.vertices.map((v) => [v.lat, v.lon] as [number, number]),
      {
        color: '#0284c7',
        weight: 2.5,
        fillColor: '#0284c7',
        fillOpacity: 0.06,
      }
    ).addTo(map);

    map.fitBounds(poly.getBounds(), { padding: [24, 24], maxZoom: 15 });
    miniMapRef.current = map;

    return () => {
      map.remove();
      miniMapRef.current = null;
    };
  }, [activeShape, shapeAnalysis, clientMlResult, ndviResult]);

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

  return (
    <main className="flex-1 max-w-[1240px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="no-print space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBackToMap}
            className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t.backToMap}
          </button>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            {t.regionalReportsTitle}
          </h1>
          <p className="text-xs text-slate-600">{t.regionalOverviewSub}</p>
        </div>

        {/* Region Tabs */}
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md text-xs">
          {REGION_ORDER.map((rId) => {
            const active = reportRegion === rId;
            return (
              <button
                key={rId}
                type="button"
                onClick={() => onChangeReportRegion(rId)}
                className={`px-2.5 py-1.5 rounded font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {getRegionLabel(rId, lang)}
              </button>
            );
          })}
        </div>
      </div>

      {/* 6 Regional Overview Cards, Summary Charts, and Comparison Matrix */}
      <RegionalDashboard
        lang={lang}
        summaries={regionSummaries}
        tierBreakdowns={tierBreakdowns}
        selectedRegion={reportRegion}
        onSelectRegion={(r) => {
          if (r === 'all') {
            onBackToMap();
          } else {
            onFocusRegionOnMap(r);
          }
        }}
        onOpenReport={(r) => {
          onChangeReportRegion(r);
          regionDetailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
        onOpenMethodology={onOpenMethodology}
      />

      {/* Selected Regional Report Card */}
      <section ref={regionDetailRef} className="bg-white border border-slate-200 rounded-md p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">{regionLabel}</h2>
            <div className="text-xs text-slate-600">
              {regionEco}
              {regionMeta.isHeldOutValidation && (
                <span className="text-emerald-800 font-semibold">
                  {' '}
                  · {t.heldOutValidationTag} (PR-AUC {VALIDATION_METRICS.prAuc} /{' '}
                  {VALIDATION_METRICS.prBaseline} {t.baselineWord} · ROC-AUC {VALIDATION_METRICS.rocAuc})
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrintRegion}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              {t.printRegionReportBtn}
            </button>
            <button
              type="button"
              onClick={() => onFocusRegionOnMap(reportRegion)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Crosshair className="w-3.5 h-3.5" />
              {t.focusRegion}
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `risk_grid_1km_${reportRegion}.csv`,
                  serializeGrid1KmToCsv(regionCells),
                  'text/csv;charset=utf-8'
                )
              }
              disabled={regionCells.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {t.gridCsv}
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `risk_grid_1km_${reportRegion}.geojson`,
                  serializeGrid1KmToGeoJson(regionCells),
                  'application/geo+json;charset=utf-8'
                )
              }
              disabled={regionCells.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {t.gridGeoJson}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-6 items-stretch">
          <div className="space-y-4">
            {selectedSummary && (
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded bg-slate-50 border border-slate-200">
                  <dt className="text-slate-500">{t.pixelsNonLoss}</dt>
                  <dd className="font-mono font-bold text-slate-900 text-base tabular-nums mt-0.5">
                    {selectedSummary.pixels.toLocaleString()}
                  </dd>
                </div>
                <div className="p-3 rounded bg-slate-50 border border-slate-200">
                  <dt className="text-slate-500">{t.total1kmCells}</dt>
                  <dd className="font-mono font-bold text-slate-900 text-base tabular-nums mt-0.5">
                    {regionBreakdown?.totalCells.toLocaleString() ?? regionCells.length}
                  </dd>
                </div>
                <div className="p-3 rounded bg-slate-50 border border-slate-200">
                  <dt className="text-slate-500">{t.highTierPixels}</dt>
                  <dd className="font-mono font-bold text-red-700 text-base tabular-nums mt-0.5">
                    {selectedSummary.high_tier_pixels.toLocaleString()}
                  </dd>
                </div>
                <div className="p-3 rounded bg-slate-50 border border-slate-200">
                  <dt className="text-slate-500">{t.meanRiskRanking}</dt>
                  <dd className="font-mono font-bold text-slate-900 text-base tabular-nums mt-0.5">
                    {selectedSummary.mean_risk.toFixed(4)}
                  </dd>
                </div>
                <div className="p-3 rounded bg-slate-50 border border-slate-200">
                  <dt className="text-slate-500">{t.medianRiskRanking}</dt>
                  <dd className="font-mono font-bold text-slate-900 text-base tabular-nums mt-0.5">
                    {selectedSummary.median_risk.toFixed(4)}
                  </dd>
                </div>
                <div className="p-3 rounded bg-slate-50 border border-slate-200">
                  <dt className="text-slate-500">{t.meanNdvi2025Label}</dt>
                  <dd className="font-mono font-bold text-emerald-800 text-base tabular-nums mt-0.5">
                    {selectedSummary.mean_ndvi2025.toFixed(4)}
                  </dd>
                </div>
              </dl>
            )}

            {selectedSummary && (
              <div className="p-3 rounded border border-slate-200 bg-slate-50/70 text-xs flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-700 font-medium">
                  {t.indicativeBaselineLabel} (<code>indicative_loss_share</code>):
                </span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {(selectedSummary.indicative_loss_share * 100).toFixed(2)}%
                </span>
              </div>
            )}

            {/* 1 km Tier Breakdown Table */}
            {regionBreakdown && regionBreakdown.totalCells > 0 && (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-1.5 font-medium">{t.colTier1km}</th>
                    <th className="py-1.5 font-medium text-right font-mono">{t.colCells}</th>
                    <th className="py-1.5 font-medium text-right font-mono">{t.colShare}</th>
                    <th className="py-1.5 font-medium pl-4">{t.colFieldPriority}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(['High', 'Elevated', 'Medium', 'Low'] as const).map((tier) => {
                    const count = regionBreakdown[tier];
                    const share = (count / regionBreakdown.totalCells) * 100;
                    const note =
                      tier === 'High'
                        ? t.priority1Note
                        : tier === 'Elevated'
                          ? t.priority2Note
                          : tier === 'Medium'
                            ? t.priorityRoutineNote
                            : t.priorityLowNote;
                    return (
                      <tr key={tier}>
                        <td className="py-1.5 font-semibold flex items-center gap-2 text-slate-900">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: TIER_COLORS[tier] }}
                          />
                          {getTierLabel(tier, lang)}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {count.toLocaleString()}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-slate-600">
                          {share.toFixed(1)}%
                        </td>
                        <td className="py-1.5 pl-4 text-slate-600">{note}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          <div className="min-h-[260px] rounded border border-slate-200 overflow-hidden bg-slate-100">
            <div ref={regionMapElRef} className="w-full h-full min-h-[260px]" />
          </div>
        </div>

        {/* Top 20 1 km Cells in Region */}
        {topRegionCells.length > 0 && (
          <div className="pt-2 border-t border-slate-200 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <h3 className="font-bold text-slate-900">
                {t.topCellsHeading}: {regionLabel}
              </h3>
              <span className="text-slate-500">
                {t.rankedWithinRegionNote} ({regionLabel})
              </span>
            </div>
            <div className="overflow-x-auto max-h-[280px]">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="sticky top-0 bg-white border-b border-slate-200 font-mono text-[11px] text-slate-600">
                  <tr>
                    <th className="py-1.5 px-2.5 text-right font-sans">{t.colCellLon}</th>
                    <th className="py-1.5 px-2.5 text-right font-sans">{t.colCellLat}</th>
                    <th className="py-1.5 px-2.5 text-right font-sans">{t.colCellPixels}</th>
                    <th className="py-1.5 px-2.5 text-right font-sans">{t.colCellMeanRisk}</th>
                    <th className="py-1.5 px-2.5 text-right font-sans">{t.colCellMaxRisk}</th>
                    <th className="py-1.5 px-2.5 text-right font-sans">{t.colCellHighShare}</th>
                    <th className="py-1.5 px-2.5 text-left font-sans">{t.colCellTier}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {topRegionCells.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-1.5 px-2.5 text-right text-slate-800">
                        {c.cell_lon.toFixed(3)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-slate-800">
                        {c.cell_lat.toFixed(3)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-slate-700">
                        {c.pixels.toLocaleString()}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-bold text-slate-900">
                        {c.mean_risk.toFixed(3)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-slate-800">
                        {c.max_risk.toFixed(3)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-slate-700">
                        {(c.high_share * 100).toFixed(1)}%
                      </td>
                      <td
                        className="py-1.5 px-2.5 text-left font-sans font-semibold"
                        style={{ color: TIER_COLORS[c.cell_tier] }}
                      >
                        {getTierLabel(c.cell_tier, lang)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Custom Drafted Area Report (if user drew a polygon/box on the map) */}
      {activeShape && geoSummary ? (
        <div className="space-y-6 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                {t.draftedAreaReport}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                <span>
                  {ndviResult?.meta.regionLabel ||
                    `${geoSummary.centroidLat.toFixed(4)}°N, ${geoSummary.centroidLon.toFixed(4)}°E`}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {geoSummary.areaHa.toFixed(2)} {t.haUnit} ({geoSummary.areaKm2.toFixed(3)} km²)
                </span>
                <span aria-hidden="true">·</span>
                <span>{activeShape.kind === 'box' ? t.shapeKindBox : t.shapeKindPolygon}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePrintShape}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
              >
                <Printer className="w-3.5 h-3.5" />
                {t.printReportBtn}
              </button>
              {clientMlResult && (() => {
                const createBriefParams = (): FieldBriefParams => ({
                  lang,
                  activeShape,
                  regionLabel:
                    shapeAnalysis && shapeAnalysis.regions.length > 0
                      ? shapeAnalysis.regions.map((r) => getRegionLabel(r, lang)).join(', ')
                      : ndviResult?.meta.regionLabel || t.selectedArea,
                  ndviResult,
                  riskSummary: {
                    overallTier: clientMlResult.overallTier,
                    meanRisk: clientMlResult.meanRisk,
                    maxRisk: clientMlResult.maxRisk,
                    highSharePct: clientMlResult.highSharePct,
                    highElevatedPct: clientMlResult.highElevPct,
                    scoredPixels: clientMlResult.scoredPixels,
                    vegetationMode: clientMlResult.vegetationMode,
                    priorLossPixels: clientMlResult.priorLossPixels,
                    recoveredLossPixels: clientMlResult.recoveredLossPixels,
                    consecutiveDeficitYears: clientMlResult.consecutiveDeficitYears,
                    springEphemeralWarning: clientMlResult.springEphemeralWarning,
                    modelVersion: clientMlResult.modelVersion,
                    hasFullCovariates: !clientMlResult.isRelativeFallback,
                    v3LayersLoaded: clientMlResult.v3LayersLoaded,
                    v3LayersTotal: clientMlResult.v3LayersTotal,
                    missingV3Layers: clientMlResult.missingV3Layers,
                  },
                  hotspots,
                });
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const md = buildFieldBriefMarkdown(createBriefParams());
                        triggerDownload(
                          `greenmount_field_brief_${activeShape.id}.md`,
                          md,
                          'text/markdown;charset=utf-8'
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t.downloadBriefBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const txt = buildFieldBriefText(createBriefParams());
                        triggerDownload(
                          `greenmount_field_brief_${activeShape.id}.txt`,
                          txt,
                          'text/plain;charset=utf-8'
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t.downloadBriefTxtBtn}
                    </button>
                  </>
                );
              })()}
              <button
                type="button"
                onClick={handleCopyGeoJson}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
              >
                {copiedGeoJson ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedGeoJson ? t.copiedGeoJson : t.copyGeoJson}
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerDownload(
                    'drafted_area.geojson',
                    shapeGeoJson,
                    'application/geo+json;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                {t.boundaryGeoJson}
              </button>
            </div>
          </div>

          {/* Section 1: Spatial Geometry & Preview Map */}
          <section className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-6 bg-white border border-slate-200 rounded-md p-5">
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-slate-900">{t.sectionGeometry}</h3>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <dt className="text-slate-500">{t.areaHectares}</dt>
                  <dd className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                    {geoSummary.areaHa.toLocaleString(undefined, { maximumFractionDigits: 2 })} {t.haUnit}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.areaKm2}</dt>
                  <dd className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                    {geoSummary.areaKm2.toFixed(3)} km²
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.perimeter}</dt>
                  <dd className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                    {geoSummary.perimeterKm.toFixed(2)} km
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.centroid}</dt>
                  <dd className="font-mono text-slate-800 tabular-nums mt-0.5">
                    {geoSummary.centroidLon.toFixed(5)}°E, {geoSummary.centroidLat.toFixed(5)}°N
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.vertices}</dt>
                  <dd className="font-mono text-slate-800 tabular-nums mt-0.5">
                    {geoSummary.verticesCount} {t.pointsLabel} ({activeShape.kind === 'box' ? t.shapeKindBox : t.shapeKindPolygon})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.boundingBox}</dt>
                  <dd className="font-mono text-slate-800 tabular-nums text-[11px] mt-0.5">
                    [{geoSummary.minLon.toFixed(4)}, {geoSummary.minLat.toFixed(4)},{' '}
                    {geoSummary.maxLon.toFixed(4)}, {geoSummary.maxLat.toFixed(4)}]
                  </dd>
                </div>
              </dl>

              <details className="pt-2 border-t border-slate-200 text-xs">
                <summary className="cursor-pointer font-semibold text-slate-700 hover:text-slate-900">
                  {t.inspectGeoJson}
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

          {/* Section 2: Current Vegetation Condition */}
          <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{t.sectionVegetation}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {ndviResult?.status === 'ok'
                    ? `${ndviResult.meta.startDate} → ${ndviResult.meta.endDate} · < ${
                        ndviResult.meta.effectiveMaxCloud ?? ndviResult.meta.maxCloud
                      }%${
                        ndviResult.meta.cloudRelaxed ? ` (${t.cloudRelaxedNote})` : ''
                      } · ${t.scaleLabel}: ${ndviResult.meta.scaleM} ${t.mUnit}`
                    : t.vegetationSubtitleFallback}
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
                      {t.ndviShortTiff}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDownloadGeoTiff('s2')}
                      disabled={downloadingFormat !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5 text-sky-700" />
                      {t.s2ShortTiff}
                    </button>
                    {Boolean(ndviResult.change || ndviResult.raster.diff) && (
                      <button
                        type="button"
                        onClick={() => onDownloadGeoTiff('diff')}
                        disabled={downloadingFormat !== null}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5 text-sky-700" />
                        {t.diffShortTiff}
                      </button>
                    )}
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
                  {ndviResult?.status === 'ok' ? t.refreshLiveNdvi : t.analyzeCurrentNdvi}
                </button>
              </div>
            </div>

            {ndviResult && ndviResult.status === 'ok' ? (
              <div className="space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs font-mono tabular-nums">
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.meanNdvi}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {ndviResult.stats.mean.toFixed(3)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.minNdvi}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {ndviResult.stats.min.toFixed(3)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.maxNdvi}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {ndviResult.stats.max.toFixed(3)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.stdDev}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {ndviResult.stats.std.toFixed(3)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.medianNdvi}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {ndviResult.stats.median.toFixed(3)}
                    </div>
                  </div>
                </div>

                {ndviResult.change && (
                  <div className="p-3.5 rounded bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center gap-x-6 gap-y-1 font-mono tabular-nums">
                    <span className="font-sans font-semibold text-slate-900">
                      {t.changeVs} {ndviResult.change.baselineYear}:
                    </span>
                    <span>
                      {t.mean} dNDVI:{' '}
                      <strong>
                        {ndviResult.change.meanDiff >= 0 ? '+' : ''}
                        {ndviResult.change.meanDiff.toFixed(3)}
                      </strong>
                    </span>
                    <span className="text-red-700">
                      {t.decline} (&le;-0.15):{' '}
                      <strong>
                        {ndviResult.change.declineHa.toFixed(2)} {t.haUnit} ({ndviResult.change.declinePct}%)
                      </strong>
                    </span>
                    <span className="text-emerald-700">
                      {t.gainLabel} (&ge;+0.15):{' '}
                      <strong>{ndviResult.change.gainHa.toFixed(2)} {t.haUnit}</strong>
                    </span>
                  </div>
                )}

                {ndviResult.msavi2Stats && (
                  <div className="p-3 rounded bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                    <span className="font-sans font-semibold text-slate-900">
                      {t.msavi2Label}
                    </span>
                    <span className="text-slate-700">
                      {t.mean}: <strong>{ndviResult.msavi2Stats.mean.toFixed(3)}</strong> ·{' '}
                      {t.median}: <strong>{ndviResult.msavi2Stats.median.toFixed(3)}</strong>
                    </span>
                  </div>
                )}

                {(ndviResult.droughtAnalysis?.springEphemeralRisk ||
                  ndviResult.seasonalBaseline?.springEphemeralWindow) && (
                  <div
                    role="note"
                    className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5 leading-relaxed"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="font-semibold">{t.springEphemeralWarningTitle}</div>
                      <p className="text-amber-900/90">{t.springEphemeralWarningBody}</p>
                    </div>
                  </div>
                )}

                {ndviResult.seasonalBaseline && (() => {
                  const sb = ndviResult.seasonalBaseline;
                  const anom = sb.ndviAnomalyVsNorm;
                  const lagYears =
                    ndviResult.droughtAnalysis?.consecutiveDeficitYears ??
                    sb.consecutiveDeficitYears ??
                    0;
                  return (
                    <div className="p-3.5 rounded bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-3 font-mono tabular-nums">
                      <span className="font-sans font-semibold text-slate-900">
                        {t.seasonalNormLabel} ({sb.yearsUsed.join(', ')})
                      </span>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-slate-700">
                        <span>
                          {t.median}: <strong>{sb.ndvi.median.toFixed(3)}</strong> ({sb.ndvi.p25.toFixed(3)}–{sb.ndvi.p75.toFixed(3)})
                        </span>
                        {anom !== undefined && (
                          <span
                            className={`font-semibold ${
                              anom <= -0.05
                                ? 'text-red-700'
                                : anom >= 0.05
                                  ? 'text-emerald-700'
                                  : 'text-slate-700'
                            }`}
                          >
                            {t.seasonalAnomalyLabel}: {anom >= 0 ? '+' : ''}
                            {anom.toFixed(3)}
                          </span>
                        )}
                        {sb.ndviTrendPerYear !== undefined && (
                          <span>
                            {t.ndviTrend5yrLabel}: {sb.ndviTrendPerYear >= 0 ? '+' : ''}
                            {sb.ndviTrendPerYear.toFixed(3)}{t.perYrSuffix}
                          </span>
                        )}
                        {lagYears >= 2 && (
                          <span className="text-amber-800 font-semibold">
                            {t.droughtLagLabel}: {lagYears}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {ndviResult.aridHealthClasses && ndviResult.aridHealthClasses.length > 0 && (
                  <div className="p-3.5 rounded bg-amber-50/40 border border-amber-200 text-xs space-y-2">
                    <div className="font-semibold text-amber-950">{t.aridHealthBreakdownTitle}</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {ndviResult.aridHealthClasses.map((cls) => (
                        <div
                          key={cls.id}
                          className="p-2.5 rounded border border-amber-200/80 bg-white space-y-0.5"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-800">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{ backgroundColor: cls.color }}
                            />
                            <span className="truncate">{getAridHealthClassLabel(cls.id, lang)}</span>
                          </div>
                          <div className="flex items-center justify-between font-mono tabular-nums text-[11px] text-slate-600">
                            <span>{cls.range}</span>
                            <strong className="text-slate-900">
                              {cls.pct.toFixed(1)}% ({cls.areaHa.toFixed(1)} {t.haUnit})
                            </strong>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div>
                    <NdviClassBarChart classes={ndviResult.classes} height={200} lang={lang} />
                    <table className="w-full mt-3 text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-slate-500">
                          <th className="py-1.5 font-medium">{t.vegClassCol}</th>
                          <th className="py-1.5 font-medium font-mono">{t.ndviRangeCol}</th>
                          <th className="py-1.5 font-medium text-right font-mono">{t.areaHaCol}</th>
                          <th className="py-1.5 font-medium text-right font-mono">{t.shareCol}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ndviResult.classes.map((c) => (
                          <tr key={c.id} className="border-b border-slate-100">
                            <td className="py-1.5 flex items-center gap-2 text-slate-800 font-medium">
                              <span
                                className="w-2.5 h-2.5 rounded-xs shrink-0"
                                style={{ backgroundColor: c.color }}
                              />
                              {getNdviClassLabel(c.id, lang)}
                            </td>
                            <td className="py-1.5 font-mono text-slate-600">{c.range}</td>
                            <td className="py-1.5 text-right font-mono tabular-nums text-slate-900 font-semibold">
                              {c.areaHa.toFixed(2)} {t.haUnit}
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
                    <NdviTimeSeriesChart
                      points={ndviResult.timeSeries}
                      seasonalBaseline={ndviResult.seasonalBaseline}
                      height={200}
                      lang={lang}
                    />
                    <table className="w-full mt-3 text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-slate-500">
                          <th className="py-1.5 font-medium">{t.sceneDateCol}</th>
                          <th className="py-1.5 font-medium text-right font-mono">{t.cloudPctCol}</th>
                          <th className="py-1.5 font-medium text-right font-mono">{t.meanNdviCol}</th>
                          <th className="py-1.5 font-medium text-right font-mono">{t.validPixelsCol}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ndviResult.timeSeries.map((pt) => (
                          <tr key={pt.sceneId + pt.date} className="border-b border-slate-100">
                            <td className="py-1.5 font-mono text-slate-800">{pt.date}</td>
                            <td className="py-1.5 text-right font-mono tabular-nums text-slate-600">
                              {pt.cloudCover}%
                            </td>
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
              <div className="text-xs text-slate-600 py-2">{t.noNdviRunYet}</div>
            )}
          </section>

          {/* Section 3: Gated 2025->2030 ML Risk Analysis for Drawn Selection */}
          <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {t.sectionRisk}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{t.riskSubtitle}</p>
              </div>
              <button
                type="button"
                onClick={onOpenMethodology}
                className="text-xs font-medium text-sky-700 hover:text-sky-900 underline underline-offset-2 whitespace-nowrap"
              >
                {t.methodologyLinkBtn}
              </button>
            </div>

            {isNdviAnalyzing ? (
              <div className="p-3 rounded bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{t.waitingForNdvi}</span>
              </div>
            ) : ndviResult?.status === 'empty' ||
              (ndviResult?.status === 'ok' &&
                determineVegetationMode(ndviResult.stats.mean, ndviResult.msavi2Stats?.mean) ===
                  'bare') ? (
              <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-950 font-medium">
                {t.lowVegBlockedMsg}
              </div>
            ) : ndviResult?.status !== 'ok' ? (
              <div className="p-3 rounded bg-slate-50 border border-slate-200 text-xs text-slate-600">
                {t.ndviErrorGateMsg}
              </div>
            ) : isScoringCovariates ? (
              <div className="p-3 rounded bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{t.scoringCovariatesStatus}</span>
              </div>
            ) : clientMlResult ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-600">
                  <span>
                    {clientMlResult.isRelativeFallback
                      ? t.clientMlSourceBadge
                      : t.clientMlFullSourceBadge}
                  </span>
                  {shapeAnalysis && shapeAnalysis.regions.length > 0 && (
                    <span className="text-emerald-800 font-semibold">
                      {shapeAnalysis.regions.map((r) => getRegionLabel(r, lang)).join(', ')}
                    </span>
                  )}
                </div>

                {clientMlResult.isRelativeFallback ? (
                  <div
                    role="note"
                    className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5 leading-relaxed"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="font-semibold">
                        {cogFallbackReason === 'outside_coverage'
                          ? t.outsideUzR2Title
                          : cogFallbackReason === 'error'
                            ? t.r2ErrorFallbackTitle
                            : t.clientMlDisclaimerTitle}
                      </div>
                      <p className="text-amber-900/90">
                        {cogFallbackReason === 'outside_coverage'
                          ? t.outsideUzR2Body
                          : cogFallbackReason === 'error'
                            ? t.r2ErrorFallbackBody
                            : t.clientMlDisclaimerBody}
                      </p>
                    </div>
                  </div>
                ) : clientMlResult.missingV3Layers.length > 0 ? (
                  <div
                    role="note"
                    className="px-3 py-2 rounded bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed"
                  >
                    <span className="font-semibold text-slate-800">
                      {t.v3PartialNoticeTitle} ({clientMlResult.v3LayersLoaded}/
                      {clientMlResult.v3LayersTotal} {t.v3ActiveLayersShort})
                    </span>
                    : {t.v3PartialNoticeBodyPrefix}{' '}
                    {clientMlResult.missingV3Layers
                      .map((k) => getOptionalLayerLabel(k, lang))
                      .join(', ')}
                    .
                  </div>
                ) : null}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.overallRiskLevel}</div>
                    <div
                      className="text-base font-bold mt-0.5"
                      style={{ color: TIER_COLORS[clientMlResult.overallTier] }}
                    >
                      {getTierLabel(clientMlResult.overallTier, lang)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.meanMlScoreLabel}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {clientMlResult.meanRisk.toFixed(3)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.metricMaxRisk}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {clientMlResult.maxRisk.toFixed(3)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.scoredPixelsLabel}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {clientMlResult.scoredPixels.toLocaleString()}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                  {(['High', 'Elevated', 'Medium', 'Low'] as const).map((tier) => (
                    <div
                      key={tier}
                      className="px-3 py-2 rounded border border-slate-200 bg-white flex items-center justify-between"
                    >
                      <span className="font-sans font-semibold flex items-center gap-2 text-slate-800">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: TIER_COLORS[tier] }}
                        />
                        {getTierLabel(tier, lang)}
                      </span>
                      <span className="font-bold text-slate-900">
                        {clientMlResult.tierCounts[tier].toLocaleString()} {t.pxUnit}
                      </span>
                    </div>
                  ))}
                </div>
                {(clientMlResult.priorLossPixels ?? 0) > 0 && (
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {t.priorLossMaskedLabel}: {clientMlResult.priorLossPixels.toLocaleString()} {t.pxUnit}
                  </div>
                )}
              </div>
            ) : shapeAnalysis && shapeAnalysis.cellCount > 0 ? (
              <div className="space-y-4">
                {shapeAnalysis.regions.length > 1 && (
                  <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    {t.multiRegionWarning}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.cellsAndPixelsLabel}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {shapeAnalysis.cellCount.toLocaleString()} ({shapeAnalysis.totalPixels.toLocaleString()} {t.pxUnit})
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.meanRiskRanking}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {shapeAnalysis.meanRisk.toFixed(3)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.metricMaxRisk}</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5">
                      {shapeAnalysis.maxRisk.toFixed(3)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-sans">{t.highTierPixels}</div>
                    <div className="text-base font-bold text-red-700 mt-0.5">
                      {shapeAnalysis.highPixelCount.toLocaleString()} {t.pxUnit} ({shapeAnalysis.highSharePct.toFixed(1)}%)
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                  {(['High', 'Elevated', 'Medium', 'Low'] as const).map((tier) => (
                    <div
                      key={tier}
                      className="px-3 py-2 rounded border border-slate-200 bg-white flex items-center justify-between"
                    >
                      <span className="font-sans font-semibold flex items-center gap-2 text-slate-800">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: TIER_COLORS[tier] }}
                        />
                        {getTierLabel(tier, lang)}
                      </span>
                      <span className="font-bold text-slate-900">
                        {shapeAnalysis.tierCounts[tier].toLocaleString()} {t.cellsLabel}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
                  <span>
                    {t.regionsLabel}:{' '}
                    <strong className="font-sans text-slate-900">
                      {shapeAnalysis.regions.map((r) => getRegionLabel(r, lang)).join(', ')}
                    </strong>
                  </span>
                  {shapeAnalysis.meanHighRiskScore !== null && (
                    <span>
                      {t.hotspotMeanRiskLabel}: <strong>{shapeAnalysis.meanHighRiskScore.toFixed(3)}</strong>
                    </span>
                  )}
                  {shapeAnalysis.meanHighRiskNdvi2025 !== null && (
                    <span>
                      {t.hotspotMeanNdviLabel}: <strong>{shapeAnalysis.meanHighRiskNdvi2025.toFixed(3)}</strong>
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-600">{t.lowVegBlockedMsg}</div>
            )}
          </section>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-md px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-slate-600">{t.noAreaDesc}</span>
          <button
            type="button"
            onClick={onBackToMap}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold rounded bg-slate-900 text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t.backToMap}
          </button>
        </div>
      )}
      {/* High-Tier Hotspot Pixels Table (moved here from Map screen) */}
      <HighRiskPixelsTable
        lang={lang}
        pixels={highRiskPixels}
        activeShape={activeShape}
        shapePixels={shapeAnalysis?.highRiskPixels}
        selectedRegion={reportRegion}
        selectedPixelId={selectedHotspotPixelId}
        isLoading={isLoadingHotspots}
        onLoadHotspots={onLoadHotspots}
        onSelectPixel={onSelectPixelOnMap}
      />
      </div>

      {activeShape && printTarget === 'shape' ? (
        <div className="print-only-brief space-y-4 text-xs text-slate-900">
          <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold">{t.fieldBriefTitle}</h1>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {(shapeAnalysis && shapeAnalysis.regions.length > 0
                  ? shapeAnalysis.regions.map((r) => getRegionLabel(r, lang)).join(', ')
                  : ndviResult?.meta.regionLabel || t.selectedArea)}{' '}
                · {activeShape.areaHa.toFixed(1)} {t.haUnit} ({(activeShape.areaHa / 100).toFixed(2)} km²)
              </p>
            </div>
            <div className="text-right font-mono text-[11px] text-slate-600">
              <div>{new Date().toISOString().slice(0, 10)}</div>
              {clientMlResult && (
                <div>
                  {getTierLabel(clientMlResult.overallTier, lang)} {t.riskWordSuffix}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3 font-mono tabular-nums print-avoid-break">
            <div className="p-2.5 border border-slate-300 rounded">
              <div className="font-sans text-[10px] text-slate-500">{t.meanNdvi}</div>
              <div className="text-sm font-bold">
                {ndviResult?.status === 'ok' ? ndviResult.stats.mean.toFixed(3) : '—'}
              </div>
            </div>
            <div className="p-2.5 border border-slate-300 rounded">
              <div className="font-sans text-[10px] text-slate-500">{t.meanNdmiLabel}</div>
              <div className="text-sm font-bold">
                {ndviResult?.status === 'ok' && ndviResult.ndmiStats
                  ? ndviResult.ndmiStats.mean.toFixed(3)
                  : '—'}
              </div>
            </div>
            <div className="p-2.5 border border-slate-300 rounded">
              <div className="font-sans text-[10px] text-slate-500">{t.meanMlScoreLabel}</div>
              <div className="text-sm font-bold">
                {clientMlResult ? clientMlResult.meanRisk.toFixed(3) : '—'}
              </div>
            </div>
            <div className="p-2.5 border border-slate-300 rounded">
              <div className="font-sans text-[10px] text-slate-500">{t.highElevatedArea}</div>
              <div className="text-sm font-bold">
                {clientMlResult ? `${clientMlResult.highElevPct.toFixed(0)}%` : '—'}
              </div>
            </div>
          </div>

          {ndviResult?.status === 'ok' && ndviResult.seasonalBaseline && (
            <div className="p-2.5 border border-slate-300 rounded text-[11px] flex justify-between print-avoid-break">
              <span>
                <strong>{t.seasonalNormLabel}:</strong>{' '}
                {ndviResult.seasonalBaseline.ndvi.median.toFixed(3)} (
                {ndviResult.seasonalBaseline.ndvi.p25.toFixed(3)}–
                {ndviResult.seasonalBaseline.ndvi.p75.toFixed(3)})
              </span>
              {ndviResult.seasonalBaseline.ndviAnomalyVsNorm !== undefined && (
                <span className="font-mono">
                  {t.seasonalAnomalyLabel}:{' '}
                  {ndviResult.seasonalBaseline.ndviAnomalyVsNorm >= 0 ? '+' : ''}
                  {ndviResult.seasonalBaseline.ndviAnomalyVsNorm.toFixed(3)}
                </span>
              )}
            </div>
          )}

          <div className="p-2.5 border border-slate-300 rounded text-[11px] print-avoid-break">
            <strong>{t.protectedAreaStatusLabel}:</strong>{' '}
            {hotspots.some((h) => h.protectedFlag === 1)
              ? t.protectedInsideLabel
              : t.protectedOutsideLabel}
            {clientMlResult?.vegetationMode === 'arid_saxaul' ? ` · ${t.aridModeBadge}` : ''}
          </div>

          {hotspots.length > 0 && (
            <div className="space-y-1.5 print-avoid-break">
              <h2 className="text-xs font-bold uppercase">{t.localizedHotspotsTitle}</h2>
              <table className="w-full text-[11px] border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 text-left">
                    <th className="p-1.5 border border-slate-300">#</th>
                    <th className="p-1.5 border border-slate-300">{t.centroid}</th>
                    <th className="p-1.5 border border-slate-300 text-right">{t.areaLabel}</th>
                    <th className="p-1.5 border border-slate-300 text-right">{t.metricMaxRisk}</th>
                    <th className="p-1.5 border border-slate-300">{t.hotspotDriverCol}</th>
                  </tr>
                </thead>
                <tbody>
                  {hotspots.map((hs) => (
                    <tr key={hs.id}>
                      <td className="p-1.5 border border-slate-300 font-mono">#{hs.rank}</td>
                      <td className="p-1.5 border border-slate-300 font-mono">
                        {hs.centerLat.toFixed(4)}°N, {hs.centerLon.toFixed(4)}°E
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-mono">
                        {hs.estimatedAreaHa.toFixed(2)} {t.haUnit}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-mono">
                        {hs.peakRisk.toFixed(3)}
                      </td>
                      <td className="p-1.5 border border-slate-300">
                        {getCauseHintLabel(hs.causeHint, lang)}
                        {hs.protectedFlag === 1 ? ' [WDPA]' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[10px] text-slate-600 border-t border-slate-300 pt-2">
            {t.nonProbabilityCaveat}
          </p>
        </div>
      ) : (
        <div className="print-only-brief space-y-4 text-xs text-slate-900">
          <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold">{t.regionalBriefTitle}</h1>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {regionLabel} · {regionEco}
              </p>
            </div>
            <div className="text-right font-mono text-[11px] text-slate-600">
              <div>{new Date().toISOString().slice(0, 10)}</div>
              {regionMeta.isHeldOutValidation && <div>{t.heldOutValidationTag}</div>}
            </div>
          </div>

          {selectedSummary && (
            <div className="grid grid-cols-4 gap-3 font-mono tabular-nums print-avoid-break">
              <div className="p-2.5 border border-slate-300 rounded">
                <div className="font-sans text-[10px] text-slate-500">{t.pixelsNonLoss}</div>
                <div className="text-sm font-bold">{selectedSummary.pixels.toLocaleString()}</div>
              </div>
              <div className="p-2.5 border border-slate-300 rounded">
                <div className="font-sans text-[10px] text-slate-500">{t.total1kmCells}</div>
                <div className="text-sm font-bold">
                  {(regionBreakdown?.totalCells ?? regionCells.length).toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 border border-slate-300 rounded">
                <div className="font-sans text-[10px] text-slate-500">{t.meanRiskRanking}</div>
                <div className="text-sm font-bold">{selectedSummary.mean_risk.toFixed(4)}</div>
              </div>
              <div className="p-2.5 border border-slate-300 rounded">
                <div className="font-sans text-[10px] text-slate-500">{t.meanNdvi2025Label}</div>
                <div className="text-sm font-bold">{selectedSummary.mean_ndvi2025.toFixed(4)}</div>
              </div>
            </div>
          )}

          {regionBreakdown && regionBreakdown.totalCells > 0 && (
            <div className="space-y-1.5 print-avoid-break">
              <h2 className="text-xs font-bold uppercase">{t.colTier1km}</h2>
              <table className="w-full text-[11px] border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 text-left">
                    <th className="p-1.5 border border-slate-300">{t.colTier1km}</th>
                    <th className="p-1.5 border border-slate-300 text-right">{t.colCells}</th>
                    <th className="p-1.5 border border-slate-300 text-right">{t.colShare}</th>
                    <th className="p-1.5 border border-slate-300">{t.colFieldPriority}</th>
                  </tr>
                </thead>
                <tbody>
                  {(['High', 'Elevated', 'Medium', 'Low'] as const).map((tier) => {
                    const count = regionBreakdown[tier];
                    const share = (count / regionBreakdown.totalCells) * 100;
                    const note =
                      tier === 'High'
                        ? t.priority1Note
                        : tier === 'Elevated'
                          ? t.priority2Note
                          : tier === 'Medium'
                            ? t.priorityRoutineNote
                            : t.priorityLowNote;
                    return (
                      <tr key={tier}>
                        <td className="p-1.5 border border-slate-300 font-semibold">
                          {getTierLabel(tier, lang)}
                        </td>
                        <td className="p-1.5 border border-slate-300 text-right font-mono">
                          {count.toLocaleString()}
                        </td>
                        <td className="p-1.5 border border-slate-300 text-right font-mono">
                          {share.toFixed(1)}%
                        </td>
                        <td className="p-1.5 border border-slate-300">{note}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {topRegionCells.length > 0 && (
            <div className="space-y-1.5 print-avoid-break">
              <h2 className="text-xs font-bold uppercase">
                {t.topCellsHeading}: {regionLabel}
              </h2>
              <table className="w-full text-[11px] border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 text-left">
                    <th className="p-1.5 border border-slate-300 text-right">{t.colCellLon}</th>
                    <th className="p-1.5 border border-slate-300 text-right">{t.colCellLat}</th>
                    <th className="p-1.5 border border-slate-300 text-right">{t.colCellPixels}</th>
                    <th className="p-1.5 border border-slate-300 text-right">{t.colCellMeanRisk}</th>
                    <th className="p-1.5 border border-slate-300 text-right">{t.colCellHighShare}</th>
                    <th className="p-1.5 border border-slate-300">{t.colCellTier}</th>
                  </tr>
                </thead>
                <tbody>
                  {topRegionCells.slice(0, 15).map((c) => (
                    <tr key={c.id}>
                      <td className="p-1.5 border border-slate-300 text-right font-mono">
                        {c.cell_lon.toFixed(3)}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-mono">
                        {c.cell_lat.toFixed(3)}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-mono">
                        {c.pixels.toLocaleString()}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-mono">
                        {c.mean_risk.toFixed(3)}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-mono">
                        {(c.high_share * 100).toFixed(1)}%
                      </td>
                      <td className="p-1.5 border border-slate-300 font-semibold">
                        {getTierLabel(c.cell_tier, lang)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[10px] text-slate-600 border-t border-slate-300 pt-2">
            {t.methodologyBannerBody}
          </p>
        </div>
      )}

      <section
        aria-labelledby="model-provenance-heading"
        className="rounded-md border border-slate-200 bg-white p-4 text-xs text-slate-700"
      >
        <h2 id="model-provenance-heading" className="mb-2 font-semibold text-slate-900">
          {t.provenanceTitle}
        </h2>
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <div>
            <dt className="inline font-medium">{t.provenanceModel}: </dt>
            <dd className="inline font-mono">{MODEL_PROVENANCE.modelVersion}</dd>
          </div>
          <div>
            <dt className="inline font-medium">{t.provenanceCovariates}: </dt>
            <dd className="inline font-mono">{MODEL_PROVENANCE.covariatesVersion}</dd>
          </div>
          <div>
            <dt className="inline font-medium">{t.provenanceTraining}: </dt>
            <dd className="inline">{MODEL_PROVENANCE.trainingWindow}</dd>
          </div>
          <div>
            <dt className="inline font-medium">{t.provenanceValidation}: </dt>
            <dd className="inline">
              {MODEL_PROVENANCE.validationProtocol} · ROC-AUC{' '}
              {MODEL_PROVENANCE.macroRocAuc?.toFixed(3) ?? '—'} · PR-AUC{' '}
              {MODEL_PROVENANCE.macroPrAuc?.toFixed(3) ?? '—'}
            </dd>
          </div>
        </dl>
        <a
          href={MODEL_PROVENANCE.backtestReportUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block font-semibold text-emerald-800 underline underline-offset-2 hover:text-emerald-950"
        >
          {t.provenanceBacktest}
        </a>
      </section>
    </main>
  );
};

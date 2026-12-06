import type { DrawnShape } from '../types/deforestation';
import type { NdviAnalyzeResult } from '../types/ndvi';
import type { LocalizedHotspot } from './hotspotClusters';
import type { Language } from './i18n';
import type { VegetationMode } from './mlModel2030';
import type { RiskTier } from '../types/risk2030';

export interface FieldBriefParams {
  lang: Language;
  activeShape: DrawnShape;
  regionLabel: string;
  ndviResult: NdviAnalyzeResult | null;
  riskSummary: {
    overallTier: RiskTier;
    meanRisk: number;
    maxRisk: number;
    highSharePct: number;
    highElevatedPct: number;
    scoredPixels: number;
    vegetationMode?: VegetationMode;
    priorLossPixels?: number;
    modelVersion?: string;
    hasFullCovariates?: boolean;
  } | null;
  hotspots: LocalizedHotspot[];
}

const LABELS: Record<
  Language,
  {
    title: string;
    generatedAt: string;
    territory: string;
    centroid: string;
    area: string;
    vegMode: string;
    forestMode: string;
    aridMode: string;
    protectedStatus: string;
    protectedYes: string;
    protectedNo: string;
    vegHeading: string;
    meanNdvi: string;
    meanNdmi: string;
    seasonalNorm: string;
    seasonalAnomaly: string;
    diagnosis: string;
    riskHeading: string;
    overallTier: string;
    meanScore: string;
    maxScore: string;
    top10Share: string;
    highElevShare: string;
    priorMasked: string;
    featuresMode: string;
    fullFeatures: string;
    ndviOnlyFeatures: string;
    hotspotsHeading: string;
    noHotspots: string;
    caveatHeading: string;
    caveatBody: string;
    columns: [string, string, string, string, string, string, string];
  }
> = {
  en: {
    title: 'GreenMount Field Inspection Brief (2025–2030)',
    generatedAt: 'Generated',
    territory: 'Territory / Region',
    centroid: 'Centroid',
    area: 'Area',
    vegMode: 'Ecosystem Mode',
    forestMode: 'Woodland / Forest (NDVI >= 0.45)',
    aridMode: 'Arid / Saxaul Shrubland (0.12 <= NDVI < 0.45)',
    protectedStatus: 'WDPA Protected Area Intersection',
    protectedYes: 'Overlaps WDPA protected boundary (see hotspot breakdown)',
    protectedNo: 'No WDPA protected boundary flagged in priority hotspots',
    vegHeading: '1. Live Sentinel-2 Vegetation & Moisture Check',
    meanNdvi: 'Mean NDVI',
    meanNdmi: 'Mean NDMI (SWIR)',
    seasonalNorm: '2021–2025 Seasonal Norm (IQR)',
    seasonalAnomaly: 'Anomaly vs. 2021–2025 Median',
    diagnosis: 'SWIR Moisture Diagnosis',
    riskHeading: '2. 2025–2030 Loss Risk Ranking Summary',
    overallTier: 'Overall Risk Level (Raw Score)',
    meanScore: 'Mean Risk Score',
    maxScore: 'Max Risk Score',
    top10Share: 'Top-10% Priority Share',
    highElevShare: 'High + Elevated Share',
    priorMasked: 'Masked Hansen 2001–2024 Prior Loss Pixels',
    featuresMode: 'Covariate Pipeline',
    fullFeatures: 'Full 10-Feature Model (Sentinel-2 + 30 m R2 Terrain/Cover COGs)',
    ndviOnlyFeatures: 'NDVI-Only Fallback (9 covariates filled with training medians)',
    hotspotsHeading: '3. Priority Field Inspection Hotspots',
    noHotspots: 'No concentrated High or Elevated hotspot clusters detected.',
    caveatHeading: 'Methodology & Interpretation Caveat',
    caveatBody:
      'risk_score and Top-10% pixel coloring represent within-polygon relative inspection priority, NOT an absolute probability of deforestation or verified 2030 outcome. Overall Risk Level reflects raw model severity.',
    columns: ['#', 'Lat, Lon', 'Area (ha)', 'Peak Score', 'Elev / Slope', 'Sett / Crop Dist', 'Primary Driver'],
  },
  ru: {
    title: 'Полевая сводка инспекции GreenMount (2025–2030)',
    generatedAt: 'Сформировано',
    territory: 'Территория / регион',
    centroid: 'Центроид',
    area: 'Площадь',
    vegMode: 'Режим экосистемы',
    forestMode: 'Лес / древесный покров (NDVI >= 0.45)',
    aridMode: 'Аридный / саксауловый режим (0.12 <= NDVI < 0.45)',
    protectedStatus: 'Статус ООПТ (WDPA)',
    protectedYes: 'Зафиксировано пересечение с границами ООПТ в очагах',
    protectedNo: 'Приоритетные очаги вне границ ООПТ WDPA',
    vegHeading: '1. Актуальное состояние растительности и влаги (Sentinel-2)',
    meanNdvi: 'Средний NDVI',
    meanNdmi: 'Средний NDMI (SWIR)',
    seasonalNorm: 'Сезонная норма 2021–2025 (IQR)',
    seasonalAnomaly: 'Аномалия к медиане 2021–2025',
    diagnosis: 'Диагностика влаги SWIR',
    riskHeading: '2. Сводка риска потери покрова (2025–2030)',
    overallTier: 'Общий уровень риска (сырой скор)',
    meanScore: 'Средний балл риска',
    maxScore: 'Макс. балл риска',
    top10Share: 'Доля топ-10% очагов',
    highElevShare: 'Доля Высокого + Повышенного риска',
    priorMasked: 'Исключено пикселей прошлых потерь Hansen (2001–2024)',
    featuresMode: 'Конвейер признаков',
    fullFeatures: 'Полная 10-признаковая модель (Sentinel-2 + 30 м слои R2)',
    ndviOnlyFeatures: 'Резервный режим только по NDVI (9 признаков по медиане)',
    hotspotsHeading: '3. Приоритетные очаги для полевого выезда',
    noHotspots: 'Концентрированных очагов Высокого или Повышенного риска не выявлено.',
    caveatHeading: 'Методологическое примечание',
    caveatBody:
      'risk_score и заливка топ-10% на карте показывают относительный приоритет инспекции внутри полигона, а НЕ абсолютную вероятность вырубки к 2030 году. Общий уровень риска определяется по некалиброванному/сырому скору модели.',
    columns: ['#', 'Координаты', 'Площадь (га)', 'Пик риска', 'Высота / уклон', 'До жилья / пашни', 'Основной фактор'],
  },
  uz: {
    title: 'GreenMount Dala Tekshiruvi Hisoboti (2025–2030)',
    generatedAt: 'Yaratilgan vaqt',
    territory: 'Hudud / Mintaqa',
    centroid: 'Markaz',
    area: 'Maydon',
    vegMode: 'Ekotizim rejimi',
    forestMode: "O'rmon / butazor qoplami (NDVI >= 0.45)",
    aridMode: "Arid / saksovul rejimi (0.12 <= NDVI < 0.45)",
    protectedStatus: 'Muhofaza etiladigan hudud (WDPA)',
    protectedYes: "O'choqlarda WDPA muhofaza hududi bilan kesishish aniqlandi",
    protectedNo: "Ustuvor o'choqlar WDPA muhofaza hududidan tashqarida",
    vegHeading: "1. Sentinel-2 O'simlik va Namlik Holati",
    meanNdvi: "O'rtacha NDVI",
    meanNdmi: "O'rtacha NDMI (SWIR)",
    seasonalNorm: '2021–2025 mavsumiy me’yor (IQR)',
    seasonalAnomaly: '2021–2025 medianasiga nisbatan og‘ish',
    diagnosis: 'SWIR namlik tashxisi',
    riskHeading: "2. 2025–2030 Yo'qotish Xavfi Xulosasi",
    overallTier: 'Umumiy xavf darajasi (xom ball)',
    meanScore: "O'rtacha xavf balli",
    maxScore: 'Maksimal xavf balli',
    top10Share: 'Top-10% ustuvor qism',
    highElevShare: 'Yuqori + Oshgan xavf ulushi',
    priorMasked: "Ajratib tashlangan Hansen 2001–2024 eski yo'qotishlar",
    featuresMode: 'Belgilar konveyeri',
    fullFeatures: "To'liq 10 belgili model (Sentinel-2 + 30 m R2 qatlamlar)",
    ndviOnlyFeatures: 'Faqat NDVI rejimi (9 ta belgi mediana bilan)',
    hotspotsHeading: "3. Dala tekshiruvi uchun ustuvor o'choqlar",
    noHotspots: "To'plangan Yuqori yoki Oshgan xavfli o'choqlar topilmadi.",
    caveatHeading: 'Metodologik eslatma',
    caveatBody:
      "risk_score va xaritadagi Top-10% ranglari poligon ichidagi nisbiy ustuvorlikni ko'rsatadi — bu mutlaq yo'qotish ehtimolligi EMAS. Umumiy xavf darajasi modelning xom balliga asoslanadi.",
    columns: ['#', 'Koordinata', 'Maydon (ga)', 'Pik ball', 'Balandlik / qiyalik', 'Aholi / ekin masofa', 'Asosiy omil'],
  },
};

export function buildFieldBriefMarkdown(params: FieldBriefParams): string {
  const { lang, activeShape, regionLabel, ndviResult, riskSummary, hotspots } = params;
  const L = LABELS[lang];
  const [minLon, minLat, maxLon, maxLat] = activeShape.bbox;
  const cLat = ((minLat + maxLat) / 2).toFixed(5);
  const cLon = ((minLon + maxLon) / 2).toFixed(5);
  const hasProtected = hotspots.some((h) => h.protectedFlag === 1);
  const modeStr =
    riskSummary?.vegetationMode === 'arid_saxaul' ? L.aridMode : L.forestMode;

  const lines: string[] = [
    `# ${L.title}`,
    '',
    `- **${L.generatedAt}**: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    `- **${L.territory}**: ${regionLabel}`,
    `- **${L.centroid}**: ${cLat}°N, ${cLon}°E`,
    `- **${L.area}**: ${activeShape.areaHa.toFixed(1)} ha (${(activeShape.areaHa / 100).toFixed(2)} km²)`,
    `- **${L.vegMode}**: ${modeStr}`,
    `- **${L.protectedStatus}**: ${hasProtected ? L.protectedYes : L.protectedNo}`,
    '',
    `## ${L.vegHeading}`,
  ];

  if (ndviResult && ndviResult.status === 'ok') {
    lines.push(`- **${L.meanNdvi}**: ${ndviResult.stats.mean.toFixed(3)} (median ${ndviResult.stats.median.toFixed(3)})`);
    if (ndviResult.ndmiStats) {
      lines.push(`- **${L.meanNdmi}**: ${ndviResult.ndmiStats.mean.toFixed(3)}`);
    }
    if (ndviResult.seasonalBaseline) {
      const sb = ndviResult.seasonalBaseline;
      lines.push(
        `- **${L.seasonalNorm}**: ${sb.ndvi.median.toFixed(3)} [${sb.ndvi.p25.toFixed(3)} – ${sb.ndvi.p75.toFixed(3)}] (${sb.yearsUsed.join(', ')})`
      );
      if (sb.ndviAnomalyVsNorm !== undefined) {
        const sign = sb.ndviAnomalyVsNorm >= 0 ? '+' : '';
        lines.push(`- **${L.seasonalAnomaly}**: ${sign}${sb.ndviAnomalyVsNorm.toFixed(3)}`);
      }
    }
    if (ndviResult.droughtAnalysis) {
      lines.push(`- **${L.diagnosis}**: ${ndviResult.droughtAnalysis.diagnosis}`);
    }
  } else {
    lines.push('- N/A');
  }

  lines.push('', `## ${L.riskHeading}`);
  if (riskSummary) {
    lines.push(`- **${L.overallTier}**: ${riskSummary.overallTier}`);
    lines.push(`- **${L.meanScore}**: ${riskSummary.meanRisk.toFixed(3)} (${L.maxScore}: ${riskSummary.maxRisk.toFixed(3)})`);
    lines.push(`- **${L.top10Share}**: ${riskSummary.highSharePct.toFixed(1)}%`);
    lines.push(`- **${L.highElevShare}**: ${riskSummary.highElevatedPct.toFixed(1)}%`);
    lines.push(
      `- **${L.featuresMode}**: ${riskSummary.hasFullCovariates ? L.fullFeatures : L.ndviOnlyFeatures}`
    );
    if ((riskSummary.priorLossPixels ?? 0) > 0) {
      lines.push(`- **${L.priorMasked}**: ${riskSummary.priorLossPixels?.toLocaleString()}`);
    }
  } else {
    lines.push('- N/A');
  }

  lines.push('', `## ${L.hotspotsHeading}`);
  if (hotspots.length === 0) {
    lines.push(`- ${L.noHotspots}`);
  } else {
    lines.push(`| ${L.columns.join(' | ')} |`);
    lines.push(`| ${L.columns.map(() => '---').join(' | ')} |`);
    for (const h of hotspots) {
      const elevSlope = `${h.elevationM !== undefined ? `${Math.round(h.elevationM)}m` : '—'} / ${
        h.slopeDeg !== undefined ? `${Math.round(h.slopeDeg)}°` : '—'
      }`;
      const dists = `${h.distSettlementM !== undefined ? `${Math.round(h.distSettlementM)}m` : '—'} / ${
        h.distCroplandM !== undefined ? `${Math.round(h.distCroplandM)}m` : '—'
      }`;
      lines.push(
        `| #${h.rank} | ${h.centerLat.toFixed(4)}°N, ${h.centerLon.toFixed(4)}°E | ${h.estimatedAreaHa.toFixed(2)} | ${h.peakRisk.toFixed(3)} | ${elevSlope} | ${dists} | ${h.causeHint} |`
      );
    }
  }

  lines.push('', `> **${L.caveatHeading}**: ${L.caveatBody}`);
  return lines.join('\n');
}

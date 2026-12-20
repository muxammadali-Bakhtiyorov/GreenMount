import type { DrawnShape } from '../types/deforestation';
import type { NdviAnalyzeResult } from '../types/ndvi';
import type { LocalizedHotspot } from './hotspotClusters';
import {
  getAridHealthClassLabel,
  getCauseHintLabel,
  getDiagnosisLabel,
  translations,
  type Language,
} from './i18n';
import type { VegetationMode } from './mlModel2030';
import { MODEL_PROVENANCE } from './provenance';
import { getTierLabel } from './risk2030Data';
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
    recoveredLossPixels?: number;
    consecutiveDeficitYears?: number;
    springEphemeralWarning?: boolean;
    modelVersion?: string;
    hasFullCovariates?: boolean;
    v3LayersLoaded?: number;
    v3LayersTotal?: number;
    missingV3Layers?: string[];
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
    meanMsavi2: string;
    meanNdmi: string;
    seasonalNorm: string;
    seasonalAnomaly: string;
    droughtLag: string;
    springEphemeralNote: string;
    aridHealthHeading: string;
    diagnosis: string;
    riskHeading: string;
    overallTier: string;
    meanScore: string;
    maxScore: string;
    top10Share: string;
    highElevShare: string;
    priorMasked: string;
    recoveredLoss: string;
    featuresMode: string;
    fullFeatures: string;
    partialFeaturesPrefix: string;
    ndviOnlyFeatures: string;
    hotspotsHeading: string;
    noHotspots: string;
    caveatHeading: string;
    caveatBody: string;
    modelArtifact: string;
    covariateDataset: string;
    trainingValidation: string;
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
    aridMode: 'Arid / Saxaul Shrubland (0.06 <= NDVI < 0.45)',
    protectedStatus: 'WDPA Protected Area Intersection',
    protectedYes: 'Overlaps WDPA protected boundary (see hotspot breakdown)',
    protectedNo: 'No WDPA protected boundary flagged in priority hotspots',
    vegHeading: '1. Live Sentinel-2 Vegetation & Moisture Check',
    meanNdvi: 'Mean NDVI',
    meanMsavi2: 'Mean MSAVI2 (Soil-Adjusted)',
    meanNdmi: 'Mean NDMI (SWIR)',
    seasonalNorm: '2021–2025 Seasonal Norm (IQR)',
    seasonalAnomaly: 'Anomaly vs. 2021–2025 Median',
    droughtLag: 'Consecutive Deficit Years (Lag)',
    springEphemeralNote:
      'Spring ephemeral warning (Mar–May): desert grass flush inflates NDVI above summer baseline; verify summer imagery for woody saxaul.',
    aridHealthHeading: 'Semi-Arid / Saxaul Health Classes (Uzbekistan Calibrated)',
    diagnosis: 'SWIR Moisture Diagnosis',
    riskHeading: '2. 2025–2030 Loss Risk Assessment',
    overallTier: 'Overall Risk Level',
    meanScore: 'Mean 5-yr Loss Probability',
    maxScore: 'Max Score',
    top10Share: 'Top-10% Priority Share (p90)',
    highElevShare: 'High + Elevated Share',
    priorMasked: 'Masked Hansen 2001–2024 Prior Loss Pixels',
    recoveredLoss: 'Regenerated Pre-2021 Hansen Pixels Exempted (NDVI >= 0.45)',
    featuresMode: 'Covariate Pipeline',
    fullFeatures: 'Full 15-Feature Spatial Model (Sentinel-2 + 13 Nationwide 30 m Layers)',
    partialFeaturesPrefix: 'Partial spatial coverage (median fallback for missing optional layers):',
    ndviOnlyFeatures: 'NDVI-Only Fallback (spatial covariates filled with training medians)',
    hotspotsHeading: '3. Priority Field Inspection Hotspots',
    noHotspots: 'No concentrated High or Elevated hotspot clusters detected.',
    caveatHeading: 'Methodology & Field Caveats',
    caveatBody:
      'Per FAO FRA 2025 / UNECE, Uzbekistan holds 38,942 km² (8.8%) of forest land (mostly low-canopy saxaul, arid ridges, and net-expanding plantings) vs. ~140 kha (0.31%) in Hansen >30% tree cover. Live polygon scoring estimates calibrated 5-year loss probability (11-region CV ROC-AUC 0.739, Brier 0.120) and highlights the relative top-10% (p90) inside the polygon. Caveat: OSM unpaved road/track mapping is incomplete in deep Kyzylkum & Ustyurt (no mapped track != zero access); livestock grazing, uprooting, and groundwater drop are unobserved; 2025–2030 outcomes remain unverified until 2030 imagery exists.',
    modelArtifact: 'Model artifact',
    covariateDataset: '30 m covariate dataset',
    trainingValidation: 'Training / validation',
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
    aridMode: 'Аридный / саксауловый режим (0.06 <= NDVI < 0.45)',
    protectedStatus: 'Статус ООПТ (WDPA)',
    protectedYes: 'Зафиксировано пересечение с границами ООПТ в очагах',
    protectedNo: 'Приоритетные очаги вне границ ООПТ WDPA',
    vegHeading: '1. Актуальное состояние растительности и влаги (Sentinel-2)',
    meanNdvi: 'Средний NDVI',
    meanMsavi2: 'Средний MSAVI2 (почвенная коррекция)',
    meanNdmi: 'Средний NDMI (SWIR)',
    seasonalNorm: 'Сезонная норма 2021–2025 (IQR)',
    seasonalAnomaly: 'Аномалия к медиане 2021–2025',
    droughtLag: 'Последовательных засушливых лет (лаг)',
    springEphemeralNote:
      'Предупреждение о весенних эфемерах (март–май): травы временно завышают NDVI над летним уровнем; проверяйте летние снимки для оценки саксаула.',
    aridHealthHeading: 'Состояние полупустынных / саксауловых пастбищ (Узбекистан)',
    diagnosis: 'Диагностика влаги SWIR',
    riskHeading: '2. Оценка риска потери покрова (2025–2030)',
    overallTier: 'Общий уровень риска',
    meanScore: 'Средняя 5-лет. вероятность потери',
    maxScore: 'Макс. оценка',
    top10Share: 'Доля топ-10% очагов (p90)',
    highElevShare: 'Доля Высокого + Повышенного риска',
    priorMasked: 'Исключено пикселей прошлых потерь Hansen (2001–2024)',
    recoveredLoss: 'Регенерировавших пикселей до 2021 г. возвращено (NDVI >= 0.45)',
    featuresMode: 'Конвейер признаков',
    fullFeatures: 'Полная 15-признаковая модель (Sentinel-2 + 13 национальных 30 м слоёв)',
    partialFeaturesPrefix: 'Частичное покрытие слоёв (для отсутствующих слоёв — медиана):',
    ndviOnlyFeatures: 'Резервный режим только по NDVI (пространственные признаки по медиане)',
    hotspotsHeading: '3. Приоритетные очаги для полевого выезда',
    noHotspots: 'Концентрированных очагов Высокого или Повышенного риска не выявлено.',
    caveatHeading: 'Методологическое и полевое примечание',
    caveatBody:
      'По ФАО FRA 2025 / ЕЭК ООН лесной фонд Узбекистана — 38 942 км² (8,8% территории: саксаульники, редколесья и посадки Приаралья) против ~140 тыс. га (0,31%) по Hansen >30%. Живой скоринг оценивает калиброванную 5-летнюю вероятность потери (кросс-валидация на 11 регионах: ROC-AUC 0.739, Brier 0.120) и выделяет топ-10% (p90) внутри полигона. Важно: в глубоких Кызылкумах и на Устюрте карта дорог OSM неполна (нет дороги на карте != нет доступа); выпас, выкорчёвка и УГВ напрямую не измеряются; итоги 2025–2030 не верифицированы до снимков 2030 года.',
    modelArtifact: 'Версия модели',
    covariateDataset: 'Набор ковариат 30 м',
    trainingValidation: 'Обучение / проверка',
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
    aridMode: "Arid / saksovul rejimi (0.06 <= NDVI < 0.45)",
    protectedStatus: 'Muhofaza etiladigan hudud (WDPA)',
    protectedYes: "O'choqlarda WDPA muhofaza hududi bilan kesishish aniqlandi",
    protectedNo: "Ustuvor o'choqlar WDPA muhofaza hududidan tashqarida",
    vegHeading: "1. Sentinel-2 O'simlik va Namlik Holati",
    meanNdvi: "O'rtacha NDVI",
    meanMsavi2: "O'rtacha MSAVI2 (tuproq tuzatishli)",
    meanNdmi: "O'rtacha NDMI (SWIR)",
    seasonalNorm: '2021–2025 mavsumiy me’yor (IQR)',
    seasonalAnomaly: '2021–2025 medianasiga nisbatan og‘ish',
    droughtLag: "Ketma-ket tanqis yillar (ko'p yillik lag)",
    springEphemeralNote:
      "Bahorgi efemerlar eslatmasi (mart–may): efemer o'tlar NDVI ni vaqtincha oshiradi; saksovulni baholash uchun yozgi tasvirlarni tekshiring.",
    aridHealthHeading: "Yarim cho'l / saksovul holati sinflari (O'zbekiston)",
    diagnosis: 'SWIR namlik tashxisi',
    riskHeading: "2. 2025–2030 Yo'qotish Xavfi Bahosi",
    overallTier: 'Umumiy xavf darajasi',
    meanScore: "O'rtacha 5 yillik yo'qotish ehtimoli",
    maxScore: 'Maksimal ball',
    top10Share: 'Top-10% ustuvor qism (p90)',
    highElevShare: 'Yuqori + Oshgan xavf ulushi',
    priorMasked: "Ajratib tashlangan Hansen 2001–2024 eski yo'qotishlar",
    recoveredLoss: "2021-yilgacha tiklangan Hansen piksellari (NDVI >= 0.45)",
    featuresMode: 'Belgilar konveyeri',
    fullFeatures: "To'liq 15 belgili fazoviy model (Sentinel-2 + 13 ta 30 m qatlam)",
    partialFeaturesPrefix: 'Qisman fazoviy qamrov (ayrim qatlamlar uchun mediana):',
    ndviOnlyFeatures: 'Faqat NDVI rejimi (fazoviy belgilar mediana bilan)',
    hotspotsHeading: "3. Dala tekshiruvi uchun ustuvor o'choqlar",
    noHotspots: "To'plangan Yuqori yoki Oshgan xavfli o'choqlar topilmadi.",
    caveatHeading: 'Metodologik va dala eslatmasi',
    caveatBody:
      "FAO FRA 2025 / UNECE bo'yicha O'zbekiston o'rmon fondi 38 942 km² (8.8%: asosan saksovulzorlar va Orolbo'yi ekishlari), Hansen >30% esa atigi ~140 ming ga (0.31%). Jonli tahlil kalibrlangan 5 yillik yo'qotish ehtimolini (11 hudud kross-validatsiya: ROC-AUC 0.739, Brier 0.120) baholaydi va poligon ichidagi nisbiy top-10% (p90) qismni ko'rsatadi. Eslatma: chuqur Qizilqum va Ustyurtda OSM tuproq yo'llari xaritalanishi to'liq emas (xaritada yo'l yo'qligi kirish yo'q degani emas); yaylov bosimi, o'tin kovlash va yerosti suvi pasayishi bevosita o'lchanmaydi; 2025–2030 baholari 2030 tasvirlarigacha tasdiqlanmagan.",
    modelArtifact: 'Model versiyasi',
    covariateDataset: '30 m kovariatlar to‘plami',
    trainingValidation: 'O‘qitish / tekshiruv',
    columns: ['#', 'Koordinata', 'Maydon (ga)', 'Pik ball', 'Balandlik / qiyalik', 'Aholi / ekin masofa', 'Asosiy omil'],
  },
};

export function buildFieldBriefMarkdown(params: FieldBriefParams): string {
  const { lang, activeShape, regionLabel, ndviResult, riskSummary, hotspots } = params;
  const L = LABELS[lang];
  const t = translations[lang];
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
    `- **${L.area}**: ${activeShape.areaHa.toFixed(1)} ${t.haUnit} (${(activeShape.areaHa / 100).toFixed(2)} km²)`,
    `- **${L.vegMode}**: ${modeStr}`,
    `- **${L.protectedStatus}**: ${hasProtected ? L.protectedYes : L.protectedNo}`,
    '',
    `## ${L.vegHeading}`,
  ];

  if (ndviResult && ndviResult.status === 'ok') {
    lines.push(`- **${L.meanNdvi}**: ${ndviResult.stats.mean.toFixed(3)} (${t.medianWord} ${ndviResult.stats.median.toFixed(3)})`);
    if (ndviResult.msavi2Stats) {
      lines.push(`- **${L.meanMsavi2}**: ${ndviResult.msavi2Stats.mean.toFixed(3)} (${t.medianWord} ${ndviResult.msavi2Stats.median.toFixed(3)})`);
    }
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
    const deficitYears =
      ndviResult.droughtAnalysis?.consecutiveDeficitYears ??
      ndviResult.seasonalBaseline?.consecutiveDeficitYears ??
      riskSummary?.consecutiveDeficitYears ??
      0;
    if (deficitYears >= 2) {
      lines.push(`- **${L.droughtLag}**: ${deficitYears}`);
    }
    if (ndviResult.droughtAnalysis) {
      lines.push(
        `- **${L.diagnosis}**: ${getDiagnosisLabel(ndviResult.droughtAnalysis.diagnosis, lang)}`
      );
    }
    if (ndviResult.aridHealthClasses && ndviResult.aridHealthClasses.length > 0) {
      const breakdown = ndviResult.aridHealthClasses
        .map((c) => `${getAridHealthClassLabel(c.id, lang)} (${c.range}): ${c.pct.toFixed(1)}% (${c.areaHa.toFixed(1)} ${t.haUnit})`)
        .join('; ');
      lines.push(`- **${L.aridHealthHeading}**: ${breakdown}`);
    }
    if (
      ndviResult.droughtAnalysis?.springEphemeralRisk ||
      ndviResult.seasonalBaseline?.springEphemeralWindow ||
      riskSummary?.springEphemeralWarning
    ) {
      lines.push(`- **${L.springEphemeralNote}**`);
    }
  } else {
    lines.push(`- ${t.naLabel}`);
  }

  lines.push('', `## ${L.riskHeading}`);
  if (riskSummary) {
    lines.push(`- **${L.overallTier}**: ${getTierLabel(riskSummary.overallTier, lang)}`);
    lines.push(`- **${L.meanScore}**: ${riskSummary.meanRisk.toFixed(3)} (${L.maxScore}: ${riskSummary.maxRisk.toFixed(3)})`);
    lines.push(`- **${L.top10Share}**: ${riskSummary.highSharePct.toFixed(1)}%`);
    lines.push(`- **${L.highElevShare}**: ${riskSummary.highElevatedPct.toFixed(1)}%`);
    const featuresLine = !riskSummary.hasFullCovariates
      ? L.ndviOnlyFeatures
      : (riskSummary.missingV3Layers?.length ?? 0) > 0
        ? `${L.partialFeaturesPrefix} ${riskSummary.missingV3Layers!.join(', ')} (${riskSummary.v3LayersLoaded ?? 0}/${riskSummary.v3LayersTotal ?? 5})`
        : L.fullFeatures;
    lines.push(`- **${L.featuresMode}**: ${featuresLine}`);
    lines.push(`- **${L.modelArtifact}**: ${riskSummary.modelVersion ?? MODEL_PROVENANCE.modelVersion}`);
    lines.push(`- **${L.covariateDataset}**: ${MODEL_PROVENANCE.covariatesVersion}`);
    lines.push(
      `- **${L.trainingValidation}**: ${MODEL_PROVENANCE.trainingWindow}; ${MODEL_PROVENANCE.validationProtocol}; ROC-AUC ${MODEL_PROVENANCE.macroRocAuc?.toFixed(3) ?? '—'}, PR-AUC ${MODEL_PROVENANCE.macroPrAuc?.toFixed(3) ?? '—'}`
    );
    if ((riskSummary.priorLossPixels ?? 0) > 0) {
      lines.push(`- **${L.priorMasked}**: ${riskSummary.priorLossPixels?.toLocaleString()}`);
    }
    if ((riskSummary.recoveredLossPixels ?? 0) > 0) {
      lines.push(`- **${L.recoveredLoss}**: ${riskSummary.recoveredLossPixels?.toLocaleString()}`);
    }
  } else {
    lines.push(`- ${t.naLabel}`);
  }

  lines.push('', `## ${L.hotspotsHeading}`);
  if (hotspots.length === 0) {
    lines.push(`- ${L.noHotspots}`);
  } else {
    lines.push(`| ${L.columns.join(' | ')} |`);
    lines.push(`| ${L.columns.map(() => '---').join(' | ')} |`);
    for (const h of hotspots) {
      const elevSlope = `${h.elevationM !== undefined ? `${Math.round(h.elevationM)} ${t.mUnit}` : '—'} / ${
        h.slopeDeg !== undefined ? `${Math.round(h.slopeDeg)}°` : '—'
      }`;
      const dists = `${h.distSettlementM !== undefined ? `${Math.round(h.distSettlementM)} ${t.mUnit}` : '—'} / ${
        h.distCroplandM !== undefined ? `${Math.round(h.distCroplandM)} ${t.mUnit}` : '—'
      }`;
      const wdpaSuffix = h.protectedFlag === 1 ? ' [WDPA]' : '';
      lines.push(
        `| #${h.rank} | ${h.centerLat.toFixed(4)}°N, ${h.centerLon.toFixed(4)}°E | ${h.estimatedAreaHa.toFixed(2)} | ${h.peakRisk.toFixed(3)} | ${elevSlope} | ${dists} | ${getCauseHintLabel(h.causeHint, lang)}${wdpaSuffix} |`
      );
    }
  }

  lines.push('', `> **${L.caveatHeading}**: ${L.caveatBody}`);
  return lines.join('\n');
}

export function buildFieldBriefText(params: FieldBriefParams): string {
  const { lang, activeShape, regionLabel, ndviResult, riskSummary, hotspots } = params;
  const L = LABELS[lang];
  const t = translations[lang];
  const [minLon, minLat, maxLon, maxLat] = activeShape.bbox;
  const cLat = ((minLat + maxLat) / 2).toFixed(5);
  const cLon = ((minLon + maxLon) / 2).toFixed(5);
  const hasProtected = hotspots.some((h) => h.protectedFlag === 1);
  const modeStr =
    riskSummary?.vegetationMode === 'arid_saxaul' ? L.aridMode : L.forestMode;

  const lines: string[] = [
    L.title.toUpperCase(),
    '='.repeat(Math.min(72, L.title.length)),
    `${L.generatedAt}: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    `${L.territory}: ${regionLabel}`,
    `${L.centroid}: ${cLat}°N, ${cLon}°E`,
    `${L.area}: ${activeShape.areaHa.toFixed(1)} ${t.haUnit} (${(activeShape.areaHa / 100).toFixed(2)} km²)`,
    `${L.vegMode}: ${modeStr}`,
    `${L.protectedStatus}: ${hasProtected ? L.protectedYes : L.protectedNo}`,
    '',
    L.vegHeading,
    '-'.repeat(40),
  ];

  if (ndviResult && ndviResult.status === 'ok') {
    lines.push(`${L.meanNdvi}: ${ndviResult.stats.mean.toFixed(3)} (${t.medianWord} ${ndviResult.stats.median.toFixed(3)})`);
    if (ndviResult.msavi2Stats) {
      lines.push(`${L.meanMsavi2}: ${ndviResult.msavi2Stats.mean.toFixed(3)} (${t.medianWord} ${ndviResult.msavi2Stats.median.toFixed(3)})`);
    }
    if (ndviResult.ndmiStats) {
      lines.push(`${L.meanNdmi}: ${ndviResult.ndmiStats.mean.toFixed(3)}`);
    }
    if (ndviResult.seasonalBaseline) {
      const sb = ndviResult.seasonalBaseline;
      lines.push(
        `${L.seasonalNorm}: ${sb.ndvi.median.toFixed(3)} [${sb.ndvi.p25.toFixed(3)} – ${sb.ndvi.p75.toFixed(3)}] (${sb.yearsUsed.join(', ')})`
      );
      if (sb.ndviAnomalyVsNorm !== undefined) {
        const sign = sb.ndviAnomalyVsNorm >= 0 ? '+' : '';
        lines.push(`${L.seasonalAnomaly}: ${sign}${sb.ndviAnomalyVsNorm.toFixed(3)}`);
      }
    }
    const deficitYears =
      ndviResult.droughtAnalysis?.consecutiveDeficitYears ??
      ndviResult.seasonalBaseline?.consecutiveDeficitYears ??
      riskSummary?.consecutiveDeficitYears ??
      0;
    if (deficitYears >= 2) {
      lines.push(`${L.droughtLag}: ${deficitYears}`);
    }
    if (ndviResult.droughtAnalysis) {
      lines.push(`${L.diagnosis}: ${getDiagnosisLabel(ndviResult.droughtAnalysis.diagnosis, lang)}`);
    }
    if (ndviResult.aridHealthClasses && ndviResult.aridHealthClasses.length > 0) {
      const breakdown = ndviResult.aridHealthClasses
        .map((c) => `${getAridHealthClassLabel(c.id, lang)} (${c.range}): ${c.pct.toFixed(1)}% (${c.areaHa.toFixed(1)} ${t.haUnit})`)
        .join('; ');
      lines.push(`${L.aridHealthHeading}: ${breakdown}`);
    }
    if (
      ndviResult.droughtAnalysis?.springEphemeralRisk ||
      ndviResult.seasonalBaseline?.springEphemeralWindow ||
      riskSummary?.springEphemeralWarning
    ) {
      lines.push(L.springEphemeralNote);
    }
  } else {
    lines.push(t.naLabel);
  }

  lines.push('', L.riskHeading, '-'.repeat(40));
  if (riskSummary) {
    lines.push(`${L.overallTier}: ${getTierLabel(riskSummary.overallTier, lang)}`);
    lines.push(`${L.meanScore}: ${riskSummary.meanRisk.toFixed(3)} (${L.maxScore}: ${riskSummary.maxRisk.toFixed(3)})`);
    lines.push(`${L.top10Share}: ${riskSummary.highSharePct.toFixed(1)}%`);
    lines.push(`${L.highElevShare}: ${riskSummary.highElevatedPct.toFixed(1)}%`);
    const featuresLine = !riskSummary.hasFullCovariates
      ? L.ndviOnlyFeatures
      : (riskSummary.missingV3Layers?.length ?? 0) > 0
        ? `${L.partialFeaturesPrefix} ${riskSummary.missingV3Layers!.join(', ')} (${riskSummary.v3LayersLoaded ?? 0}/${riskSummary.v3LayersTotal ?? 5})`
        : L.fullFeatures;
    lines.push(`${L.featuresMode}: ${featuresLine}`);
    lines.push(`${L.modelArtifact}: ${riskSummary.modelVersion ?? MODEL_PROVENANCE.modelVersion}`);
    lines.push(`${L.covariateDataset}: ${MODEL_PROVENANCE.covariatesVersion}`);
    lines.push(
      `${L.trainingValidation}: ${MODEL_PROVENANCE.trainingWindow}; ${MODEL_PROVENANCE.validationProtocol}; ROC-AUC ${MODEL_PROVENANCE.macroRocAuc?.toFixed(3) ?? '—'}, PR-AUC ${MODEL_PROVENANCE.macroPrAuc?.toFixed(3) ?? '—'}`
    );
    if ((riskSummary.priorLossPixels ?? 0) > 0) {
      lines.push(`${L.priorMasked}: ${riskSummary.priorLossPixels?.toLocaleString()}`);
    }
    if ((riskSummary.recoveredLossPixels ?? 0) > 0) {
      lines.push(`${L.recoveredLoss}: ${riskSummary.recoveredLossPixels?.toLocaleString()}`);
    }
  } else {
    lines.push(t.naLabel);
  }

  lines.push('', L.hotspotsHeading, '-'.repeat(40));
  if (hotspots.length === 0) {
    lines.push(L.noHotspots);
  } else {
    for (const h of hotspots) {
      const elevSlope = `${h.elevationM !== undefined ? `${Math.round(h.elevationM)} ${t.mUnit}` : '—'} / ${
        h.slopeDeg !== undefined ? `${Math.round(h.slopeDeg)}°` : '—'
      }`;
      const dists = `${h.distSettlementM !== undefined ? `${Math.round(h.distSettlementM)} ${t.mUnit}` : '—'} / ${
        h.distCroplandM !== undefined ? `${Math.round(h.distCroplandM)} ${t.mUnit}` : '—'
      }`;
      const wdpaSuffix = h.protectedFlag === 1 ? ' [WDPA]' : '';
      lines.push(
        `#${h.rank} | ${h.centerLat.toFixed(4)}°N, ${h.centerLon.toFixed(4)}°E | ${h.estimatedAreaHa.toFixed(2)} ${t.haUnit} | ${L.columns[3]}: ${h.peakRisk.toFixed(3)} | ${elevSlope} | ${dists} | ${getCauseHintLabel(h.causeHint, lang)}${wdpaSuffix}`
      );
    }
  }

  lines.push('', `${L.caveatHeading}: ${L.caveatBody}`);
  return lines.join('\n');
}

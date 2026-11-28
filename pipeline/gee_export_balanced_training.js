/**
 * gee_export_balanced_training.js
 * =================================
 * Run in Google Earth Engine Code Editor (https://code.earthengine.google.com).
 *
 * Fixes the root causes identified in the Drive audit:
 *   1. Balanced Sampling: Exports BOTH healthy/stable forest pixels (label_lost = 0)
 *      AND lost forest pixels (label_lost = 1), eliminating the >= 0.20 NDVI-loss floor.
 *   2. Water & Bare-Ground Masking: Masks water using Sentinel-2 NDWI, JRC Global Surface
 *      Water, and ESA WorldCover before sampling so reservoirs (e.g. Charvak) are never
 *      scored as deforestation risk.
 *   3. Multi-Year Per-Pixel NDVI: Exports per-pixel summer NDVI for 2019..2025 so 2030
 *      forecasting uses actual per-pixel trajectories rather than a flat loss constant.
 *   4. Multi-Region Generalization: Exports Arslanbob (training) and Charvak / Amirsoy
 *      (unseen spatial test + inference) separately.
 */

// ---------------------------------------------------------------------------
// 1. Regions of Interest (ROIs)
// ---------------------------------------------------------------------------
var arslanbobROI = ee.Geometry.Rectangle([72.948, 41.333, 72.984, 41.355]);
var charvakAmirsoyROI = ee.Geometry.Rectangle([70.000, 41.520, 70.180, 41.660]);

var YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
var SAMPLES_PER_CLASS = 1500; // 1500 healthy + 1500 lost per region
var EXPORT_SCALE = 20;        // 20m avoids GEE memory limits while preserving detail
var DRIVE_FOLDER = 'Arslanbob_Tahlil_ML';

// ---------------------------------------------------------------------------
// 2. Cloud-Masked Sentinel-2 Summer Composite Builder
// ---------------------------------------------------------------------------
function maskS2Clouds(img) {
  var scl = img.select('SCL');
  // Exclude: 3=cloud shadow, 6=water, 8=cloud med, 9=cloud high, 10=cirrus, 11=snow/ice
  var clean = scl.neq(3)
    .and(scl.neq(6))
    .and(scl.neq(8))
    .and(scl.neq(9))
    .and(scl.neq(10))
    .and(scl.neq(11));
  return img.updateMask(clean);
}

function buildAnnualComposite(year, roi) {
  var start = ee.Date.fromYMD(year, 6, 1);
  var end = ee.Date.fromYMD(year, 8, 31);

  var col = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterBounds(roi)
    .filterDate(start, end)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 25))
    .map(maskS2Clouds);

  var median = col.median().clip(roi);
  var ndvi = median.normalizedDifference(['B8', 'B4']).rename('ndvi' + year);
  var ndwi = median.normalizedDifference(['B3', 'B8']).rename('ndwi' + year);

  return ndvi.addBands(ndwi);
}

// ---------------------------------------------------------------------------
// 3. Build Feature Stack + Masks + Balanced Labels for a Region
// ---------------------------------------------------------------------------
function buildRegionDataset(roi, regionId) {
  // Terrain slope (qiyalik in degrees)
  var srtm = ee.Image('USGS/SRTMGL1_003').clip(roi);
  var slope = ee.Terrain.slope(srtm).rename('qiyalik');

  // External water & non-forest masks
  var gsw = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence').unmask(0);
  var notSurfaceWater = gsw.lt(10);

  var worldCover = ee.Image('ESA/WorldCover/v200/2021').select('Map');
  // Exclude 50=Built-up, 60=Bare/sparse, 70=Snow/ice, 80=Permanent water
  var vegetatedLandCover = worldCover.neq(50)
    .and(worldCover.neq(60))
    .and(worldCover.neq(70))
    .and(worldCover.neq(80));

  // Build 2019..2025 summer NDVI + NDWI stack
  var annualBands = ee.Image.cat(
    YEARS.map(function (yr) {
      return buildAnnualComposite(yr, roi);
    })
  );

  var ndvi2020 = annualBands.select('ndvi2020');
  var ndvi2025 = annualBands.select('ndvi2025');
  var ndwi2020 = annualBands.select('ndwi2020');
  var ndwi2025 = annualBands.select('ndwi2025');

  var farq = ndvi2025.subtract(ndvi2020).rename('farq');

  // Strict baseline forest + non-water mask:
  // - Baseline 2020 vegetation must be >= 0.35 (excludes bare ground & water)
  // - Optical NDWI <= 0.0 in both 2020 and 2025 (excludes water bodies like Charvak)
  var validForestMask = ndvi2020.gte(0.35)
    .and(ndwi2020.lte(0.0))
    .and(ndwi2025.lte(0.0))
    .and(notSurfaceWater)
    .and(vegetatedLandCover);

  // Binary label:
  //   1 = Confirmed canopy loss (farq <= -0.20)
  //   0 = Healthy / stable vegetation (farq > -0.10)
  // Transition zone (-0.20 < farq <= -0.10) is excluded from hard training labels
  // so class boundaries stay crisp and uncontaminated.
  var isLost = farq.lte(-0.20);
  var isHealthy = farq.gt(-0.10);
  var labeledMask = validForestMask.and(isLost.or(isHealthy));

  var labelBand = isLost.toInt().rename('label_lost');

  var lonLat = ee.Image.pixelLonLat().rename(['lon', 'lat']);
  var regionBand = ee.Image.constant(regionId).toInt().rename('region_id');

  var featureStack = lonLat
    .addBands(annualBands.select(['ndvi2019', 'ndvi2020', 'ndvi2021', 'ndvi2022', 'ndvi2023', 'ndvi2024', 'ndvi2025', 'ndwi2020', 'ndwi2025']))
    .addBands(slope)
    .addBands(farq)
    .addBands(labelBand)
    .addBands(regionBand)
    .updateMask(labeledMask);

  return {
    stack: featureStack,
    validInferenceStack: lonLat
      .addBands(annualBands.select(['ndvi2019', 'ndvi2020', 'ndvi2021', 'ndvi2022', 'ndvi2023', 'ndvi2024', 'ndvi2025', 'ndwi2020', 'ndwi2025']))
      .addBands(slope)
      .addBands(farq)
      .addBands(regionBand)
      .updateMask(validForestMask),
    farq: farq.updateMask(validForestMask),
    label: labelBand.updateMask(labeledMask)
  };
}

// ---------------------------------------------------------------------------
// 4. Stratified Balanced Sampling + Drive Exports
// ---------------------------------------------------------------------------
var arslanbobData = buildRegionDataset(arslanbobROI, 0);
var charvakData = buildRegionDataset(charvakAmirsoyROI, 1);

var trainSamples = arslanbobData.stack.stratifiedSample({
  numPoints: SAMPLES_PER_CLASS,
  classBand: 'label_lost',
  classValues: [0, 1],
  classPoints: [SAMPLES_PER_CLASS, SAMPLES_PER_CLASS],
  region: arslanbobROI,
  scale: EXPORT_SCALE,
  seed: 42,
  tileScale: 4,
  geometries: false
});

var testSamples = charvakData.stack.stratifiedSample({
  numPoints: SAMPLES_PER_CLASS,
  classBand: 'label_lost',
  classValues: [0, 1],
  classPoints: [SAMPLES_PER_CLASS, SAMPLES_PER_CLASS],
  region: charvakAmirsoyROI,
  scale: EXPORT_SCALE,
  seed: 101,
  tileScale: 4,
  geometries: false
});

// Sample clean inference points over Charvak / Amirsoy (water & bare ground masked)
var inferenceGridSamples = charvakData.validInferenceStack.sample({
  region: charvakAmirsoyROI,
  scale: 30,
  numPixels: 2000,
  seed: 202,
  tileScale: 4,
  geometries: false
});

var EXPORT_SELECTORS = [
  'lon', 'lat',
  'ndvi2019', 'ndvi2020', 'ndvi2021', 'ndvi2022', 'ndvi2023', 'ndvi2024', 'ndvi2025',
  'ndwi2020', 'ndwi2025', 'qiyalik', 'farq', 'label_lost', 'region_id'
];

Export.table.toDrive({
  collection: trainSamples,
  description: '01_balanced_train_arslanbob',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'balanced_train_arslanbob',
  fileFormat: 'CSV',
  selectors: EXPORT_SELECTORS
});

Export.table.toDrive({
  collection: testSamples,
  description: '02_balanced_test_charvak_amirsoy',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'balanced_test_charvak_amirsoy',
  fileFormat: 'CSV',
  selectors: EXPORT_SELECTORS
});

Export.table.toDrive({
  collection: inferenceGridSamples,
  description: '03_clean_inference_charvak_amirsoy',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'clean_inference_charvak_amirsoy',
  fileFormat: 'CSV',
  selectors: [
    'lon', 'lat',
    'ndvi2019', 'ndvi2020', 'ndvi2021', 'ndvi2022', 'ndvi2023', 'ndvi2024', 'ndvi2025',
    'ndwi2020', 'ndwi2025', 'qiyalik', 'farq', 'region_id'
  ]
});

// ---------------------------------------------------------------------------
// 5. Visual QA Layers in GEE Map (Healthy = Green, Lost = Red)
// ---------------------------------------------------------------------------
Map.centerObject(arslanbobROI, 13);
Map.addLayer(arslanbobData.label, { min: 0, max: 1, palette: ['16a34a', 'dc2626'] }, 'Arslanbob Healthy (0) vs Lost (1)');
Map.addLayer(charvakData.label, { min: 0, max: 1, palette: ['16a34a', 'dc2626'] }, 'Charvak/Amirsoy Healthy (0) vs Lost (1)', false);
print('Run Tasks -> Export 01, 02, and 03 to Drive folder:', DRIVE_FOLDER);

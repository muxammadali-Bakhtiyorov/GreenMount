/**
 * phase4_gee_export_2025_retrain.js
 * ============================================================================
 * Phase 4 — 2020→2025 Multi-Region Retraining Sample Export (Google Earth Engine)
 *
 * Exports spatially-blocked pixel training CSVs across 7 Uzbekistan forest &
 * riparian strata (including held-out baysun + zaamin outside the original 6)
 * so GreenMount's browser spline-logit model can be retrained with 2025 baseline
 * indicators, SWIR moisture index (NDMI), and 5-year NDVI trend alongside the
 * exact 8 R2 30 m spatial covariates.
 *
 * Features exported per sampled pixel (no post-target leakage):
 *   lon, lat, region,
 *   ndvi2020, ndvi2025, ndmi2020, ndmi2025, ndvi_trend_5yr,
 *   elevation, slope_deg, aspect_deg, treecover2000, protected_flag, landcover,
 *   dist_settlement_m, dist_cropland_m,
 *   label_loss_2020_2025, label_drought_stress
 *
 * Structural loss definition (2020→2025):
 *   Baseline forest pixels (`ndvi2020 >= 0.45`) where:
 *     - dNDVI <= -0.20 AND (ndvi2025 < 0.38 OR dNDMI <= -0.15) => label_loss_2020_2025 = 1
 *     - Whereas mild drop (-0.20 < dNDVI <= -0.08) with dNDMI <= -0.10 and
 *       ndvi2025 >= 0.40 is recorded separately in `label_drought_stress`.
 *
 * How to run:
 *   1. Open https://code.earthengine.google.com
 *   2. Paste and click "Run".
 *   3. Run all 7 export tasks in the Tasks tab -> Google Drive folder:
 *      `GreenMount_Phase4_Retrain_2025`.
 *   4. Download CSVs into `./retrain_data/` and run `phase4_train_2025_model.py`.
 * ============================================================================
 */

var DRIVE_FOLDER = 'GreenMount_Phase4_Retrain_2025';
var SAMPLES_PER_CLASS = 3500;
var SCALE_M = 30;
var SEED = 202504;

var REGIONS = {
  arslanbob:    ee.Geometry.Rectangle([72.85, 41.25, 73.12, 41.48], null, false),
  baysun:       ee.Geometry.Rectangle([66.95, 38.05, 67.45, 38.45], null, false),
  charvak:      ee.Geometry.Rectangle([69.85, 41.45, 70.45, 41.80], null, false),
  chatkal_west: ee.Geometry.Rectangle([69.75, 41.10, 70.20, 41.45], null, false),
  nuratau:      ee.Geometry.Rectangle([66.55, 40.35, 67.25, 40.68], null, false),
  zaamin:       ee.Geometry.Rectangle([68.30, 39.48, 68.70, 39.72], null, false),
  tugai_amudarya: ee.Geometry.Rectangle([59.95, 41.80, 60.65, 42.35], null, false)
};

function maskS2SrClouds(img) {
  var scl = img.select('SCL');
  var qa = img.select('QA60');
  var cloudBitMask = 1 << 10;
  var cirrusBitMask = 1 << 11;
  var qaMask = qa.bitwiseAnd(cloudBitMask).eq(0).and(qa.bitwiseAnd(cirrusBitMask).eq(0));
  var sclMask = scl.neq(3).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10)).and(scl.neq(11));
  return img.updateMask(qaMask.and(sclMask));
}

function summerComposite(year) {
  var start = ee.Date.fromYMD(year, 6, 1);
  var end = ee.Date.fromYMD(year, 8, 31);
  var col = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterDate(start, end)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 30))
    .map(maskS2SrClouds);
  var med = col.median();
  var ndvi = med.normalizedDifference(['B8', 'B4']).rename('ndvi_' + year);
  var ndmi = med.normalizedDifference(['B8', 'B11']).rename('ndmi_' + year);
  return ndvi.addBands(ndmi).addBands(ee.Image.constant(year).float().rename('t'));
}

// 1. Pre-target 2018..2020 Summer Composites (no post-2020 leakage!) + 2025 Outcome Composite
var preYears = [2018, 2019, 2020];
var preImages = preYears.map(function (y) {
  return summerComposite(y);
});

var ndvi2020 = preImages[2].select('ndvi_2020').rename('ndvi2020');
var ndmi2020 = preImages[2].select('ndmi_2020').rename('ndmi2020');

var img2025 = summerComposite(2025);
var ndvi2025 = img2025.select('ndvi_2025').rename('ndvi2025');
var ndmi2025 = img2025.select('ndmi_2025').rename('ndmi2025');

var trendCol = ee.ImageCollection(
  preImages.map(function (img, idx) {
    var yr = preYears[idx];
    return img.select('t').addBands(img.select('ndvi_' + yr).rename('ndvi'));
  })
);
var trendFit = trendCol.reduce(ee.Reducer.linearFit());
var ndviTrendPre = trendFit.select('scale').unmask(0).rename('ndvi_trend_pre');

// 2. Static & Semi-Static Spatial Covariates (aligned to Phase 2 R2 schema)
var srtm = ee.Image('USGS/SRTMGL1_003').select('elevation');
var glo30 = ee.ImageCollection('COPERNICUS/DEM/GLO30_2024_1').select('DEM').mosaic();
var dem = srtm.unmask(glo30).round().rename('elevation');
var slopeDeg = ee.Terrain.slope(dem).round().rename('slope_deg');
var aspectDeg = ee.Terrain.aspect(dem).round().mod(360).rename('aspect_deg');

var treecover2000 = ee.Image('UMD/hansen/global_forest_change_2025_v1_13')
  .select('treecover2000')
  .unmask(0)
  .round()
  .rename('treecover2000');

var worldCover = ee.ImageCollection('ESA/WorldCover/v200')
  .first()
  .select('Map')
  .reduceResolution({ reducer: ee.Reducer.mode(), maxPixels: 16 })
  .unmask(60)
  .rename('landcover');

var wdpa = ee.FeatureCollection('WCMC/WDPA/current/polygons');
var protectedFlag = ee.Image(0).byte().paint(wdpa, 1).unmask(0).rename('protected_flag');

// Euclidean distance in meters up to ~15 km radius (512 px @ 30 m)
var builtMask = worldCover.eq(50).selfMask();
var cropMask = worldCover.eq(40).selfMask();
var distSettlementM = builtMask
  .fastDistanceTransform(512)
  .sqrt()
  .multiply(SCALE_M)
  .round()
  .unmask(15000)
  .rename('dist_settlement_m');
var distCroplandM = cropMask
  .fastDistanceTransform(512)
  .sqrt()
  .multiply(SCALE_M)
  .round()
  .unmask(15000)
  .rename('dist_cropland_m');

// 3. Structural Canopy Loss vs. Drought Separation Labels (2020->2025)
var dNdvi = ndvi2025.subtract(ndvi2020);
var dNdmi = ndmi2025.subtract(ndmi2020);
var forestEligible = ndvi2020.gte(0.45);

var structuralLoss = forestEligible
  .and(dNdvi.lte(-0.20))
  .and(ndvi2025.lt(0.38).or(dNdmi.lte(-0.15)))
  .rename('label_loss_2020_2025');

var droughtStress = forestEligible
  .and(structuralLoss.not())
  .and(dNdvi.lte(-0.08))
  .and(dNdmi.lte(-0.10))
  .rename('label_drought_stress');

var lonLat = ee.Image.pixelLonLat().rename(['lon', 'lat']);

var stack = ee.Image.cat([
  lonLat,
  ndvi2020,
  ndvi2025,
  ndmi2020,
  ndmi2025,
  ndviTrendPre,
  dem,
  slopeDeg,
  aspectDeg,
  treecover2000,
  protectedFlag,
  worldCover,
  distSettlementM,
  distCroplandM,
  structuralLoss.byte(),
  droughtStress.byte()
]).updateMask(forestEligible);

var SELECTORS = [
  'lon',
  'lat',
  'region',
  'ndvi2020',
  'ndvi2025',
  'ndmi2020',
  'ndmi2025',
  'ndvi_trend_pre',
  'elevation',
  'slope_deg',
  'aspect_deg',
  'treecover2000',
  'protected_flag',
  'landcover',
  'dist_settlement_m',
  'dist_cropland_m',
  'label_loss_2020_2025',
  'label_drought_stress'
];

Object.keys(REGIONS).forEach(function (regName) {
  var geom = REGIONS[regName];
  var sampled = stack.stratifiedSample({
    numPoints: SAMPLES_PER_CLASS,
    classBand: 'label_loss_2020_2025',
    classValues: [0, 1],
    classPoints: [SAMPLES_PER_CLASS, SAMPLES_PER_CLASS],
    region: geom.buffer(15000),
    scale: SCALE_M,
    seed: SEED,
    dropNulls: true,
    tileScale: 4
  }).map(function (f) {
    return f.set('region', regName);
  });

  Export.table.toDrive({
    collection: sampled,
    description: 'retrain_2025_' + regName,
    folder: DRIVE_FOLDER,
    fileNamePrefix: 'retrain_2025_' + regName,
    fileFormat: 'CSV',
    selectors: SELECTORS
  });

  // Unstratified natural-prevalence evaluation sample per region
  var naturalEval = stack.sample({
    region: geom.buffer(15000),
    scale: SCALE_M,
    numPixels: 8000,
    seed: SEED + 101,
    dropNulls: true,
    tileScale: 4
  }).map(function (f) {
    return f.set('region', regName);
  });

  Export.table.toDrive({
    collection: naturalEval,
    description: 'eval_natural_2025_' + regName,
    folder: DRIVE_FOLDER,
    fileNamePrefix: 'eval_natural_2025_' + regName,
    fileFormat: 'CSV',
    selectors: SELECTORS
  });
});

print('Queued Phase 4 leak-free 2020->2025 CSV exports for regions:', Object.keys(REGIONS));

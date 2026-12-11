/**
 * phase4_gee_export_2025_retrain.js
 * ============================================================================
 * Phase 4/5 (v3) — 2020→2025 Multi-Biome Retraining Sample Export (Google Earth Engine)
 *
 * Exports spatially-blocked pixel training & natural evaluation CSVs across
 * 11 Uzbekistan strata spanning 3 distinct ecological biomes:
 *   - Montane (6): arslanbob, baysun, charvak, chatkal_west, nuratau, zaamin
 *   - Tugai   (3): tugai_amudarya, tugai_syrdarya, tugai_zarafshan
 *   - Arid    (2): kyzylkum_saxaul, aralkum_saxaul
 *
 * Features exported per sampled pixel (strictly leak-free at t0 = 2020):
 *   lon, lat, region, biome_group,
 *   ndvi2020, ndvi2025, msavi2020, msavi2025, ndmi2020, ndmi2025, ndvi_trend_pre,
 *   elevation, slope_deg, aspect_deg, treecover2000, protected_flag, landcover,
 *   dist_settlement_m, dist_cropland_m, dist_water_m,
 *   s1_vh_vv_2020, spring_vpd_2020, spring_precip_2020,
 *   label_loss_2020_2025, label_drought_stress
 *
 * (Note: `dist_roads_m` is sampled at exact `(lon, lat)` from the R2/Colab
 *  Geofabrik OSM COG `uz_dist_roads_m.tif` during training in Python/Colab.)
 *
 * How to run:
 *   1. Recommended: Use `pipeline/phase5_v3_colab_complete.ipynb` which runs
 *      this exact export programmatically via the Earth Engine Python API.
 *   2. Or paste into https://code.earthengine.google.com and click "Run".
 * ============================================================================
 */

var DRIVE_FOLDER = 'GreenMount_Phase5_v3_Retrain';
var SAMPLES_PER_CLASS = 3500;
var NATURAL_EVAL_PIXELS = 8000;
var SCALE_M = 30;
var SEED = 202505;

var REGIONS = {
  arslanbob:       ee.Geometry.Rectangle([72.85, 41.25, 73.12, 41.48], null, false),
  baysun:          ee.Geometry.Rectangle([66.95, 38.05, 67.45, 38.45], null, false),
  charvak:         ee.Geometry.Rectangle([69.85, 41.45, 70.45, 41.80], null, false),
  chatkal_west:    ee.Geometry.Rectangle([69.75, 41.10, 70.20, 41.45], null, false),
  nuratau:         ee.Geometry.Rectangle([66.55, 40.35, 67.25, 40.68], null, false),
  zaamin:          ee.Geometry.Rectangle([68.30, 39.48, 68.70, 39.72], null, false),
  tugai_amudarya:  ee.Geometry.Rectangle([59.95, 41.80, 60.65, 42.35], null, false),
  tugai_syrdarya:  ee.Geometry.Rectangle([68.55, 40.60, 68.90, 40.95], null, false),
  tugai_zarafshan: ee.Geometry.Rectangle([67.12, 39.58, 67.38, 39.72], null, false),
  kyzylkum_saxaul: ee.Geometry.Rectangle([63.50, 40.15, 64.60, 41.05], null, false),
  aralkum_saxaul:  ee.Geometry.Rectangle([59.20, 43.95, 60.20, 44.75], null, false)
};

var BIOME_BY_REGION = {
  arslanbob: 'montane',
  baysun: 'montane',
  charvak: 'montane',
  chatkal_west: 'montane',
  nuratau: 'montane',
  zaamin: 'montane',
  tugai_amudarya: 'tugai',
  tugai_syrdarya: 'tugai',
  tugai_zarafshan: 'tugai',
  kyzylkum_saxaul: 'arid',
  aralkum_saxaul: 'arid'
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
  var nir = med.select('B8').divide(10000);
  var red = med.select('B4').divide(10000);
  var msavi2 = nir.expression(
    '(2 * nir + 1 - sqrt(max(0, pow(2 * nir + 1, 2) - 8 * (nir - red)))) / 2',
    { nir: nir, red: red }
  ).rename('msavi2_' + year);
  return ndvi.addBands(ndmi).addBands(msavi2).addBands(ee.Image.constant(year).float().rename('t'));
}

// 1. Pre-target 2018..2020 Summer Composites (no post-2020 leakage) + 2025 Outcome Composite
var preYears = [2018, 2019, 2020];
var preImages = preYears.map(function (y) {
  return summerComposite(y);
});

var ndvi2020 = preImages[2].select('ndvi_2020').rename('ndvi2020');
var msavi2020 = preImages[2].select('msavi2_2020').rename('msavi2020');
var ndmi2020 = preImages[2].select('ndmi_2020').rename('ndmi2020');

var img2025 = summerComposite(2025);
var ndvi2025 = img2025.select('ndvi_2025').rename('ndvi2025');
var msavi2025 = img2025.select('msavi2_2025').rename('msavi2025');
var ndmi2025 = img2025.select('ndmi_2025').rename('ndmi2025');

var trendCol = ee.ImageCollection(
  preImages.map(function (img, idx) {
    var yr = preYears[idx];
    return img.select('t').addBands(img.select('ndvi_' + yr).rename('ndvi'));
  })
);
var trendFit = trendCol.reduce(ee.Reducer.linearFit());
var ndviTrendPre = trendFit.select('scale').unmask(0).rename('ndvi_trend_pre');

// 2. Static & Semi-Static Spatial Covariates (aligned to R2 v1/v3 COG schema)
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

// Distance metrics capped at 50 km (matching R2 uint16 COGs)
var builtMask = worldCover.eq(50).selfMask();
var cropMask = worldCover.eq(40).selfMask();
var distSettlementM = builtMask
  .fastDistanceTransform(512)
  .sqrt()
  .multiply(SCALE_M)
  .round()
  .min(50000)
  .unmask(50000)
  .rename('dist_settlement_m');
var distCroplandM = cropMask
  .fastDistanceTransform(512)
  .sqrt()
  .multiply(SCALE_M)
  .round()
  .min(50000)
  .unmask(50000)
  .rename('dist_cropland_m');

var jrcWater = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence').gte(20).selfMask();
var distWaterM = jrcWater
  .fastDistanceTransform(512)
  .sqrt()
  .multiply(SCALE_M)
  .round()
  .min(50000)
  .unmask(50000)
  .rename('dist_water_m');

// 2b. v3 SAR & Spring Climate Covariates at t0 = 2020 (matching R2 COG scale quantization)
var s1Summer2020 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterDate('2020-06-01', '2020-08-31')
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'))
  .select(['VV', 'VH'])
  .map(function (img) {
    return img.select('VH').subtract(img.select('VV')).rename('vh_vv');
  })
  .median()
  .multiply(100)
  .round()
  .divide(100)
  .unmask(-6.5)
  .rename('s1_vh_vv_2020');

var era5Spring2020Native = ee.ImageCollection('ECMWF/ERA5_LAND/MONTHLY_AGGR')
  .filterDate('2020-03-01', '2020-06-01')
  .map(function (img) {
    var tC = img.select('temperature_2m').subtract(273.15);
    var tdC = img.select('dewpoint_temperature_2m').subtract(273.15);
    var es = tC.expression('0.61078 * exp((17.27 * t) / (t + 237.3))', { t: tC });
    var ea = tdC.expression('0.61078 * exp((17.27 * td) / (td + 237.3))', { td: tdC });
    return es.subtract(ea).max(0).rename('vpd');
  })
  .mean()
  .reproject({ crs: 'EPSG:4326', scale: 11132 });
var springVpd2020 = era5Spring2020Native
  .unmask(
    era5Spring2020Native
      .focalMean({ radius: 3, kernelType: 'circle', units: 'pixels' })
      .reproject({ crs: 'EPSG:4326', scale: 11132 })
  )
  .multiply(100)
  .round()
  .divide(100)
  .rename('spring_vpd_2020');

var springPrecip2020 = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY')
  .filterDate('2020-03-01', '2020-06-01')
  .select('precipitation')
  .sum()
  .round()
  .unmask(0)
  .rename('spring_precip_2020');

// 3. Structural Canopy Loss vs. Drought Separation Labels (2020->2025)
var dNdvi = ndvi2025.subtract(ndvi2020);
var dMsavi2 = msavi2025.subtract(msavi2020);
var dNdmi = ndmi2025.subtract(ndmi2020);

var forestEligible = ndvi2020.gte(0.45);
var forestLoss = forestEligible
  .and(dNdvi.lte(-0.20))
  .and(ndvi2025.lt(0.38).or(dNdmi.lte(-0.15)))
  .rename('label_loss_2020_2025');
var forestDrought = forestEligible
  .and(forestLoss.not())
  .and(dNdvi.lte(-0.08))
  .and(dNdmi.lte(-0.10))
  .rename('label_drought_stress');

var tugaiEligible = ndvi2020.gte(0.25);
var tugaiLoss = tugaiEligible
  .and(dNdvi.lte(-0.15))
  .and(ndvi2025.lt(0.32).or(dNdmi.lte(-0.12)))
  .rename('label_loss_2020_2025');
var tugaiDrought = tugaiEligible
  .and(tugaiLoss.not())
  .and(dNdvi.lte(-0.06))
  .and(dNdmi.lte(-0.08))
  .rename('label_drought_stress');

var aridEligible = ndvi2020.gte(0.08).and(msavi2020.gte(0.04));
var aridLoss = aridEligible
  .and(dMsavi2.lte(-0.05).or(dNdvi.lte(-0.08).and(ndvi2025.lt(0.145))))
  .rename('label_loss_2020_2025');
var aridDrought = aridEligible
  .and(aridLoss.not())
  .and(dNdvi.lte(-0.03))
  .and(dNdmi.lte(-0.05))
  .rename('label_drought_stress');

var lonLat = ee.Image.pixelLonLat().rename(['lon', 'lat']);

var baseCovariateBands = ee.Image.cat([
  lonLat,
  ndvi2020,
  ndvi2025,
  msavi2020,
  msavi2025,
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
  distWaterM,
  s1Summer2020,
  springVpd2020,
  springPrecip2020
]);

var forestStack = baseCovariateBands
  .addBands([forestLoss.byte(), forestDrought.byte()])
  .updateMask(forestEligible);

var tugaiStack = baseCovariateBands
  .addBands([tugaiLoss.byte(), tugaiDrought.byte()])
  .updateMask(tugaiEligible);

var aridStack = baseCovariateBands
  .addBands([aridLoss.byte(), aridDrought.byte()])
  .updateMask(aridEligible);

var SELECTORS = [
  'lon',
  'lat',
  'region',
  'biome_group',
  'ndvi2020',
  'ndvi2025',
  'msavi2020',
  'msavi2025',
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
  'dist_water_m',
  's1_vh_vv_2020',
  'spring_vpd_2020',
  'spring_precip_2020',
  'label_loss_2020_2025',
  'label_drought_stress'
];

Object.keys(REGIONS).forEach(function (regName) {
  var geom = REGIONS[regName];
  var biomeGroup = BIOME_BY_REGION[regName] || 'montane';
  var regStack =
    biomeGroup === 'arid' ? aridStack : biomeGroup === 'tugai' ? tugaiStack : forestStack;

  var sampled = regStack.stratifiedSample({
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
    return f.set({ region: regName, biome_group: biomeGroup });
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
  var naturalEval = regStack.sample({
    region: geom.buffer(15000),
    scale: SCALE_M,
    numPixels: NATURAL_EVAL_PIXELS,
    seed: SEED + 101,
    dropNulls: true,
    tileScale: 4
  }).map(function (f) {
    return f.set({ region: regName, biome_group: biomeGroup });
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

print('Queued Phase 5 v3 biome-aware 2020->2025 CSV exports for regions:', Object.keys(REGIONS));

/**
 * phase2_gee_export_uz_covariates.js
 * ============================================================================
 * Phase 2 — Nationwide Uzbekistan 30 m Spatial Covariate Export (Google Earth Engine)
 *
 * Exports the static & semi-static covariate tiles needed by GreenMount's
 * 2025->2030 spline-logit risk model (`src/lib/mlModel2030.ts`) across all of
 * Uzbekistan (+30 km border buffer so cross-border settlements/croplands are
 * included when computing distances in Colab).
 *
 * Exported 6-band Int16 GeoTIFF stack (NoData = -32768) at 30 m (EPSG:4326):
 *   Band 1: elevation      (m, SRTMGL1_003 void-filled with Copernicus GLO-30)
 *   Band 2: slope_deg      (degrees 0..90; qiyalik = slope_deg >= 15 in model)
 *   Band 3: aspect_deg     (degrees 0..359)
 *   Band 4: treecover2000  (0..100 %, Hansen GFC v1.11)
 *   Band 5: protected_flag (0/1 binary, WCMC WDPA current polygons)
 *   Band 6: landcover      (ESA WorldCover v200 classes: 10..100)
 *
 * Note: `dist_settlement_m` (from landcover == 50) and `dist_cropland_m`
 * (from landcover == 40) are computed in Colab with exact metric Euclidean
 * distance transforms across padded tiles to avoid GEE memory timeouts and
 * tile-edge cutoffs.
 *
 * How to run:
 *   1. Open https://code.earthengine.google.com
 *   2. Paste this entire file and click "Run".
 *   3. Wait ~5 sec for the Tasks panel to populate (~20-26 tiles intersecting UZ).
 *   4. In the Tasks tab, click "Run" on each task (or use the Bulk Run button in
 *      the Tasks panel / Earth Engine CLI) to export to Drive folder:
 *      `GreenMount_Phase2_Covariates`.
 * ============================================================================
 */

var DRIVE_FOLDER = 'GreenMount_Phase2_Covariates';
var TILE_STEP_DEG = 2.5;
var NODATA_I16 = -32768;
var SCALE_M = 30;

// Uzbekistan national boundary + 30 km buffer (captures border settlements/croplands)
var uzCountry = ee.FeatureCollection('USDOS/LSIB_SIMPLE/2017')
  .filter(ee.Filter.eq('country_na', 'Uzbekistan'));

var uzBuffered = uzCountry.geometry().buffer(30000, 500);
var uzMask = ee.Image.constant(1).clip(uzBuffered).mask();

// 1. Elevation (SRTM 30 m with Copernicus GLO-30 void fill), Slope, Aspect
var srtm = ee.Image('USGS/SRTMGL1_003').select('elevation');
var glo30 = ee.ImageCollection('COPERNICUS/DEM/GLO30').select('DEM').mosaic();
var dem = srtm.unmask(glo30).round().clamp(-500, 8000).rename('elevation');

var slopeDeg = ee.Terrain.slope(dem).round().clamp(0, 90).rename('slope_deg');
var aspectDeg = ee.Terrain.aspect(dem).round().mod(360).rename('aspect_deg');

// 2. Tree Cover 2000 (Hansen GFC 2023 v1.11)
var treecover2000 = ee.Image('UMD/hansen/global_forest_change_2023_v1_11')
  .select('treecover2000')
  .unmask(0)
  .round()
  .clamp(0, 100)
  .rename('treecover2000');

// 3. Protected Areas Flag (WDPA current polygons)
var wdpa = ee.FeatureCollection('WCMC/WDPA/current/polygons').filterBounds(uzBuffered);
var protectedFlag = ee.Image(0)
  .byte()
  .paint(wdpa, 1)
  .unmask(0)
  .clamp(0, 1)
  .rename('protected_flag');

// 4. ESA WorldCover v200 (2021, 10 m aggregated to 30 m via mode)
var worldCover = ee.ImageCollection('ESA/WorldCover/v200')
  .first()
  .select('Map')
  .reduceResolution({
    reducer: ee.Reducer.mode(),
    maxPixels: 16
  })
  .unmask(60)
  .rename('landcover');

// Combine 6 bands as Int16 with clean -32768 NoData outside Uzbekistan buffer
var covariateStack = ee.Image.cat([
  dem,
  slopeDeg,
  aspectDeg,
  treecover2000,
  protectedFlag,
  worldCover
])
  .toInt16()
  .updateMask(uzMask)
  .unmask(NODATA_I16, false);

// Quick QA preview layers on map
Map.centerObject(uzCountry, 6);
Map.addLayer(uzBuffered, { color: '16a34a' }, 'Uzbekistan + 30km Buffer', false);
Map.addLayer(worldCover.updateMask(uzMask), {
  min: 10,
  max: 100,
  palette: ['006400', 'ffbb22', 'ffff4c', 'f096ff', 'fa0000', 'b4b4b4', 'f0f0f0', '0064c8', '0096a0', '00cf75', 'fae6a0']
}, 'ESA WorldCover v200');
Map.addLayer(protectedFlag.selfMask().updateMask(uzMask), { palette: ['0284c7'] }, 'WDPA Protected Areas', false);

// Generate 2.5 deg x 2.5 deg grid tiles covering Uzbekistan + buffer
var MIN_LON = 55.5;
var MAX_LON = 73.6;
var MIN_LAT = 36.8;
var MAX_LAT = 46.0;

var tileFeatures = [];
var row = 0;
for (var lat = MIN_LAT; lat < MAX_LAT; lat += TILE_STEP_DEG) {
  var col = 0;
  for (var lon = MIN_LON; lon < MAX_LON; lon += TILE_STEP_DEG) {
    var lonMax = Math.min(lon + TILE_STEP_DEG, MAX_LON);
    var latMax = Math.min(lat + TILE_STEP_DEG, MAX_LAT);
    var tileGeom = ee.Geometry.Rectangle([lon, lat, lonMax, latMax], 'EPSG:4326', false);
    var id = 'r' + (row < 10 ? '0' + row : row) + '_c' + (col < 10 ? '0' + col : col);
    tileFeatures.push(
      ee.Feature(tileGeom, {
        tile_id: id,
        intersects_uz: tileGeom.intersects(uzBuffered, 1000)
      })
    );
    col++;
  }
  row++;
}

var activeTiles = ee.FeatureCollection(tileFeatures).filter(ee.Filter.eq('intersects_uz', true));
Map.addLayer(activeTiles.style({ color: 'f59e0b', fillColor: '00000000', width: 1.5 }), {}, 'Export Grid Tiles');

activeTiles.evaluate(function (fc, err) {
  if (err || !fc || !fc.features) {
    print('Error computing intersecting tiles:', err);
    return;
  }
  print('Active tiles intersecting Uzbekistan (+30km buffer):', fc.features.length);
  print('Drive folder:', DRIVE_FOLDER);

  fc.features.forEach(function (f) {
    var tileId = f.properties.tile_id;
    var geom = ee.Geometry(f.geometry);

    Export.image.toDrive({
      image: covariateStack.clip(geom),
      description: 'uz_cov_' + tileId,
      folder: DRIVE_FOLDER,
      fileNamePrefix: 'uz_cov_' + tileId,
      region: geom,
      scale: SCALE_M,
      crs: 'EPSG:4326',
      maxPixels: 1e10,
      fileFormat: 'GeoTIFF',
      formatOptions: {
        noData: NODATA_I16
      }
    });
  });

  print('All export tasks queued in the Tasks tab. Start them to export to Google Drive.');
});

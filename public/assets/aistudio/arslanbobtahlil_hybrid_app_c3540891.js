// arslanbobtahlil_hybrid_app.js
// ============================================================================
// Google Earth Engine script: balanced multi-region labeled forest pixel exporter.
//
// PURPOSE
// Export balanced pixels (lost + healthy) across multiple regions for a
//   leakage-free label_lost classifier.
//
// HOW TO USE
//   1. Open https://code.earthengine.google.com/
//   2. Paste this script, click Run.
//   3. Pick a region, draw a box/polygon, click "Queue Drive CSV Export (Manual)".
//   4. Run the task in the Tasks tab, download the CSV from Google Drive.
//   5. Train locally:
//        python unified_deforestation_ml.py train --data-dir . --pixels <exported>.csv --model-out unified_deforestation_model.joblib
//   6. Predict:
//        python unified_deforestation_ml.py predict --model unified_deforestation_model.joblib --input <region>.csv --region-name <region> --out-dir ./outputs
//   7. Load predictions.csv into the Workbench map.
//
// OUTPUT COLUMNS: lon, lat, ndvi2020, ndvi2025, qiyalik, ndwi, farq, label_lost, region
//   label_lost = 1 when NDVI drop >= 0.20 (lost), 0 otherwise (healthy)
//   ndwi = Normalized Difference Water Index; water pixels are excluded at export.
// ============================================================================

// Region centers (lon, lat) and approximate bounding boxes
var REGIONS = {
  arslanbob: { center: [72.95, 41.33], box: [72.90, 41.30, 73.05, 41.42] },
  amirsoy:   { center: [70.20, 41.30], box: [70.05, 41.15, 70.30, 41.40] },
  chimgan:   { center: [70.25, 41.35], box: [70.10, 41.20, 70.40, 41.45] },
  charvak:   { center: [70.45, 41.60], box: [70.00, 41.45, 70.60, 41.75] },
};

var DEFAULT_REGION = 'arslanbob';
var SCALE = 30; // meters (Sentinel-2 / SRTM)
var POINTS_PER_CLASS = 5000;

// ---------------------------------------------------------------------------
// Imagery: Sentinel-2 surface reflectance, 2020 and 2025 windows
// ---------------------------------------------------------------------------
var s2_2020 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterDate('2020-06-01', '2020-09-30')
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 20));
var s2_2025 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterDate('2025-06-01', '2025-09-30')
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 20));

var ndvi2020 = s2_2020.select(['B8', 'B4'])
  .map(function(img) { return img.normalizedDifference(['B8', 'B4']).rename('NDVI').copyProperties(img, ['system:time_start']); })
  .median()
  .rename('NDVI_2020');

var ndvi2025 = s2_2025.select(['B8', 'B4'])
  .map(function(img) { return img.normalizedDifference(['B8', 'B4']).rename('NDVI').copyProperties(img, ['system:time_start']); })
  .median()
  .rename('NDVI_2025');

// NDWI for water masking: (Green - NIR) / (Green + NIR) = (B3 - B8)/(B3 + B8)
var ndwi2020 = s2_2020.select(['B3', 'B8'])
  .map(function(img) { return img.normalizedDifference(['B3', 'B8']).rename('NDWI').copyProperties(img, ['system:time_start']); })
  .median()
  .rename('NDWI_2020');

// Slope from SRTM DEM
var slope = ee.Terrain.slope(ee.Image('USGS/SRTMGL1_003')).rename('QIYALIK');

// Loss / farq
var farq = ndvi2025.subtract(ndvi2020).rename('FARQ');

// label_lost: 1 if NDVI drop >= 0.20 (lost forest), 0 otherwise (healthy)
var labelLost = farq.lt(-0.20).rename('LABEL_LOST');

// Combined analysis image
var analysis = ndvi2020.addBands(ndvi2025)
  .addBands(farq)
  .addBands(labelLost)
  .addBands(ndwi2020)
  .addBands(slope)
  .updateMask(ndvi2020.gte(0.30).and(ndwi2020.lte(0.0)));

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------
Map.setCenter(REGIONS[DEFAULT_REGION].center[0], REGIONS[DEFAULT_REGION].center[1], 11);

Map.addLayer(ndvi2025, { min: 0, max: 0.9, palette: ['white', 'yellow', 'green', 'darkgreen'] }, 'Sentinel-2 NDVI 2025', false);
Map.addLayer(farq, { min: -0.5, max: 0.5, palette: ['darkred', 'white', 'darkgreen'] }, 'NDVI loss (2020->2025)', true);
Map.addLayer(slope, { min: 0, max: 45, palette: ['blue', 'green', 'yellow', 'red'] }, 'Slope (degrees)', false);

// ---------------------------------------------------------------------------
// UI Panel
// ---------------------------------------------------------------------------
var panel = ui.Panel({ style: { width: '300px', padding: '8px' } });
panel.add(ui.Label('Balanced Deforestation Exporter', { fontWeight: 'bold', fontSize: '16px' }));
panel.add(ui.Label('Export lost + healthy pixels across regions. Draw a box/polygon, then export.'));

var regionSelect = ui.Select({
  items: Object.keys(REGIONS).map(function(k) { return k.charAt(0).toUpperCase() + k.slice(1); }),
  value: DEFAULT_REGION.charAt(0).toUpperCase() + DEFAULT_REGION.slice(1),
  style: { width: '140px' }
});
panel.add(ui.Label('Region'));
panel.add(regionSelect);

regionSelect.onChange(function(val) {
  var key = val.toLowerCase();
  var c = REGIONS[key].center;
  Map.setCenter(c[0], c[1], 11);
});

panel.add(ui.Label('Draw a rectangle or polygon on the map, then click Export below.'));

var btnExport = ui.Button({
  label: 'Queue Drive CSV Export (Manual)',
  style: { width: '260px', backgroundColor: '#2563eb' },
  onClick: function() {
    var regionKey = regionSelect.getValue().toLowerCase();
    var box = REGIONS[regionKey].box;
    var geom = ee.Geometry.Rectangle([box[0], box[1], box[2], box[3]]);

    print('Exporting balanced baseline-forest pixels for region: ' + regionKey);

    // Sample both label classes evenly; GEE returns fewer when a class has fewer pixels.
    var sampled = analysis.stratifiedSample({
      numPoints: POINTS_PER_CLASS,
      classBand: 'LABEL_LOST',
      classValues: [0, 1],
      classPoints: [POINTS_PER_CLASS, POINTS_PER_CLASS],
      region: geom,
      scale: SCALE,
      seed: 42,
      dropNulls: true,
      tileScale: 16,
      geometries: true,
    });

    // Add longitude / latitude / region properties
    var addCoords = function(f) {
      var coords = f.geometry().coordinates();
      return f.set({
        lon: coords.get(0),
        lat: coords.get(1),
        region: regionKey,
      });
    };
    var withCoords = sampled.map(addCoords);

    // Select only the output columns
    var cols = ['lon', 'lat', 'NDVI_2020', 'NDVI_2025', 'QIYALIK', 'NDWI_2020', 'FARQ', 'LABEL_LOST', 'region'];
    var renamed = withCoords.select(cols);

    // Rename to lowercase snake_case for the ML script
    var final = renamed.map(function(f) {
      return f.set({
        ndvi2020: f.get('NDVI_2020'),
        ndvi2025: f.get('NDVI_2025'),
        qiyalik: f.get('QIYALIK'),
        ndwi: f.get('NDWI_2020'),
        farq: f.get('FARQ'),
        label_lost: f.get('LABEL_LOST'),
      });
    }).select(['lon', 'lat', 'ndvi2020', 'ndvi2025', 'qiyalik', 'ndwi', 'farq', 'label_lost', 'region']);

    var n = final.size().getInfo();
    var classCounts = final.aggregate_histogram('label_lost').getInfo();
    print('Sampled ' + n + ' pixels (' + regionKey + '); label_lost counts:', classCounts);

    var taskName = 'deforestation_pixels_' + regionKey + '_' + Date.now();
    Export.table.toDrive({
      collection: final,
      description: taskName,
      folder: 'GEE_Exports',
      fileNamePrefix: taskName,
      fileFormat: 'CSV',
    });

    print('Task queued: ' + taskName);
    print('Go to the Tasks tab, click Run, then download the CSV from Google Drive.');
    print('Then:');
    print('  python unified_deforestation_ml.py train --data-dir . --pixels <downloaded>.csv --model-out unified_deforestation_model.joblib');
    print('  python unified_deforestation_ml.py predict --model unified_deforestation_model.joblib --input <region>.csv --region-name ' + regionKey + ' --out-dir ./outputs');
  }
});

panel.add(btnExport);

panel.add(ui.Label('Tip: export multiple regions (Arslanbob, Amirsoy, Chimgan, Charvak) and combine them before training for a balanced, generalizable model.'));

var root = ui.Panel({ widgets: [panel], style: { position: 'bottom-right', padding: '8px' } });
Map.add(root);

print('arslanbobtahlil_hybrid_app.js loaded. Default region: ' + DEFAULT_REGION);
print('Draw a box, click "Queue Drive CSV Export (Manual)", then run the task in Tasks.');

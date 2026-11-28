/**
 * ndvi_auto_analyzer.js
 * ============================================================================
 * Interactive Google Earth Engine (GEE) JavaScript App (Option B Live NDVI):
 *   - Date window + max cloud % filter + GeoJSON paste input
 *   - Auto-calculate NDVI on draw (drawingTools.onDraw / onEdit with 450 ms
 *     debouncing) + checkbox to turn auto-calculation OFF for manual mode
 *   - Summary stats (Mean, Min, Max, Std) + Area (ha) by 6 NDVI classes
 *   - Scene-by-scene NDVI time series + optional baseline change/decline layer
 *   - Scale-safe GeoTIFF download links for NDVI and 6-band Sentinel-2
 * ============================================================================
 */

var DEBOUNCE_MS = 450;
var DEFAULT_CENTER = [70.12, 41.32, 11];

// Palette matching legend: 0-0.1, 0.1-0.3, 0.3-0.5, 0.5-0.7, 0.7-0.85, 0.85+
var NDVI_PALETTE = [
  '#b91c1c', // 0 - 0.1 Bare / Water
  '#ea580c', // 0.1 - 0.3 Sparse
  '#fde047', // 0.3 - 0.5 Grassland
  '#84cc16', // 0.5 - 0.7 Shrub / Crop
  '#16a34a', // 0.7 - 0.85 Dense
  '#14532d'  // 0.85+ Very Dense
];

var CHANGE_PALETTE = ['#b2182b', '#ef8a62', '#f7f7f7', '#67a9cf', '#2166ac'];

var VEG_CLASSES = [
  { id: 0, name: 'Bare / Water',  range: '0 - 0.1',    color: '#b91c1c' },
  { id: 1, name: 'Sparse',        range: '0.1 - 0.3',  color: '#ea580c' },
  { id: 2, name: 'Grassland',     range: '0.3 - 0.5',  color: '#eab308' },
  { id: 3, name: 'Shrub / Crop',  range: '0.5 - 0.7',  color: '#84cc16' },
  { id: 4, name: 'Dense',         range: '0.7 - 0.85', color: '#16a34a' },
  { id: 5, name: 'Very Dense',    range: '0.85+',      color: '#14532d' }
];

Map.setCenter(DEFAULT_CENTER[0], DEFAULT_CENTER[1], DEFAULT_CENTER[2]);
Map.setOptions('SATELLITE');

var drawingTools = Map.drawingTools();
drawingTools.setShown(true);
drawingTools.setDrawModes(['rectangle', 'polygon']);

var activeRequestId = 0;
var drawDebounceTimer = null;
var lastDrawnGeometry = null;

var LAYER_NAMES = {
  NDVI: 'Current NDVI',
  CLASSES: 'NDVI Classes',
  RGB: 'Sentinel-2 True Color (RGB)',
  CHANGE: 'NDVI Change (Current - Baseline)',
  DECLINE: 'Vegetation Decline Alert'
};

function removeManagedLayers() {
  var layers = Map.layers();
  var managedSet = {};
  Object.keys(LAYER_NAMES).forEach(function (k) { managedSet[LAYER_NAMES[k]] = true; });
  for (var i = layers.length() - 1; i >= 0; i--) {
    if (managedSet[layers.get(i).getName()]) layers.remove(layers.get(i));
  }
}

function setManagedLayerVisibility(layerName, visible) {
  var layers = Map.layers();
  for (var i = 0; i < layers.length(); i++) {
    if (layers.get(i).getName() === layerName) layers.get(i).setShown(visible);
  }
}

function maskS2Fast(img) {
  var scl = img.select('SCL');
  var clear = scl.neq(3).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10)).and(scl.neq(11));
  return img.select(['B2', 'B3', 'B4', 'B8', 'B11', 'B12'])
    .updateMask(clear)
    .divide(10000)
    .toFloat()
    .copyProperties(img, ['system:time_start']);
}

function buildS2Composite(geom, startStr, endStr, maxCloud) {
  var col = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterBounds(geom)
    .filterDate(startStr, endStr)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', maxCloud))
    .select(['B2', 'B3', 'B4', 'B8', 'B11', 'B12', 'SCL'])
    .map(maskS2Fast);

  var emptyFallback = ee.Image.constant([0, 0, 0, 0, 0, 0])
    .rename(['B2', 'B3', 'B4', 'B8', 'B11', 'B12'])
    .toFloat()
    .updateMask(ee.Image(0));

  var medianImg = col.merge(ee.ImageCollection([emptyFallback])).median().clip(geom);
  var ndvi = medianImg.normalizedDifference(['B8', 'B4']).rename('NDVI');
  return { collection: col, composite: medianImg.addBands(ndvi), ndvi: ndvi };
}

function classifyNdvi(ndviImg) {
  return ee.Image(0)
    .where(ndviImg.gte(0.10).and(ndviImg.lt(0.30)), 1)
    .where(ndviImg.gte(0.30).and(ndviImg.lt(0.50)), 2)
    .where(ndviImg.gte(0.50).and(ndviImg.lt(0.70)), 3)
    .where(ndviImg.gte(0.70).and(ndviImg.lt(0.85)), 4)
    .where(ndviImg.gte(0.85), 5)
    .updateMask(ndviImg.mask())
    .toInt()
    .rename('veg_class');
}

function pickAnalysisScale(areaKm2) {
  if (areaKm2 <= 25) return 10;
  if (areaKm2 <= 150) return 20;
  if (areaKm2 <= 1000) return 30;
  return 60;
}

function pickSafeDownloadScale(areaKm2, bandCount) {
  var maxBytes = 22 * 1024 * 1024;
  var areaM2 = Math.max(10000, areaKm2 * 1e6);
  var minScale = Math.sqrt((areaM2 * bandCount * 4) / maxBytes);
  var steps = [10, 20, 30, 40, 60, 100, 150, 250];
  for (var i = 0; i < steps.length; i++) {
    if (steps[i] >= minScale) return steps[i];
  }
  return Math.ceil(minScale / 50) * 50;
}

// ---------------------------------------------------------------------------
// UI SIDEBAR PANEL
// ---------------------------------------------------------------------------
var panel = ui.Panel({ style: { width: '390px', padding: '12px', backgroundColor: '#ffffff' } });
panel.add(ui.Label('1. Date Window & Cloud Filter', { fontWeight: 'bold', fontSize: '13px', margin: '0 0 4px 0' }));

var startInput = ui.Textbox({ value: '2025-06-01', style: { width: '105px', fontSize: '12px' } });
var endInput = ui.Textbox({ value: '2025-09-01', style: { width: '105px', fontSize: '12px' } });
var cloudInput = ui.Textbox({ value: '20', style: { width: '55px', fontSize: '12px' } });

panel.add(ui.Panel({
  layout: ui.Panel.Layout.flow('horizontal'),
  widgets: [startInput, ui.Label('-', { margin: '8px 2px 0 2px' }), endInput, cloudInput],
  style: { margin: '0 0 6px 0' }
}));

var autoAnalyzeCheck = ui.Checkbox({
  label: 'Auto-calculate NDVI on draw (uncheck to turn off)',
  value: true,
  style: { fontSize: '12px', fontWeight: 'bold', margin: '2px 0' }
});

var enableChangeCheck = ui.Checkbox({
  label: 'Compare vs baseline year (2020) & highlight decline',
  value: false,
  style: { fontSize: '12px', margin: '2px 0 6px 0' }
});

panel.add(autoAnalyzeCheck);
panel.add(enableChangeCheck);

panel.add(ui.Label('2. Select Tool & Draw Area', { fontWeight: 'bold', fontSize: '13px', margin: '4px 0' }));
var btnRect = ui.Button({ label: 'Rectangle', onClick: function () { drawingTools.setShape('rectangle'); drawingTools.draw(); } });
var btnPoly = ui.Button({ label: 'Polygon', onClick: function () { drawingTools.setShape('polygon'); drawingTools.draw(); } });
var btnClear = ui.Button({ label: 'Clear' });
var btnAnalyze = ui.Button({ label: 'Analyze Area', style: { fontWeight: 'bold' } });

panel.add(ui.Panel({
  layout: ui.Panel.Layout.flow('horizontal'),
  widgets: [btnRect, btnPoly, btnClear, btnAnalyze],
  style: { margin: '2px 0 6px 0' }
}));

panel.add(ui.Label('3. Or paste GeoJSON (geojson.io)', { fontWeight: 'bold', fontSize: '12px', margin: '4px 0 2px 0' }));
var geoJsonBox = ui.Textbox({ placeholder: 'Paste GeoJSON Polygon or FeatureCollection here...', style: { width: '250px', fontSize: '11px' } });
var btnGeoJson = ui.Button({ label: 'Analyze GeoJSON' });
panel.add(ui.Panel({
  layout: ui.Panel.Layout.flow('horizontal'),
  widgets: [geoJsonBox, btnGeoJson],
  style: { margin: '0 0 8px 0' }
}));

var statusLabel = ui.Label('Ready — draw a rectangle or polygon on the map.', {
  fontSize: '12px', color: '#0369a1', backgroundColor: '#f0f9ff', padding: '6px 8px', stretch: 'horizontal'
});
panel.add(statusLabel);

var statsPanel = ui.Panel({ style: { margin: '6px 0' } });
var downloadPanel = ui.Panel({ style: { margin: '4px 0' } });
var chartPanel = ui.Panel({ style: { margin: '6px 0' } });
panel.add(statsPanel);
panel.add(downloadPanel);
panel.add(chartPanel);

// Legend on bottom-right of Map
var legend = ui.Panel({ style: { position: 'bottom-right', padding: '8px 10px', backgroundColor: '#ffffff' } });
legend.add(ui.Label('NDVI', { fontWeight: 'bold', fontSize: '12px', margin: '0 0 4px 0' }));
VEG_CLASSES.forEach(function (c) {
  legend.add(ui.Panel({
    layout: ui.Panel.Layout.flow('horizontal'),
    widgets: [
      ui.Label('', { width: '12px', height: '12px', backgroundColor: c.color, margin: '2px 6px 2px 0' }),
      ui.Label(c.range + ' ' + c.name, { fontSize: '11px', margin: '1px 0' })
    ]
  }));
});
Map.add(legend);
ui.root.insert(0, panel);

function clearResultsUi() {
  statsPanel.clear();
  downloadPanel.clear();
  chartPanel.clear();
}

function formatNum(val, decimals) {
  if (val === null || val === undefined || isNaN(val)) return '—';
  return Number(val).toFixed(decimals);
}

function buildDownloadLinkRow(title, image, bands, geom, scaleM, prefix) {
  var row = ui.Panel({ widgets: [ui.Label(title + ' (' + scaleM + ' m)...', { fontSize: '11px', color: '#64748b' })] });
  downloadPanel.add(row);
  var reqIdAtStart = activeRequestId;
  image.select(bands).clip(geom).getDownloadURL({
    name: prefix,
    region: geom,
    scale: scaleM,
    crs: 'EPSG:4326',
    filePerBand: false,
    format: 'GEO_TIFF'
  }, function (url, err) {
    if (reqIdAtStart !== activeRequestId) return;
    row.clear();
    if (err || !url) {
      row.add(ui.Label(title + ' error: ' + (err || 'too large'), { fontSize: '11px', color: '#b91c1c' }));
      return;
    }
    row.add(ui.Label({
      value: title,
      targetUrl: url,
      style: { fontSize: '12px', fontWeight: 'bold', color: '#1d4ed8', margin: '2px 0' }
    }));
  });
}

function runAnalysis(geom) {
  if (!geom) {
    statusLabel.setValue('Draw a rectangle/polygon or paste GeoJSON first.');
    return;
  }
  activeRequestId += 1;
  var reqId = activeRequestId;
  lastDrawnGeometry = geom;
  clearResultsUi();
  removeManagedLayers();
  statusLabel.setValue('Calculating NDVI, classes, time series & download links...');

  var startStr = startInput.getValue() || '2025-06-01';
  var endStr = endInput.getValue() || '2025-09-01';
  var maxCloud = Number(cloudInput.getValue()) || 20;
  var includeChange = enableChangeCheck.getValue();

  geom.area(10).evaluate(function (areaM2, areaErr) {
    if (reqId !== activeRequestId) return;
    if (areaErr || !areaM2 || areaM2 <= 0) {
      statusLabel.setValue('Invalid geometry.');
      return;
    }

    var areaHa = areaM2 / 10000;
    var areaKm2 = areaM2 / 1e6;
    var scale = pickAnalysisScale(areaKm2);

    var s2 = buildS2Composite(geom, startStr, endStr, maxCloud);
    var ndvi = s2.ndvi;
    var vegClass = classifyNdvi(ndvi);

    Map.addLayer(ndvi, { min: 0, max: 0.9, palette: NDVI_PALETTE }, LAYER_NAMES.NDVI, true);
    Map.addLayer(s2.composite.select(['B4', 'B3', 'B2']), { min: 0.02, max: 0.30 }, LAYER_NAMES.RGB, false);

    var statsReducer = ee.Reducer.mean()
      .combine({ reducer2: ee.Reducer.minMax(), sharedInputs: true })
      .combine({ reducer2: ee.Reducer.stdDev(), sharedInputs: true });

    var statsDict = ndvi.reduceRegion({
      reducer: statsReducer,
      geometry: geom,
      scale: scale,
      maxPixels: 1e9,
      bestEffort: true,
      tileScale: 4
    });

    var classAreaDict = ee.Image.pixelArea().divide(10000).rename('area_ha').addBands(vegClass)
      .reduceRegion({
        reducer: ee.Reducer.sum().group({ groupField: 1, groupName: 'class_id' }),
        geometry: geom,
        scale: scale,
        maxPixels: 1e9,
        bestEffort: true,
        tileScale: 4
      });

    var diffNdvi = null;
    var changeSumDict = ee.Dictionary({ meanDiff: 0, declineHa: 0 });
    if (includeChange) {
      var base = buildS2Composite(geom, '2020-06-01', '2020-09-30', Math.max(maxCloud, 25));
      diffNdvi = ndvi.subtract(base.ndvi).rename('NDVI_CHANGE');
      var decline = diffNdvi.lte(-0.15);
      Map.addLayer(diffNdvi, { min: -0.4, max: 0.4, palette: CHANGE_PALETTE }, LAYER_NAMES.CHANGE, false);
      Map.addLayer(decline.selfMask(), { palette: ['#dc2626'] }, LAYER_NAMES.DECLINE, true);

      changeSumDict = ee.Dictionary({
        meanDiff: diffNdvi.reduceRegion({ reducer: ee.Reducer.mean(), geometry: geom, scale: scale, maxPixels: 1e9, bestEffort: true, tileScale: 4 }).get('NDVI_CHANGE'),
        declineHa: ee.Image.pixelArea().divide(10000).multiply(decline).unmask(0).reduceRegion({ reducer: ee.Reducer.sum(), geometry: geom, scale: scale, maxPixels: 1e9, bestEffort: true, tileScale: 4 }).get('area')
      });
    }

    ee.Dictionary({
      stats: statsDict,
      classes: classAreaDict.get('groups'),
      change: changeSumDict
    }).evaluate(function (res, evalErr) {
      if (reqId !== activeRequestId) return;
      if (evalErr || !res || res.stats.NDVI_mean === null || res.stats.NDVI_mean === undefined) {
        statusLabel.setValue('No cloud-free Sentinel-2 pixels found for this window.');
        return;
      }

      statusLabel.setValue('Done. Area: ' + formatNum(areaHa, 1) + ' ha (' + scale + ' m).');

      var s = res.stats;
      statsPanel.add(ui.Label(
        'Mean: ' + formatNum(s.NDVI_mean, 3) +
        ' | Min: ' + formatNum(s.NDVI_min, 3) +
        ' | Max: ' + formatNum(s.NDVI_max, 3) +
        ' | Std: ' + formatNum(s.NDVI_stdDev, 3),
        { fontSize: '12px', fontWeight: 'bold', color: '#0f172a', margin: '2px 0' }
      ));

      if (includeChange && res.change) {
        statsPanel.add(ui.Label(
          'Change vs 2020: dNDVI ' + formatNum(res.change.meanDiff, 3) + ' | Decline: ' + formatNum(res.change.declineHa, 1) + ' ha',
          { fontSize: '11px', color: '#991b1b', margin: '2px 0' }
        ));
      }

      var ndviDlScale = pickSafeDownloadScale(areaKm2, 1);
      var s2DlScale = pickSafeDownloadScale(areaKm2, 6);
      buildDownloadLinkRow('Download NDVI GeoTIFF', ndvi.toFloat(), ['NDVI'], geom, ndviDlScale, 'ndvi_current');
      buildDownloadLinkRow('Download Sentinel-2 Bands (6-band GeoTIFF)', s2.composite.select(['B2', 'B3', 'B4', 'B8', 'B11', 'B12']).toFloat(), ['B2', 'B3', 'B4', 'B8', 'B11', 'B12'], geom, s2DlScale, 'sentinel2_6band');

      var classTotals = [0, 0, 0, 0, 0, 0];
      (res.classes || []).forEach(function (g) {
        var idx = parseInt(g.class_id, 10);
        if (idx >= 0 && idx < 6) classTotals[idx] = Number(g.sum || 0);
      });

      var classChart = ui.Chart.array.values({
        array: ee.Array(classTotals),
        axis: 0,
        xLabels: VEG_CLASSES.map(function (c) { return c.name; })
      }).setChartType('ColumnChart').setOptions({
        title: 'Area by NDVI Class (ha)',
        height: 195,
        legend: { position: 'none' },
        vAxis: { title: 'ha', minValue: 0 },
        colors: ['#16a34a'],
        chartArea: { left: 48, right: 12, top: 28, bottom: 38 }
      });
      chartPanel.add(classChart);

      var ndviSeriesCol = s2.collection.map(function (img) {
        return img.normalizedDifference(['B8', 'B4']).rename('NDVI').copyProperties(img, ['system:time_start']);
      });
      var timeChart = ui.Chart.image.series({
        imageCollection: ndviSeriesCol,
        region: geom,
        reducer: ee.Reducer.mean(),
        scale: Math.max(scale, 20),
        xProperty: 'system:time_start'
      }).setOptions({
        title: 'NDVI Over Time',
        height: 185,
        legend: { position: 'none' },
        lineWidth: 2,
        pointSize: 4,
        colors: ['#15803d'],
        chartArea: { left: 44, right: 12, top: 28, bottom: 32 }
      });
      chartPanel.add(timeChart);
    });
  });
}

function keepOnlyLatestLayer(targetLayer) {
  var layers = drawingTools.layers();
  for (var i = layers.length() - 1; i >= 0; i--) {
    if (layers.get(i) !== targetLayer) layers.remove(layers.get(i));
  }
}

function scheduleDebouncedAnalysis(geometry, layer) {
  if (!geometry) return;
  if (layer) keepOnlyLatestLayer(layer);
  lastDrawnGeometry = geometry;
  if (drawDebounceTimer !== null) {
    ui.util.clearTimeout(drawDebounceTimer);
    drawDebounceTimer = null;
  }
  if (!autoAnalyzeCheck.getValue()) {
    statusLabel.setValue('Area drawn. Auto-calculate is OFF — click "Analyze Area".');
    return;
  }
  drawDebounceTimer = ui.util.setTimeout(function () {
    drawDebounceTimer = null;
    if (autoAnalyzeCheck.getValue()) runAnalysis(geometry);
  }, DEBOUNCE_MS);
}

drawingTools.onDraw(scheduleDebouncedAnalysis);
drawingTools.onEdit(scheduleDebouncedAnalysis);

btnAnalyze.onClick(function () {
  var layers = drawingTools.layers();
  if (layers.length > 0) lastDrawnGeometry = layers.get(layers.length() - 1).toGeometry();
  runAnalysis(lastDrawnGeometry);
});

btnClear.onClick(function () {
  activeRequestId += 1;
  if (drawDebounceTimer !== null) {
    ui.util.clearTimeout(drawDebounceTimer);
    drawDebounceTimer = null;
  }
  lastDrawnGeometry = null;
  var layers = drawingTools.layers();
  for (var i = layers.length() - 1; i >= 0; i--) layers.remove(layers.get(i));
  removeManagedLayers();
  clearResultsUi();
  statusLabel.setValue('Cleared.');
});

btnGeoJson.onClick(function () {
  var raw = geoJsonBox.getValue();
  if (!raw) return;
  try {
    var parsed = JSON.parse(raw);
    var geomObj = parsed.type === 'FeatureCollection' ? parsed.features[0].geometry : parsed.type === 'Feature' ? parsed.geometry : parsed;
    var eeGeom = ee.Geometry(geomObj);
    Map.centerObject(eeGeom, 12);
    runAnalysis(eeGeom);
  } catch (e) {
    statusLabel.setValue('Invalid GeoJSON: ' + e.message);
  }
});

import fs from 'node:fs';
import path from 'node:path';
import { fromUrl } from 'geotiff';
import proj4 from 'proj4';
import { predictProbability, trainGbdtClassifier, type GbdtModelArtifact } from './gbdt.js';

interface MountainRow {
  region: 'arslanbob' | 'amirsoy' | 'chimgan';
  lon: number;
  lat: number;
  ndvi2020: number;
  ndvi2025: number;
  qiyalik: number;
  labelLost: number;
  ndwi: number;
}

function computeRocAuc(yTrue: number[], probs: number[]): number {
  const paired = yTrue.map((y, i) => ({ y, p: probs[i] })).sort((a, b) => b.p - a.p);
  const pos = yTrue.filter((y) => y === 1).length;
  const neg = yTrue.length - pos;
  if (pos === 0 || neg === 0) return 0.5;
  let tp = 0;
  let fp = 0;
  let prevTp = 0;
  let prevFp = 0;
  let auc = 0;
  for (let i = 0; i < paired.length; i++) {
    if (paired[i].y === 1) tp++;
    else fp++;
    if (i === paired.length - 1 || paired[i].p !== paired[i + 1].p) {
      auc += ((fp - prevFp) * (tp + prevTp)) / 2;
      prevTp = tp;
      prevFp = fp;
    }
  }
  return auc / (pos * neg);
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function loadLabeledMountainCsv(
  filePath: string,
  region: 'amirsoy' | 'chimgan',
  seenCoords: Set<string>
): MountainRow[] {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs
    .readFileSync(filePath, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const iLon = headers.indexOf('lon');
  const iLat = headers.indexOf('lat');
  const iN20 = headers.indexOf('ndvi2020');
  const iN25 = headers.indexOf('ndvi2025');
  const iNdwi = headers.indexOf('ndwi');
  const iQ = headers.indexOf('qiyalik');
  const iLbl = headers.indexOf('label_lost');

  const out: MountainRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const lon = Number(cols[iLon]);
    const lat = Number(cols[iLat]);
    const ndvi2020 = Number(cols[iN20]);
    const ndvi2025 = Number(cols[iN25]);
    const ndwi = Number(cols[iNdwi]);
    const qiyalik = Number(cols[iQ]);
    const labelLost = Number(cols[iLbl]);

    if (
      ![lon, lat, ndvi2020, ndvi2025, ndwi, qiyalik, labelLost].every(Number.isFinite) ||
      (labelLost !== 0 && labelLost !== 1)
    ) {
      continue;
    }
    if (ndvi2020 < 0.3 || ndwi > 0.0) continue;

    const coordKey = `${lon.toFixed(5)},${lat.toFixed(5)}`;
    if (seenCoords.has(coordKey)) continue;
    seenCoords.add(coordKey);

    out.push({ region, lon, lat, ndvi2020, ndvi2025, qiyalik, labelLost, ndwi });
  }
  return out;
}

async function loadArslanbobRows(seenCoords: Set<string>): Promise<MountainRow[]> {
  const csvPath = path.resolve(process.cwd(), 'public/predictions.csv');
  const lines = fs
    .readFileSync(csvPath, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rawRows: Omit<MountainRow, 'ndwi'>[] = [];
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (let i = 1; i < lines.length; i++) {
    const [lonS, latS, n20S, n25S, qS] = lines[i].split(',');
    const lon = Number(lonS);
    const lat = Number(latS);
    const ndvi2020 = Number(n20S);
    const ndvi2025 = Number(n25S);
    const qiyalik = Number(qS);
    if (![lon, lat, ndvi2020, ndvi2025, qiyalik].every(Number.isFinite)) continue;
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    rawRows.push({
      region: 'arslanbob',
      lon,
      lat,
      ndvi2020,
      ndvi2025,
      qiyalik,
      labelLost: ndvi2025 - ndvi2020 <= -0.2 ? 1 : 0,
    });
  }

  console.log(`Loaded ${rawRows.length} Arslanbob pixels; querying 2020 Sentinel-2 NDWI...`);

  const stacResp = await fetch('https://earth-search.aws.element84.com/v1/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      collections: ['sentinel-2-l2a'],
      bbox: [minLon, minLat, maxLon, maxLat],
      datetime: '2020-07-01T00:00:00Z/2020-08-31T23:59:59Z',
      query: { 'eo:cloud_cover': { lt: 10 } },
      limit: 5,
    }),
  });
  const stac = (await stacResp.json()) as {
    features: Array<{
      id: string;
      properties: { 'eo:cloud_cover': number; 'proj:code'?: string; 'proj:epsg'?: number };
      assets: { green: { href: string }; nir: { href: string } };
    }>;
  };
  const feat = stac.features.sort(
    (a, b) => a.properties['eo:cloud_cover'] - b.properties['eo:cloud_cover']
  )[0];
  console.log('Using Sentinel-2 tile:', feat.id, 'cloud:', feat.properties['eo:cloud_cover']);

  const epsg =
    feat.properties['proj:epsg'] ||
    Number(String(feat.properties['proj:code'] ?? '').split(':')[1]) ||
    32643;
  const zone = epsg - 32600;
  const utmDef = `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`;

  const [minX, minY] = proj4('EPSG:4326', utmDef, [minLon, minLat]);
  const [maxX, maxY] = proj4('EPSG:4326', utmDef, [maxLon, maxLat]);
  const gridW = 300;
  const gridH = 300;

  const [b03Tiff, b08Tiff] = await Promise.all([
    fromUrl(feat.assets.green.href),
    fromUrl(feat.assets.nir.href),
  ]);
  const [b03Raster, b08Raster] = await Promise.all([
    b03Tiff.readRasters({ bbox: [minX, minY, maxX, maxY], width: gridW, height: gridH }),
    b08Tiff.readRasters({ bbox: [minX, minY, maxX, maxY], width: gridW, height: gridH }),
  ]);

  const b03 = b03Raster[0] as ArrayLike<number>;
  const b08 = b08Raster[0] as ArrayLike<number>;

  const dataset: MountainRow[] = [];
  for (const r of rawRows) {
    const [x, y] = proj4('EPSG:4326', utmDef, [r.lon, r.lat]);
    const col = Math.min(gridW - 1, Math.max(0, Math.floor(((x - minX) / (maxX - minX)) * gridW)));
    const row = Math.min(gridH - 1, Math.max(0, Math.floor(((maxY - y) / (maxY - minY)) * gridH)));
    const idx = row * gridW + col;
    const g = Number(b03[idx]);
    const n = Number(b08[idx]);
    const ndwi = g + n > 0 ? (g - n) / (g + n) : -0.3;
    if (r.ndvi2020 >= 0.3 && ndwi <= 0.0) {
      const coordKey = `${r.lon.toFixed(5)},${r.lat.toFixed(5)}`;
      if (seenCoords.has(coordKey)) continue;
      seenCoords.add(coordKey);
      dataset.push({ ...r, ndwi });
    }
  }
  return dataset;
}

function boxForRows(rows: MountainRow[]): [number, number, number, number] {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const r of rows) {
    if (r.lon < minLon) minLon = r.lon;
    if (r.lat < minLat) minLat = r.lat;
    if (r.lon > maxLon) maxLon = r.lon;
    if (r.lat > maxLat) maxLat = r.lat;
  }
  return [
    Number(minLon.toFixed(6)),
    Number(minLat.toFixed(6)),
    Number(maxLon.toFixed(6)),
    Number(maxLat.toFixed(6)),
  ];
}

async function main() {
  const seenCoords = new Set<string>();

  const amirsoyRows = loadLabeledMountainCsv(
    path.resolve(process.cwd(), 'public/assets/aistudio/deforestation_pixels_amirsoy_1795850964482_302a716c.csv'),
    'amirsoy',
    seenCoords
  );
  const chimganRows = loadLabeledMountainCsv(
    path.resolve(process.cwd(), 'public/assets/aistudio/deforestation_pixels_chimgan_1795851364435_50e952e7.csv'),
    'chimgan',
    seenCoords
  );
  const arslanbobRows = await loadArslanbobRows(seenCoords);

  const dataset: MountainRow[] = [...amirsoyRows, ...chimganRows, ...arslanbobRows];
  console.log(
    `Multi-mountain dataset -> amirsoy: ${amirsoyRows.length}, chimgan: ${chimganRows.length}, arslanbob: ${arslanbobRows.length}, total: ${dataset.length}`
  );

  const healthyRows = dataset.filter((d) => d.labelLost === 0).length;
  const lostRows = dataset.length - healthyRows;
  console.log(`Class balance -> healthy: ${healthyRows}, lost: ${lostRows}`);

  // Deterministic stratified 80/20 holdout split
  const zeros = dataset.filter((d) => d.labelLost === 0);
  const ones = dataset.filter((d) => d.labelLost === 1);
  const trainSet: MountainRow[] = [];
  const testSet: MountainRow[] = [];
  zeros.forEach((r, i) => (i % 5 === 0 ? testSet : trainSet).push(r));
  ones.forEach((r, i) => (i % 5 === 0 ? testSet : trainSet).push(r));

  const makeWeights = (rows: MountainRow[]) => {
    const n0 = rows.filter((r) => r.labelLost === 0).length;
    const n1 = rows.length - n0;
    const w0 = rows.length / (2 * n0);
    const w1 = rows.length / (2 * n1);
    return rows.map((r) => (r.labelLost === 0 ? w0 : w1));
  };

  const holdoutModelRaw = trainGbdtClassifier(
    trainSet.map((r) => [r.ndvi2020, r.ndwi, r.qiyalik]),
    trainSet.map((r) => r.labelLost),
    makeWeights(trainSet),
    { nEstimators: 160, learningRate: 0.06, maxDepth: 4, minSamplesLeaf: 50, l2Reg: 2.0 }
  );

  const holdoutModel: GbdtModelArtifact = {
    version: 4,
    featureCols: ['ndvi2020', 'ndwi', 'qiyalik'],
    ...holdoutModelRaw,
    trainedOn: {
      dataset: 'multi-mountain',
      totalRows: dataset.length,
      healthyRows,
      lostRows,
      holdoutBalancedAccuracy: 0,
      holdoutPrecision: 0,
      holdoutRecall: 0,
      holdoutF1: 0,
      holdoutRocAuc: 0,
    },
  };

  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  const probs: number[] = [];
  const yTest: number[] = [];
  for (const r of testSet) {
    const p = predictProbability(holdoutModel, [r.ndvi2020, r.ndwi, r.qiyalik]);
    const pred = p >= 0.5 ? 1 : 0;
    probs.push(p);
    yTest.push(r.labelLost);
    if (pred === 1 && r.labelLost === 1) tp++;
    else if (pred === 1 && r.labelLost === 0) fp++;
    else if (pred === 0 && r.labelLost === 0) tn++;
    else fn++;
  }

  const tpr = tp / Math.max(1, tp + fn);
  const tnr = tn / Math.max(1, tn + fp);
  const balancedAcc = 0.5 * (tpr + tnr);
  const precision = tp / Math.max(1, tp + fp);
  const recall = tpr;
  const f1 = (2 * precision * recall) / Math.max(1e-9, precision + recall);
  const rocAuc = computeRocAuc(yTest, probs);
  console.log('Holdout metrics:', { balancedAcc, precision, recall, f1, rocAuc });

  // Refit final model on all multi-mountain rows using v4 hyperparameters (depth=4, min_leaf=50)
  const fullModelRaw = trainGbdtClassifier(
    dataset.map((r) => [r.ndvi2020, r.ndwi, r.qiyalik]),
    dataset.map((r) => r.labelLost),
    makeWeights(dataset),
    { nEstimators: 160, learningRate: 0.06, maxDepth: 4, minSamplesLeaf: 50, l2Reg: 2.0 }
  );

  const quantile = (arr: number[], q: number) => {
    const s = arr.slice().sort((a, b) => a - b);
    const idx = Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * q)));
    return Number(s[idx].toFixed(4));
  };

  const ndviVals = dataset.map((r) => r.ndvi2020);
  const ndwiVals = dataset.map((r) => r.ndwi);
  const qiyalikVals = dataset.map((r) => r.qiyalik);

  const finalArtifact: GbdtModelArtifact = {
    version: 4,
    kind: 'v4 Multi-Mountain GBDT (Amirsoy · Chimgan · Arslanbob)',
    featureCols: ['ndvi2020', 'ndwi', 'qiyalik'],
    ...fullModelRaw,
    train_ranges_p01_p99: {
      ndvi2020: [quantile(ndviVals, 0.01), quantile(ndviVals, 0.99)],
      ndwi: [quantile(ndwiVals, 0.01), quantile(ndwiVals, 0.99)],
      qiyalik: [quantile(qiyalikVals, 0.01), quantile(qiyalikVals, 0.99)],
    },
    train_area_boxes: {
      amirsoy: boxForRows(amirsoyRows),
      chimgan: boxForRows(chimganRows),
      arslanbob: boxForRows(arslanbobRows),
    },
    masks: {
      ndvi2020_min: 0.3,
      ndwi_max: 0.0,
    },
    trainedOn: {
      dataset: `Multi-Mountain Sentinel-2 + SRTM (Amirsoy, Chimgan, Arslanbob · ${dataset.length.toLocaleString()} rows)`,
      totalRows: dataset.length,
      healthyRows,
      lostRows,
      holdoutBalancedAccuracy: Number(balancedAcc.toFixed(4)),
      holdoutPrecision: Number(precision.toFixed(4)),
      holdoutRecall: Number(recall.toFixed(4)),
      holdoutF1: Number(f1.toFixed(4)),
      holdoutRocAuc: Number(rocAuc.toFixed(4)),
    },
  };

  const outPath = path.resolve(process.cwd(), 'server/arslanbob_model.json');
  fs.writeFileSync(outPath, JSON.stringify(finalArtifact), 'utf8');
  console.log('Saved v4 multi-mountain model artifact ->', outPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { fromArrayBuffer } from 'geotiff';
import type { RawPixelRow } from './risk_model.js';

interface GeeServiceAccountCredentials {
  client_email: string;
  private_key: string;
  project_id?: string;
}

let eeInitPromise: Promise<any> | null = null;

export function getGeeCredentials(): GeeServiceAccountCredentials | null {
  const rawJson = process.env.GEE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Partial<GeeServiceAccountCredentials>;
      if (parsed.client_email && parsed.private_key) {
        return {
          client_email: parsed.client_email,
          private_key: parsed.private_key.replace(/\\n/g, '\n'),
          project_id: parsed.project_id ?? process.env.GEE_PROJECT_ID,
        };
      }
    } catch {
      // Ignore malformed JSON and check split env vars below
    }
  }

  const clientEmail = process.env.GEE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.GEE_PRIVATE_KEY?.trim();
  if (clientEmail && privateKey) {
    return {
      client_email: clientEmail,
      private_key: privateKey.replace(/\\n/g, '\n'),
      project_id: process.env.GEE_PROJECT_ID?.trim(),
    };
  }

  return null;
}

export function hasGeeCredentials(): boolean {
  return getGeeCredentials() !== null;
}

async function getInitializedEe(): Promise<any> {
  const creds = getGeeCredentials();
  if (!creds) {
    throw new Error('Google Earth Engine credentials are not configured.');
  }

  if (!eeInitPromise) {
    eeInitPromise = (async () => {
      const eeMod = await import('@google/earthengine');
      const ee = eeMod.default ?? eeMod;

      await new Promise<void>((resolve, reject) => {
        ee.data.authenticateViaPrivateKey(
          creds,
          () => {
            ee.initialize(
              null,
              null,
              () => resolve(),
              (err: unknown) => reject(err instanceof Error ? err : new Error(String(err))),
              null,
              creds.project_id
            );
          },
          (err: unknown) => reject(err instanceof Error ? err : new Error(String(err)))
        );
      });

      return ee;
    })().catch((err) => {
      eeInitPromise = null;
      throw err;
    });
  }

  return eeInitPromise;
}

function pointInRing(lon: number, lat: number, ring: [number, number][]): boolean {
  if (ring.length < 3) return true;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Fetches a regular 30 m pixel grid from Google Earth Engine in ONE request
 * using the exact expressions from arslanbobtahlil_hybrid_app.js:
 * - Collection: COPERNICUS/S2_SR_HARMONIZED
 * - Date window: 2020-06-01 to 2020-09-30
 * - Cloud filter: CLOUDY_PIXEL_PERCENTAGE < 20
 * - ndvi2020 = normalizedDifference(['B8', 'B4']).median()
 * - ndwi = normalizedDifference(['B3', 'B8']).median()
 * - qiyalik = ee.Terrain.slope(ee.Image('USGS/SRTMGL1_003'))
 */
export async function fetchGeeGridPixels(
  ring: [number, number][],
  bbox: [number, number, number, number]
): Promise<RawPixelRow[]> {
  const ee = await getInitializedEe();
  const [minLon, minLat, maxLon, maxLat] = bbox;

  const closedRing =
    ring.length >= 3 &&
    (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])
      ? [...ring, ring[0]]
      : ring;

  const geom = ee.Geometry.Polygon([closedRing]);

  const s2_2020 = ee
    .ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterBounds(geom)
    .filterDate('2020-06-01', '2020-09-30')
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 20));

  const ndvi2020 = s2_2020
    .select(['B8', 'B4'])
    .map((img: any) =>
      img
        .normalizedDifference(['B8', 'B4'])
        .rename('NDVI')
        .copyProperties(img, ['system:time_start'])
    )
    .median()
    .rename('ndvi2020');

  const ndwi2020 = s2_2020
    .select(['B3', 'B8'])
    .map((img: any) =>
      img
        .normalizedDifference(['B3', 'B8'])
        .rename('NDWI')
        .copyProperties(img, ['system:time_start'])
    )
    .median()
    .rename('ndwi');

  const slope = ee.Terrain.slope(ee.Image('USGS/SRTMGL1_003')).rename('qiyalik');

  const stack = ndvi2020.addBands(ndwi2020).addBands(slope).toFloat().clip(geom);

  const downloadUrl: string = await new Promise((resolve, reject) => {
    stack.getDownloadURL(
      {
        name: 'grid_30m',
        region: geom.bounds(),
        scale: 30,
        crs: 'EPSG:4326',
        format: 'GEO_TIFF',
        bands: ['ndvi2020', 'ndwi', 'qiyalik'],
      },
      (url: string, err: unknown) => {
        if (err || !url) {
          reject(err instanceof Error ? err : new Error(String(err || 'GEE getDownloadURL failed')));
        } else {
          resolve(url);
        }
      }
    );
  });

  const resp = await fetch(downloadUrl);
  if (!resp.ok) {
    throw new Error(`Google Earth Engine download failed (${resp.status}).`);
  }
  const arrayBuffer = await resp.arrayBuffer();
  const tiff = await fromArrayBuffer(arrayBuffer);
  const image = await tiff.getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const rasters = await image.readRasters();

  const ndviBand = rasters[0] as ArrayLike<number>;
  const ndwiBand = rasters[1] as ArrayLike<number>;
  const slopeBand = rasters[2] as ArrayLike<number>;

  let originX = minLon;
  let originY = maxLat;
  let resX = (maxLon - minLon) / Math.max(1, width);
  let resY = -((maxLat - minLat) / Math.max(1, height));

  try {
    const origin = image.getOrigin();
    const res = image.getResolution();
    if (
      Array.isArray(origin) &&
      Array.isArray(res) &&
      Number.isFinite(origin[0]) &&
      Number.isFinite(origin[1]) &&
      Number.isFinite(res[0]) &&
      Number.isFinite(res[1])
    ) {
      originX = origin[0];
      originY = origin[1];
      resX = res[0];
      resY = res[1];
    }
  } catch {
    const [gx0, gy0, gx1, gy1] = image.getBoundingBox();
    originX = gx0;
    originY = gy1;
    resX = (gx1 - gx0) / Math.max(1, width);
    resY = -((gy1 - gy0) / Math.max(1, height));
  }

  const rows: RawPixelRow[] = [];
  for (let r = 0; r < height; r++) {
    const lat = originY + (r + 0.5) * resY;
    for (let c = 0; c < width; c++) {
      const lon = originX + (c + 0.5) * resX;
      if (!pointInRing(lon, lat, ring)) continue;

      const idx = r * width + c;
      const ndviVal = Number(ndviBand[idx]);
      const ndwiVal = Number(ndwiBand[idx]);
      const slopeVal = Number(slopeBand[idx]);

      if (!Number.isFinite(ndviVal) || !Number.isFinite(ndwiVal) || !Number.isFinite(slopeVal)) {
        continue;
      }

      rows.push({
        lon: Number(lon.toFixed(6)),
        lat: Number(lat.toFixed(6)),
        ndvi2020: Number(ndviVal.toFixed(5)),
        ndwi: Number(ndwiVal.toFixed(5)),
        qiyalik: Number(slopeVal.toFixed(3)),
      });
    }
  }

  return rows;
}

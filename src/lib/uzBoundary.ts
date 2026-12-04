import uzbekistanBoundary from '../data/uzbekistanBoundary.json';

type LonLatRing = [number, number][];

interface BoundaryPolygon {
  outer: LonLatRing;
  holes: LonLatRing[];
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
}

function computeRingBbox(ring: LonLatRing): [number, number, number, number] {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const lon = ring[i][0];
    const lat = ring[i][1];
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLon, minLat, maxLon, maxLat];
}

function pointInRing(lon: number, lat: number, ring: LonLatRing): boolean {
  if (ring.length < 3) return false;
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

const UZ_POLYGONS: BoundaryPolygon[] = (() => {
  const polygons: BoundaryPolygon[] = [];
  const fc = uzbekistanBoundary as GeoJSON.FeatureCollection;
  if (!fc?.features) return polygons;

  for (const feat of fc.features) {
    const geom = feat.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') {
      const coords = geom.coordinates as LonLatRing[];
      if (coords.length > 0 && coords[0].length >= 3) {
        polygons.push({
          outer: coords[0],
          holes: coords.slice(1),
          bbox: computeRingBbox(coords[0]),
        });
      }
    } else if (geom.type === 'MultiPolygon') {
      const multi = geom.coordinates as LonLatRing[][];
      for (const polyCoords of multi) {
        if (polyCoords.length > 0 && polyCoords[0].length >= 3) {
          polygons.push({
            outer: polyCoords[0],
            holes: polyCoords.slice(1),
            bbox: computeRingBbox(polyCoords[0]),
          });
        }
      }
    }
  }
  return polygons;
})();

export function isPointInUzbekistan(lon: number, lat: number): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  for (let p = 0; p < UZ_POLYGONS.length; p++) {
    const poly = UZ_POLYGONS[p];
    const [minLon, minLat, maxLon, maxLat] = poly.bbox;
    if (lon < minLon || lon > maxLon || lat < minLat || lat > maxLat) {
      continue;
    }
    if (!pointInRing(lon, lat, poly.outer)) continue;

    let inHole = false;
    for (let h = 0; h < poly.holes.length; h++) {
      if (pointInRing(lon, lat, poly.holes[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function clipCanvasToUzbekistan(
  ctx: CanvasRenderingContext2D,
  minLon: number,
  maxLon: number,
  minLat: number,
  maxLat: number,
  width: number,
  height: number
): void {
  const lonSpan = maxLon - minLon;
  const latSpan = maxLat - minLat;
  if (lonSpan <= 0 || latSpan <= 0 || UZ_POLYGONS.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.beginPath();

  let hasIntersectingPolygon = false;
  for (let p = 0; p < UZ_POLYGONS.length; p++) {
    const poly = UZ_POLYGONS[p];
    const [pMinLon, pMinLat, pMaxLon, pMaxLat] = poly.bbox;
    if (pMaxLon < minLon || pMinLon > maxLon || pMaxLat < minLat || pMinLat > maxLat) {
      continue;
    }
    hasIntersectingPolygon = true;

    const traceRing = (ring: LonLatRing) => {
      for (let i = 0; i < ring.length; i++) {
        const x = ((ring[i][0] - minLon) / lonSpan) * width;
        const y = ((maxLat - ring[i][1]) / latSpan) * height;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    traceRing(poly.outer);
    for (let h = 0; h < poly.holes.length; h++) {
      traceRing(poly.holes[h]);
    }
  }

  if (hasIntersectingPolygon) {
    ctx.fillStyle = '#000000';
    ctx.fill('evenodd');
  } else {
    ctx.clearRect(0, 0, width, height);
  }
  ctx.restore();
}

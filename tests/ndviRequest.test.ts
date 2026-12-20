import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseNdviGeoTiffRequest,
  parseNdviRequest,
} from '../server/ndviRequest';

const bbox = [66, 39, 67, 40] as const;

test('shared NDVI parser normalizes optional numeric strings and keeps defaults', () => {
  const parsed = parseNdviRequest({
    bbox,
    maxCloud: '18',
    baselineYear: '2020',
    polygon: [
      [66.1, 39.1],
      [66.2, 39.1],
      [66.2, 39.2],
    ],
  });

  assert.deepEqual(parsed, {
    bbox: [...bbox],
    polygon: [
      [66.1, 39.1],
      [66.2, 39.1],
      [66.2, 39.2],
    ],
    startDate: undefined,
    endDate: undefined,
    maxCloud: 18,
    baselineYear: 2020,
  });
  assert.equal(parseNdviRequest({ bbox }).maxCloud, 20);
});

test('shared parsers reject malformed geometry and wrong date types', () => {
  assert.throws(() => parseNdviRequest({ bbox: [66, 39, 67] }), /bbox/);
  assert.throws(
    () => parseNdviRequest({ bbox, polygon: [[66, 39], ['67', 40], [66, 40]] }),
    /polygon/
  );
  assert.throws(() => parseNdviRequest({ bbox, startDate: 2025 }), /startDate/);
  assert.throws(() => parseNdviRequest({ bbox, maxCloud: 'many' }), /maxCloud/);
});

test('GeoTIFF format uses the shared request contract and validates its format', () => {
  assert.equal(parseNdviGeoTiffRequest({ bbox }).format, 'ndvi');
  assert.equal(parseNdviGeoTiffRequest({ bbox, format: 's2' }).format, 's2');
  assert.throws(
    () => parseNdviGeoTiffRequest({ bbox, format: 'image' }),
    /format parameter/
  );
});

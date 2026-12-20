import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeGeodesicAreaHa,
  createBoxVertices,
  evaluateAreaGuardrail,
  pointInPolygon,
} from '../src/lib/predictions';

test('geodesic area is positive and orientation-independent', () => {
  const square = createBoxVertices(0, 0, 1, 1);
  const forward = computeGeodesicAreaHa(square);
  const reversed = computeGeodesicAreaHa([...square].reverse());

  assert.ok(forward > 1_200_000 && forward < 1_250_000);
  assert.ok(Math.abs(forward - reversed) < 0.01);
  assert.equal(computeGeodesicAreaHa(square.slice(0, 2)), 0);
});

test('point-in-polygon distinguishes an interior point from an exterior point', () => {
  const square = createBoxVertices(0, 0, 1, 1);

  assert.equal(pointInPolygon(0.5, 0.5, square), true);
  assert.equal(pointInPolygon(1.5, 0.5, square), false);
  assert.equal(pointInPolygon(0.5, 0.5, square.slice(0, 2)), false);
});

test('area guardrail blocks regions above the documented maximum', () => {
  assert.equal(evaluateAreaGuardrail(40_001).state, 'blocked');
  assert.equal(evaluateAreaGuardrail(20_000).state, 'nominal');
  assert.equal(evaluateAreaGuardrail(20_001).state, 'warning');
});

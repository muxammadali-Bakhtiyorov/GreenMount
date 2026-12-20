import assert from 'node:assert/strict';
import test from 'node:test';
import {
  determineVegetationMode,
  P,
  riskScore,
} from '../src/lib/mlModel2030';

test('vegetation mode boundaries classify bare, arid, and forest cover', () => {
  assert.equal(determineVegetationMode(0.05), 'bare');
  assert.equal(determineVegetationMode(0.2, 0.04), 'arid_saxaul');
  assert.equal(determineVegetationMode(0.2, 0.02), 'bare');
  assert.equal(determineVegetationMode(0.45), 'forest');
});

test('model produces a finite calibrated score for an all-median feature row', () => {
  const score = riskScore(P, {});

  assert.ok(Number.isFinite(score));
  assert.ok(score >= 0 && score <= 1);
  assert.equal(score, riskScore(P, {}));
});

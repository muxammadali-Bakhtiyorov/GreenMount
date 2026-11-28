export interface TreeNode {
  feature?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
  value?: number;
}

export interface GbdtModelArtifact {
  version: number;
  kind?: string;
  featureCols: ['ndvi2020', 'ndwi', 'qiyalik'];
  baseLogit: number;
  learningRate: number;
  trees: TreeNode[];
  train_ranges_p01_p99?: Record<'ndvi2020' | 'ndwi' | 'qiyalik', [number, number]>;
  train_area_boxes?: Record<string, [number, number, number, number]>;
  masks?: {
    ndvi2020_min: number;
    ndwi_max: number;
  };
  trainedOn: {
    dataset: string;
    totalRows: number;
    healthyRows: number;
    lostRows: number;
    holdoutBalancedAccuracy: number;
    holdoutPrecision: number;
    holdoutRecall: number;
    holdoutF1: number;
    holdoutRocAuc: number;
  };
}

function sigmoid(x: number): number {
  if (x >= 35) return 1;
  if (x <= -35) return 0;
  return 1 / (1 + Math.exp(-x));
}

export function predictTree(node: TreeNode, row: number[]): number {
  let cur: TreeNode = node;
  while (cur.value === undefined) {
    const f = cur.feature!;
    const t = cur.threshold!;
    cur = row[f] <= t ? cur.left! : cur.right!;
  }
  return cur.value;
}

export function predictProbability(model: GbdtModelArtifact, row: [number, number, number]): number {
  let logit = model.baseLogit;
  for (let i = 0; i < model.trees.length; i++) {
    logit += model.learningRate * predictTree(model.trees[i], row);
  }
  return sigmoid(logit);
}

interface TrainOptions {
  nEstimators?: number;
  learningRate?: number;
  maxDepth?: number;
  minSamplesLeaf?: number;
  l2Reg?: number;
}

function fitRegressionTree(
  X: number[][],
  indices: number[],
  grad: Float64Array,
  hess: Float64Array,
  depth: number,
  maxDepth: number,
  minSamplesLeaf: number,
  l2Reg: number
): TreeNode {
  let sumG = 0;
  let sumH = 0;
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    sumG += grad[idx];
    sumH += hess[idx];
  }
  const leafValue = sumG / (sumH + l2Reg);

  if (depth >= maxDepth || indices.length < minSamplesLeaf * 2) {
    return { value: leafValue };
  }

  const nFeatures = X[0].length;
  const parentGain = (sumG * sumG) / (sumH + l2Reg);
  let bestGain = 1e-7;
  let bestFeature = -1;
  let bestThreshold = 0;

  for (let f = 0; f < nFeatures; f++) {
    const sorted = indices.slice().sort((a, b) => X[a][f] - X[b][f]);
    let leftG = 0;
    let leftH = 0;
    const n = sorted.length;

    // Bin splits into up to 64 candidate quantiles for speed & regularization
    const step = Math.max(1, Math.floor(n / 64));
    for (let i = 0; i < n - 1; i++) {
      const idx = sorted[i];
      leftG += grad[idx];
      leftH += hess[idx];

      const nextIdx = sorted[i + 1];
      if (X[idx][f] === X[nextIdx][f]) continue;
      if (i + 1 < minSamplesLeaf || n - (i + 1) < minSamplesLeaf) continue;
      if (step > 1 && i % step !== 0 && i + 1 !== minSamplesLeaf) continue;

      const rightG = sumG - leftG;
      const rightH = sumH - leftH;
      const gain =
        (leftG * leftG) / (leftH + l2Reg) +
        (rightG * rightG) / (rightH + l2Reg) -
        parentGain;

      if (gain > bestGain) {
        bestGain = gain;
        bestFeature = f;
        bestThreshold = (X[idx][f] + X[nextIdx][f]) * 0.5;
      }
    }
  }

  if (bestFeature === -1) {
    return { value: leafValue };
  }

  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    if (X[idx][bestFeature] <= bestThreshold) leftIdx.push(idx);
    else rightIdx.push(idx);
  }

  if (leftIdx.length < minSamplesLeaf || rightIdx.length < minSamplesLeaf) {
    return { value: leafValue };
  }

  return {
    feature: bestFeature,
    threshold: bestThreshold,
    left: fitRegressionTree(X, leftIdx, grad, hess, depth + 1, maxDepth, minSamplesLeaf, l2Reg),
    right: fitRegressionTree(X, rightIdx, grad, hess, depth + 1, maxDepth, minSamplesLeaf, l2Reg),
  };
}

export function trainGbdtClassifier(
  X: [number, number, number][],
  y: number[],
  sampleWeights: number[],
  opts: TrainOptions = {}
): { baseLogit: number; learningRate: number; trees: TreeNode[] } {
  const nEstimators = opts.nEstimators ?? 80;
  const learningRate = opts.learningRate ?? 0.08;
  const maxDepth = opts.maxDepth ?? 5;
  const minSamplesLeaf = opts.minSamplesLeaf ?? 20;
  const l2Reg = opts.l2Reg ?? 1.0;

  let wPos = 0;
  let wTotal = 0;
  for (let i = 0; i < y.length; i++) {
    wPos += sampleWeights[i] * y[i];
    wTotal += sampleWeights[i];
  }
  const p0 = Math.min(0.99, Math.max(0.01, wPos / Math.max(1e-9, wTotal)));
  const baseLogit = Math.log(p0 / (1 - p0));

  const logits = new Float64Array(y.length);
  logits.fill(baseLogit);
  const grad = new Float64Array(y.length);
  const hess = new Float64Array(y.length);
  const allIndices = Array.from({ length: y.length }, (_, i) => i);

  const trees: TreeNode[] = [];
  for (let m = 0; m < nEstimators; m++) {
    for (let i = 0; i < y.length; i++) {
      const p = sigmoid(logits[i]);
      const w = sampleWeights[i];
      // Newton step for weighted binary log-loss: negative gradient = w * (y - p), hess = w * p * (1 - p)
      grad[i] = w * (y[i] - p);
      hess[i] = Math.max(1e-6, w * p * (1 - p));
    }
    const tree = fitRegressionTree(X, allIndices, grad, hess, 0, maxDepth, minSamplesLeaf, l2Reg);
    trees.push(tree);
    for (let i = 0; i < y.length; i++) {
      logits[i] += learningRate * predictTree(tree, X[i]);
    }
  }

  return { baseLogit, learningRate, trees };
}

import { useCallback, useEffect, useState } from 'react';
import {
  loadHighRiskPixels,
  loadRegionSummary,
  loadRiskGrid1Km,
} from '../lib/risk2030Data';
import type {
  HighRiskPixel,
  RegionSummaryRow,
  RiskGridCell1Km,
} from '../types/risk2030';

export function useRiskAtlasData() {
  const [regionSummaries, setRegionSummaries] = useState<RegionSummaryRow[]>([]);
  const [gridCells1Km, setGridCells1Km] = useState<RiskGridCell1Km[]>([]);
  const [highRiskPixels, setHighRiskPixels] = useState<HighRiskPixel[]>([]);
  const [isLoadingGrid, setIsLoadingGrid] = useState(true);
  const [isLoadingHotspots, setIsLoadingHotspots] = useState(false);
  const [datasetError, setDatasetError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsLoadingGrid(true);
    Promise.all([loadRegionSummary(), loadRiskGrid1Km()])
      .then(([summaries, grid]) => {
        if (cancelled) return;
        setRegionSummaries(summaries);
        setGridCells1Km(grid);
        setDatasetError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setDatasetError(
          err instanceof Error ? err.message : 'Unable to load 2025→2030 risk datasets.'
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingGrid(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const ensureHighRiskPixelsLoaded = useCallback(async () => {
    if (highRiskPixels.length > 0 || isLoadingHotspots) return;
    setIsLoadingHotspots(true);
    try {
      const pixels = await loadHighRiskPixels();
      setHighRiskPixels(pixels);
    } catch (err: unknown) {
      setDatasetError(
        err instanceof Error ? err.message : 'Unable to load high_risk_pixels.csv.'
      );
    } finally {
      setIsLoadingHotspots(false);
    }
  }, [highRiskPixels.length, isLoadingHotspots]);

  return {
    regionSummaries,
    gridCells1Km,
    highRiskPixels,
    isLoadingGrid,
    isLoadingHotspots,
    datasetError,
    setDatasetError,
    ensureHighRiskPixelsLoaded,
  };
}

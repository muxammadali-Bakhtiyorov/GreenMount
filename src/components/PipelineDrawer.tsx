import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { MODEL_INFO } from '../lib/risk_model.js';

interface PipelineDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PipelineDrawer: React.FC<PipelineDrawerProps> = ({ isOpen, onClose }) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-guide-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/40 transition-opacity duration-150"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative z-10 w-full max-w-[480px] h-full bg-white border-l border-slate-200 shadow-xl flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="model-guide-title"
              className="text-sm font-bold text-slate-900 tracking-tight"
            >
              Model &amp; Guide
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              30 m Sentinel-2 Deforestation Risk &amp; Live NDVI Analysis
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Model and Guide"
            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5 text-xs text-slate-700">
          <section className="space-y-2 pb-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">01. How to Analyze an Area</h3>
            <p className="leading-relaxed text-slate-600">
              Select <strong>Draw Box</strong> or <strong>Draw Polygon</strong> on the map toolbar
              and outline any forest region up to <span className="font-mono">200 km²</span>.
              Analysis runs automatically as soon as you complete the shape, displaying both grid-cell
              risk scores and live Sentinel-2 NDVI vegetation charts.
            </p>
          </section>

          <section className="space-y-2 pb-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">02. Deforestation Risk Model</h3>
            <p className="leading-relaxed text-slate-600">
              Samples a 30 m grid across Sentinel-2 summer imagery (<span className="font-mono">2020-06-01</span> to{' '}
              <span className="font-mono">2020-09-30</span>, cloud &lt; 20%) and Copernicus 30 m DEM terrain slope:
            </p>
            <ul className="list-disc pl-4 space-y-1 text-slate-600 font-mono text-[11px]">
              <li>ndvi2020 = median((B8 - B4) / (B8 + B4))</li>
              <li>ndwi = median((B3 - B8) / (B3 + B8))</li>
              <li>qiyalik = terrain slope in degrees</li>
            </ul>
            <p className="leading-relaxed text-slate-600 pt-1">
              Water and bare ground (<span className="font-mono">ndvi2020 &lt; 0.30</span> or{' '}
              <span className="font-mono">ndwi &gt; 0.0</span>) are masked before scoring with{' '}
              <span className="font-mono">{MODEL_INFO.kind}</span> (trained on{' '}
              <span className="font-mono">{MODEL_INFO.trained_on.join(', ')}</span>). Grid cells are
              ranked into High (≥ 66.67), Medium (33.33–66.67), and Low (&lt; 33.33) relative risk tiers.
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900">03. Current NDVI &amp; Exports</h3>
            <p className="leading-relaxed text-slate-600">
              <strong>Current NDVI</strong> computes a cloud-masked Sentinel-2 L2A median composite for
              your chosen date window, breaks vegetation cover into 6 classes in hectares, plots
              per-scene NDVI trends over time, and optionally compares against a historical baseline
              year. Use <strong>Export</strong> to download scored pixels (CSV) or aggregated risk cells (GeoJSON),
              or export GeoTIFF rasters directly from the NDVI results panel.
            </p>
          </section>
        </div>
      </aside>
    </div>
  );
};

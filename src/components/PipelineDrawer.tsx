import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Upload, X } from 'lucide-react';
import { MODEL_INFO } from '../lib/risk_model.js';

interface PipelineDrawerProps {
  isOpen: boolean;
  initialTab?: 'pipeline' | 'gee';
  onClose: () => void;
  onUploadCsvClick: () => void;
}

export const PipelineDrawer: React.FC<PipelineDrawerProps> = ({
  isOpen,
  initialTab = 'pipeline',
  onClose,
  onUploadCsvClick,
}) => {
  const [activeTab, setActiveTab] = useState<'pipeline' | 'gee'>(initialTab);
  const [geeScript, setGeeScript] = useState<string>('');
  const [geeLoading, setGeeLoading] = useState<boolean>(false);
  const [geeError, setGeeError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'gee' || geeScript || geeLoading) return;
    setGeeLoading(true);
    setGeeError(null);
    fetch('/pipeline/ndvi_auto_analyzer.js')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        setGeeScript(text);
      })
      .catch((err: unknown) => {
        setGeeError(err instanceof Error ? err.message : 'Unable to load GEE script.');
      })
      .finally(() => {
        setGeeLoading(false);
      });
  }, [isOpen, activeTab, geeScript, geeLoading]);

  const handleCopyGee = async () => {
    if (!geeScript) return;
    try {
      await navigator.clipboard.writeText(geeScript);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownloadGee = () => {
    if (!geeScript) return;
    const blob = new Blob([geeScript], { type: 'application/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ndvi_auto_analyzer.js';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pipeline-drawer-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/40 transition-opacity duration-150"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative z-10 w-full max-w-[560px] h-full bg-white border-l border-slate-200 shadow-xl flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="pipeline-drawer-title"
              className="text-sm font-bold text-slate-900 tracking-tight"
            >
              Model, Pipeline &amp; GEE App Script
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              <span className="font-mono">risk_model.js</span> · {MODEL_INFO.kind}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pipeline drawer"
            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Tab Control */}
        <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('pipeline')}
            className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors ${
              activeTab === 'pipeline'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
            }`}
          >
            Workbench Pipeline
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('gee')}
            className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors ${
              activeTab === 'gee'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
            }`}
          >
            GEE NDVI Auto-Analyzer (.js)
          </button>
        </div>

        {activeTab === 'pipeline' ? (
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5 text-xs text-slate-700">
            <section className="space-y-2 pb-4 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">01. Inputs &amp; 30 m Pixel Grid</h3>
              <p className="leading-relaxed text-slate-600">
                When you draw a box or polygon (up to <span className="font-mono">200 km²</span> and{' '}
                <span className="font-mono">250,000 pixels</span>), the backend samples a regular
                30 m grid matching <span className="font-mono">arslanbobtahlil_hybrid_app.js</span>:
              </p>
              <ul className="list-disc pl-4 space-y-1 text-slate-600 font-mono text-[11px]">
                <li>Collection: COPERNICUS/S2_SR_HARMONIZED (2020-06-01 to 2020-09-30, cloud &lt; 20%)</li>
                <li>ndvi2020 = median((B8 - B4) / (B8 + B4))</li>
                <li>ndwi = median((B3 - B8) / (B3 + B8))</li>
                <li>qiyalik = slope in degrees (30 m DEM)</li>
              </ul>
            </section>

            <section className="space-y-2 pb-4 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">02. Relative Risk Scoring</h3>
              <p className="leading-relaxed text-slate-600">
                Pixels pass directly into <span className="font-mono">scorePixels(rows)</span> from{' '}
                <span className="font-mono">risk_model.js</span> (trained on{' '}
                <span className="font-mono">{MODEL_INFO.trained_on.join(', ')}</span>). Water and
                bare ground (<span className="font-mono">ndvi2020 &lt; 0.30</span> or{' '}
                <span className="font-mono">ndwi &gt; 0.0</span>) are masked before scoring, and fixed
                risk tiers (High ≥ 66.67, Medium 33.33–66.67, Low &lt; 33.33) are aggregated into grid-cell polygons.
              </p>
            </section>

            <section className="space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">03. Load Local Pixels or Cells</h3>
              <p className="leading-relaxed text-slate-600">
                Upload a raw <span className="font-mono">pixels.csv</span> with columns{' '}
                <span className="font-mono">lon, lat, ndvi2020, ndwi, qiyalik</span> (scored locally
                via <span className="font-mono">scorePixels</span>) or load an exported{' '}
                <span className="font-mono">cells.geojson</span>.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onUploadCsvClick}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload CSV / GeoJSON
                </button>
              </div>
            </section>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4 text-xs text-slate-700">
            <section className="space-y-2 pb-3 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                Google Earth Engine Auto-NDVI Script (<span className="font-mono">ndvi_auto_analyzer.js</span>)
              </h3>
              <p className="leading-relaxed text-slate-600">
                Paste this script into <span className="font-mono">code.earthengine.google.com</span> and click Run (or publish as an Earth Engine App):
              </p>
              <ul className="list-disc pl-4 space-y-1 text-slate-600">
                <li>
                  <strong>Debounced Auto-Draw + ON/OFF Toggle:</strong> Uses <span className="font-mono">drawingTools.onDraw</span> and <span className="font-mono">onEdit</span> with a 450 ms debounce timer, plus a checkbox to turn auto-calculation OFF and use manual mode anytime.
                </li>
                <li>
                  <strong>Fast Single-Pass Reductions:</strong> Combines Mean, Min, Max, StdDev and all 6 NDVI vegetation class areas (ha) into async <span className="font-mono">.evaluate()</span> calls with adaptive scale and band pruning (<span className="font-mono">B2, B3, B4, B8, SCL</span>).
                </li>
                <li>
                  <strong>Change Over Time &amp; Decline Highlight:</strong> Computes <span className="font-mono">dNDVI</span> vs baseline year, renders annual summer NDVI trend charts, and highlights vegetation decline areas.
                </li>
                <li>
                  <strong>Scale-Guarded GeoTIFF Downloads:</strong> Keeps <span className="font-mono">getDownloadURL</span> working for NDVI, Sentinel-2 bands, and dNDVI without exceeding payload limits.
                </li>
              </ul>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCopyGee}
                  disabled={!geeScript}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-40"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied Script' : 'Copy GEE Script'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadGee}
                  disabled={!geeScript}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download .js
                </button>
              </div>
            </section>

            {geeLoading && (
              <div className="py-6 text-slate-500">Loading ndvi_auto_analyzer.js...</div>
            )}
            {geeError && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-red-900">
                {geeError}
              </div>
            )}
            {geeScript && (
              <pre className="p-3 rounded bg-slate-950 text-slate-100 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-[460px] overflow-y-auto">
                <code>{geeScript}</code>
              </pre>
            )}
          </div>
        )}
      </aside>
    </div>
  );
};

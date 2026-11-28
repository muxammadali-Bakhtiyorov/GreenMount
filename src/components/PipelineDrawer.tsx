import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, RefreshCw, Upload, X } from 'lucide-react';

interface PipelineDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onUploadCsvClick: () => void;
}

interface PipelineAssets {
  geeScript: string;
  trainScript: string;
  predictScript: string;
  requirementsTxt: string;
}

const PIP_INSTALL_CMD = 'pip install -r requirements.txt';
const TRAIN_CMD = 'python train.py --raw data/raw --out model.joblib';
const PREDICT_CMD =
  'python predict.py --model model.joblib --input pixels.csv --out-dir outputs';

async function copyTextWithFallback(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback below
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

export const PipelineDrawer: React.FC<PipelineDrawerProps> = ({
  isOpen,
  onClose,
  onUploadCsvClick,
}) => {
  const [assets, setAssets] = useState<PipelineAssets | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fetchAssets = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [geeRes, trainRes, predictRes, reqRes] = await Promise.all([
        fetch('/pipeline/gee_export_balanced_training.js', { signal }),
        fetch('/pipeline/train.py', { signal }),
        fetch('/pipeline/predict.py', { signal }),
        fetch('/pipeline/requirements.txt', { signal }),
      ]);

      if (!geeRes.ok || !trainRes.ok || !predictRes.ok || !reqRes.ok) {
        throw new Error('Could not load one or more pipeline script assets.');
      }

      const [geeScript, trainScript, predictScript, requirementsTxt] = await Promise.all([
        geeRes.text(),
        trainRes.text(),
        predictRes.text(),
        reqRes.text(),
      ]);

      if (signal?.aborted) return;
      setAssets({ geeScript, trainScript, predictScript, requirementsTxt });
    } catch (err: unknown) {
      if (signal?.aborted) return;
      setLoadError(err instanceof Error ? err.message : 'Failed to load pipeline scripts.');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isOpen || assets) return;
    const controller = new AbortController();
    void fetchAssets(controller.signal);
    return () => controller.abort();
  }, [isOpen, assets, fetchAssets]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleCopy = useCallback(async (key: string, text: string) => {
    await copyTextWithFallback(text);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
    }, 1800);
  }, []);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pipeline-drawer-title"
    >
      {/* Dim backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/40 transition-opacity duration-150"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over drawer */}
      <aside className="relative z-10 w-full max-w-[540px] h-full bg-white border-l border-slate-200 shadow-xl flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="pipeline-drawer-title"
              className="text-sm font-bold text-slate-900 tracking-tight"
            >
              v4 ML Pipeline &amp; Local Walkthrough
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Earth Engine exporter + v4 <span className="font-mono">train.py</span> &amp;{' '}
              <span className="font-mono">predict.py</span> choropleth engine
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

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6 text-xs text-slate-700">
          {loadError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md flex items-center justify-between gap-3 text-red-900">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void fetchAssets()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 text-white font-semibold hover:bg-red-700 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Retry
              </button>
            </div>
          )}

          {/* Step 1: Google Earth Engine */}
          <section className="space-y-2.5 pb-5 border-b border-slate-200">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">
                01. Export Balanced Pixels in Earth Engine
              </h3>
              <a
                href="https://code.earthengine.google.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-800 whitespace-nowrap shrink-0"
              >
                Open Code Editor
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <p className="leading-relaxed text-slate-600">
              Samples both healthy (<span className="font-mono text-slate-800">label_lost = 0</span>)
              and lost (<span className="font-mono text-slate-800">label_lost = 1</span>) pixels across
              Arslanbob and Charvak/Amirsoy, masks water via NDWI + JRC + WorldCover before export,
              and exports annual 2019–2025 NDVI. Place raw CSVs in{' '}
              <span className="font-mono text-slate-800">data/raw/</span>.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <a
                href="/pipeline/gee_export_balanced_training.js"
                download="gee_export_balanced_training.js"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download .js
              </a>
              <button
                type="button"
                disabled={loading || !assets}
                onClick={() => assets && void handleCopy('gee', assets.geeScript)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {copiedKey === 'gee' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {loading ? 'Loading...' : 'Copy Script'}
                  </>
                )}
              </button>
            </div>
          </section>

          {/* Step 2: Local Python Setup */}
          <section className="space-y-2.5 pb-5 border-b border-slate-200">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">
                02. Set Up Local Python Environment
              </h3>
              <a
                href="/pipeline/requirements.txt"
                download="requirements.txt"
                className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                requirements.txt
              </a>
            </div>
            <p className="leading-relaxed text-slate-600">
              Place <span className="font-mono">train.py</span>,{' '}
              <span className="font-mono">predict.py</span>, and your local{' '}
              <span className="font-mono">prep.py</span> /{' '}
              <span className="font-mono">train_eval.py</span> modules in one folder, then install
              packages:
            </p>
            <div className="flex items-center justify-between gap-2 bg-slate-900 text-slate-100 rounded-md px-3 py-2 font-mono text-[11px]">
              <code className="overflow-x-auto whitespace-nowrap">{PIP_INSTALL_CMD}</code>
              <button
                type="button"
                onClick={() => void handleCopy('pip', PIP_INSTALL_CMD)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 font-sans text-[11px] font-semibold whitespace-nowrap shrink-0"
              >
                {copiedKey === 'pip' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
          </section>

          {/* Step 3: Train & Score Locally */}
          <section className="space-y-3 pb-5 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">
              03. Train v4 Bundle &amp; Generate Choropleth Cells
            </h3>
            <p className="leading-relaxed text-slate-600">
              <span className="font-mono">train.py</span> saves a version 4{' '}
              <span className="font-mono">model.joblib</span> bundle with{' '}
              <span className="font-mono">train_ranges_p01_p99</span> and{' '}
              <span className="font-mono">train_area_boxes</span>.{' '}
              <span className="font-mono">predict.py</span> applies baseline vegetation/water
              masking (<span className="font-mono">ndvi2020 &gt;= 0.30</span>,{' '}
              <span className="font-mono">ndwi &lt;= 0</span>), OOD/distance guardrails, and writes{' '}
              <span className="font-mono">pixels.csv</span>,{' '}
              <span className="font-mono">cells.geojson</span>, and{' '}
              <span className="font-mono">summary.json</span>.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/pipeline/train.py"
                download="train.py"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download train.py
              </a>
              <button
                type="button"
                disabled={loading || !assets}
                onClick={() => assets && void handleCopy('train_py', assets.trainScript)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {copiedKey === 'train_py' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {loading ? 'Loading...' : 'Copy train.py'}
                  </>
                )}
              </button>
              <a
                href="/pipeline/predict.py"
                download="predict.py"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download predict.py
              </a>
              <button
                type="button"
                disabled={loading || !assets}
                onClick={() => assets && void handleCopy('predict_py', assets.predictScript)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {copiedKey === 'predict_py' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {loading ? 'Loading...' : 'Copy predict.py'}
                  </>
                )}
              </button>
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-semibold text-slate-700">Train v4 Bundle:</div>
              <div className="flex items-start justify-between gap-2 bg-slate-900 text-slate-100 rounded-md px-3 py-2 font-mono text-[11px]">
                <code className="break-all leading-relaxed">{TRAIN_CMD}</code>
                <button
                  type="button"
                  onClick={() => void handleCopy('train', TRAIN_CMD)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 font-sans text-[11px] font-semibold whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'train' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>

              <div className="text-[11px] font-semibold text-slate-700 pt-1">
                Generate pixels.csv + cells.geojson + summary.json:
              </div>
              <div className="flex items-start justify-between gap-2 bg-slate-900 text-slate-100 rounded-md px-3 py-2 font-mono text-[11px]">
                <code className="break-all leading-relaxed">{PREDICT_CMD}</code>
                <button
                  type="button"
                  onClick={() => void handleCopy('predict', PREDICT_CMD)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 font-sans text-[11px] font-semibold whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'predict' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>

          {/* Step 4: Load Into Workbench */}
          <section className="space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">
              04. Inspect Risk Zones on the Map
            </h3>
            <p className="leading-relaxed text-slate-600">
              Upload your generated <span className="font-mono">cells.geojson</span> or{' '}
              <span className="font-mono">pixels.csv</span> directly here to render choropleth risk
              zones and heatmap shading across the area, or draw a box/polygon anywhere on the map
              to score live.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={onUploadCsvClick}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload pixels.csv / cells.geojson
              </button>
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
};

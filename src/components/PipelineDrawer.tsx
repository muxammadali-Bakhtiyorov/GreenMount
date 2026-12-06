import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { translations, type Language } from '../lib/i18n';
import { VALIDATION_METRICS } from '../lib/risk2030Data';

interface PipelineDrawerProps {
  lang?: Language;
  isOpen: boolean;
  onClose: () => void;
}

export const PipelineDrawer: React.FC<PipelineDrawerProps> = ({
  lang = 'en',
  isOpen,
  onClose,
}) => {
  const t = translations[lang];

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

      <aside className="relative z-10 w-full max-w-[500px] h-full bg-white border-l border-slate-200 shadow-xl flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="model-guide-title"
              className="text-sm font-bold text-slate-900 tracking-tight"
            >
              {t.guideTitle}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{t.guideSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.closeInspection}
            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5 text-xs text-slate-700">
          <section className="space-y-2 pb-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">{t.guideSec1Title}</h3>
            <p className="leading-relaxed text-slate-600">{t.guideSec1Body}</p>
            <div className="p-3 rounded bg-slate-50 border border-slate-200 font-mono text-[11px] space-y-1 text-slate-700">
              <div>Loss definition: NDVI drop ≥ {VALIDATION_METRICS.ndviDropThreshold.toFixed(2)}</div>
              <div>Causes included: drought, grazing, fire, crop change, felling</div>
              <div>Excluded region: {VALIDATION_METRICS.excludedRegion} (too few pixels)</div>
            </div>
          </section>

          <section className="space-y-2 pb-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">{t.guideSec2Title}</h3>
            <p className="leading-relaxed text-slate-600">{t.guideSec2Body1}</p>
            <ul className="list-disc pl-4 space-y-1 text-slate-600 font-mono text-[11px]">
              <li>risk_score: within-region ranking (higher = riskier, NOT a probability)</li>
              <li>tier / cell_tier: Low, Medium, Elevated, High (High = top 10% in region)</li>
              <li>ndvi2025: 2025 vegetation greenness baseline</li>
              <li>cell_lon, cell_lat: ~1 km cell center (mean_risk, max_risk, high_share)</li>
              <li>indicative_loss_share: indicative baseline rate only (not a forecast)</li>
            </ul>
            <p className="leading-relaxed text-slate-600 pt-1">{t.guideSec2Body2}</p>
            <div className="p-3 rounded bg-emerald-50 border border-emerald-200 font-mono text-[11px] space-y-1 text-emerald-950">
              <div>
                Live Phase 4 ({VALIDATION_METRICS.phase4Regions}-region LORO-CV, n={VALIDATION_METRICS.phase4EvalRows.toLocaleString()}): ROC-AUC {VALIDATION_METRICS.phase4MacroRocAuc} · PR-AUC {VALIDATION_METRICS.phase4MacroPrAuc} · Top-10% Lift {VALIDATION_METRICS.phase4MacroTop10Lift}×
              </div>
              <div>
                Isotonic calibration Brier: {VALIDATION_METRICS.phase4BrierUncalibrated} → {VALIDATION_METRICS.phase4BrierIsotonic}
              </div>
              <div>
                Static 1 km atlas v1 ({VALIDATION_METRICS.heldOutRegion} held-out): PR-AUC {VALIDATION_METRICS.prAuc} vs{' '}
                {VALIDATION_METRICS.prBaseline} baseline · ROC-AUC {VALIDATION_METRICS.rocAuc}
              </div>
              <div>Verification status: 2025→2030 scores unverified until 2030 imagery exists</div>
            </div>
          </section>

          <section className="space-y-2 pb-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">{t.guideSec3Title}</h3>
            <p className="leading-relaxed text-slate-600">{t.guideSec3Body}</p>
          </section>

          <section className="p-3 rounded bg-slate-50 border border-slate-200 space-y-1 text-slate-800">
            <h3 className="text-xs font-bold text-slate-900">{t.activeModelStatusTitle}</h3>
            <p className="leading-relaxed text-slate-700">{t.activeModelStatusBody}</p>
          </section>
        </div>
      </aside>
    </div>
  );
};

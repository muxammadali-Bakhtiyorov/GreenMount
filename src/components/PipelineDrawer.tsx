import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { translations, type Language } from '../lib/i18n';
import { getRegionLabel, VALIDATION_METRICS } from '../lib/risk2030Data';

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

  const signalGroups = [
    { title: t.guideGroupOpticalTitle, body: t.guideGroupOpticalBody },
    { title: t.guideGroupTerrainTitle, body: t.guideGroupTerrainBody },
    { title: t.guideGroupAccessTitle, body: t.guideGroupAccessBody },
    { title: t.guideGroupClimateTitle, body: t.guideGroupClimateBody },
  ];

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

      <aside className="relative z-10 w-full max-w-[520px] h-full bg-white border-l border-slate-200 shadow-xl flex flex-col">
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
          {/* 01. 15 Predictive Signals */}
          <section className="space-y-2.5 pb-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">{t.guideSec1Title}</h3>
            <p className="leading-relaxed text-slate-600">{t.guideSec1Body}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
              {signalGroups.map((grp) => (
                <div
                  key={grp.title}
                  className="p-2.5 rounded bg-slate-50 border border-slate-200 space-y-1"
                >
                  <div className="font-semibold text-slate-900">{grp.title}</div>
                  <p className="text-[11px] leading-relaxed text-slate-600">{grp.body}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 02. Accuracy & Cross-Validation */}
          <section className="space-y-2.5 pb-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">{t.guideSec2Title}</h3>
            <p className="leading-relaxed text-slate-600">{t.guideSec2Body1}</p>
            <div className="p-3 rounded bg-emerald-50 border border-emerald-200 space-y-1.5 text-[11px] text-emerald-950">
              <div className="font-mono">
                <strong className="font-sans">{t.pipelineLiveSummary}</strong> ({VALIDATION_METRICS.liveRegions}, n={VALIDATION_METRICS.liveEvalRows.toLocaleString()}):{' '}
                ROC-AUC {VALIDATION_METRICS.liveMacroRocAuc.toFixed(3)} · PR-AUC {VALIDATION_METRICS.liveMacroPrAuc.toFixed(3)} · Lift {VALIDATION_METRICS.liveMacroTop10Lift.toFixed(2)}× · Brier {VALIDATION_METRICS.liveBrier.toFixed(3)}
              </div>
              <div className="font-mono">
                <strong className="font-sans">{t.pipelineAtlasSummary}</strong> ({getRegionLabel(VALIDATION_METRICS.heldOutRegion, lang)}):{' '}
                ROC-AUC {VALIDATION_METRICS.rocAuc.toFixed(3)} · PR-AUC {VALIDATION_METRICS.prAuc.toFixed(3)} ({t.baselineWord} {VALIDATION_METRICS.prBaseline.toFixed(3)})
              </div>
              <div className="font-mono">
                <strong className="font-sans">{t.pipelineCrossBorderSummary}</strong> ({getRegionLabel(VALIDATION_METRICS.crossBorderRegion, lang)}, n={VALIDATION_METRICS.crossBorderRows.toLocaleString()}):{' '}
                ROC-AUC {VALIDATION_METRICS.crossBorderRocAuc.toFixed(3)} · Lift {VALIDATION_METRICS.crossBorderTop10Lift.toFixed(2)}× · Brier {VALIDATION_METRICS.crossBorderBrier.toFixed(3)}
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">{t.guideSec2Body2}</p>
          </section>

          {/* 03. Outside Uzbekistan (~30 km vs. Farther) */}
          <section className="space-y-2.5 pb-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">{t.guideSec3Title}</h3>
            <p className="leading-relaxed text-slate-600">{t.guideSec3Body}</p>
            <div className="space-y-2">
              <div className="p-2.5 rounded bg-sky-50/70 border border-sky-200 space-y-1">
                <div className="font-semibold text-sky-950">{t.guideOutsideBufferLabel}</div>
                <p className="text-[11px] leading-relaxed text-sky-900">{t.guideOutsideBufferBody}</p>
              </div>
              <div className="p-2.5 rounded bg-amber-50/80 border border-amber-200 space-y-1">
                <div className="font-semibold text-amber-950">{t.guideOutsideBeyondLabel}</div>
                <p className="text-[11px] leading-relaxed text-amber-950/90">{t.guideOutsideBeyondBody}</p>
              </div>
            </div>
          </section>

          {/* 04. Practical Field Limits */}
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900">{t.guideSec4Title}</h3>
            <p className="leading-relaxed text-slate-600">{t.guideSec4Body}</p>
          </section>
        </div>
      </aside>
    </div>
  );
};

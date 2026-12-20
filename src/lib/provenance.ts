import modelParamsJson from '../data/model_params_2025_v2.json';
import { UZ_COVARIATES_VERSION } from './cogConfig';

const modelParams = modelParamsJson as {
  version?: string;
  loro_cv_metrics?: {
    macro_roc_auc?: number;
    macro_pr_auc?: number;
  };
};

export const MODEL_PROVENANCE = {
  modelVersion: modelParams.version ?? 'unknown',
  covariatesVersion: UZ_COVARIATES_VERSION,
  trainingWindow: '2020–2025',
  validationProtocol: '11-region leave-one-region-out cross-validation',
  macroRocAuc: modelParams.loro_cv_metrics?.macro_roc_auc,
  macroPrAuc: modelParams.loro_cv_metrics?.macro_pr_auc,
  backtestReportUrl: '/assets/aistudio/backtest_2020_2025_report.json',
} as const;

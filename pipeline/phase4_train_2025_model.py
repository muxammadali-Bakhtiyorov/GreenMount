#!/usr/bin/env python3
"""
phase4_train_2025_model.py
==========================
Phase 4 — Spatially-Blocked 2025→2030 Retraining Pipeline (Spline-Logit + SWIR NDMI)

Trains GreenMount's next-generation interpretable cubic B-spline logistic model on
multi-region GEE exports produced by `phase4_gee_export_2025_retrain.js`, adding:
  - `ndvi2025`       (2025 summer NDVI replacing stale 2020 baseline)
  - `ndmi2025`       (Sentinel-2 Band 11 SWIR moisture index to separate drought vs. felling)
  - `ndvi_trend_5yr` (2020–2025 per-pixel annual NDVI OLS slope)
alongside the 8 nationwide R2 30 m spatial covariates:
  - `elevation`, `aspect_sin`, `aspect_cos`, `dist_settlement_m`,
    `dist_cropland_m`, `treecover2000`, `qiyalik`, `protected_flag`, `landcover`

Evaluates generalization via Leave-One-Region-Out Cross-Validation (LORO-CV),
reporting PR-AUC, baseline prevalence, ROC-AUC, and Top-10% risk lift per region,
and exports calibrated parameters JSON (`model_params_2025_v2.json`) matching
`src/lib/mlModel2030.ts`'s `MlModelParams2030` interface.

Usage:
  python pipeline/phase4_train_2025_model.py \
      --data-dir ./retrain_data \
      --out pipeline/model_params_2025_v2.json
"""

from __future__ import annotations

import argparse
import glob
import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from sklearn.preprocessing import SplineTransformer, StandardScaler

BASE_NUM_COLS = [
    "ndvi2025",
    "ndmi2025",
    "elevation",
    "aspect_sin",
    "aspect_cos",
    "dist_settlement_m",
    "dist_cropland_m",
    "treecover2000",
]
BIN_COLS = ["qiyalik", "protected_flag"]
ESA_CAT_MAP: dict[str, int] = {
    "10": 0,
    "20": 1,
    "30": 2,
    "40": 3,
    "50": 4,
    "60": 5,
    "70": 8,
    "90": 6,
    "100": 7,
}
SPLINE_DEGREE = 3
SPLINE_N_KNOTS = 5


def load_region_csvs(data_dir: Path, pattern: str) -> pd.DataFrame:
    files = sorted(glob.glob(str(data_dir / pattern)))
    if not files:
        raise FileNotFoundError(
            f"No CSV files matching '{pattern}' found in {data_dir}"
        )
    frames: list[pd.DataFrame] = []
    for f in files:
        df = pd.read_csv(f)
        if "region" not in df.columns:
            reg = Path(f).stem.replace("retrain_2025_", "").replace("eval_natural_2025_", "")
            df["region"] = reg
        frames.append(df)
    combined = pd.concat(frames, ignore_index=True)
    return combined


def prepare_dataframe(df: pd.DataFrame, include_pre_trend: bool) -> pd.DataFrame:
    """
    Build strictly leak-free start-of-period (t0 = 2020) feature matrix for 2020->2025 loss.
    Columns are named `ndvi2025`, `ndmi2025`, and optionally `ndvi_trend_5yr` in the exported
    JSON so browser inference at t0 = 2025 passes current 2025 Sentinel-2 indicators into
    the corresponding start-of-period spline slots without temporal leakage.
    """
    out = df.copy()
    if "aspect_deg" in out.columns:
        rad = np.deg2rad(pd.to_numeric(out["aspect_deg"], errors="coerce"))
        out["aspect_sin"] = np.sin(rad)
        out["aspect_cos"] = np.cos(rad)
    if "qiyalik" not in out.columns and "slope_deg" in out.columns:
        out["qiyalik"] = (pd.to_numeric(out["slope_deg"], errors="coerce") >= 15).astype(float)

    if "ndvi2020" not in out.columns:
        raise ValueError("Input CSV must contain leak-free start-of-period column 'ndvi2020'.")
    out["ndvi2025"] = pd.to_numeric(out["ndvi2020"], errors="coerce")
    if "ndmi2020" in out.columns:
        out["ndmi2025"] = pd.to_numeric(out["ndmi2020"], errors="coerce")
    else:
        out["ndmi2025"] = np.nan

    if include_pre_trend:
        out["ndvi_trend_5yr"] = pd.to_numeric(out["ndvi_trend_pre"], errors="coerce").fillna(0.0)

    out["dist_sett_missing"] = out["dist_settlement_m"].isna().astype(float)
    out["label"] = pd.to_numeric(out["label_loss_2020_2025"], errors="coerce").fillna(0).astype(int)
    out["landcover"] = pd.to_numeric(out["landcover"], errors="coerce").fillna(60).astype(int)
    return out


class SplineLogitModel:
    """Exact mirror of GreenMount browser B-spline + StandardScaler + LogisticRegression."""

    def __init__(self, num_cols: list[str], c_reg: float = 0.25) -> None:
        self.num_cols = list(num_cols)
        self.ind_feature_idx = self.num_cols.index("dist_settlement_m")
        self.c_reg = c_reg
        self.medians: list[float] = []
        self.bin_fill: list[float] = [0.0, 0.0]
        self.splines: list[SplineTransformer] = []
        self.scaler = StandardScaler()
        self.bin_mean = np.zeros(len(BIN_COLS))
        self.bin_scale = np.ones(len(BIN_COLS))
        self.clf = LogisticRegression(
            C=self.c_reg,
            max_iter=1500,
            class_weight="balanced",
            solver="lbfgs",
        )

    def _transform_raw_blocks(
        self, df: pd.DataFrame, fit: bool = False
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        if fit:
            self.medians = [
                float(np.nanmedian(pd.to_numeric(df[c], errors="coerce")))
                for c in self.num_cols
            ]
            # Safeguard if a whole column is missing in dry synthetic tests
            self.medians = [0.0 if math.isnan(m) else m for m in self.medians]
            self.splines = []

        spline_cols = [*self.num_cols, "dist_sett_missing"]
        spline_blocks: list[np.ndarray] = []
        for idx, col in enumerate(spline_cols):
            if idx < len(self.num_cols):
                vals = pd.to_numeric(df[col], errors="coerce").fillna(self.medians[idx]).to_numpy(dtype=float)
            else:
                vals = pd.to_numeric(df[col], errors="coerce").fillna(0.0).to_numpy(dtype=float)
            x2d = vals.reshape(-1, 1)
            if fit:
                st = SplineTransformer(
                    n_knots=SPLINE_N_KNOTS,
                    degree=SPLINE_DEGREE,
                    knots="uniform",
                    extrapolation="continue",
                    include_bias=True,
                )
                transformed = st.fit_transform(x2d)
                self.splines.append(st)
            else:
                transformed = self.splines[idx].transform(x2d)
            spline_blocks.append(transformed)

        x_spline_raw = np.hstack(spline_blocks)
        if fit:
            x_spline_scaled = self.scaler.fit_transform(x_spline_raw)
        else:
            x_spline_scaled = self.scaler.transform(x_spline_raw)

        # Avoid zero std divide in degenerate columns
        scale_safe = np.where(self.scaler.scale_ == 0, 1.0, self.scaler.scale_)

        # Binary columns
        bin_raw = np.zeros((len(df), len(BIN_COLS)), dtype=float)
        for b_idx, b_col in enumerate(BIN_COLS):
            arr = pd.to_numeric(df[b_col], errors="coerce").fillna(self.bin_fill[b_idx]).to_numpy(dtype=float)
            bin_raw[:, b_idx] = (arr != 0).astype(float)
        if fit:
            self.bin_mean = bin_raw.mean(axis=0)
            b_std = bin_raw.std(axis=0)
            self.bin_scale = np.where(b_std == 0, 1.0, b_std)
        x_bin = (bin_raw - self.bin_mean) / self.bin_scale

        # Categorical ESA WorldCover one-hot (9 slots)
        n_cats = len(ESA_CAT_MAP)
        x_cat = np.zeros((len(df), n_cats), dtype=float)
        lc_vals = df["landcover"].astype(int).astype(str).tolist()
        for r_idx, code in enumerate(lc_vals):
            slot = ESA_CAT_MAP.get(code)
            if slot is not None:
                x_cat[r_idx, slot] = 1.0

        if fit:
            self.scaler.scale_ = scale_safe

        x_full = np.hstack([x_spline_scaled, x_bin, x_cat])
        return x_full, x_spline_scaled, x_bin

    def fit(self, df: pd.DataFrame) -> "SplineLogitModel":
        x_full, _, _ = self._transform_raw_blocks(df, fit=True)
        y = df["label"].to_numpy(dtype=int)
        self.clf.fit(x_full, y)
        return self

    def predict_proba(self, df: pd.DataFrame) -> np.ndarray:
        x_full, _, _ = self._transform_raw_blocks(df, fit=False)
        return self.clf.predict_proba(x_full)[:, 1]

    def export_params(
        self,
        cv_summary: dict[str, Any],
        calibration: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        knots_list = [st.bsplines_[0].t.tolist() for st in self.splines]
        coef_list = self.clf.coef_[0].tolist()
        intercept = float(self.clf.intercept_[0])
        payload: dict[str, Any] = {
            "version": "phase4_2025_v2_leakfree",
            "num": self.num_cols,
            "median": [float(m) for m in self.medians],
            "ind_feature": self.ind_feature_idx,
            "degree": SPLINE_DEGREE,
            "knots": knots_list,
            "sc_mean": self.scaler.mean_.tolist(),
            "sc_scale": self.scaler.scale_.tolist(),
            "bin": BIN_COLS,
            "bin_fill": self.bin_fill,
            "bin_mean": self.bin_mean.tolist(),
            "bin_scale": self.bin_scale.tolist(),
            "cat_map": ESA_CAT_MAP,
            "coef": coef_list,
            "intercept": intercept,
            "includes_dist_missing_indicator": True,
            "loro_cv_metrics": cv_summary,
        }
        if calibration:
            payload["calibration"] = calibration
        return payload


def compute_top10_lift(y_true: np.ndarray, y_score: np.ndarray) -> float:
    base_rate = float(np.mean(y_true))
    if base_rate <= 0:
        return 0.0
    n_top = max(1, int(math.ceil(0.10 * len(y_score))))
    top_idx = np.argsort(y_score)[::-1][:n_top]
    top_rate = float(np.mean(y_true[top_idx]))
    return top_rate / base_rate


def fit_oof_calibration(
    y_true: np.ndarray, raw_probs: np.ndarray
) -> tuple[dict[str, Any], np.ndarray]:
    if len(y_true) < 20 or len(np.unique(y_true)) < 2:
        brier_raw = float(brier_score_loss(y_true, raw_probs)) if len(y_true) > 0 else 0.0
        return {
            "preferred": "none",
            "brier_score_uncalibrated": round(brier_raw, 5),
        }, raw_probs

    brier_raw = float(brier_score_loss(y_true, raw_probs))

    # 1. Platt sigmoid calibration (fits logistic curve on raw probabilities)
    platt = LogisticRegression(C=10.0, max_iter=1000)
    platt.fit(raw_probs.reshape(-1, 1), y_true)
    platt_a = float(platt.coef_[0][0])
    platt_b = float(platt.intercept_[0])
    sigmoid_probs = platt.predict_proba(raw_probs.reshape(-1, 1))[:, 1]
    brier_sigmoid = float(brier_score_loss(y_true, sigmoid_probs))

    # 2. Isotonic calibration (monotone piecewise linear breakpoints)
    iso = IsotonicRegression(out_of_bounds="clip")
    iso_probs = iso.fit_transform(raw_probs, y_true)
    brier_isotonic = float(brier_score_loss(y_true, iso_probs))

    best_probs = raw_probs
    preferred = "none"
    if brier_isotonic <= brier_sigmoid and brier_isotonic < brier_raw:
        preferred = "isotonic"
        best_probs = iso_probs
    elif brier_sigmoid < brier_raw:
        preferred = "sigmoid"
        best_probs = sigmoid_probs

    cal_block: dict[str, Any] = {
        "preferred": preferred,
        "brier_score_uncalibrated": round(brier_raw, 5),
        "brier_score_sigmoid": round(brier_sigmoid, 5),
        "brier_score_isotonic": round(brier_isotonic, 5),
        "platt_a": round(platt_a, 6),
        "platt_b": round(platt_b, 6),
        "isotonic_x": [round(float(x), 6) for x in iso.X_thresholds_],
        "isotonic_y": [round(float(y), 6) for y in iso.y_thresholds_],
    }
    return cal_block, best_probs


def evaluate_loro_cv(
    train_df: pd.DataFrame,
    eval_df: pd.DataFrame,
    num_cols: list[str],
    c_reg: float,
) -> tuple[dict[str, Any], dict[str, Any]]:
    regions = sorted(set(train_df["region"].astype(str).unique()) & set(eval_df["region"].astype(str).unique()))
    per_region: dict[str, dict[str, float]] = {}
    oof_rows: list[tuple[str, np.ndarray, np.ndarray]] = []

    if len(regions) < 2:
        raise ValueError("Need at least 2 distinct regions for Leave-One-Region-Out CV.")

    for hold_out in regions:
        tr = train_df[train_df["region"] != hold_out]
        te = eval_df[eval_df["region"] == hold_out]
        if te["label"].nunique() < 2 or tr["label"].nunique() < 2:
            print(f"[SKIP LORO] {hold_out}: single class present", file=sys.stderr)
            continue

        model = SplineLogitModel(num_cols=num_cols, c_reg=c_reg).fit(tr)
        preds = model.predict_proba(te)
        y_true = te["label"].to_numpy(dtype=int)
        oof_rows.append((hold_out, y_true, preds))

        pr_auc = float(average_precision_score(y_true, preds))
        roc_auc = float(roc_auc_score(y_true, preds))
        base_rate = float(np.mean(y_true))
        lift_10 = float(compute_top10_lift(y_true, preds))
        brier_raw = float(brier_score_loss(y_true, preds))

        per_region[hold_out] = {
            "n_samples": int(len(te)),
            "baseline_rate": round(base_rate, 4),
            "pr_auc": round(pr_auc, 4),
            "roc_auc": round(roc_auc, 4),
            "top10_lift": round(lift_10, 2),
            "brier_raw": round(brier_raw, 5),
        }
        print(
            f"[LORO {hold_out:>15s}] n={len(te):5d} | base={base_rate:.4f} | "
            f"PR-AUC={pr_auc:.3f} | ROC-AUC={roc_auc:.3f} | "
            f"Top-10% Lift={lift_10:.2f}x | Brier={brier_raw:.4f}"
        )

    if oof_rows:
        oof_y = np.concatenate([r[1] for r in oof_rows])
        oof_p = np.concatenate([r[2] for r in oof_rows])
        calibration, cal_probs = fit_oof_calibration(oof_y, oof_p)
        offset = 0
        for reg, reg_y, _ in oof_rows:
            reg_cal = cal_probs[offset : offset + len(reg_y)]
            offset += len(reg_y)
            per_region[reg]["brier_calibrated"] = round(float(brier_score_loss(reg_y, reg_cal)), 5)
    else:
        calibration = {"preferred": "none"}

    valid_vals = list(per_region.values())
    macro_pr = float(np.mean([v["pr_auc"] for v in valid_vals])) if valid_vals else 0.0
    macro_roc = float(np.mean([v["roc_auc"] for v in valid_vals])) if valid_vals else 0.0
    macro_lift = float(np.mean([v["top10_lift"] for v in valid_vals])) if valid_vals else 0.0
    macro_brier_raw = float(np.mean([v["brier_raw"] for v in valid_vals])) if valid_vals else 0.0
    macro_brier_cal = (
        float(np.mean([v.get("brier_calibrated", v["brier_raw"]) for v in valid_vals]))
        if valid_vals
        else 0.0
    )

    cv_summary = {
        "macro_pr_auc": round(macro_pr, 4),
        "macro_roc_auc": round(macro_roc, 4),
        "macro_top10_lift": round(macro_lift, 2),
        "macro_brier_raw": round(macro_brier_raw, 5),
        "macro_brier_calibrated": round(macro_brier_cal, 5),
        "per_region": per_region,
    }
    return cv_summary, calibration


def main() -> None:
    parser = argparse.ArgumentParser(
        description="GreenMount Phase 4 — Leak-Free 2020->2025 Spline-Logit Retraining with LORO-CV"
    )
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path("retrain_data"),
        help="Directory containing retrain_2025_*.csv (and optional eval_natural_2025_*.csv) exports from GEE",
    )
    parser.add_argument(
        "--pattern",
        default="retrain_2025_*.csv",
        help="Glob pattern for training CSVs inside --data-dir",
    )
    parser.add_argument(
        "--eval-pattern",
        default="eval_natural_2025_*.csv",
        help="Optional glob pattern for unstratified natural-prevalence evaluation CSVs",
    )
    parser.add_argument(
        "--c-reg",
        type=float,
        default=0.25,
        help="Inverse L2 regularization strength for LogisticRegression",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("public/assets/aistudio/model_params_2025_v2.json"),
        help="Output JSON path for calibrated model parameters",
    )
    parser.add_argument(
        "--backtest-out",
        type=Path,
        default=Path("pipeline/backtest_2020_2025_report.json"),
        help="Output JSON path for 2020->2025 LORO backtest & calibration metrics",
    )
    args = parser.parse_args()

    raw_train = load_region_csvs(args.data_dir, args.pattern)
    include_pre_trend = "ndvi_trend_pre" in raw_train.columns and raw_train["ndvi_trend_pre"].notna().any()
    num_cols = (
        ["ndvi2025", "ndmi2025", "ndvi_trend_5yr", "elevation", "aspect_sin", "aspect_cos", "dist_settlement_m", "dist_cropland_m", "treecover2000"]
        if include_pre_trend
        else BASE_NUM_COLS
    )

    train_df = prepare_dataframe(raw_train, include_pre_trend=include_pre_trend)
    eval_files = sorted(glob.glob(str(args.data_dir / args.eval_pattern)))
    if eval_files:
        raw_eval = load_region_csvs(args.data_dir, args.eval_pattern)
        eval_df = prepare_dataframe(raw_eval, include_pre_trend=include_pre_trend)
        eval_mode = "natural_unstratified"
    else:
        eval_df = train_df
        eval_mode = "stratified_training_only"

    print(
        f"[DATA] Loaded train={len(train_df)}, eval={len(eval_df)} ({eval_mode}), "
        f"features={num_cols}, regions={sorted(train_df['region'].unique())}"
    )

    cv_summary, calibration = evaluate_loro_cv(train_df, eval_df, num_cols=num_cols, c_reg=args.c_reg)
    if eval_mode == "stratified_training_only":
        # Avoid encoding 50% synthetic stratification base rate into browser probabilities
        calibration = {"preferred": "none", "note": "Stratified 50/50 sample only; uncalibrated ranking preserved."}

    print(
        f"\n[MACRO LORO-CV] PR-AUC={cv_summary['macro_pr_auc']:.3f} | "
        f"ROC-AUC={cv_summary['macro_roc_auc']:.3f} | "
        f"Top-10% Lift={cv_summary['macro_top10_lift']:.2f}x | "
        f"Calibration={calibration.get('preferred')}"
    )

    final_model = SplineLogitModel(num_cols=num_cols, c_reg=args.c_reg).fit(train_df)
    payload = final_model.export_params(cv_summary, calibration=calibration)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"[SAVED] Calibrated Phase 4 parameters -> {args.out}")

    backtest_report = {
        "model_version": payload["version"],
        "eval_mode": eval_mode,
        "features": num_cols,
        "n_train_rows": int(len(train_df)),
        "n_eval_rows": int(len(eval_df)),
        "regions": sorted(train_df["region"].astype(str).unique().tolist()),
        "calibration": calibration,
        "loro_cv": cv_summary,
    }
    args.backtest_out.parent.mkdir(parents=True, exist_ok=True)
    args.backtest_out.write_text(json.dumps(backtest_report, indent=2), encoding="utf-8")
    print(f"[SAVED] 2020->2025 LORO backtest report -> {args.backtest_out}")


if __name__ == "__main__":
    main()

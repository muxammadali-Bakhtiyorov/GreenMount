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
      --out src/data/model_params_2025_v2.json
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


DEFAULT_BIOME_BY_REGION: dict[str, str] = {
    "arslanbob": "montane",
    "baysun": "montane",
    "charvak": "montane",
    "chatkal_west": "montane",
    "nuratau": "montane",
    "zaamin": "montane",
    "tugai_amudarya": "tugai",
    "tugai_syrdarya": "tugai",
    "tugai_zarafshan": "tugai",
    "kyzylkum_saxaul": "arid",
    "aralkum_saxaul": "arid",
}


def attach_roads_distance(df: pd.DataFrame, roads_cog: str | None) -> pd.DataFrame:
    """Sample Euclidean distance to nearest OSM road/track COG (meters) at (lon, lat)."""
    if not roads_cog:
        return df
    if "lon" not in df.columns or "lat" not in df.columns:
        raise ValueError("Cannot sample --roads-cog without 'lon' and 'lat' columns.")
    import rasterio

    out = df.copy()
    lons = pd.to_numeric(out["lon"], errors="coerce").to_numpy(dtype=float)
    lats = pd.to_numeric(out["lat"], errors="coerce").to_numpy(dtype=float)
    valid_mask = np.isfinite(lons) & np.isfinite(lats)
    dists = np.full(len(out), np.nan, dtype=float)

    if np.any(valid_mask):
        coords = list(zip(lons[valid_mask], lats[valid_mask]))
        with rasterio.open(roads_cog) as ds:
            nodata = ds.nodata if ds.nodata is not None else 65535
            sampled = np.fromiter(
                (float(v[0]) for v in ds.sample(coords, indexes=1)),
                dtype=float,
                count=len(coords),
            )
            sampled[sampled == nodata] = np.nan
            dists[valid_mask] = np.clip(sampled, 0.0, 50000.0)

    out["dist_roads_m"] = dists
    return out


def infer_biome_group(df: pd.DataFrame) -> pd.Series:
    if "biome_group" in df.columns and df["biome_group"].notna().any():
        return df["biome_group"].astype(str).str.lower()
    return df["region"].astype(str).map(lambda r: DEFAULT_BIOME_BY_REGION.get(r, "montane"))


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


def prepare_dataframe(
    df: pd.DataFrame,
    include_pre_trend: bool,
    v3_feature_cols: list[str] | None = None,
) -> pd.DataFrame:
    """
    Build strictly leak-free start-of-period (t0 = 2020) feature matrix for 2020->2025 loss.
    Columns are named `ndvi2025`, `ndmi2025`, optionally `msavi2025`, `ndvi_trend_5yr`,
    and v3 SAR/water/roads/climate features (`s1_vh_vv_db`, `spring_vpd_kpa`,
    `spring_precip_mm`, `dist_water_m`, `dist_roads_m`) so browser inference at t0 = 2025
    passes current Sentinel-2 & R2 indicators into the matching spline slots cleanly.
    """
    out = df.copy()
    v3_set = set(v3_feature_cols or [])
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

    if "msavi2025" in v3_set:
        out["msavi2025"] = (
            pd.to_numeric(out["msavi2020"], errors="coerce")
            if "msavi2020" in out.columns
            else np.nan
        )

    if "s1_vh_vv_db" in v3_set:
        src_col = "s1_vh_vv_2020" if "s1_vh_vv_2020" in out.columns else "s1_vh_vv_db"
        out["s1_vh_vv_db"] = (
            pd.to_numeric(out[src_col], errors="coerce")
            if src_col in out.columns
            else np.nan
        )

    if "spring_vpd_kpa" in v3_set:
        src_col = "spring_vpd_2020" if "spring_vpd_2020" in out.columns else "spring_vpd_kpa"
        out["spring_vpd_kpa"] = (
            pd.to_numeric(out[src_col], errors="coerce")
            if src_col in out.columns
            else np.nan
        )

    if "spring_precip_mm" in v3_set:
        src_col = (
            "spring_precip_2020" if "spring_precip_2020" in out.columns else "spring_precip_mm"
        )
        out["spring_precip_mm"] = (
            pd.to_numeric(out[src_col], errors="coerce")
            if src_col in out.columns
            else np.nan
        )

    if "dist_water_m" in v3_set:
        out["dist_water_m"] = (
            pd.to_numeric(out["dist_water_m"], errors="coerce")
            if "dist_water_m" in out.columns
            else np.nan
        )

    if "dist_roads_m" in v3_set:
        out["dist_roads_m"] = (
            pd.to_numeric(out["dist_roads_m"], errors="coerce")
            if "dist_roads_m" in out.columns
            else np.nan
        )

    if include_pre_trend:
        out["ndvi_trend_5yr"] = pd.to_numeric(out["ndvi_trend_pre"], errors="coerce").fillna(0.0)

    out["biome_group"] = infer_biome_group(out)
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


def _to_logit(probs: np.ndarray) -> np.ndarray:
    p_clip = np.clip(probs, 1e-6, 1.0 - 1e-6)
    return np.log(p_clip / (1.0 - p_clip))


def _fit_platt_and_isotonic(
    y_true: np.ndarray, raw_probs: np.ndarray
) -> tuple[LogisticRegression, np.ndarray, IsotonicRegression, np.ndarray]:
    logits = _to_logit(raw_probs).reshape(-1, 1)
    platt = LogisticRegression(C=10.0, max_iter=1000)
    platt.fit(logits, y_true)
    sigmoid_probs = platt.predict_proba(logits)[:, 1]

    iso = IsotonicRegression(out_of_bounds="clip")
    iso_probs = iso.fit_transform(raw_probs, y_true)
    return platt, sigmoid_probs, iso, iso_probs


def fit_oof_calibration(
    oof_rows: list[tuple[str, np.ndarray, np.ndarray]]
) -> tuple[dict[str, Any], dict[str, float]]:
    oof_y = np.concatenate([r[1] for r in oof_rows])
    oof_p = np.concatenate([r[2] for r in oof_rows])
    if len(oof_y) < 20 or len(np.unique(oof_y)) < 2:
        brier_raw = float(brier_score_loss(oof_y, oof_p)) if len(oof_y) > 0 else 0.0
        return {
            "preferred": "none",
            "brier_score_uncalibrated": round(brier_raw, 5),
        }, {reg: float(brier_score_loss(ry, rp)) for reg, ry, rp in oof_rows}

    brier_raw = float(brier_score_loss(oof_y, oof_p))

    # Nested LORO calibration evaluation: fit Platt/Isotonic on K-1 regions and score held-out region
    nested_sig_preds: list[np.ndarray] = []
    nested_iso_preds: list[np.ndarray] = []
    nested_y: list[np.ndarray] = []
    per_reg_sig: dict[str, np.ndarray] = {}
    per_reg_iso: dict[str, np.ndarray] = {}

    if len(oof_rows) >= 2:
        for reg, te_y, te_p in oof_rows:
            tr_y_parts = [r[1] for r in oof_rows if r[0] != reg]
            tr_p_parts = [r[2] for r in oof_rows if r[0] != reg]
            tr_y = np.concatenate(tr_y_parts)
            tr_p = np.concatenate(tr_p_parts)
            if len(np.unique(tr_y)) >= 2:
                fold_platt, _, fold_iso, _ = _fit_platt_and_isotonic(tr_y, tr_p)
                sig_te = fold_platt.predict_proba(_to_logit(te_p).reshape(-1, 1))[:, 1]
                iso_te = fold_iso.transform(te_p)
            else:
                sig_te = te_p
                iso_te = te_p
            per_reg_sig[reg] = sig_te
            per_reg_iso[reg] = iso_te
            nested_sig_preds.append(sig_te)
            nested_iso_preds.append(iso_te)
            nested_y.append(te_y)

        y_eval = np.concatenate(nested_y)
        brier_sigmoid = float(brier_score_loss(y_eval, np.concatenate(nested_sig_preds)))
        brier_isotonic = float(brier_score_loss(y_eval, np.concatenate(nested_iso_preds)))
    else:
        _, sig_in, _, iso_in = _fit_platt_and_isotonic(oof_y, oof_p)
        brier_sigmoid = float(brier_score_loss(oof_y, sig_in))
        brier_isotonic = float(brier_score_loss(oof_y, iso_in))
        per_reg_sig[oof_rows[0][0]] = sig_in
        per_reg_iso[oof_rows[0][0]] = iso_in

    # Fit final deployment calibrators on full OOF predictions
    platt_final, _, iso_final, _ = _fit_platt_and_isotonic(oof_y, oof_p)
    platt_a = float(platt_final.coef_[0][0])
    platt_b = float(platt_final.intercept_[0])

    preferred = "none"
    if brier_isotonic <= brier_sigmoid and brier_isotonic < brier_raw:
        preferred = "isotonic"
        chosen_per_reg = per_reg_iso
    elif brier_sigmoid < brier_raw:
        preferred = "sigmoid"
        chosen_per_reg = per_reg_sig
    else:
        chosen_per_reg = {reg: rp for reg, _, rp in oof_rows}

    per_reg_brier_cal = {
        reg: float(brier_score_loss(ry, chosen_per_reg[reg]))
        for reg, ry, _ in oof_rows
    }

    cal_block: dict[str, Any] = {
        "preferred": preferred,
        "platt_space": "logit",
        "brier_score_uncalibrated": round(brier_raw, 5),
        "brier_score_sigmoid": round(brier_sigmoid, 5),
        "brier_score_isotonic": round(brier_isotonic, 5),
        "platt_a": round(platt_a, 6),
        "platt_b": round(platt_b, 6),
        "isotonic_x": [round(float(x), 6) for x in iso_final.X_thresholds_],
        "isotonic_y": [round(float(y), 6) for y in iso_final.y_thresholds_],
    }
    return cal_block, per_reg_brier_cal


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
        calibration, per_reg_brier_cal = fit_oof_calibration(oof_rows)
        for reg, b_cal in per_reg_brier_cal.items():
            per_region[reg]["brier_calibrated"] = round(b_cal, 5)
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
        default=Path("src/data/model_params_2025_v2.json"),
        help="Output JSON path for calibrated model parameters",
    )
    parser.add_argument(
        "--backtest-out",
        type=Path,
        default=Path("public/assets/aistudio/backtest_2020_2025_report.json"),
        help="Output JSON path for 2020->2025 LORO backtest & calibration metrics",
    )
    parser.add_argument(
        "--biome-stratified",
        action="store_true",
        help="Also train per-biome (montane / tugai / arid) model branches and report per-biome evaluation.",
    )
    parser.add_argument(
        "--use-msavi2",
        action="store_true",
        help="Include MSAVI2 (msavi2025 <- msavi2020) when present in GEE v3 exports.",
    )
    parser.add_argument(
        "--use-v3-features",
        action="store_true",
        help="Include all available v3 features (msavi2025, dist_water_m, dist_roads_m, s1_vh_vv_db, spring_vpd_kpa, spring_precip_mm).",
    )
    parser.add_argument(
        "--roads-cog",
        default=None,
        help="Optional local path or /vsicurl/ URL to uz_dist_roads_m.tif for sampling dist_roads_m at (lon, lat).",
    )
    args = parser.parse_args()

    raw_train = load_region_csvs(args.data_dir, args.pattern)
    if args.roads_cog:
        raw_train = attach_roads_distance(raw_train, args.roads_cog)

    eval_files = sorted(glob.glob(str(args.data_dir / args.eval_pattern)))
    raw_eval: pd.DataFrame | None = None
    if eval_files:
        raw_eval = load_region_csvs(args.data_dir, args.eval_pattern)
        if args.roads_cog:
            raw_eval = attach_roads_distance(raw_eval, args.roads_cog)

    def _has_col(df_cand: pd.DataFrame | None, *cols: str) -> bool:
        if df_cand is None:
            return True
        return any(c in df_cand.columns and df_cand[c].notna().any() for c in cols)

    include_pre_trend = (
        "ndvi_trend_pre" in raw_train.columns and raw_train["ndvi_trend_pre"].notna().any()
    )
    v3_candidates: list[tuple[str, tuple[str, ...]]] = [
        ("msavi2025", ("msavi2020",)),
        ("dist_water_m", ("dist_water_m",)),
        ("dist_roads_m", ("dist_roads_m",)),
        ("s1_vh_vv_db", ("s1_vh_vv_2020", "s1_vh_vv_db")),
        ("spring_vpd_kpa", ("spring_vpd_2020", "spring_vpd_kpa")),
        ("spring_precip_mm", ("spring_precip_2020", "spring_precip_mm")),
    ]
    v3_feature_cols: list[str] = []
    if args.use_v3_features:
        for feat_name, src_cols in v3_candidates:
            if _has_col(raw_train, *src_cols) and _has_col(raw_eval, *src_cols):
                v3_feature_cols.append(feat_name)
    elif args.use_msavi2 and _has_col(raw_train, "msavi2020") and _has_col(raw_eval, "msavi2020"):
        v3_feature_cols.append("msavi2025")

    num_cols = (
        [
            "ndvi2025",
            "ndmi2025",
            "ndvi_trend_5yr",
            "elevation",
            "aspect_sin",
            "aspect_cos",
            "dist_settlement_m",
            "dist_cropland_m",
            "treecover2000",
        ]
        if include_pre_trend
        else list(BASE_NUM_COLS)
    )
    for feat in reversed(v3_feature_cols):
        if feat == "msavi2025":
            num_cols.insert(2, feat)
    for feat in v3_feature_cols:
        if feat != "msavi2025":
            num_cols.append(feat)

    train_df = prepare_dataframe(
        raw_train,
        include_pre_trend=include_pre_trend,
        v3_feature_cols=v3_feature_cols,
    )
    if raw_eval is not None:
        eval_df = prepare_dataframe(
            raw_eval,
            include_pre_trend=include_pre_trend,
            v3_feature_cols=v3_feature_cols,
        )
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
    if args.use_v3_features or args.biome_stratified:
        payload["version"] = "phase5_2025_v3_biome_stratified"

    if args.biome_stratified:
        biome_models: dict[str, Any] = {}
        biome_eval_summary: dict[str, Any] = {}
        for biome in sorted(train_df["biome_group"].astype(str).unique()):
            b_tr = train_df[train_df["biome_group"] == biome]
            b_ev = eval_df[eval_df["biome_group"] == biome]
            b_regs = sorted(set(b_tr["region"].astype(str).unique()) & set(b_ev["region"].astype(str).unique()))
            if b_tr["label"].nunique() < 2 or len(b_tr) < 50:
                print(f"[BIOME {biome}] skipped (insufficient class diversity or samples: {len(b_tr)})")
                continue
            print(f"\n=== Intra-Biome Model & LORO-CV: {biome} (regions={b_regs}) ===")
            if len(b_regs) >= 2:
                b_cv, b_cal = evaluate_loro_cv(b_tr, b_ev, num_cols=num_cols, c_reg=args.c_reg)
                if eval_mode == "stratified_training_only":
                    b_cal = {"preferred": "none", "note": "Stratified 50/50 sample only."}
            else:
                b_cv = {"note": f"Single stratum ({b_regs[0] if b_regs else 'none'}); spatial LORO unavailable inside biome."}
                b_cal = {"preferred": "none", "note": "Single-region biome; requires >=2 strata for OOF calibration."}
            b_model = SplineLogitModel(num_cols=num_cols, c_reg=args.c_reg).fit(b_tr)
            b_payload = b_model.export_params(b_cv, calibration=b_cal)
            b_payload["version"] = f"phase5_v3_biome_{biome}"
            biome_models[biome] = b_payload
            biome_eval_summary[biome] = b_cv
        if biome_models:
            payload["biome_models"] = biome_models
            cv_summary["per_biome"] = biome_eval_summary

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"[SAVED] Calibrated Phase 4/5 parameters -> {args.out}")

    backtest_report = {
        "model_version": payload["version"],
        "eval_mode": eval_mode,
        "features": num_cols,
        "biome_stratified": bool(args.biome_stratified),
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

#!/usr/bin/env python3
"""
unified_deforestation_ml.py
===========================

Leakage-free lost-forest classifier for deforestation risk mapping.

Trains once and saves one artifact:
    unified_deforestation_model.joblib
        - HistGradientBoostingClassifier -> probability of NDVI loss label

FEATURES (no target leakage):
    ndvi2020, ndwi, qiyalik (pre-loss vegetation, water, and terrain inputs)
    ndvi2025, farq, and label_lost are not classifier features. The label is
    defined from farq, so including farq or post-period ndvi2025 would leak it.

GUARDRAILS:
    - Baseline vegetation/water mask: ndvi2020 >= 0.30 and ndwi <= 0.0.
    - Empty-box guard: aborts predict with a clear message when no pixels remain
      inside the drawn area after masking.
    - Fixed risk scale: risk_score is classifier probability for label_lost * 100.

CLI:
    python unified_deforestation_ml.py train --data-dir . --pixels balanced_export.csv \
        --annual yillik_NDVI.csv --dinamika NDVI_2025_dinamika.csv \
        --model-out unified_deforestation_model.joblib

    python unified_deforestation_ml.py predict --model unified_deforestation_model.joblib \
        --input arslanbob.csv --region-name arslanbob --out-dir ./outputs

Outputs (predict):
    - predictions.csv     exactly 8 columns: lon, lat, ndvi2020, ndvi2025,
                          qiyalik, predicted_label_lost, risk_score, risk_level
    - predictions.geojson same fields as GeoJSON Features for the Workbench map
    - predict_context.json training/context metadata for the Workbench

Notes:
    - The current GEE export has only 2020 and 2025 per-pixel NDVI. It cannot
      support a 2019-2025 per-pixel 2030 time-series forecast.
    - Training requires both label_lost classes after forest/water masking.
      Class weights compensate for modest class-count differences.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.pipeline import Pipeline
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.model_selection import train_test_split
from sklearn.metrics import (
    balanced_accuracy_score,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

FEATURE_COLS = ["ndvi2020", "ndwi", "qiyalik"]
NDVI2020_FOREST_THRESHOLD = 0.30   # baseline forest mask
NDWI_WATER_THRESHOLD = 0.0
RISK_HIGH = 66.67
RISK_MEDIUM = 33.33

REGION_BOUNDS = {
    # [min_lon, min_lat, max_lon, max_lat] degrees
    "arslanbob": [72.90, 41.30, 73.05, 41.42],
    "amirsoy":   [70.05, 41.15, 70.30, 41.40],
    "chimgan":   [70.10, 41.20, 70.40, 41.45],
    "charvak":   [70.00, 41.45, 70.60, 41.75],
}


def _read_csv(path: Path | str | None) -> pd.DataFrame | None:
    if path is None:
        return None
    p = Path(path)
    if not p.exists():
        print(f"[MISSING] {p}")
        return None
    df = pd.read_csv(p, encoding="utf-8-sig")
    df.columns = [str(c).strip() for c in df.columns]
    print(f"[LOADED]  {p.name} -> rows={len(df)}, cols={list(df.columns)}")
    return df


def _standardize_pixel_columns(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    rename_map: dict[str, str] = {}
    for col in out.columns:
        low = col.strip().lower()
        if low in {"lon", "longitude", "x"}:
            rename_map[col] = "lon"
        elif low in {"lat", "latitude", "y"}:
            rename_map[col] = "lat"
        elif low in {"qiyalik", "slope", "slope_deg"}:
            rename_map[col] = "qiyalik"
        elif low in {"farq", "diff", "ndvi_diff", "delta_ndvi"}:
            rename_map[col] = "farq"
        elif low in {"ndvi_2020", "ndvi20"}:
            rename_map[col] = "ndvi2020"
        elif low in {"ndvi_2025", "ndvi25"}:
            rename_map[col] = "ndvi2025"
        elif low in {"ndwi_2020", "ndwi20", "water_index"}:
            rename_map[col] = "ndwi"
        elif low in {"label_lost", "label lost"}:
            rename_map[col] = "label_lost"
    return out.rename(columns=rename_map)


def _annual_trend_slope(df_annual: pd.DataFrame | None) -> float:
    if df_annual is None or not {"yil", "NDVI"}.issubset(df_annual.columns):
        return 0.0
    d = df_annual.dropna(subset=["yil", "NDVI"]).sort_values("yil")
    if len(d) < 2:
        return 0.0
    x = d["yil"].to_numpy(dtype=float)
    y = d["NDVI"].to_numpy(dtype=float)
    slope, _ = np.polyfit(x, y, 1)
    return float(slope)


def _seasonal_drop_amplitude(df_dyn: pd.DataFrame | None) -> float:
    if df_dyn is None or "NDVI" not in df_dyn.columns:
        return 0.0
    vals = pd.to_numeric(df_dyn["NDVI"], errors="coerce").dropna()
    if len(vals) < 2:
        return 0.0
    return float(vals.max() - vals.min())


# ---------------------------------------------------------------------------
# Train
# ---------------------------------------------------------------------------


def train(
    data_dir: Path,
    pixels: Path | None,
    annual: Path | None,
    dinamika: Path | None,
    model_out: Path,
) -> dict:
    data_dir = data_dir.expanduser().resolve()
    model_out = model_out.expanduser().resolve()
    model_out.parent.mkdir(parents=True, exist_ok=True)

    pix_df = _read_csv(pixels) if pixels else None
    if pixels is not None and pix_df is None:
        print(f"[ERROR] Explicit pixel file not found: {pixels}")
        print("        Download the combined lost + healthy CSV, then pass its path to --pixels.")
        sys.exit(1)
    if pixels is None:
        for cand in ["yoqotilgan_piksellar.csv", "arslanbob_pixels_diagnosed.csv"]:
            c = data_dir / cand
            if c.exists():
                pix_df = _read_csv(c)
                pixels = c
                break
    ann_df = _read_csv(annual) if annual else _read_csv(data_dir / "yillik_NDVI.csv")
    dyn_df = _read_csv(dinamika) if dinamika else _read_csv(data_dir / "NDVI_2025_dinamika.csv")

    if pix_df is None:
        print("[ERROR] No pixel CSV found for training. Pass --pixels <file>.")
        sys.exit(1)

    pix_df = _standardize_pixel_columns(pix_df)
    req = {"lon", "lat", "ndvi2020", "ndwi", "qiyalik", "label_lost"}
    missing = req - set(pix_df.columns)
    if missing:
        print(f"[ERROR] Pixel file missing required columns: {sorted(missing)}")
        print(f"        Found columns: {list(pix_df.columns)}")
        print("        Training requires both classes in label_lost (0=healthy, 1=lost).")
        sys.exit(1)

    # Validate labels before any filtering; never infer or proxy training labels.
    before = len(pix_df)
    for col in ["lon", "lat", "ndvi2020", "ndwi", "qiyalik", "label_lost"]:
        pix_df[col] = pd.to_numeric(pix_df[col], errors="coerce")
    if pix_df["label_lost"].isna().any() or not pix_df["label_lost"].isin([0, 1]).all():
        print("[ERROR] label_lost must be present on every row and contain only 0 or 1.")
        sys.exit(1)

    pix_df = pix_df.dropna(subset=["lon", "lat", "ndvi2020", "ndwi", "qiyalik"])
    finite_rows = np.isfinite(pix_df[["lon", "lat", "ndvi2020", "ndwi", "qiyalik"]]).all(axis=1)
    pix_df = pix_df[finite_rows]
    pix_df = pix_df[pix_df["lon"].between(-180, 180) & pix_df["lat"].between(-90, 90)]
    print(f"[CLEAN]   {before} -> {len(pix_df)} valid pixel rows")

    # Use only baseline forest and water conditions; do not filter on post-period NDVI.
    mask = (
        (pix_df["ndvi2020"] >= NDVI2020_FOREST_THRESHOLD)
        & (pix_df["ndwi"] <= NDWI_WATER_THRESHOLD)
    )
    n_masked = int((~mask).sum())
    pix_df = pix_df[mask].copy()
    print(f"[GUARD]   masked {n_masked} non-vegetated/water pixels -> {len(pix_df)} baseline vegetation pixels")

    if len(pix_df) == 0:
        print("[ERROR] No pixels remain after water/bare-soil masking. Train on forested pixels.")
        sys.exit(1)

    class_counts = pix_df["label_lost"].value_counts().reindex([0, 1], fill_value=0)
    n_healthy, n_lost = int(class_counts.loc[0]), int(class_counts.loc[1])
    print(f"[BALANCE] healthy={n_healthy}  lost={n_lost}")
    if n_healthy == 0 or n_lost == 0:
        print("[ERROR] Both label_lost classes must remain after forest/water masking; refusing single-class training.")
        sys.exit(1)
    if min(n_healthy, n_lost) < 2:
        print("[ERROR] Need at least 2 valid pixels per label class for stratified holdout validation.")
        sys.exit(1)
    balanced = max(n_healthy, n_lost) / min(n_healthy, n_lost) <= 1.5

    # Region-level context
    trend_slope = _annual_trend_slope(ann_df)
    seasonal_amp = _seasonal_drop_amplitude(dyn_df)
    print(f"[CTX]     annual trend slope = {trend_slope:.6f} NDVI/year")
    print(f"[CTX]     2025 seasonal drop amplitude = {seasonal_amp:.4f}")

    # Feature matrix (leakage-free: raw inputs only)
    X = pix_df[FEATURE_COLS].copy()

    # Numeric preprocessing: median imputation only; tree models do not need scaling.
    numeric_transformer = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
        ]
    )
    preprocessor = ColumnTransformer(
        transformers=[("num", numeric_transformer, FEATURE_COLS)],
        remainder="drop",
    )

    y = pix_df["label_lost"].to_numpy(dtype=np.int8)
    class_weights = len(y) / (2.0 * class_counts.to_numpy(dtype=float))
    sample_weights = np.where(y == 0, class_weights[0], class_weights[1])

    classifier = HistGradientBoostingClassifier(
        max_iter=300, learning_rate=0.05, max_depth=6, l2_regularization=0.1,
        random_state=42,
    )
    model = Pipeline(steps=[("prep", preprocessor), ("classifier", classifier)])

    Xtr, Xte, ytr, yte, wtr, _ = train_test_split(
        X, y, sample_weights, test_size=0.2, random_state=42, stratify=y
    )
    model.fit(Xtr, ytr, classifier__sample_weight=wtr)
    predicted = model.predict(Xte)
    probabilities = model.predict_proba(Xte)[:, 1]
    metrics = {
        "balanced_accuracy": float(balanced_accuracy_score(yte, predicted)),
        "precision": float(precision_score(yte, predicted, zero_division=0)),
        "recall": float(recall_score(yte, predicted, zero_division=0)),
        "f1": float(f1_score(yte, predicted, zero_division=0)),
        "roc_auc": float(roc_auc_score(yte, probabilities)),
        "validation_method": "stratified random pixel holdout (20%)",
        "validation_warning": "Nearby pixels may be spatially correlated; validate on a separate region or period before deployment.",
    }
    print(
        f"[HGB]     classifier holdout balanced_accuracy={metrics['balanced_accuracy']:.4f} "
        f"precision={metrics['precision']:.4f} recall={metrics['recall']:.4f} "
        f"ROC_AUC={metrics['roc_auc']:.4f}"
    )

    # Refit the deployed model on every valid row, retaining class-balanced weights.
    model.fit(X, y, classifier__sample_weight=sample_weights)

    bundle = {
        "version": 3,
        "feature_cols": FEATURE_COLS,
        "target_col": "label_lost",
        "supervised": True,
        "balanced": balanced,
        "class_weighted": True,
        "classifier": model,
        "class_counts": {"healthy": n_healthy, "lost": n_lost},
        "trend_slope": trend_slope,
        "seasonal_amp": seasonal_amp,
        "metrics": metrics,
        "train_rows": int(len(X)),
        "train_ndvi2020_min": float(pix_df["ndvi2020"].min()),
        "train_ndvi2020_max": float(pix_df["ndvi2020"].max()),
        "train_ndwi_max": float(pix_df["ndwi"].max()),
    }
    joblib.dump(bundle, model_out)
    print(f"[SAVED]   model bundle -> {model_out}")
    return bundle


# ---------------------------------------------------------------------------
# Predict
# ---------------------------------------------------------------------------


def _risk_level(score: float) -> str:
    if score >= RISK_HIGH:
        return "High"
    if score >= RISK_MEDIUM:
        return "Medium"
    return "Low"


def predict(
    model_path: Path,
    input_csv: Path | None,
    region_name: str | None,
    out_dir: Path,
) -> None:
    model_path = model_path.expanduser().resolve()
    out_dir = out_dir.expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    bundle = joblib.load(model_path)
    if bundle.get("version") != 3 or bundle.get("target_col") != "label_lost":
        print("[ERROR] Model bundle is not the current label_lost classifier. Retrain it with this script.")
        sys.exit(1)
    feature_cols = bundle["feature_cols"]
    classifier = bundle["classifier"]
    trend_slope = bundle.get("trend_slope", 0.0)
    seasonal_amp = bundle.get("seasonal_amp", 0.0)

    region = (region_name or "").strip().lower()
    bounds = REGION_BOUNDS.get(region)

    if input_csv is None:
        print("[ERROR] --input is required for predict.")
        sys.exit(1)
    inp = _read_csv(input_csv)
    if inp is None:
        sys.exit(1)
    inp = _standardize_pixel_columns(inp)

    req = {"lon", "lat", "ndvi2020", "ndvi2025", "ndwi", "qiyalik"}
    missing = req - set(inp.columns)
    if missing:
        print(f"[ERROR] Input file missing columns: {sorted(missing)}")
        sys.exit(1)

    before = len(inp)
    for col in req:
        inp[col] = pd.to_numeric(inp[col], errors="coerce")
    inp = inp.dropna(subset=list(req))
    inp = inp[np.isfinite(inp[list(req)]).all(axis=1)]
    inp = inp[inp["lon"].between(-180, 180) & inp["lat"].between(-90, 90)]

    # Area guardrail: region bounds
    if bounds is not None:
        min_lon, min_lat, max_lon, max_lat = bounds
        inp = inp[
            inp["lon"].between(min_lon, max_lon)
            & inp["lat"].between(min_lat, max_lat)
        ]
    print(f"[GUARD]   {before} -> {len(inp)} pixels inside region '{region or 'global'}' bounds")

    # Apply precisely the same baseline forest and NDWI mask as training.
    mask = (
        (inp["ndvi2020"] >= NDVI2020_FOREST_THRESHOLD)
        & (inp["ndwi"] <= NDWI_WATER_THRESHOLD)
    )
    n_masked = int((~mask).sum())
    inp = inp[mask].copy()
    print(f"[MASK]    non-forest/water masked {n_masked} pixels -> {len(inp)} baseline forest pixels")

    if len(inp) == 0:
        print("[ERROR] Empty box: no pixels remain inside the drawn area after masking.")
        print("        Use an area with baseline vegetation (ndvi2020 >= 0.30 and ndwi <= 0).")
        sys.exit(1)

    X = inp[feature_cols].copy()

    lost_probability = classifier.predict_proba(X)[:, 1]
    predicted_label = (lost_probability >= 0.5).astype(np.int8)
    risk_score = np.round(lost_probability * 100.0, 2)
    risk_level = [_risk_level(float(score)) for score in risk_score]

    out = pd.DataFrame(
        {
            "lon": inp["lon"].to_numpy(),
            "lat": inp["lat"].to_numpy(),
            "ndvi2020": inp["ndvi2020"].to_numpy(),
            "ndvi2025": inp["ndvi2025"].to_numpy(),
            "qiyalik": inp["qiyalik"].to_numpy(),
            "predicted_label_lost": predicted_label,
            "risk_score": risk_score,
            "risk_level": risk_level,
        }
    )

    csv_path = out_dir / "predictions.csv"
    out.to_csv(csv_path, index=False)
    print(f"[WRITE]   {csv_path} ({len(out)} rows)")

    geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [float(r["lon"]), float(r["lat"])]},
                "properties": {
                    "ndvi2020": float(r["ndvi2020"]),
                    "ndvi2025": float(r["ndvi2025"]),
                    "qiyalik": float(r["qiyalik"]),
                    "predicted_label_lost": int(r["predicted_label_lost"]),
                    "risk_score": float(r["risk_score"]),
                    "risk_level": str(r["risk_level"]),
                    "region": region or "global",
                },
            }
            for _, r in out.iterrows()
        ],
    }
    gj_path = out_dir / "predictions.geojson"
    gj_path.write_text(json.dumps(geojson, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[WRITE]   {gj_path} ({len(geojson['features'])} features)")

    ctx = {
        "region": region or "global",
        "model": model_path.name,
        "trend_slope": trend_slope,
        "seasonal_amp": seasonal_amp,
        "supervised": True,
        "balanced": bool(bundle.get("balanced", False)),
        "class_weighted": bool(bundle.get("class_weighted", False)),
        "class_counts": bundle.get("class_counts", {}),
        "prediction_semantics": "Probability of the observed label_lost class, not a future-year forecast.",
        "train_rows": bundle.get("train_rows"),
        "metrics": bundle.get("metrics", {}),
        "feature_cols": feature_cols,
        "bounds": bounds,
        "n_predictions": len(out),
        "masked_nonforest_water": n_masked,
    }
    (out_dir / "predict_context.json").write_text(
        json.dumps(ctx, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"[WRITE]   {out_dir / 'predict_context.json'}")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Unified deforestation ML: train once, predict anywhere (leakage-free)."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_train = sub.add_parser("train", help="Train and save the unified model bundle.")
    p_train.add_argument("--data-dir", type=str, default=".", help="Folder containing input CSVs")
    p_train.add_argument("--pixels", type=str, default=None, help="Labeled pixel CSV requiring label_lost, ndwi, ndvi2020, qiyalik, lon, lat")
    p_train.add_argument("--annual", type=str, default=None, help="Annual NDVI CSV (yil,NDVI)")
    p_train.add_argument("--dinamika", type=str, default=None, help="2025 dinamika CSV (sana,NDVI)")
    p_train.add_argument("--model-out", type=str, default="unified_deforestation_model.joblib", help="Output joblib path")

    p_pred = sub.add_parser("predict", help="Run inference and write CSV/GeoJSON outputs.")
    p_pred.add_argument("--model", type=str, required=True, help="Path to unified_deforestation_model.joblib")
    p_pred.add_argument("--input", type=str, required=True, help="Input pixel CSV to score")
    p_pred.add_argument("--region-name", type=str, default=None, help="Region: arslanbob | amirsoy | chimgan | charvak")
    p_pred.add_argument("--out-dir", type=str, default="./outputs", help="Output folder")

    args = parser.parse_args()

    if args.command == "train":
        train(
            data_dir=Path(args.data_dir),
            pixels=Path(args.pixels) if args.pixels else None,
            annual=Path(args.annual) if args.annual else None,
            dinamika=Path(args.dinamika) if args.dinamika else None,
            model_out=Path(args.model_out),
        )
    elif args.command == "predict":
        predict(
            model_path=Path(args.model),
            input_csv=Path(args.input),
            region_name=args.region_name,
            out_dir=Path(args.out_dir),
        )


if __name__ == "__main__":
    main()

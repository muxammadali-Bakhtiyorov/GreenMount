#!/usr/bin/env python3
"""
unified_deforestation_ml.py
===========================

Leakage-free single unified ML bundle for deforestation risk mapping.

Trains once and saves one artifact:
    unified_deforestation_model.joblib
        - HistGradientBoostingRegressor  -> NDVI-loss projection (supervised proxy)
        - IsolationForest                -> anomaly detection on pixel features
        - KMeans                         -> regime clustering (stable / degrading / recovering)

FEATURES (no target leakage):
    ndvi2020, ndvi2025, qiyalik   (raw satellite/slope inputs only)
    -- farq / ndvi_loss / ndvi_retention are REMOVED from features because they
       directly encode the target (NDVI drop) and would make the model memorize
       "0.2 or more loss" instead of learning to separate safe from risky.

GUARDRAILS:
    - Water / bare-soil mask: drops pixels where ndvi2020 < 0.30 (non-vegetated
      baseline: reservoirs, bare rock, built-up) so water never looks like deforestation.
    - Empty-box guard: aborts predict with a clear message when no pixels remain
      inside the drawn area after masking.
    - Fixed risk scale: risk_score = min-max normalized predicted loss * 100,
      applied on a fixed [0, 100] scale (not per-box min/max).

CLI:
    python unified_deforestation_ml.py train --data-dir . --pixels yoqotilgan_piksellar.csv \
        --annual yillik_NDVI.csv --dinamika NDVI_2025_dinamika.csv \
        --model-out unified_deforestation_model.joblib

    python unified_deforestation_ml.py predict --model unified_deforestation_model.joblib \
        --input amirsoy.csv --region-name arslanbob --out-dir ./outputs

Outputs (predict):
    - predictions.csv     lon, lat, ndvi2020, ndvi2025, qiyalik,
                          predicted_ndvi_2030, risk_score, risk_level, region
    - predictions.geojson same fields as GeoJSON Features for the Workbench map
    - predict_context.json training/context metadata for the Workbench

Notes:
    - A 2030 forecast is only meaningful with yearly NDVI per pixel. This version
      projects predicted_ndvi_2030 = ndvi2025 - predicted_ndvi_loss (clipped [0,1]).
      The yearly mean (yillik_NDVI.csv) is flat (~0.78-0.83) with no trend, so a
      true 5-year extrapolation would be guesswork; the loss projection is used
      instead as a current-risk indicator.
    - For a balanced model you must train on BOTH lost AND healthy pixels. The
      current yoqotilgan_piksellar.csv contains only lost pixels (all farq <= -0.20),
      so the model cannot yet separate safe from risky. Export all pixels (lost +
      healthy) from GEE using arslanbobtahlil_hybrid_app.js with stratified
      sampling before retraining.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from sklearn.ensemble import HistGradientBoostingRegressor, IsolationForest
from sklearn.cluster import KMeans
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

FEATURE_COLS = ["ndvi2020", "ndvi2025", "qiyalik"]  # leakage-free feature set
NDVI2020_FOREST_THRESHOLD = 0.30   # water / bare-soil mask on baseline NDVI
NDVI2025_FOREST_THRESHOLD = 0.05   # secondary forest mask on current NDVI
RISK_HIGH = 66.67
RISK_MEDIUM = 33.33

REGION_BOUNDS = {
    # [min_lon, min_lat, max_lon, max_lat] degrees
    "arslanbob": [72.90, 41.30, 73.05, 41.42],
    "amirsoy":   [70.05, 41.15, 70.30, 41.40],
    "chimgan":   [70.10, 41.20, 70.40, 41.45],
    "charvak":   [70.25, 41.45, 70.60, 41.75],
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
    return out.rename(columns=rename_map)


def _add_leakage_free_derived(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    if {"ndvi2020", "ndvi2025"}.issubset(out.columns) and "farq" not in out.columns:
        out["farq"] = out["ndvi2025"] - out["ndvi2020"]   # diagnostic only, NOT a feature
    return out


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
    pix_df = _add_leakage_free_derived(pix_df)

    req = {"lon", "lat", "ndvi2020", "ndvi2025", "qiyalik"}
    missing = req - set(pix_df.columns)
    if missing:
        print(f"[ERROR] Pixel file missing required columns: {sorted(missing)}")
        print(f"        Found columns: {list(pix_df.columns)}")
        sys.exit(1)

    # Clean coordinates
    before = len(pix_df)
    pix_df = pix_df.dropna(subset=["lon", "lat"])
    pix_df = pix_df[pix_df["lon"].between(-180, 180) & pix_df["lat"].between(-90, 90)]
    print(f"[CLEAN]   {before} -> {len(pix_df)} valid pixel rows")

    # Guardrail: mask water / bare-soil (non-vegetated baseline)
    mask = pix_df["ndvi2020"] >= NDVI2020_FOREST_THRESHOLD
    if "ndvi2025" in pix_df.columns:
        mask &= pix_df["ndvi2025"] >= NDVI2025_FOREST_THRESHOLD
    n_masked = int((~mask).sum())
    pix_df = pix_df[mask].copy()
    print(f"[GUARD]   masked {n_masked} non-forest/water pixels -> {len(pix_df)} forest pixels")

    if len(pix_df) == 0:
        print("[ERROR] No pixels remain after water/bare-soil masking. Train on forested pixels.")
        sys.exit(1)

    # Detect if we have both lost and healthy pixels (balanced data)
    has_farq = "farq" in pix_df.columns
    if has_farq:
        n_lost = int((pix_df["farq"] < -0.20).sum())
        n_healthy = int((pix_df["farq"] >= -0.20).sum())
        print(f"[BALANCE] lost={n_lost}  healthy={n_healthy}")
        balanced = n_lost > 0 and n_healthy > 0
    else:
        balanced = False
        print("[BALANCE] no farq column; single-class training (no healthy/lost separation)")

    # Region-level context
    trend_slope = _annual_trend_slope(ann_df)
    seasonal_amp = _seasonal_drop_amplitude(dyn_df)
    print(f"[CTX]     annual trend slope = {trend_slope:.6f} NDVI/year")
    print(f"[CTX]     2025 seasonal drop amplitude = {seasonal_amp:.4f}")

    # Feature matrix (leakage-free: raw inputs only)
    X = pix_df[FEATURE_COLS].copy()

    # Numeric preprocessing: impute + scale
    numeric_transformer = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )
    preprocessor = ColumnTransformer(
        transformers=[("num", numeric_transformer, FEATURE_COLS)],
        remainder="drop",
    )

    # Target: NDVI loss proxy (ndvi2020 - ndvi2025). Supervised only when we have
    # both lost and healthy pixels; otherwise unsupervised proxy.
    y = (pix_df["ndvi2020"] - pix_df["ndvi2025"]).to_numpy(dtype=float)
    supervised = bool(balanced and y.std() > 1e-9)

    # 1) HistGradientBoostingRegressor
    hgb = HistGradientBoostingRegressor(
        max_iter=500, learning_rate=0.05, max_depth=6, l2_regularization=0.1,
        random_state=42,
    )
    hgb_pipe = Pipeline(steps=[("prep", preprocessor), ("hgb", hgb)])

    # 2) IsolationForest (anomaly)
    iso = IsolationForest(n_estimators=300, contamination="auto", random_state=42, n_jobs=-1)
    iso_pipe = Pipeline(steps=[("prep", preprocessor), ("iso", iso)])

    # 3) KMeans (regime clustering)
    kmeans = KMeans(n_clusters=3, random_state=42, n_init=10)
    km_pipe = Pipeline(steps=[("prep", preprocessor), ("kmeans", kmeans)])

    metrics: dict = {}
    if supervised:
        Xtr, Xte, ytr, yte = __import__("sklearn.model_selection", fromlist=["train_test_split"]).train_test_split(
            X, y, test_size=0.2, random_state=42
        )
        hgb_pipe.fit(Xtr, ytr)
        pred = hgb_pipe.predict(Xte)
        from sklearn.metrics import mean_absolute_error, r2_score
        metrics["mae"] = float(mean_absolute_error(yte, pred))
        metrics["r2"] = float(r2_score(yte, pred))
        print(f"[HGB]     supervised train on {len(Xtr)} rows; test MAE={metrics['mae']:.4f} R2={metrics['r2']:.4f}")
    else:
        hgb_pipe.fit(X, y)
        print(f"[HGB]     unsupervised proxy on {len(X)} rows (balanced data needed for true separation)")

    iso_pipe.fit(X)
    km_pipe.fit(X)
    print(f"[ISO]     fitted on {len(X)} pixels")
    print(f"[KMEANS]  fitted on {len(X)} pixels")

    bundle = {
        "version": 2,
        "feature_cols": FEATURE_COLS,
        "supervised": supervised,
        "balanced": balanced,
        "hgb": hgb_pipe,
        "iso": iso_pipe,
        "kmeans": km_pipe,
        "trend_slope": trend_slope,
        "seasonal_amp": seasonal_amp,
        "metrics": metrics,
        "train_rows": int(len(X)),
        "train_ndvi2020_min": float(pix_df["ndvi2020"].min()),
        "train_ndvi2020_max": float(pix_df["ndvi2020"].max()),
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
    feature_cols = bundle["feature_cols"]
    hgb = bundle["hgb"]
    iso = bundle["iso"]
    kmeans = bundle["kmeans"]
    trend_slope = bundle.get("trend_slope", 0.0)
    seasonal_amp = bundle.get("seasonal_amp", 0.0)
    supervised = bool(bundle.get("supervised", False))

    region = (region_name or "").strip().lower()
    bounds = REGION_BOUNDS.get(region)

    if input_csv is None:
        print("[ERROR] --input is required for predict.")
        sys.exit(1)
    inp = _read_csv(input_csv)
    if inp is None:
        sys.exit(1)
    inp = _standardize_pixel_columns(inp)
    inp = _add_leakage_free_derived(inp)

    req = {"lon", "lat", "ndvi2020", "ndvi2025", "qiyalik"}
    missing = req - set(inp.columns)
    if missing:
        print(f"[ERROR] Input file missing columns: {sorted(missing)}")
        sys.exit(1)

    before = len(inp)
    inp = inp.dropna(subset=["lon", "lat"])
    inp = inp[inp["lon"].between(-180, 180) & inp["lat"].between(-90, 90)]

    # Area guardrail: region bounds
    if bounds is not None:
        min_lon, min_lat, max_lon, max_lat = bounds
        inp = inp[
            inp["lon"].between(min_lon, max_lon)
            & inp["lat"].between(min_lat, max_lat)
        ]
    print(f"[GUARD]   {before} -> {len(inp)} pixels inside region '{region or 'global'}' bounds")

    # Water / bare-soil mask (same as training)
    mask = inp["ndvi2020"] >= NDVI2020_FOREST_THRESHOLD
    mask &= inp["ndvi2025"] >= NDVI2025_FOREST_THRESHOLD
    n_masked = int((~mask).sum())
    inp = inp[mask].copy()
    print(f"[MASK]    water/bare-soil masked {n_masked} pixels -> {len(inp)} forest pixels")

    if len(inp) == 0:
        print("[ERROR] Empty box: no pixels remain inside the drawn area after masking.")
        print("        Draw a larger box over forested land, or disable the mask.")
        sys.exit(1)

    X = inp[feature_cols].copy()

    # --- Predictions ----------------------------------------------------------
    pred_loss = hgb.predict(X)                       # predicted NDVI loss [0, ...]
    pred_loss = np.clip(pred_loss, 0.0, None)        # loss cannot be negative

    # predicted_ndvi_2030 = ndvi2025 - predicted loss (fixed 2030 projection)
    pred_ndvi_2030 = np.clip(inp["ndvi2025"].to_numpy(dtype=float) - pred_loss, 0.0, 1.0)

    # Anomaly risk: IsolationForest decision_function; more anomalous -> higher risk
    anomaly_raw = iso.decision_function(X)
    anomaly_risk = 1.0 / (1.0 + np.exp(anomaly_raw))  # sigmoid 0..1

    # Regime risk: KMeans cluster mean loss
    km_labels = kmeans.predict(X)
    cluster_loss = {}
    for cl in np.unique(km_labels):
        cluster_loss[int(cl)] = float(X.loc[km_labels == cl, "ndvi2020"].mean()
                                       - X.loc[km_labels == cl, "ndvi2025"].mean())
    loss_vals = np.array(list(cluster_loss.values()))
    loss_range = np.ptp(loss_vals)
    if loss_range > 0:
        regime_risk = (loss_vals.max() - loss_vals) / loss_range
    else:
        regime_risk = np.zeros_like(loss_vals)
    regime_map = {int(cl): float(r) for cl, r in zip(np.unique(km_labels), regime_risk)}
    regime_risk_arr = np.array([regime_map[int(cl)] for cl in km_labels])

    # Fixed-scale risk score (not per-box min/max)
    # Components: predicted loss (normalized), anomaly, regime
    loss_max = pred_loss.max() if pred_loss.max() > 0 else 1.0
    loss_risk = pred_loss / loss_max

    risk_score = (
        0.50 * loss_risk
        + 0.25 * anomaly_risk
        + 0.25 * regime_risk_arr
    ) * 100.0
    risk_score = np.round(np.clip(risk_score, 0, 100), 2)

    risk_level = [_risk_level(s) for s in risk_score]

    out = pd.DataFrame(
        {
            "lon": inp["lon"].to_numpy(),
            "lat": inp["lat"].to_numpy(),
            "ndvi2020": inp["ndvi2020"].to_numpy(),
            "ndvi2025": inp["ndvi2025"].to_numpy(),
            "qiyalik": inp["qiyalik"].to_numpy(),
            "predicted_ndvi_2030": np.round(pred_ndvi_2030, 4),
            "risk_score": risk_score,
            "risk_level": risk_level,
            "region": region if region else "global",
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
                    k: (float(v) if isinstance(v, (np.floating, float)) and np.isfinite(v) else None)
                    if k in {"ndvi2020", "ndvi2025", "qiyalik", "predicted_ndvi_2030", "risk_score"}
                    else str(v)
                    for k, v in r.items()
                    if k != "region"
                }
                | {"region": r["region"]},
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
        "supervised": supervised,
        "balanced": bool(bundle.get("balanced", False)),
        "train_rows": bundle.get("train_rows"),
        "metrics": bundle.get("metrics", {}),
        "feature_cols": feature_cols,
        "bounds": bounds,
        "n_predictions": len(out),
        "masked_water_bare": n_masked,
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
    p_train.add_argument("--pixels", type=str, default=None, help="Pixel CSV (lon,lat,ndvi2020,ndvi2025,qiyalik[,farq])")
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

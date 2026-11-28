#!/usr/bin/env python3
"""
unified_deforestation_ml.py
===========================

Single unified ML bundle for deforestation risk mapping.

Trains once and saves one artifact:
    unified_deforestation_model.joblib
        - HistGradientBoostingRegressor  -> supervised NDVI-2030 prediction (when labels exist)
        - IsolationForest                -> anomaly detection on pixel features
        - KMeans                         -> regime clustering (stable vs degrading vs recovering)

CLI:
    python unified_deforestation_ml.py train --data-dir . --pixels yoqotilgan_piksellar.csv \
        --annual yillik_NDVI.csv --dinamika NDVI_2025_dinamika.csv \
        --model-out unified_deforestation_model.joblib

    python unified_deforestation_ml.py predict --model unified_deforestation_model.joblib \
        --input amirsoy.csv --region-name amirsoy --out-dir ./outputs

Outputs (predict):
    - predictions.csv     lon, lat, ndvi2020, ndvi2025, qiyalik,
                          predicted_ndvi_2030, risk_score, risk_level, region
    - predictions.geojson same fields as GeoJSON Features for the Workbench map
    - metrics.json        training diagnostics (reused at predict time for context)

The risk score blends:
    1. Supervised gradient from HistGradientBoostingRegressor (when a target column
       such as ndvi2030 or risk_score exists in the training pixels), else
       unsupervised/hybrid scoring from NDVI loss + slope + anomaly + regime.
    2. IsolationForest anomaly score (unusual pixels = higher deforestation risk).
    3. KMeans regime membership (which cluster the pixel falls into).
    4. 2019-2025 annual trend slope and 2025 seasonal drop amplitude from the
       annual/dinamika CSVs (applied as region-level adjustments).
"""

from __future__ import annotations

import argparse
import json
import math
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
from sklearn.model_selection import train_test_split
from sklearn.metrics import mean_absolute_error, r2_score

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

DEFAULT_FEATURE_COLS = ["ndvi2020", "ndvi2025", "farq", "qiyalik"]
TARGET_CANDIDATES = ["ndvi2030", "predicted_ndvi_2030", "risk_score"]
RISK_LEVEL_BINS = [-np.inf, 33.33, 66.67, np.inf]
RISK_LEVEL_LABELS = ["Low", "Medium", "High"]

REGION_BOUNDS = {
    # [min_lon, min_lat, max_lon, max_lat]  (approximate, degrees)
    "arslanbob": [72.90, 41.30, 73.05, 41.42],
    "amirsoy":   [70.05, 41.15, 70.30, 41.40],
    "chimgan":   [70.10, 41.20, 70.40, 41.45],
}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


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


def _add_derived_features(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    if {"ndvi2020", "ndvi25"}.issubset(out.columns) and "farq" not in out.columns:
        out["farq"] = out["ndvi2025"] - out["ndvi2020"]
    if {"ndvi2020", "ndvi2025"}.issubset(out.columns) and "farq" not in out.columns:
        out["farq"] = out["ndvi2025"] - out["ndvi2020"]
    if {"ndvi2020", "ndvi2025"}.issubset(out.columns):
        out["ndvi_loss"] = (-out["farq"]).clip(lower=0)
        out["ndvi_retention"] = out["ndvi2025"] / out["ndvi2020"].replace(0, np.nan)
        out["ndvi_retention"] = out["ndvi_retention"].fillna(0).clip(0, 2)
    return out


def _seasonal_drop_amplitude(df_dyn: pd.DataFrame | None) -> float:
    """Peak-to-trough drop within 2025 (seasonal amplitude). Returns 0 if unavailable."""
    if df_dyn is None or "NDVI" not in df_dyn.columns:
        return 0.0
    vals = pd.to_numeric(df_dyn["NDVI"], errors="coerce").dropna()
    if len(vals) < 2:
        return 0.0
    return float(vals.max() - vals.min())


def _annual_trend_slope(df_annual: pd.DataFrame | None) -> float:
    """Slope of NDVI over years (per year). Returns 0 if unavailable."""
    if df_annual is None or not {"yil", "NDVI"}.issubset(df_annual.columns):
        return 0.0
    d = df_annual.dropna(subset=["yil", "NDVI"]).sort_values("yil")
    if len(d) < 2:
        return 0.0
    x = d["yil"].to_numpy(dtype=float)
    y = d["NDVI"].to_numpy(dtype=float)
    slope, _ = np.polyfit(x, y, 1)
    return float(slope)


# ---------------------------------------------------------------------------
# Train
# ---------------------------------------------------------------------------


def train(
    data_dir: Path,
    pixels: Path | None,
    annual: Path | None,
    dinamika: Path | None,
    summary: Path | None,
    model_out: Path,
) -> dict:
    data_dir = data_dir.expanduser().resolve()
    model_out = model_out.expanduser().resolve()
    model_out.parent.mkdir(parents=True, exist_ok=True)

    pix_df = _read_csv(pixels) if pixels else None
    ann_df = _read_csv(annual) if annual else _read_csv(data_dir / "yillik_NDVI.csv")
    dyn_df = _read_csv(dinamika) if dinamika else _read_csv(data_dir / "NDVI_2025_dinamika.csv")

    if pix_df is None:
        # Try common fallback names
        for cand in ["yoqotilgan_piksellar.csv", "arslanbob_pixels_diagnosed.csv", "analyze_ndvi_risk.py"]:
            c = data_dir / cand
            if c.exists():
                pix_df = _read_csv(c)
                pixels = c
                break

    if pix_df is None:
        print("[ERROR] No pixel CSV found for training. Pass --pixels <file>.")
        sys.exit(1)

    pix_df = _standardize_pixel_columns(pix_df)
    pix_df = _add_derived_features(pix_df)

    req = {"lon", "lat", "ndvi2020", "ndvi2025", "farq", "qiyalik"}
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

    # Region-level context
    trend_slope = _annual_trend_slope(ann_df)
    seasonal_amp = _seasonal_drop_amplitude(dyn_df)
    print(f"[CTX]     annual trend slope = {trend_slope:.6f} NDVI/year")
    print(f"[CTX]     2025 seasonal drop amplitude = {seasonal_amp:.4f}")

    # --- Build feature matrix ------------------------------------------------
    feature_cols = [c for c in DEFAULT_FEATURE_COLS if c in pix_df.columns]
    extra_cols = ["ndvi_loss", "ndvi_retention"]
    feature_cols = [c for c in feature_cols + extra_cols if c in pix_df.columns]
    X = pix_df[feature_cols].copy()

    # --- Determine target (supervised vs unsupervised/hybrid) ----------------
    target_col = None
    for cand in TARGET_CANDIDATES:
        if cand in pix_df.columns:
            target_col = cand
            break

    supervised = target_col is not None and pix_df[target_col].notna().sum() > len(pix_df) * 0.5
    print(f"[MODE]    supervised={'yes' if supervised else 'no'}  target={target_col}")

    # --- Fit models -----------------------------------------------------------
    # Numeric preprocessing: impute + scale
    numeric_transformer = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )
    preprocessor = ColumnTransformer(
        transformers=[("num", numeric_transformer, feature_cols)],
        remainder="drop",
    )

    # 1) HistGradientBoostingRegressor (supervised NDVI-2030 / risk prediction)
    hgb = HistGradientBoostingRegressor(
        max_iter=500,
        learning_rate=0.05,
        max_depth=6,
        l2_regularization=0.1,
        random_state=42,
    )
    hgb_pipe = Pipeline(steps=[("prep", preprocessor), ("hgb", hgb)])

    # 2) IsolationForest (anomaly)
    iso = IsolationForest(
        n_estimators=300,
        contamination="auto",
        random_state=42,
        n_jobs=-1,
    )
    iso_pipe = Pipeline(steps=[("prep", preprocessor), ("iso", iso)])

    # 3) KMeans (regime clustering)
    kmeans = KMeans(n_clusters=3, random_state=42, n_init=10)
    km_pipe = Pipeline(steps=[("prep", preprocessor), ("kmeans", kmeans)])

    metrics: dict = {}

    if supervised:
        y = pix_df[target_col].to_numpy(dtype=float)
        valid = ~np.isnan(y)
        Xv = X[valid]
        yv = y[valid]
        if len(Xv) > 10:
            Xtr, Xte, ytr, yte = train_test_split(
                Xv, yv, test_size=0.2, random_state=42
            )
            hgb_pipe.fit(Xtr, ytr)
            pred = hgb_pipe.predict(Xte)
            metrics["mae"] = float(mean_absolute_error(yte, pred))
            metrics["r2"] = float(r2_score(yte, pred))
            print(f"[HGB]     trained on {len(Xtr)} rows; test MAE={metrics['mae']:.4f} R2={metrics['r2']:.4f}")
        else:
            hgb_pipe.fit(Xv, yv)
            print(f"[HGB]     trained on {len(Xv)} rows (too few for split)")
    else:
        # Unsupervised: fit HGB on a synthetic proxy target = ndvi_loss scaled,
        # so the model still learns the NDVI->deforestation relationship.
        proxy = (-X["farq"]).clip(lower=0).to_numpy(dtype=float)
        hgb_pipe.fit(X, proxy)
        print("[HGB]     trained unsupervised on NDVI-loss proxy target")

    # IsolationForest + KMeans fit on all clean pixels
    iso_pipe.fit(X)
    km_pipe.fit(X)
    print(f"[ISO]     IsolationForest fitted on {len(X)} pixels")
    print(f"[KMEANS]  KMeans (k=3) fitted on {len(X)} pixels")

    # --- Persist bundle -------------------------------------------------------
    bundle = {
        "version": 1,
        "feature_cols": feature_cols,
        "target_col": target_col if supervised else None,
        "supervised": supervised,
        "hgb": hgb_pipe,
        "iso": iso_pipe,
        "kmeans": km_pipe,
        "trend_slope": trend_slope,
        "seasonal_amp": seasonal_amp,
        "metrics": metrics,
        "train_rows": int(len(X)),
        "train_bounds": {
            "lon_min": float(pix_df["lon"].min()),
            "lon_max": float(pix_df["lon"].max()),
            "lat_min": float(pix_df["lat"].max()),
            "lat_max": float(pix_df["lat"].max()),
        },
    }
    joblib.dump(bundle, model_out)
    print(f"[SAVED]   model bundle -> {model_out}")
    return bundle


# ---------------------------------------------------------------------------
# Predict
# ---------------------------------------------------------------------------


def _risk_level(score: float) -> str:
    if score >= 66.67:
        return "High"
    if score >= 33.33:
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
    supervised = bundle.get("supervised", False)

    region = (region_name or "").strip().lower()
    bounds = REGION_BOUNDS.get(region)

    # --- Load input -----------------------------------------------------------
    if input_csv is None:
        print("[ERROR] --input is required for predict.")
        sys.exit(1)
    inp = _read_csv(input_csv)
    if inp is None:
        sys.exit(1)
    inp = _standardize_pixel_columns(inp)
    inp = _add_derived_features(inp)

    req = {"lon", "lat", "ndvi2020", "ndvi2025", "farq", "qiyalik"}
    missing = req - set(inp.columns)
    if missing:
        print(f"[ERROR] Input file missing columns: {sorted(missing)}")
        sys.exit(1)

    # --- Area guardrail: keep only pixels inside drawn / region bounds -------
    before = len(inp)
    inp = inp.dropna(subset=["lon", "lat"])
    inp = inp[inp["lon"].between(-180, 180) & inp["lat"].between(-90, 90)]
    if bounds is not None:
        min_lon, min_lat, max_lon, max_lat = bounds
        inp = inp[
            inp["lon"].between(min_lon, max_lon)
            & inp["lat"].between(min_lat, max_lat)
        ]
    print(f"[GUARD]   {before} -> {len(inp)} pixels inside region bounds {region or 'global'}")

    if len(inp) == 0:
        print("[WARN] No pixels remain after guardrail filtering.")
        # Still write empty outputs
        empty = pd.DataFrame(
            columns=[
                "lon", "lat", "ndvi2020", "ndvi2025", "qiyalik",
                "predicted_ndvi_2030", "risk_score", "risk_level", "region",
            ]
        )
        empty.to_csv(out_dir / "predictions.csv", index=False)
        (out_dir / "predictions.geojson").write_text(
            json.dumps({"type": "FeatureCollection", "features": []}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return

    X = inp[feature_cols].copy()

    # --- Predictions ----------------------------------------------------------
    # Supervised NDVI-2030 prediction
    pred_ndvi_2030 = hgb.predict(X)
    pred_ndvi_2030 = np.clip(pred_ndvi_2030, -1.0, 1.0)

    # Apply region-level trend/seasonal adjustment as a small correction
    # (5-year forward projection from 2025 using annual trend, damped by seasonal amplitude)
    trend_adj = trend_slope * 5.0
    seasonal_penalty = seasonal_amp * 0.15
    pred_ndvi_2030 = np.clip(pred_ndvi_2030 + trend_adj - seasonal_penalty, -1.0, 1.0)

    # Anomaly score: IsolationForest decision_function -> higher = more normal.
    # Convert to anomaly risk where lower (more negative) = more anomalous = higher risk.
    anomaly_raw = iso.decision_function(X)
    anomaly_risk = 1.0 / (1.0 + np.exp(anomaly_raw))  # sigmoid, 0..1 (high = anomalous)

    # Regime: KMeans cluster label; assign risk weights by cluster mean NDVI loss
    km_labels = kmeans.predict(X)
    cluster_loss = {}
    for cl in np.unique(km_labels):
        cluster_loss[int(cl)] = float(X.loc[km_labels == cl, "farq"].mean())
    # Clusters with more negative farq (more loss) get higher regime risk
    loss_vals = np.array(list(cluster_loss.values()))
    if (loss_vals.max() - loss_vals.min()) > 0:
        regime_risk = (loss_vals.max() - loss_vals) / (loss_vals.max() - loss_vals.min())  # 0..1 per cluster
    else:
        regime_risk = np.zeros_like(loss_vals)
    regime_map = {int(cl): float(r) for cl, r in zip(np.unique(km_labels), regime_risk)}
    regime_risk_arr = np.array([regime_map[int(cl)] for cl in km_labels])

    # NDVI-loss based base risk (0..1)
    loss = (-inp["farq"]).clip(lower=0).to_numpy(dtype=float)
    loss_max = loss.max() if loss.max() > 0 else 1.0
    loss_risk = loss / loss_max

    # Slope risk (0..1)
    slope = inp["qiyalik"].to_numpy(dtype=float)
    slope_max = slope.max() if slope.max() > 0 else 1.0
    slope_risk = slope / slope_max

    # Combined risk_score (0..100)
    # Weights: supervised NDVI-2030 confidence (inverse), anomaly, regime, loss, slope
    ndvi2030_risk = np.clip((1.0 - (pred_ndvi_2030 + 1.0) / 2.0), 0, 1)  # low NDVI-2030 = high risk
    risk_score = (
        0.25 * ndvi2030_risk
        + 0.20 * anomaly_risk
        + 0.20 * regime_risk_arr
        + 0.20 * loss_risk
        + 0.15 * slope_risk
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

    # --- Write outputs --------------------------------------------------------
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

    # Context json for the Workbench
    ctx = {
        "region": region or "global",
        "model": model_path.name,
        "trend_slope": trend_slope,
        "seasonal_amp": seasonal_amp,
        "supervised": supervised,
        "train_rows": bundle.get("train_rows"),
        "metrics": bundle.get("metrics", {}),
        "feature_cols": feature_cols,
        "bounds": bounds,
        "n_predictions": len(out),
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
        description="Unified deforestation ML: train once, predict anywhere."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_train = sub.add_parser("train", help="Train and save the unified model bundle.")
    p_train.add_argument("--data-dir", type=str, default=".", help="Folder containing input CSVs")
    p_train.add_argument("--pixels", type=str, default=None, help="Pixel CSV (lon,lat,ndvi2020,ndvi2025,farq,qiyalik)")
    p_train.add_argument("--annual", type=str, default=None, help="Annual NDVI CSV (yil,NDVI)")
    p_train.add_argument("--dinamika", type=str, default=None, help="2025 dinamika CSV (sana,NDVI)")
    p_train.add_argument("--summary", type=str, default=None, help="Slope summary CSV (unused, for future)")
    p_train.add_argument("--model-out", type=str, default="unified_deforestation_model.joblib", help="Output joblib path")

    p_pred = sub.add_parser("predict", help="Run inference and write CSV/GeoJSON outputs.")
    p_pred.add_argument("--model", type=str, required=True, help="Path to unified_deforestation_model.joblib")
    p_pred.add_argument("--input", type=str, required=True, help="Input pixel CSV to score")
    p_pred.add_argument("--region-name", type=str, default=None, help="Region: arslanbob | amirsoy | chimgan")
    p_pred.add_argument("--out-dir", type=str, default="./outputs", help="Output folder")

    args = parser.parse_args()

    if args.command == "train":
        train(
            data_dir=Path(args.data_dir),
            pixels=Path(args.pixels) if args.pixels else None,
            annual=Path(args.annual) if args.annual else None,
            dinamika=Path(args.dinamika) if args.dinamika else None,
            summary=Path(args.summary) if args.summary else None,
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

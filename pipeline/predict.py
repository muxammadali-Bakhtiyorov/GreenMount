#!/usr/bin/env python3
"""
predict.py - score pixels and write per-pixel and per-area (grid cell) outputs.

    python predict.py --model model.joblib --input pixels.csv --out-dir outputs
                      [--cell-deg 0.005] [--min-points 3]

Input columns : lon, lat, ndvi2020, ndwi, qiyalik   (ndvi2025 optional, only echoed)
Outputs       : pixels.csv      lon, lat, ndvi2020, ndvi2025, qiyalik, predicted_label_lost, risk_score, risk_level
                cells.geojson   grid-cell polygons (what the map should draw instead of dots)
                summary.json    counts, warnings, status ("ok" | "empty")

Guardrails
  * baseline mask ndvi2020 >= 0.30 and ndwi <= 0 (same as training)
  * empty area  -> empty outputs and status "empty", exit code 0 (no crash)
  * fixed score thresholds (never min/max-scaled per drawn box)
  * out-of-range and far-from-training-area warnings
  * everything vectorised; compact JSON (fast on 100k+ pixels)
"""
from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

RISK_HIGH, RISK_MEDIUM = 66.67, 33.33
FAR_DEG = 0.25  # centroid further than this from every training box => "untested area"
PIXEL_COLS = ["lon", "lat", "ndvi2020", "ndvi2025", "qiyalik", "predicted_label_lost", "risk_score", "risk_level"]
ALIASES = {"slope": "qiyalik", "slope_deg": "qiyalik", "longitude": "lon", "latitude": "lat",
           "ndvi_2020": "ndvi2020", "ndvi_2025": "ndvi2025", "ndwi_2020": "ndwi"}


def level(score: np.ndarray) -> np.ndarray:
    return np.where(score >= RISK_HIGH, "High", np.where(score >= RISK_MEDIUM, "Medium", "Low"))


def write_empty(out: Path, summary: dict) -> None:
    pd.DataFrame(columns=PIXEL_COLS).to_csv(out / "pixels.csv", index=False)
    (out / "cells.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": []}))
    (out / "summary.json").write_text(json.dumps(summary, indent=2))
    print(f"[{summary['status']}] {summary['message']}")


def distance_to_boxes(lon: float, lat: float, boxes: dict) -> float:
    best = np.inf
    for x0, y0, x1, y1 in boxes.values():
        dx = max(x0 - lon, 0, lon - x1)
        dy = max(y0 - lat, 0, lat - y1)
        best = min(best, float(np.hypot(dx, dy)))
    return best


def cells_geojson(px: pd.DataFrame, cell: float, min_points: int) -> tuple[dict, int]:
    cx = np.floor(px["lon"].to_numpy() / cell).astype(np.int64)
    cy = np.floor(px["lat"].to_numpy() / cell).astype(np.int64)
    g = px.assign(cx=cx, cy=cy).groupby(["cx", "cy"])
    agg = g.agg(n=("risk_score", "size"), score=("risk_score", "mean"),
                high=("risk_level", lambda s: float((s == "High").mean())),
                ood=("out_of_range", "mean"), ndvi=("ndvi2020", "median")).reset_index()
    kept = agg[agg["n"] >= min_points].copy()
    dropped = int(len(agg) - len(kept))
    kept["rank_pct"] = kept["score"].rank(pct=True).round(3)
    feats = []
    for r in kept.itertuples(index=False):
        x0, y0 = r.cx * cell, r.cy * cell
        x1, y1 = x0 + cell, y0 + cell
        feats.append({
            "type": "Feature",
            "geometry": {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]},
            "properties": {"risk_score": round(float(r.score), 1), "risk_level": str(level(np.array([r.score]))[0]),
                           "n_pixels": int(r.n), "share_high": round(r.high, 3), "out_of_range_share": round(float(r.ood), 3),
                           "rank_pct": float(r.rank_pct), "median_ndvi2020": round(float(r.ndvi), 3)},
        })
    return {"type": "FeatureCollection", "features": feats}, dropped


def run(model_path: Path, input_csv: Path, out_dir: Path, cell_deg: float, min_points: int) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    bundle = joblib.load(model_path)
    if bundle.get("version") != 4:
        raise SystemExit("model bundle is not version 4; retrain with train.py")
    F = bundle["features"]
    warns: list[str] = []
    import sklearn
    if sklearn.__version__ != bundle.get("sklearn_version"):
        warns.append(f"scikit-learn {sklearn.__version__} differs from the version the model was saved with "
                     f"({bundle.get('sklearn_version')}); install that version if results look odd")

    df = pd.read_csv(input_csv, encoding="utf-8-sig")
    df.columns = [ALIASES.get(c.strip().lower(), c.strip().lower()) for c in df.columns]
    need = ["lon", "lat"] + F
    missing = [c for c in need if c not in df.columns]
    if missing:
        raise SystemExit(f"input is missing columns: {missing}")
    if "ndvi2025" not in df.columns:
        df["ndvi2025"] = np.nan
    n_in = len(df)
    for c in need + ["ndvi2025"]:
        df[c] = pd.to_numeric(df[c], errors="coerce")
    df = df[np.isfinite(df[need]).all(axis=1)]
    n_valid = len(df)

    m = bundle["masks"]
    keep = (df["ndvi2020"] >= m["ndvi2020_min"]) & (df["ndwi"] <= m["ndwi_max"])
    summary = {"input_rows": n_in, "valid_rows": n_valid, "masked_nonvegetated_or_water": int((~keep).sum()),
               "model": bundle["kind"], "warnings": warns}
    df = df[keep].reset_index(drop=True)
    if df.empty:
        summary.update(status="empty", scored_rows=0,
                       message="No vegetated land pixels in this area (all water, bare ground or invalid). Nothing to score.")
        write_empty(out_dir, summary)
        return summary

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        p = bundle["model"].predict_proba(df[F])[:, 1]
    df["risk_score"] = np.round(p * 100.0, 2)
    df["risk_level"] = level(df["risk_score"].to_numpy())
    df["predicted_label_lost"] = (p >= 0.5).astype(np.int8)
    rng = bundle["train_ranges_p01_p99"]
    df["out_of_range"] = np.zeros(len(df), dtype=bool)
    for c in F:
        lo, hi = rng[c]
        df["out_of_range"] |= (df[c] < lo) | (df[c] > hi)
    ood = float(df["out_of_range"].mean())
    if ood > 0.2:
        warns.append(f"{ood:.0%} of pixels have inputs outside the range seen in training; scores are less reliable")
    dist = distance_to_boxes(float(df.lon.mean()), float(df.lat.mean()), bundle["train_area_boxes"])
    if dist > FAR_DEG:
        warns.append(f"area is about {dist * 111:.0f} km from every training area; treat as untested")
    warns.append("scores rank pixels well in new areas but absolute levels shift between areas; compare within an area")

    df[PIXEL_COLS].to_csv(out_dir / "pixels.csv", index=False)
    gj, dropped = cells_geojson(df, cell_deg, min_points)
    (out_dir / "cells.geojson").write_text(json.dumps(gj, separators=(",", ":")))
    summary.update(status="ok", scored_rows=int(len(df)), cells=len(gj["features"]), cells_dropped_too_few_pixels=dropped,
                   share_high=round(float((df.risk_level == "High").mean()), 3), out_of_range_share=round(ood, 3),
                   cell_deg=cell_deg, warnings=warns)
    (out_dir / "summary.json").write_text(json.dumps(summary, indent=2))
    print(f"[ok] scored {len(df)} pixels -> {len(gj['features'])} cells in {out_dir}")
    for w in warns:
        print("  warning:", w)
    return summary


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--input", required=True)
    ap.add_argument("--out-dir", default="outputs")
    ap.add_argument("--cell-deg", type=float, default=0.005, help="grid cell size in degrees (~550 m)")
    ap.add_argument("--min-points", type=int, default=3, help="cells with fewer pixels are dropped")
    a = ap.parse_args()
    run(Path(a.model), Path(a.input), Path(a.out_dir), a.cell_deg, a.min_points)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
train.py - train the deployable model bundle from every labeled CSV in data/raw/.

    python train.py --raw data/raw --out model.joblib

By default the frozen test area (prep.TEST_AREA) is EXCLUDED, so the model is a
PREVIEW and the final test stays honest. After the single final test has been
run (pipeline step 14), retrain with --final to include every area.

Adding a region: put its CSV (columns in prep.REQUIRED_COLS) in data/raw/,
register it in prep.AREA_OF, and re-run this script.
"""
from __future__ import annotations

import argparse
import json
from datetime import date
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn

import prep
import train_eval as te

DEFAULT_PARAMS = {"depth": 4, "min_leaf": 50, "iters": 300}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default="data/raw")
    ap.add_argument("--out", default="model.joblib")
    ap.add_argument("--params", default="data/best_params.json")
    ap.add_argument("--final", action="store_true", help="include the frozen test area (only after step 14)")
    args = ap.parse_args()

    df, report = prep.clean(prep.load_raw(Path(args.raw)))
    df = prep.add_groups(df)
    if not args.final:
        df = df[df["area"] != prep.TEST_AREA]
    if df.empty or df[prep.TARGET].nunique() < 2:
        raise SystemExit("need both classes (0 and 1) in the training rows")

    pp = Path(args.params)
    params = json.loads(pp.read_text())["best_params"] if pp.exists() else DEFAULT_PARAMS
    F = prep.FEATURES
    model = te.make_hgb(F, depth=params["depth"], leaf=params["min_leaf"], iters=params["iters"])
    model.fit(df[F], df[prep.TARGET].to_numpy())

    ranges = {c: [float(df[c].quantile(0.01)), float(df[c].quantile(0.99))] for c in F}
    boxes = {a: [float(g.lon.min()), float(g.lat.min()), float(g.lon.max()), float(g.lat.max())]
             for a, g in df.groupby("area")}
    cmp_path = Path("data/model_comparison_dev.csv")
    metrics = pd.read_csv(cmp_path, index_col=0).loc["boosting, tuned"].round(3).to_dict() if cmp_path.exists() else {}

    bundle = {
        "version": 4,
        "kind": "FINAL (all areas)" if args.final else "PREVIEW (frozen test area excluded)",
        "created": date.today().isoformat(),
        "sklearn_version": sklearn.__version__,
        "features": F,
        "model": model,
        "train_ranges_p01_p99": ranges,
        "train_area_boxes": boxes,
        "train_rows": int(len(df)),
        "train_areas": sorted(df["area"].unique().tolist()),
        "dev_cv_metrics": metrics,
        "masks": {"ndvi2020_min": prep.NDVI2020_MIN, "ndwi_max": prep.NDWI_MAX},
        "semantics": ("Susceptibility: probability-like score that a pixel with this 2020 state loses >=0.2 NDVI "
                      "by 2025. Ranks well in new areas (AUC ~0.80) but absolute levels shift between areas."),
    }
    joblib.dump(bundle, args.out)
    print(f"saved {args.out}: {bundle['kind']}, rows={len(df)}, areas={bundle['train_areas']}")


if __name__ == "__main__":
    main()

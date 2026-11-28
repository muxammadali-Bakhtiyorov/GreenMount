# Deforestation-risk ML for Uzbekistan sites

Scores each vegetated pixel for how likely it is to lose >= 0.2 NDVI (2020 to 2025) and draws the result as
**grid-cell areas**. Trained on Arslanbob, Amirsoy, Chimgan and Charvak.

## What it is, and is not
- It is a **risk ranking** built from three 2020 inputs: `ndvi2020`, `ndwi`, slope (`qiyalik`).
- It is **not** a deforestation detector. Loss that already happened is simply `ndvi2025 - ndvi2020 < -0.2`, no ML needed.
- It is **not** a 2030 forecast, and the score is **not** a probability. Compare cells inside one area, not across regions.
- A drop in NDVI can also be drought, grazing, fire or crop change, so "lost" means "greenness fell", not proof of logging.

## How well it works (honest numbers, ROC-AUC; 0.5 = coin flip)
| Test | AUC |
|---|---|
| Trained on 2 areas, tested on Charvak (never seen), **one-time final test** | **0.75** |
| Same idea, rotating the held-out area (Arslanbob / Chatkal-west) | 0.82 / 0.81 |
| Nearby unseen blocks of an area it trained on | 0.83 |

At a realistic 14% of land truly lost, a High flag is right only about 1 time in 3. It misses what is specific to a
region (e.g. dense, gentle-slope forest in Charvak). It has never seen any area outside these four, so it will warn
you when an area looks unfamiliar. Do not present it as "works perfectly everywhere".

## Quick start (on your PC)
```
pip install -r requirements.txt            # scikit-learn must be 1.9.1, or the model may not load
python predict.py --model model_final.joblib --input example_pixels.csv --out-dir outputs
```
Input CSV columns: `lon, lat, ndvi2020, ndwi, qiyalik` (`ndvi2025` optional). Outputs in `outputs/`:
- `cells.geojson` areas (load this in `workbench.html`), `pixels.csv` per pixel, `summary.json` counts and warnings.
- Water and bare ground (`ndvi2020 < 0.30` or `ndwi > 0`) are removed. An empty area returns `status: "empty"`, no crash.
- Options: `--cell-deg 0.005` (cell size, about 550 m), `--min-points 3` (cells with fewer pixels are dropped).

## No Python? Use the JavaScript version
`risk_model.js` is the same model and scoring logic as one dependency-free file (browser or Node):
```js
import { scorePixels } from './risk_model.js';
const r = scorePixels(rows);   // rows: [{lon, lat, ndvi2020, ndwi, qiyalik}]
// r.status 'ok' | 'empty', r.summary (counts + warnings), r.pixels, r.cells (GeoJSON polygons)
```
It matches scikit-learn to 1e-15 and `predict.py` output cell for cell (`example_cells_expected.geojson` is the
expected result for `example_pixels.csv`). 200,000 pixels score in well under a second.
After every retrain, refresh it: `python export_model_js.py --model model_final.joblib --out risk_model.js`.

## Adding more data (the easy way)
1. Export a labeled CSV from Earth Engine with columns `lon, lat, ndvi2020, ndvi2025, farq, ndwi, qiyalik, label_lost`
   (`label_lost = 1` when `farq < -0.2`; sample healthy and lost pixels).
2. Save it as `data/raw/<regionname>.csv`. If it overlaps another region, give both the same area name in `AREA_OF`
   in `prep.py`.
3. Check whether it generalises: `python prep.py` then `python train_eval.py` (compares models on held-out areas).
4. Retrain: `python train.py --final --out model_final.joblib`, then `python export_model_js.py` to refresh the JS file.
Do not ship a model whose held-out-area AUC is below 0.70. Keep one new area locked away as a fresh final test each time.

## Files
`predict.py` score pixels (Python), `risk_model.js` same in JavaScript, `export_model_js.py` regenerate it, `train.py` retrain, `prep.py` cleaning/splits/features, `train_eval.py` model comparison,
`workbench.html` map (now draws areas), `PIPELINE.md` full audit trail, `figures/` the evidence, `data/raw/` your exports.

# GreenMount — Uzbekistan Forest & Arid Vegetation Loss Risk Platform (2025–2030)

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![Leaflet](https://img.shields.io/badge/Leaflet-199900?style=flat-square&logo=leaflet&logoColor=white)
![GeoTIFF.js](https://img.shields.io/badge/GeoTIFF.js-COG_Range_Requests-0F766E?style=flat-square)
![Cloudflare R2](https://img.shields.io/badge/Cloudflare_R2-HTTP_206_COGs-F38020?style=flat-square&logo=cloudflare&logoColor=white)
![Sentinel-2 STAC](https://img.shields.io/badge/Sentinel--2-EarthSearch_STAC-1E3A8A?style=flat-square)
![Python ML](https://img.shields.io/badge/Python-scikit--learn_%7C_GDAL_%7C_GEE-3776AB?style=flat-square&logo=python&logoColor=white)

**GreenMount** is a hybrid cloud-native geospatial intelligence workbench for detecting active vegetation stress and prioritizing 2025–2030 forest and shrub-loss monitoring across Uzbekistan. It combines **live Sentinel-2 L2A STAC compositing** (NDVI, SWIR NDMI, soil-adjusted MSAVI2, and 5-year seasonal IQR baselines) with **HTTP Range-streamed 30 m terrain, hydrological, access, SAR, and spring climate covariates from Cloudflare R2** to run **15-feature calibrated v3 ML risk inference directly in the browser** for any user-drawn polygon up to 400 km².

---

## Table of Contents

1. [Problem & Architectural Breakthrough](#problem--architectural-breakthrough)
2. [System Architecture & Data Pipeline](#system-architecture--data-pipeline)
3. [ML Methodology, Validation & Calibration](#ml-methodology-validation--calibration)
4. [v3 Research Roadmap (Impact vs. Effort)](#v3-research-roadmap-impact-vs-effort)
5. [Key Product Features](#key-product-features)
6. [Repository Structure](#repository-structure)
7. [Local Setup & Environment Variables](#local-setup--environment-variables)
8. [Offline GEE & Python Pipeline](#offline-gee--python-pipeline)

---

## Problem & Architectural Breakthrough

Early canopy-loss and degradation-risk prototypes commonly rely on a single live spectral signal (such as current NDVI) while imputing missing terrain, canopy, protection-status, and accessibility covariates with global training medians. On mountain watersheds and semi-arid Central Asian woodlands, **median covariate imputation creates severe "red mountain" artifacts**—inflating top-tier risk rates by **33.3×** because healthy high-elevation vegetation receives the lower median elevation and cropland/settlement distances of disturbed lowland samples.

GreenMount solves this without running expensive GPU/raster covariate servers:

1. **Nationwide 30 m Cloud Optimized GeoTIFF (COG) Atlas on Cloudflare R2:** Thirteen core & v3 single-band COGs covering all of Uzbekistan (`67,163 × 34,139 px` in `EPSG:4326`, bounds `[55.50, 36.80, 73.60, 46.00]`)—plus optional `uz_hansen_lossyear.tif`—are pre-built with `512×512` internal tiling and pyramid overviews, then served with CORS and HTTP `206 Partial Content` byte-range support.
2. **Windowed Browser Range Reads + Zero-Server-Cost Inference:** Whenever a user draws an ROI (`≤ 400 km²`), the browser uses `geotiff.js` (`fromUrl`) to fetch *only* the exact tile windows and overview pyramid matching the polygon grid, fuses all spatial/climate covariates with the live Sentinel-2 NDVI/NDMI/MSAVI2 raster returned by `/api/ndvi-analyze`, masks historical 2001–2024 Hansen tree-cover losses, and scores every vegetated 30 m pixel client-side. If optional v3 layers are unreachable on R2, inference degrades gracefully using training medians while surfacing an explicit partial-v3 warning banner.

---

## System Architecture & Data Pipeline

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Browser Client (React 19 + Leaflet + Canvas Overlays + geotiff.js)         │
│                                                                            │
│  1. ROI Draw / Regional Triage / Watchlist Reload (max 400 km² guardrail)  │
│        │                                                                   │
│        ├── POST /api/ndvi-analyze ──────────────────────────────────────┐  │
│        │   (Sentinel-2 B4/B8/B11/SCL compositing + 2021–2025 baseline)  │  │
│        │                                                                ▼  │
│        │                                       ┌────────────────────────┴─┐│
│        │                                       │ Node/Express (server.ts) ││
│        │                                       │ or Vercel Functions      ││
│        │                                       │ (/api/ndvi-analyze,      ││
│        │                                       │  /api/ndvi-geotiff)      ││
│        │                                       └────────────────────────┬─┘│
│        │                                                                │  │
│        │                                       EarthSearch STAC COGs ◄──┘  │
│        │                                       (AWS sentinel-cogs)         │
│        │                                                                   │
│        ├── HTTP Range 206 (geotiff.js) ─────────────────────────────────┐  │
│        │   Fetch matching ROI window across 13 core+v3 COGs (+ Hansen)  │  │
│        │                                                                ▼  │
│        │                                       ┌────────────────────────┴─┐│
│        │                                       │ Cloudflare R2 COG Bucket ││
│        │                                       │ (67,163 × 34,139 px)     ││
│        │                                       └──────────────────────────┘│
│        ▼                                                                   │
│  2. Client ML Scoring (`mlModel2030.ts`, `phase5_2025_v3_biome_stratified`) │
│     • Historical loss mask (Hansen 2001–2024)                              │
│     • Regime gate: Bare (<0.06) / Arid-Saxaul (0.06–0.45) / Forest (≥0.45) │
│     • B-spline logit inference + logit-Platt calibration + within-ROI p90  │
│     • Hotspot clustering (`hotspotClusters.ts`) + greedy field route       │
└────────────────────────────────────────────────────────────────────────────┘
```

### Nationwide Cloudflare R2 COG Layers (`EPSG:4326`, ~30 m)

| Layer File | Band / Feature Key | Dtype | NoData | Source & Spatial Role |
| --- | --- | --- | --- | --- |
| `uz_elevation_m.tif` | `elevation` | `int16` | `-32768` | SRTM DEM elevation in meters |
| `uz_slope_deg.tif` | `slope` | `uint8` | `255` | Terrain slope (`0–90°`), drives binary steep-slope `qiyalik` (`≥ 15°`) |
| `uz_aspect_deg.tif` | `aspect` | `uint16` | `65535` | Terrain aspect (`0–359°`), converted to `aspect_sin` and `aspect_cos` |
| `uz_treecover2000_pct.tif` | `treecover2000` | `uint8` | `255` | Hansen Global Forest Change Year-2000 canopy cover (`0–100%`) |
| `uz_protected_flag.tif` | `protected_flag` | `uint8` | `255` | WDPA protected area boundary flag (`0 / 1`) |
| `uz_landcover_esa.tif` | `landcover` | `uint8` | `255` | ESA WorldCover v200 discrete land-cover classification |
| `uz_dist_settlement_m.tif` | `dist_settlement_m` | `uint16` | `65535` | Exact cross-tile Euclidean distance (meters, cap `50,000 m`) to built-up cover (`WorldCover = 50`) |
| `uz_dist_cropland_m.tif` | `dist_cropland_m` | `uint16` | `65535` | Exact cross-tile Euclidean distance (meters, cap `50,000 m`) to cropland (`WorldCover = 40`) |
| `uz_dist_water_m.tif` | `dist_water_m` *(v3)* | `uint16` | `65535` | Distance to JRC Global Surface Water (`occurrence ≥ 25%`) capturing riparian & tugai channel proximity |
| `uz_dist_roads_m.tif` | `dist_roads_m` *(v3)* | `uint16` | `65535` | Distance to OSM highway/track network (meters, cap `50,000 m`) |
| `uz_s1_vh_vv_2025.tif` | `s1_vh_vv_db` *(v3)* | `int16` | `-32768` | Sentinel-1 C-band summer `VH - VV` backscatter ratio (`scale = 0.01`, dB) |
| `uz_spring_vpd_2025.tif` | `spring_vpd_kpa` *(v3)* | `uint16` | `65535` | ERA5-Land March–May vapor pressure deficit (`scale = 0.01`, kPa) |
| `uz_spring_precip_2025.tif` | `spring_precip_mm` *(v3)* | `uint16` | `65535` | CHIRPS March–May cumulative precipitation (mm) |
| `uz_hansen_lossyear.tif` | `hansen_lossyear` *(optional)* | `uint8` | `255` | Hansen tree-cover loss year (`2001–2024`, values `1–24`); excludes already-lost forest pixels prior to 2025 |

A lightweight `uz_covariates_manifest.json` index lets the frontend verify available optional v3 layers cleanly before issuing range reads.

---

## ML Methodology, Validation & Calibration

### 1. Official Forestry Context & Definition Scope (FAO FRA 2025 vs. Hansen GFC)
- **National Ecological Reality (FAO FRA 2025 / UNECE):** Uzbekistan encompasses **38,942 km²** (**8.8%** of land area) of forest land—dominated by low-stature saxaul (*Haloxylon*) woodlands, semi-arid pistachio/almond ridges, riparian tugai, and large-scale Kyzylkum/Aralkum afforestation—with net forest area *increasing* (**+34.48 ha/yr** over 2015–2025). The primary threat is **canopy & rangeland degradation** (overgrazing, fuelwood/shrub uprooting, drought, hydrological stress), not tropical-style clear-cutting.
- **Global Tree-Cover Mismatch (Hansen GFC):** Global Forest Watch (`Hansen >30%` canopy, `>5 m` height) recognizes only **~140 kha (`0.31%`)** of Uzbekistan as dense natural forest. Consequently, `uz_treecover2000_pct.tif` has a **`0.0%` median** across GreenMount's 11 training strata, and `uz_hansen_lossyear.tif` detects virtually no degradation in desert saxaul zones. GreenMount therefore models **biome-specific canopy loss & vegetation degradation** (montane `ΔNDVI ≤ -0.20`, tugai `ΔNDVI ≤ -0.15`, arid `ΔMSAVI2 ≤ -0.05`) rather than global >30% tree-cover clearing alone.

### 2. Live Polygon Model (`phase5_2025_v3_biome_stratified`)
- **Model Family:** Natural cubic B-spline regularized logistic regression trained strictly without temporal leakage on **2020 → 2025 transitions** (`n_train = 77,000`, `n_eval = 29,590` natural unstratified samples across **11 ecological strata** spanning Montane [`ndvi2020 ≥ 0.45`], Tugai [`ndvi2020 ≥ 0.25`], and Arid Saxaul [`ndvi2020 ≥ 0.08`, `msavi2020 ≥ 0.04`]).
- **15 Continuous Features + Categorical/Binary Terms:**
  - Spectral & Soil-Adjusted: `ndvi2025`, `ndmi2025`, `msavi2025`, `ndvi_trend_5yr`.
  - Topographic & Access/Protection: `elevation`, `aspect_sin`, `aspect_cos`, `dist_settlement_m`, `dist_cropland_m`, `treecover2000`, `dist_water_m` (JRC GSW), `dist_roads_m` (OSM Geofabrik), `qiyalik` (`slope ≥ 15°`), `protected_flag`, ESA `landcover`.
  - Radar & Spring Climate (`t0`): Sentinel-1 `s1_vh_vv_db`, ERA5-Land `spring_vpd_kpa`, CHIRPS `spring_precip_mm`.
- **Cross-Region Generalization (11-Region Leave-One-Region-Out CV):**
  - **Macro ROC-AUC:** `0.739` (`0.7394`) · **Macro PR-AUC:** `0.346` (`0.3463`, up from `0.285` in v2) · **Macro Top-10% Lift:** `2.62×`
  - **OOF Calibration (Logit-Space Platt Scaling):** Brier **`0.323 → 0.120`** (`0.32312 → 0.11985`; macro per-region Brier `0.293 → 0.137`).
  - **Per-Biome Highlights (Global Pooled v3):** Arid Saxaul (`kyzylkum_saxaul` ROC-AUC **`0.886`** / Lift `3.03×`; `aralkum_saxaul` ROC-AUC **`0.816`** / PR-AUC **`0.796`**), Montane (`zaamin` **`0.863`**, `baysun` `0.768`, `chatkal_west` `0.752`, `charvak` `0.746`), and Tugai (`tugai_amudarya` calibrated Brier improved to **`0.143`**, while raw OOF/LORO Brier remained **`0.871`** vs `0.556` in v2 and `ROC-AUC = 0.643`; `tugai_syrdarya` `0.671`; `tugai_zarafshan` `0.646`).
  - **Skill-Gated Biome Routing (`mlModel2030.ts`):** Isolated 2–3 region biome sub-models (`arid` `0.443`, `tugai` `0.574`, `montane` `0.719`) overfit cross-regional climate gradients when trained on single biomes; `selectModelParamsForBiome` therefore compares each branch's LORO-CV ROC-AUC against the global pooled baseline and routes to the stronger Global Pooled v3 weights automatically.
- **Adaptive Arid / Saxaul Regime (`0.06 ≤ NDVI < 0.45` with MSAVI2 Guard):**
  - Unlike v2 (which extrapolated montane `≥ 0.45` weights), v3 includes native 2020→2025 training coverage across `aralkum_saxaul` and `kyzylkum_saxaul` down to `ndvi2020 ≥ 0.08` (`MSAVI2 ≥ 0.04`), paired with spring VPD/precip, Sentinel-1 VH/VV backscatter, and March–May ephemeral caveats (`NDVI < 0.05` bare, `0.05–0.145` moderately degraded, `0.145–0.246` sparse shrub, `> 0.246` dense semi-arid cover).

### 3. Pre-Computed Static Regional Atlas (`v1`)
- Covers **6 priority study regions**: *Arslanbob*, *Baysun* (held-out spatial test region), *Charvak*, *Chatkal West*, *Nuratau*, and *Tugai Amudarya* (`kyzylkum_saxaul` is excluded from the static atlas due to sparse historical sample density and handled dynamically in live polygon mode).
- **Held-Out Regional Validation (`baysun`):** **ROC-AUC `0.882`**, **PR-AUC `0.451`** (vs. `0.067` random baseline; `5.84×` top-decile capture lift on held-out development/test evaluations).
- **Important Interpretation Distinction:** Static v1 `risk_score` values represent **uncalibrated within-region rankings** for local triage and must not be compared numerically across different climatic zones. Live polygon scoring runs the calibrated `v3` model.

### 4. Spectral Drought vs. Structural Clearing & Seasonal Norm
- **SWIR NDMI Diagnostics (`/server/ndviAnalyze.ts`):** Uses Sentinel-2 NIR (`B8`) and SWIR (`B11`) to calculate Normalized Difference Moisture Index alongside NDVI slopes (`per 30d`), separating reversible canopy moisture stress / drought warnings from acute canopy loss (`dNDVI ≤ -0.20`).
- **5-Year Seasonal Norm (2021–2025):** Automatically builds same-calendar-window historical Sentinel-2 NDVI/NDMI quartiles (`p25`, `median`, `p75`), linear multi-year trend (`NDVI/yr`), and current-season anomaly against the 5-year median.

### Methodological Limitations & Epistemic Blind Spots
- **Unverified Future Horizon:** 2025→2030 predictions cannot be empirically verified until 2030 satellite imagery exists; reported validation reflects historical 2020→2025 generalization.
- **Definition of "Loss" vs. Gradual Degradation:** Labels track biome-tuned structural/moisture declines (montane `ΔNDVI ≤ -0.20`, tugai `ΔNDVI ≤ -0.15`, arid `ΔMSAVI2 ≤ -0.05`), capturing acute clearing and severe degradation while still under-sampling subtle `-0.05` thinning outside desert zones.
- **Unobserved Anthropogenic Drivers & Incomplete Deep-Desert OSM Coverage:** Even with OSM road distance and JRC surface water added in v3, **OpenStreetMap unpaved track/road mapping is incomplete in deep Kyzylkum and Ustyurt** (the absence of a mapped road in OSM does **not** mean zero human access or zero disturbance). In addition, 30 m COGs do not directly observe livestock herding density (*yaylov*), manual saxaul uprooting rates, or groundwater piezometer depth in tugai floodplains (`tugai` ROC-AUC `0.64–0.67`).
- **Triage, Not Area Forecast:** `High` tier (`top 10%` `p90`) highlights where field verification should go first; percentages of `High` / `Elevated` pixels are priority triage shares, not guaranteed hectares of future loss.

---

## v3 Architecture Status (Completed in Phase 5)

| Component | Implemented Data & Methodological Upgrade | Measured Ecological & Validation Impact | Status |
| :---: | :--- | :--- | :---: |
| **1** | **11-Stratum Multi-Biome Training + LORO Skill Gate** (`montane`, `tugai`, `arid` down to `ndvi2020 ≥ 0.08`, `msavi2020 ≥ 0.04`) | Calibrated `tugai_amudarya` probability (`cal Brier 0.143` vs raw `0.871`, `ROC-AUC 0.643`) and added native arid skill (`kyzylkum 0.886`, `aralkum 0.816` ROC-AUC); skill gate guards against 2-region overfitting | **Shipped (v3)** |
| **2** | **Spring VPD & Precipitation** (`ECMWF/ERA5_LAND` & `UCSB-CHG/CHIRPS/DAILY` via R2 COGs + GEE retraining) | Integrated March–May VPD (`kPa`) & precipitation (`mm`) directly into spline risk weights (`macro PR-AUC 0.285 → 0.346`) | **Shipped (v3)** |
| **3** | **Sentinel-1 C-band SAR Backscatter** (`COPERNICUS/S1_GRD` summer `VH - VV` dB via R2 COG & GEE) | Adds woody structure signal less sensitive to bright desert sand than NDVI alone | **Shipped (v3)** |
| **4** | **OSM Road Proximity & JRC Surface Water Distance** (`uz_dist_roads_m.tif` & `uz_dist_water_m.tif` 30 m R2 COGs) | Captures access pressure corridors in saxaul zones and floodplain channel proximity in tugai basins (note: OSM tracks incomplete in deep Kyzylkum/Ustyurt) | **Shipped (v3)** |
| **5** | **Soil-Adjusted `MSAVI2` Guard & Targets** (summer `MSAVI2` feature + `ΔMSAVI2 ≤ -0.05` arid target) | Removes bright-sand soil background bias below `NDVI 0.12` | **Shipped (v3)** |

### v3 Calibration & Spatial-Harmonization Requirements
- **Orographic Precipitation Control (`MSWEP 0.1°` vs. `CHIRPS v3`):** Validation studies in mountainous terrain show CHIRPS products underestimate orographic precipitation at higher elevations; for Uzbekistan's mountain nodes (*Zaamin*, *Baysun*, *Charvak*, *Chatkal West*, *Arslanbob*), CHIRPS bias must be controlled or replaced with ensemble **MSWEP (`0.1°`)** while keeping climate grids at native coarse resolution (bilinearly sampled for inter-annual calibration rather than upsampled into artificial 30 m R2 tiles).
- **Sentinel-1 VOD & Soil-Background Calibration (`s`, `σ⁰_soil`, `RTC gamma0`):** Inverting Vegetation Optical Depth (VOD) or woody biomass from Sentinel-1 in sparse semi-deserts requires calibrating bare-soil roughness (`s`), subtracting dry-season soil backscatter (`σ⁰_soil`), prioritizing cross-pol `VH` / `RVI`, and using radiometrically terrain-corrected (`RTC gamma0`) backscatter on steep `qiyalik ≥ 15°` mountain slopes.

---

## Key Product Features

- **Interactive Map Workbench:** Draw custom bounding boxes or polygons (`≤ 400 km²` safety guardrail), switch between 2025→2030 risk overlays (`Overall Risk` vs. `Worst-Case Hotspots`) and live `Sentinel-2 NDVI`, toggle Uzbekistan border bounds and basemaps (`Map`, `Topo`, `Satellite`), and inspect pixel-level cursor readouts.
- **Regional Triage Dashboard & Detailed Reports:** Compare all 6 regions across sortable risk metrics, 1 km stacked tier breakdowns, and interactive charts; inspect dedicated regional reports alongside custom ROI reports.
- **Spatial Hotspot Clustering & Field Route Optimization:** Groups elevated/high 30 m pixels into actionable field hotspots with localized cause drivers (`settlement_edge`, `cropland_pressure`, `riparian_encroachment`, `hydrological_drying`, `road_proximity`, `vpd_drought_lag`, `sar_structural_drop`, `moisture_stress`, `steep_slope_radiation`, `arid_degradation`, `protected_core_alert`, `general_risk` — with `WDPA` preserved as a standalone badge), computes nearest-neighbor inspection routes, and exports routes in **GPX**, **KML**, and **GeoJSON**.
- **Field Watchlist (`localStorage`):** Bookmark ROIs with automatic metric sync on re-check, track verification status (`monitoring`, `field_check`, `verified_clear`), and export saved watchlists as GeoJSON.
- **Exports & Printable Reports:**
  - Multi-band GeoTIFF downloads (`NDVI`, `dNDVI change`, and SCL-masked `6-band Sentinel-2` `[B2, B3, B4, B8, B11, B12]`).
  - Field Brief downloads in **Markdown (`.md`)** and **Plain Text (`.txt`)**, plus clean `@media print` layouts separating Regional Reports and Custom ROI Briefs.
  - Pixel-level and 1 km grid **CSV** / **GeoJSON** exports.
- **Full Trilingual Localization:** Complete UI, charts, popups, field briefs, and driver labels in **English (`en`)**, **Russian (`ru`)**, and **Uzbek (`uz`)**.

---

## Repository Structure

```text
├── api/
│   ├── ndvi-analyze.ts              # Vercel serverless endpoint for live Sentinel-2 NDVI/NDMI & 2021–2025 norm
│   └── ndvi-geotiff.ts              # Vercel serverless endpoint for NDVI, dNDVI, and 6-band GeoTIFF export
├── pipeline/
│   ├── phase2_gee_export_uz_covariates.js   # GEE export of nationwide 6-band terrain/cover tiles
│   ├── phase2_colab_cog_to_r2.py            # Tile mosaic, Euclidean distance transforms, COG conversion & R2 upload
│   ├── export_hansen_lossyear_gee.py        # Export & COG-convert Hansen 2001–2024 historical loss mask
│   ├── phase4_gee_export_2025_retrain.js    # GEE export of 2020→2025 natural samples across 11 strata (incl. MSAVI2, S1, VPD, precip)
│   ├── phase4_train_2025_model.py           # Leak-free 11-region LORO-CV biome-stratified trainer & logit-Platt/isotonic calibrator
│   ├── r2_cors.json                         # Cloudflare R2 CORS policy for HTTP Range requests
│   ├── phase2_colab_cog_to_r2.ipynb         # Colab notebook wrapper for Phase 2 COG build
│   └── phase4_colab_retrain_and_hansen.ipynb# Colab notebook wrapper for Phase 4 model training
├── public/assets/aistudio/
│   ├── ABOUT_THIS_DATA_0737896e.md          # Static v1 atlas metadata notes
│   ├── backtest_2020_2025_report.json       # 11-region v3 LORO-CV & calibration benchmark report
│   ├── region_summary_bd402cf9.csv          # Pre-computed summary metrics for the 6 atlas regions
│   ├── risk_grid_1km_9d9982a1.csv           # 1 km aggregated risk grid cells
│   └── high_risk_pixels_29f6222d.csv        # Sampled top-tier atlas hotspot pixels
├── server/
│   └── ndviAnalyze.ts               # Core STAC query, SCL cloud masking, raster compositing & validation engine
├── server.ts                        # Express + Vite dev/prod server with API routes & security headers
├── src/
│   ├── components/
│   │   ├── AreaInfoPage.tsx         # Regional reports, custom ROI diagnostics & separated print layouts
│   │   ├── HighRiskPixelsTable.tsx  # Filterable table of top-risk hotspot pixels
│   │   ├── InteractiveMap.tsx       # Leaflet map, ROI drawing, canvas overlays, clusters & route rendering
│   │   ├── NdviCharts.tsx           # NDVI class bar chart & NDVI/NDMI vs 2021–2025 norm time-series SVG
│   │   ├── PipelineDrawer.tsx       # Methodology, LORO-CV metrics & limitations drawer
│   │   ├── RegionalDashboard.tsx    # 6-region summary cards, comparison charts & sortable matrix
│   │   ├── UnifiedAnalysisPanel.tsx # Sequential 2-step ROI analysis drawer & mobile bottom sheet
│   │   └── WatchlistDrawer.tsx      # Saved ROI tracking, status workflow & GeoJSON export
│   ├── data/
│   │   └── model_params_2025_v2.json# Serialized Phase 5 v3 15-feature B-spline weights, biome skill gates & calibration tables (legacy filename kept for compatibility)
│   ├── lib/
│   │   ├── cogConfig.ts             # Nationwide 30 m core + optional v3 R2 COG specs & URL validation
│   │   ├── cogCovariates.ts         # Browser HTTP 206 Range reader & overview selector
│   │   ├── fieldBrief.ts            # Localized .md and .txt field brief generators
│   │   ├── hotspotClusters.ts       # Spatial hotspot clustering, v3 cause heuristics & GPX/KML/GeoJSON routes
│   │   ├── i18n.ts                  # Complete EN / RU / UZ translation dictionary
│   │   ├── mlModel2030.ts           # In-browser 15-feature v3 B-spline + Platt calibration & arid_saxaul regime logic
│   │   ├── predictions.ts           # Geodesic area calculations, 400 km² guardrails & download helpers
│   │   ├── risk2030Data.ts          # Static atlas CSV loaders & shape-intersection summaries
│   │   ├── territorialOverlay.ts    # Client canvas raster & contour image generators
│   │   ├── uzBoundary.ts            # Lightweight Uzbekistan boundary check
│   │   └── watchlist.ts             # Schema-validated localStorage watchlist store
│   └── types/                       # Shared TypeScript interfaces
├── .env.example                     # Environment variable template
├── vercel.json                      # Vercel serverless runtime timeouts, SPA rewrites & security headers
└── package.json
```

---

## Local Setup & Environment Variables

### Prerequisites
- **Node.js** `>= 20` and **npm**
- Outbound HTTPS access to public Sentinel-2 COGs (`earth-search.aws.element84.com`, `sentinel-cogs.s3.us-west-2.amazonaws.com`) and the Cloudflare R2 COG CDN.

### Installation & Running Locally

```bash
# 1. Install dependencies
npm install

# 2. Configure optional environment overrides (defaults use public R2 COGs & EarthSearch STAC)
cp .env.example .env

# 3. Start full-stack dev server (Express API + Vite SPA on http://localhost:3000)
npm run dev
```

### Production Build & Verification

```bash
npm run lint          # TypeScript typecheck (tsc --noEmit)
npm run build         # Production frontend bundle -> dist/
npm run start         # Run compiled production Express server (NODE_ENV=production tsx server.ts)
```

### Environment Variables (`.env.example`)

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `VITE_COG_BASE_URL` | Optional | Public GreenMount R2 v1 bucket | Custom HTTPS base URL for the 13 core+v3 Uzbekistan 30 m COGs, optional Hansen lossyear COG, and manifest |
| `GEE_SERVICE_ACCOUNT_JSON` / `GEE_CLIENT_EMAIL` + `GEE_PRIVATE_KEY` | Optional | `""` | Only needed for optional Google Earth Engine tooling; live analysis uses public STAC COGs by default |
| `PORT` | Optional | `3000` | HTTP port for `server.ts` |

---

## Offline GEE & Python Pipeline

All offline raster-engineering and model-training scripts live in `/pipeline/` and are fully reproducible:

1. **Covariate Tile Export (`pipeline/phase2_gee_export_uz_covariates.js`):** Exports 6-band Int16 covariate tiles across Uzbekistan from Google Earth Engine (SRTM elevation/slope/aspect, Hansen `treecover2000`, WDPA protected areas, ESA WorldCover).
2. **Nationwide COG Build & Distance Transforms (`pipeline/phase2_colab_cog_to_r2.py`):** Mosaics tiles in RAM-safe streaming windows, computes cross-tile 50 km Euclidean distances (`scipy.ndimage.distance_transform_edt`) to settlements, cropland, JRC surface water, and OSM tracks/roads, aligns optional Sentinel-1 SAR / ERA5 VPD / CHIRPS precip COGs, converts all layers to `DEFLATE`-compressed `EPSG:4326` COGs with pyramid overviews, generates `uz_covariates_manifest.json`, and uploads to Cloudflare R2 with `pipeline/r2_cors.json` CORS rules.
3. **Historical Loss Mask (`pipeline/export_hansen_lossyear_gee.py`):** Exports and aligns `uz_hansen_lossyear.tif` (`2001–2024`) to the exact nationwide COG grid so prior dense-canopy disturbance pixels can be tracked prior to 2025 scoring.
4. **2020→2025 Retraining & Calibration (`pipeline/phase4_gee_export_2025_retrain.js` → `pipeline/phase4_train_2025_model.py`):** Extracts natural unstratified samples across 11 ecological strata (Montane, Tugai, Aralkum/Kyzylkum Saxaul), trains the leak-free 15-feature B-spline logistic model with LORO-CV skill gating and nested OOF calibration (logit-space Platt & isotonic), and exports `src/data/model_params_2025_v2.json` alongside `public/assets/aistudio/backtest_2020_2025_report.json`.

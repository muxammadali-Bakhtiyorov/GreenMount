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

**GreenMount** is a cloud-native geospatial decision-support workbench for detecting active vegetation stress and prioritizing **2025–2030 forest and arid shrubland loss monitoring across Uzbekistan**.

It fuses **live Sentinel-2 L2A STAC compositing** (radiometrically harmonized NDVI, SWIR NDMI, soil-adjusted MSAVI2, and 5-year same-window seasonal baselines) with **HTTP `206` Range-streamed 30 m terrain, hydrological, access, Sentinel-1 SAR, and spring climate covariates from Cloudflare R2** to run **15-feature calibrated v3 ML inference directly in the browser** for any drawn polygon up to **400 km²**.

---

## Table of Contents

1. [30-Second Judge & Analyst Walkthrough](#30-second-judge--analyst-walkthrough)
2. [Problem & Architectural Breakthrough](#problem--architectural-breakthrough)
3. [System Architecture & Data Pipeline](#system-architecture--data-pipeline)
4. [ML Methodology, Validation & Calibration](#ml-methodology-validation--calibration)
5. [Static Atlas (v1) vs. Live Polygon Workbench (v3)](#static-atlas-v1-vs-live-polygon-workbench-v3)
6. [v3 Ecological Upgrades & Open Research Limits](#v3-ecological-upgrades--open-research-limits)
7. [Key Product & Field Features](#key-product--field-features)
8. [Repository Structure](#repository-structure)
9. [Local Setup & Environment Variables](#local-setup--environment-variables)
10. [Offline GEE & Python Pipeline](#offline-gee--python-pipeline)

---

## 30-Second Judge & Analyst Walkthrough

1. **Explore the National Triage Atlas:** Switch between the **6 pre-computed regional benchmarks** (*Arslanbob*, *Baysun*, *Charvak*, *Chatkal West*, *Nuratau*, *Tugai Amudarya*), inspect 1 km risk grids and top-10% hotspot pixels, or open the **Regional Dashboard** to compare metrics.
2. **Draw Any Area (`≤ 400 km²`) in Any Ecosystem:** Use the map draw tool to outline a **montane watershed**, **riparian tugai floodplain**, or **arid Kyzylkum / Aralkum saxaul stand**, then click **Analyze Current NDVI**.
3. **Inspect Active Moisture vs. Structural Stress:** GreenMount fetches cloud-masked Sentinel-2 scenes, builds a 5-year seasonal IQR norm, and separates reversible drought/moisture stress (`NDMI`) from acute clearing (`dNDVI`), flagging March–May desert ephemeral grass spikes automatically.
4. **Compute Live 30 m Loss Risk & Export for the Field:** Click **Refresh Risk Forecast** to stream matching 30 m Cloudflare R2 windows via HTTP `206` Range requests, inspect clustered priority hotspots, save to the **Field Watchlist**, and export **GPX / KML / GeoJSON** waypoints, **6-band GeoTIFFs**, or localized **EN / RU / UZ Field Briefs (`.md`, `.txt`, print)**.

---

## Problem & Architectural Breakthrough

Lightweight NDVI monitors commonly score custom polygons using only optical greenness while filling missing elevation, slope, protection-status, and distance features with global training medians. Across Uzbekistan's mountains and deserts, **median imputation produces severe "red mountain" artifacts**—inflating top-tier risk rates by **33.3×** because healthy high-elevation stands inherit the lower elevation and closer cropland/settlement distances of disturbed lowland samples.

GreenMount eliminates this artifact **with zero raster-inference backend servers**:

1. **Nationwide 30 m Cloud Optimized GeoTIFF (COG) Atlas on Cloudflare R2:** Thirteen core & v3 single-band COGs spanning all of Uzbekistan (`67,163 × 34,139 px` in `EPSG:4326`, bounds `[55.50, 36.80, 73.60, 46.00]`)—plus `uz_hansen_lossyear.tif`—are built with `512×512` internal tiling and pyramid overviews, served with CORS and HTTP `206 Partial Content` byte-range support.
2. **NoData-Safe Client Window Reads + Zero-Server-Cost Scoring:** For any ROI (`≤ 400 km²`), the browser uses `geotiff.js` (`fromUrl` with `cache: 'no-store'` sparse-range safety) to fetch only the polygon's tile window and matching overview level. Discrete distance/mask bands (`dist_water_m`, `dist_roads_m`, `dist_settlement_m`, `dist_cropland_m`, `landcover`, `slope`, `treecover2000`, `protected_flag`, `hansen_lossyear`) use nearest-neighbor sampling, while continuous SAR and spring climate bands (`s1_vh_vv_db`, `spring_vpd_kpa`, `spring_precip_mm`) use **NoData-masked bilinear interpolation** plus physical range validation so border or radar-void `NoData` sentinels (`65535` / `-32768`) never corrupt neighboring pixels.

---

## System Architecture & Data Pipeline

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Browser Client (React 19 + Leaflet + Canvas Overlays + geotiff.js)         │
│                                                                            │
│  1. ROI Draw / Regional Triage / Watchlist Reload (max 400 km² guardrail)  │
│        │                                                                   │
│        ├── POST /api/ndvi-analyze ──────────────────────────────────────┐  │
│        │   (Sentinel-2 B4/B8/B11/SCL + PB04.00 BOA offset harmonization │  │
│        │    + 5-yr seasonal IQR baseline, 15-min cache, timeout/retry)  ▼  │
│        │                                       ┌────────────────────────┴─┐│
│        │                                       │ Node/Express (server.ts) ││
│        │                                       │ or Vercel Functions      ││
│        │                                       │ (/api/ndvi-analyze,      ││
│        │                                       │  /api/ndvi-geotiff,      ││
│        │                                       │  /api/health)            ││
│        │                                       └────────────────────────┬─┘│
│        │                                                                │  │
│        │                                       EarthSearch STAC COGs ◄──┘  │
│        │                                       (AWS sentinel-cogs)         │
│        │                                                                   │
│        ├── HTTP Range 206 (geotiff.js) ─────────────────────────────────┐  │
│        │   Windowed read across 13 core+v3 COGs (+ Hansen loss mask)    │  │
│        │   with NoData-masked resampling & range validation             ▼  │
│        │                                       ┌────────────────────────┴─┐│
│        │                                       │ Cloudflare R2 COG Bucket ││
│        │                                       │ (67,163 × 34,139 px)     ││
│        │                                       └──────────────────────────┘│
│        ▼                                                                   │
│  2. Client ML Scoring (`mlModel2030.ts`, `phase5_2025_v3_biome_stratified`) │
│     • Historical loss mask (Hansen 2001–2024; exempts recovered ≥ 0.45)    │
│     • Regime gate: Bare (<0.06) / Arid-Saxaul (0.06–0.45) / Forest (≥0.45) │
│     • 15-feature B-spline logit + Platt calibration + within-ROI p90       │
│     • Hotspot clustering (`hotspotClusters.ts`) & rank-ordered route export│
└────────────────────────────────────────────────────────────────────────────┘
```

### Nationwide Cloudflare R2 COG Layers (`EPSG:4326`, ~30 m)

| Layer File | Band / Feature Key | Dtype | NoData | Sampling / Bounds | Source & Spatial Role |
| --- | --- | --- | --- | --- | --- |
| `uz_elevation_m.tif` | `elevation` | `int16` | `-32768` | Nearest (`-500..8000 m`) | SRTM DEM elevation in meters |
| `uz_slope_deg.tif` | `slope` | `uint8` | `255` | Nearest (`0..90°`) | Terrain slope (`0–90°`), drives steep-slope `qiyalik` (`≥ 15°`) |
| `uz_aspect_deg.tif` | `aspect` | `uint16` | `65535` | Nearest (`0..360°`) | Terrain aspect converted to `aspect_sin` and `aspect_cos` |
| `uz_treecover2000_pct.tif` | `treecover2000` | `uint8` | `255` | Nearest (`0..100%`) | Hansen Global Forest Change Year-2000 canopy cover |
| `uz_protected_flag.tif` | `protected_flag` | `uint8` | `255` | Nearest (`0 / 1`) | WDPA protected area boundary flag |
| `uz_landcover_esa.tif` | `landcover` | `uint8` | `255` | Nearest (`10..100`) | ESA WorldCover v200 discrete land-cover classification |
| `uz_dist_settlement_m.tif` | `dist_settlement_m` | `uint16` | `65535` | Nearest (`0..50000 m`) | Euclidean distance to built-up cover (`WorldCover = 50`) |
| `uz_dist_cropland_m.tif` | `dist_cropland_m` | `uint16` | `65535` | Nearest (`0..50000 m`) | Euclidean distance to cropland (`WorldCover = 40`) |
| `uz_dist_water_m.tif` | `dist_water_m` *(v3)* | `uint16` | `65535` | Nearest (`0..50000 m`) | Distance to JRC Global Surface Water (`occurrence ≥ 20%`) for tugai/channel proximity |
| `uz_dist_roads_m.tif` | `dist_roads_m` *(v3)* | `uint16` | `65535` | Nearest (`0..50000 m`) | Distance to OSM highway/track network |
| `uz_s1_vh_vv_2025.tif` | `s1_vh_vv_db` *(v3)* | `int16` | `-32768` | Masked Bilinear (`-45..45 dB`, `scale=0.01`) | Sentinel-1 C-band summer `VH - VV` backscatter ratio |
| `uz_spring_vpd_2025.tif` | `spring_vpd_kpa` *(v3)* | `uint16` | `65535` | Masked Bilinear (`0..15 kPa`, `scale=0.01`) | ERA5-Land March–May vapor pressure deficit (`kPa`) |
| `uz_spring_precip_2025.tif` | `spring_precip_mm` *(v3)* | `uint16` | `65535` | Masked Bilinear (`0..5000 mm`) | CHIRPS March–May cumulative precipitation (`mm`) |
| `uz_hansen_lossyear.tif` | `hansen_lossyear` *(opt)* | `uint8` | `255` | Nearest (`0..30`) | Hansen tree-cover loss year (`2001–2024`, values `1–24`) |

> **R2 Manifest Checklist:** `uz_covariates_manifest.json` gates optional layer discovery in `src/lib/cogCovariates.ts`. Ensure the manifest's `bands` object includes **all 5 v3 keys (`dist_water_m`, `dist_roads_m`, `s1_vh_vv_db`, `spring_vpd_kpa`, `spring_precip_mm`) AND `hansen_lossyear`** so historical 2001–2024 loss masking runs alongside v3 covariates in production.

---

## ML Methodology, Validation & Calibration

### 1. Ecological Context (FAO FRA 2025 / UNECE vs. Hansen GFC)
- **National Ecological Reality:** Per FAO FRA 2025 / UNECE, Uzbekistan holds **38,942 km²** (**8.8%** of land area) of forest land—predominantly low-canopy desert saxaul (*Haloxylon*), semi-arid pistachio/almond ridges, riparian tugai, and net-expanding Kyzylkum/Aralkum plantings (**+34.48 ha/yr** net forest change over 2015–2025). The central threat is **shrubland & canopy degradation**, not closed-canopy clear-cutting.
- **Why Global Tree-Cover Maps Miss Uzbekistan:** Standard `Hansen >30%` tree-cover mapping recognizes only **~140 kha (`0.31%`)** of Uzbekistan (`0.0%` median `treecover2000` across GreenMount's 11 strata). GreenMount therefore models **biome-calibrated canopy loss & degradation** (montane `ΔNDVI ≤ -0.20`, tugai `ΔNDVI ≤ -0.15`, arid `ΔMSAVI2 ≤ -0.05`) down to `NDVI = 0.06` with a sandy-soil `MSAVI2 ≥ 0.035` guard.

### 2. Live Polygon Model (`phase5_2025_v3_biome_stratified`)
- **Model Family:** Natural cubic B-spline regularized logistic regression trained strictly without temporal leakage on **2020 → 2025 transitions** (`n_train = 77,000`, `n_eval = 29,590` unstratified evaluation samples across **11 strata**).
- **15 Continuous Features + Categorical / Binary Terms:**
  - *Spectral & Soil-Adjusted:* `ndvi2025`, `ndmi2025`, `msavi2025`, `ndvi_trend_5yr`
  - *Topographic & Access/Protection:* `elevation`, `aspect_sin`, `aspect_cos`, `dist_settlement_m`, `dist_cropland_m`, `treecover2000`, `dist_water_m`, `dist_roads_m`, binary steep-slope `qiyalik` (`≥ 15°`), `protected_flag`, ESA `landcover`
  - *Radar & Spring Climate:* Sentinel-1 `s1_vh_vv_db`, ERA5-Land `spring_vpd_kpa`, CHIRPS `spring_precip_mm`
- **11-Region Leave-One-Region-Out (LORO) Cross-Validation (`public/assets/aistudio/backtest_2020_2025_report.json`):**
  - **Macro ROC-AUC:** `0.739` (`0.7394`) · **Macro PR-AUC:** `0.346` (`0.3463`, up from `0.285` in v2) · **Macro Top-10% Lift:** `2.62×`
  - **Calibration (Logit-Space Platt Scaling):** Global OOF Brier **`0.323 → 0.120`** (`0.32312 → 0.11985`; macro per-region Brier `0.293 → 0.137`).
  - **Biome Highlights:** Arid Saxaul (`kyzylkum_saxaul` ROC-AUC `0.886` / Lift `3.03×`; `aralkum_saxaul` ROC-AUC `0.816` / PR-AUC `0.796`), Montane (`zaamin` `0.863`, `baysun` `0.768`, `chatkal_west` `0.752`, `charvak` `0.746`), and Tugai (`tugai_amudarya` calibrated Brier improved from raw `0.871` to `0.143`, `ROC-AUC = 0.643`; `tugai_syrdarya` `0.671`; `tugai_zarafshan` `0.646`).
  - **Skill-Gated Pooled Weights (`mlModel2030.ts`):** Because isolated 2–3 region biome sub-models overfit regional climate shifts during LORO testing (`arid` `0.443`, `tugai` `0.574`, `montane` `0.719`), `selectModelParamsForBiome` gates sub-model activation on outperforming pooled CV, routing live inference to the stronger Global Pooled v3 parameters.

### 3. Spectral Drought Separation & Radiometric Harmonization (`server/ndviAnalyze.ts`)
- **Sentinel-2 Processing Baseline 04.00+ Harmonization:** Reads per-asset STAC `raster:bands` (`scale`, `offset`, `nodata`) with fallback checks on `earthsearch:boa_offset_applied` and `s2:processing_baseline ≥ 04.00`, removing the post-Jan-2022 `+1000` BOA offset before computing `NDVI`, `MSAVI2`, `NDMI`, multi-year anomalies, and 6-band GeoTIFF exports.
- **Resilient Execution:** 4-corner WGS84→UTM bbox projection, 10–12 s per-request STAC/COG timeouts with automatic retries, graceful tolerance if individual scenes or optional bands (`blue`, `green`, `swir16`, `swir22`) fail transiently, 1-pixel SCL cloud-halo dilation, and a 15-minute response cache.

---

## Static Atlas (v1) vs. Live Polygon Workbench (v3)

| Capability | Pre-Computed Regional Atlas (`v1`) | Live Custom ROI Workbench (`v3`) |
| --- | --- | --- |
| **Coverage** | 6 benchmark study regions (*Arslanbob*, *Baysun*, *Charvak*, *Chatkal West*, *Nuratau*, *Tugai Amudarya*) | Any drawn polygon/bbox (`≤ 400 km²`) anywhere in Uzbekistan |
| **Score Meaning** | Uncalibrated **within-region rankings** for local triage (not comparable across biomes) | **Calibrated 5-year loss probabilities** (`Brier 0.120`) + within-ROI top-10% (`p90`) overlay |
| **Validation** | Held-out *Baysun*: **ROC-AUC `0.882`**, **PR-AUC `0.451`** (vs. `0.067` baseline) | 11-stratum LORO-CV: **Macro ROC-AUC `0.739`**, **PR-AUC `0.346`**, **Lift `2.62×`** |
| **Optical & Moisture Inputs** | Static 2025 snapshot | Live Sentinel-2 `NDVI`, `NDMI`, `MSAVI2`, 2021–2025 seasonal norm, drought lag & clearing separation |

---

## v3 Ecological Upgrades & Open Research Limits

| Upgrade | Implemented Mechanism | Ecological & Validation Impact | Status |
| :---: | :--- | :--- | :---: |
| **11-Stratum Multi-Biome Model** | `montane`, `tugai`, and `arid` down to `ndvi2020 ≥ 0.08` (`msavi2020 ≥ 0.04`) | Added native desert saxaul skill (`kyzylkum 0.886`, `aralkum 0.816`) & calibrated `tugai_amudarya` (`0.143` Brier) | **Shipped (v3)** |
| **Spring Climate (`VPD` & `Precip`)** | March–May ERA5-Land `VPD` & CHIRPS precipitation covariates | Improved 11-region Macro PR-AUC (`0.285 → 0.346`) | **Shipped (v3)** |
| **Sentinel-1 C-Band SAR** | Summer `VH - VV` backscatter ratio (`uz_s1_vh_vv_2025.tif`) | Structural woody signal insensitive to bright sand reflectance | **Shipped (v3)** |
| **Access & Hydrology Distances** | 30 m `uz_dist_roads_m.tif` (OSM) & `uz_dist_water_m.tif` (JRC `≥ 20%`) | Captures access pressure corridors & riparian drying proximity | **Shipped (v3)** |
| **Soil-Adjusted `MSAVI2` Guard** | `MSAVI2` feature & `< 0.035` bright-sand exclusion floor | Prevents bare-desert reflection spikes below `NDVI 0.12` | **Shipped (v3)** |

### Methodological Limitations & Future Roadmap
- **Unverified Future Horizon:** 2025→2030 predictions cannot be empirically verified until 2030 imagery exists; validation metrics strictly reflect historical 2020→2025 transitions.
- **Feature & Climate Resolution Roadmap:** Training `ndvi_trend_5yr` used a 3-year (`2018–2020`) OLS slope (`0.0` fallback) while live scoring uses the available 5-year (`2021–2025`) seasonal slope; R2 spring climate layers were aligned to `300 m` with `20 km` smoothing. Future v4 retraining should align trend window definitions, substitute orographic **MSWEP (`0.1°`)** for CHIRPS in high mountains, and adopt terrain-flattened Sentinel-1 **RTC `γ⁰` / VOD** calibration.
- **Unobserved Field Drivers & Deep-Desert OSM Gaps:** OpenStreetMap unpaved tracks are incomplete across deep Kyzylkum and Ustyurt (no mapped road does not guarantee zero vehicle access). Livestock grazing intensity (*yaylov*), manual saxaul uprooting, and floodplain groundwater drawdown remain unobserved (`tugai` ROC-AUC `0.64–0.67`).
- **Triage vs. Hectare Forecast:** Within-ROI `High` (`p90`) highlights top-priority inspection targets, not guaranteed hectares of future clearing.

---

## Key Product & Field Features

- **Interactive Map Workbench:** Draw custom polygons or rectangles (`≤ 400 km²`), toggle `Overall Risk`, `Worst-Case Hotspots`, `Sentinel-2 NDVI`, basemaps (`Map`, `Topo`, `Satellite`), Uzbekistan border overlay, and pixel-level hover inspection.
- **Spatial Hotspot Clustering & Priority Field Routing:** Aggregates high/elevated 30 m pixels into ranked field clusters (`src/lib/hotspotClusters.ts`), classifies primary ecological drivers (e.g., `settlement_edge`, `cropland_pressure`, `riparian_encroachment`, `hydrological_drying`, `road_proximity`, `vpd_drought_lag`, `sar_structural_drop`, `moisture_stress`, `steep_slope_radiation`, `arid_degradation`, `protected_core_alert`), preserves `WDPA` as a standalone badge, and builds a **unified priority-rank inspection route (`#1 → #2 → ...`)** exportable as **GPX**, **KML**, and **GeoJSON**.
- **Field Watchlist (`localStorage`):** Save custom ROIs, re-run checks with automatic metric updates, track verification status (`monitoring`, `field_check`, `verified_clear`), and export saved watchlists as GeoJSON.
- **GIS & Reporting Exports:** Multi-band GeoTIFF downloads (`NDVI`, `dNDVI change`, and harmonized `6-band Sentinel-2` `[B2, B3, B4, B8, B11, B12]`), CSV pixel/grid tables, localized **Markdown (`.md`) / Plain Text (`.txt`) Field Briefs**, and clean `@media print` reports.
- **Full Trilingual UI:** Complete English (`en`), Russian (`ru`), and Uzbek (`uz`) localization (`412` balanced dictionary keys in `src/lib/i18n.ts`).

---

## Repository Structure

```text
├── api/
│   ├── health.ts                    # Vercel /api/health endpoint (reports phase5_2025_v3_biome_stratified & 11 strata)
│   ├── ndvi-analyze.ts              # Vercel serverless endpoint for live Sentinel-2 NDVI/NDMI & seasonal norm
│   └── ndvi-geotiff.ts              # Vercel serverless endpoint for NDVI, dNDVI & harmonized 6-band GeoTIFF export
├── pipeline/
│   ├── phase2_gee_export_uz_covariates.js   # GEE export of nationwide 6-band terrain/cover tiles
│   ├── phase2_colab_cog_to_r2.py            # Mosaic, 50 km Euclidean distance transforms, COG conversion & R2 upload
│   ├── export_hansen_lossyear_gee.py        # Export & align Hansen 2001–2024 historical loss COG
│   ├── phase4_gee_export_2025_retrain.js    # GEE export of 2020→2025 samples across 11 strata
│   ├── phase4_train_2025_model.py           # Leak-free 11-region LORO-CV B-spline trainer & Platt/isotonic calibrator
│   ├── phase5_v3_colab_complete.ipynb       # Canonical v3 end-to-end notebook (S1/ERA5/CHIRPS/JRC/OSM COGs + manifest + v3 model)
│   ├── phase2_colab_cog_to_r2.ipynb         # Phase 2 Colab wrapper
│   ├── phase4_colab_retrain_and_hansen.ipynb# Legacy Phase 4 Colab wrapper (superseded by phase5_v3_colab_complete.ipynb)
│   └── r2_cors.json                         # Cloudflare R2 CORS policy for HTTP Range requests
├── public/assets/aistudio/
│   ├── ABOUT_THIS_DATA_0737896e.md          # Static v1 atlas metadata notes
│   ├── backtest_2020_2025_report.json       # 11-region v3 LORO-CV & calibration benchmark report
│   ├── region_summary_bd402cf9.csv          # Pre-computed summary metrics for the 6 atlas regions
│   ├── risk_grid_1km_9d9982a1.csv           # 1 km aggregated risk grid cells
│   └── high_risk_pixels_29f6222d.csv        # Sampled top-tier atlas hotspot pixels
├── server/
│   └── ndviAnalyze.ts               # Core STAC search, PB04+ BOA harmonization, SCL masking, baseline & GeoTIFF engine
├── server.ts                        # Express + Vite dev/prod server with API routes & security headers
├── src/
│   ├── components/                  # Map, UnifiedAnalysisPanel, RegionalDashboard, AreaInfoPage, Drawers, SVG Charts
│   ├── data/
│   │   └── model_params_2025_v2.json# Compact v3 15-feature B-spline weights, medians & Platt calibration parameters
│   ├── lib/                         # cogConfig, cogCovariates, mlModel2030, hotspotClusters, fieldBrief, i18n, watchlist
│   └── types/                       # Shared TypeScript interfaces
├── .env.example                     # Environment variable template
├── vercel.json                      # Vercel serverless 60s timeouts, SPA rewrites & security headers
└── package.json
```

---

## Local Setup & Environment Variables

### Prerequisites
- **Node.js** `>= 20` and **Bun** (the checked-in lockfile is Bun's lock format)
- Outbound HTTPS access to public Sentinel-2 COGs (`earth-search.aws.element84.com`, `sentinel-cogs.s3.us-west-2.amazonaws.com`) and the Cloudflare R2 COG CDN.

### Installation & Running Locally

```bash
# 1. Install dependencies
bun install --frozen-lockfile

# 2. Optional: configure custom R2 COG base URL (defaults use GreenMount's public R2 bucket)
cp .env.example .env

# 3. Start full-stack dev server (Express API + Vite SPA on http://localhost:3000)
bun run dev
```

### Verification & Production Start

```bash
bun run test          # Focused geospatial, ML scoring & API validation tests
bun run lint          # TypeScript typecheck (tsc --noEmit)
bun run build         # Production frontend bundle -> dist/
bun run start         # Run production Express server (NODE_ENV=production tsx server.ts)
```

Verify API readiness anytime via `GET /api/health` (returns `model: "phase5_2025_v3_biome_stratified"`, `modelFeatures: 15`, `regions`, and `trainingStrata`).

The Regional Reports page and exported field briefs identify the active model artifact and 30 m covariate version, summarize the 2020–2025 11-region leave-one-region-out validation, and link to the full backtest report. CI runs the same test, typecheck, and production build checks on pushes and pull requests.

### Environment Variables (`.env.example`)

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `VITE_COG_BASE_URL` | Optional | Public GreenMount R2 v1 bucket | Custom HTTPS base URL for the 13 Uzbekistan COGs, `uz_hansen_lossyear.tif`, and `uz_covariates_manifest.json` |
| `PORT` | Optional | `3000` | HTTP port for `server.ts` |
| `GEE_SERVICE_ACCOUNT_JSON` / `GEE_CLIENT_EMAIL` + `GEE_PRIVATE_KEY` | Offline only | `""` | Documented solely for optional Google Earth Engine export scripts (not used by Express/Vercel runtime) |

---

## Offline GEE & Python Pipeline

All offline raster engineering and model training scripts reside in `/pipeline/`:

1. **Core 30 m Covariates (`phase2_gee_export_uz_covariates.js` → `phase2_colab_cog_to_r2.py`):** Exports 6-band terrain/landcover tiles across Uzbekistan, computes streaming 50 km Euclidean distances (`scipy.ndimage.distance_transform_edt`), converts to `DEFLATE`-compressed `EPSG:4326` COGs with `512×512` tiles and overviews, and uploads to Cloudflare R2 with `r2_cors.json`.
2. **Historical Loss Mask (`export_hansen_lossyear_gee.py`):** Exports and aligns `uz_hansen_lossyear.tif` (`2001–2024`) to the exact nationwide COG grid.
3. **v3 Climate/Radar/Access Layers & Model Retraining (`phase5_v3_colab_complete.ipynb` / `phase4_gee_export_2025_retrain.js` → `phase4_train_2025_model.py`):** Builds `uz_dist_water_m.tif` (JRC `≥ 20%`), `uz_dist_roads_m.tif` (OSM), `uz_s1_vh_vv_2025.tif` (Sentinel-1), `uz_spring_vpd_2025.tif` (ERA5-Land), and `uz_spring_precip_2025.tif` (CHIRPS), extracts 2020→2025 unstratified samples across 11 strata, trains the leak-free 15-feature B-spline logistic model with LORO-CV + logit-Platt calibration, and exports `src/data/model_params_2025_v2.json`, `public/assets/aistudio/backtest_2020_2025_report.json`, and `uz_covariates_manifest.json`.

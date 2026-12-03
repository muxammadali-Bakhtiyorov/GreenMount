# Forest-loss risk, Uzbekistan, 2025 to 2030 (non-loss pixels)

What it is: a model's ranking of pixels that had NOT yet lost forest by 2025, by risk of losing it (NDVI drop of 0.2 or more) over the next 5 years.
Regions: arslanbob, baysun, charvak, chatkal_west, nuratau, tugai_amudarya. (kyzylkum_saxaul removed: too few pixels, not meaningful.)

Columns
- lon, lat: pixel location
- region: study area
- risk_score: higher = riskier. Compare pixels within the same region only. It is NOT a probability.
- tier: Low / Medium / Elevated / High. High = top 10% of risk within the region.
- ndvi2025: vegetation greenness in 2025
- grid file: cell_lon/cell_lat = centre of a ~1 km cell; pixels = pixels in the cell; mean_risk, max_risk; high_share = share of High pixels

Quality: tested on a region never used in training (baysun): PR-AUC 0.451 vs coin flip 0.067, ROC-AUC 0.882. On other unseen regions during development PR-AUC was about 0.27.
Limits: nothing can verify 2030 yet. Loss = NDVI drop, which also includes drought, grazing, fire and crop change. Risk percentages are not forecasts of how much will be lost.

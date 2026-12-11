#!/usr/bin/env python3
"""
phase2_colab_cog_to_r2.py
===============================================================================
Phase 2 — Build Nationwide Uzbekistan 30 m Cloud Optimized GeoTIFFs (COGs)
and Upload to Cloudflare R2.

Designed to run in Google Colab (12.7 GB RAM safe via windowed streaming) or
any Linux machine with GDAL + Python rasterio/scipy/boto3.

Inputs:
  Exported GEE tiles `uz_cov_r*_c*.tif` from `phase2_gee_export_uz_covariates.js`
  (6-band Int16 GeoTIFFs with NoData = -32768):
    1: elevation      (m)
    2: slope_deg      (degrees 0..90)
    3: aspect_deg     (degrees 0..359)
    4: treecover2000  (0..100 %)
    5: protected_flag (0/1)
    6: landcover      (ESA WorldCover v200 classes)

Outputs (8 core single-band COGs + optional 5 v3 COGs + manifest.json):
  Core (8):
  - uz_elevation_m.tif        (int16,  nodata=-32768)
  - uz_slope_deg.tif          (uint8,  nodata=255)
  - uz_aspect_deg.tif         (uint16, nodata=65535)
  - uz_treecover2000_pct.tif  (uint8,  nodata=255)
  - uz_protected_flag.tif     (uint8,  nodata=255)
  - uz_landcover_esa.tif      (uint8,  nodata=255)
  - uz_dist_settlement_m.tif  (uint16, nodata=65535, meters to WorldCover=50)
  - uz_dist_cropland_m.tif    (uint16, nodata=65535, meters to WorldCover=40)

  Optional v3 (5):
  - uz_dist_water_m.tif       (uint16, nodata=65535, scale=1,   meters to JRC water)
  - uz_dist_roads_m.tif       (uint16, nodata=65535, scale=1,   meters to OSM roads/tracks)
  - uz_s1_vh_vv_2025.tif      (int16,  nodata=-32768, scale=0.01, S1 VH-VV dB)
  - uz_spring_vpd_2025.tif    (uint16, nodata=65535, scale=0.01, ERA5 spring VPD kPa)
  - uz_spring_precip_2025.tif (uint16, nodata=65535, scale=1,   CHIRPS spring precip mm)

  Index:
  - uz_covariates_manifest.json

Usage:
  python phase2_colab_cog_to_r2.py \
      --input-dir /content/drive/MyDrive/GreenMount_Phase2_Covariates \
      --work-dir /content/greenmount_cogs \
      --upload-r2
===============================================================================
"""

from __future__ import annotations

import argparse
import glob
import json
import math
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT
from rasterio.windows import Window
from scipy.ndimage import distance_transform_edt

SRC_NODATA = -32768
MAX_DIST_M = 50000
BLOCK_SIZE = 512
CHUNK_SIZE = 2048  # streaming window size (~4M px -> <40 MB RAM)
DIST_TILE_PX = 4096
DIST_HALO_PX = 1800  # ~54 km halo at 30 m so cross-tile distances >= 50 km stay exact

# Exact band specs expected by GreenMount frontend (`src/lib/cogConfig.ts`)
PRIMARY_BANDS = [
    {
        "src_band": 1,
        "key": "elevation",
        "filename": "uz_elevation_m.tif",
        "dtype": "int16",
        "nodata": -32768,
        "resampling": "BILINEAR",
        "units": "meters",
        "min": -500,
        "max": 8000,
    },
    {
        "src_band": 2,
        "key": "slope",
        "filename": "uz_slope_deg.tif",
        "dtype": "uint8",
        "nodata": 255,
        "resampling": "AVERAGE",
        "units": "degrees",
        "min": 0,
        "max": 90,
    },
    {
        "src_band": 3,
        "key": "aspect",
        "filename": "uz_aspect_deg.tif",
        "dtype": "uint16",
        "nodata": 65535,
        "resampling": "NEAREST",
        "units": "degrees",
        "min": 0,
        "max": 359,
    },
    {
        "src_band": 4,
        "key": "treecover2000",
        "filename": "uz_treecover2000_pct.tif",
        "dtype": "uint8",
        "nodata": 255,
        "resampling": "AVERAGE",
        "units": "percent",
        "min": 0,
        "max": 100,
    },
    {
        "src_band": 5,
        "key": "protected_flag",
        "filename": "uz_protected_flag.tif",
        "dtype": "uint8",
        "nodata": 255,
        "resampling": "NEAREST",
        "units": "binary",
        "min": 0,
        "max": 1,
    },
    {
        "src_band": 6,
        "key": "landcover",
        "filename": "uz_landcover_esa.tif",
        "dtype": "uint8",
        "nodata": 255,
        "resampling": "MODE",
        "units": "esa_worldcover_code",
        "min": 10,
        "max": 100,
    },
]

DISTANCE_BANDS = [
    {
        "key": "dist_settlement_m",
        "filename": "uz_dist_settlement_m.tif",
        "target_class": 50,  # ESA WorldCover Built-up
        "dtype": "uint16",
        "nodata": 65535,
        "resampling": "BILINEAR",
        "units": "meters",
    },
    {
        "key": "dist_cropland_m",
        "filename": "uz_dist_cropland_m.tif",
        "target_class": 40,  # ESA WorldCover Cropland
        "dtype": "uint16",
        "nodata": 65535,
        "resampling": "BILINEAR",
        "units": "meters",
    },
]

# Optional v3 band specs synchronized with `src/lib/cogConfig.ts`
OPTIONAL_V3_BANDS = [
    {
        "key": "dist_water_m",
        "filename": "uz_dist_water_m.tif",
        "dtype": "uint16",
        "nodata": 65535,
        "resampling": "BILINEAR",
        "units": "meters",
        "scale": 1,
    },
    {
        "key": "dist_roads_m",
        "filename": "uz_dist_roads_m.tif",
        "dtype": "uint16",
        "nodata": 65535,
        "resampling": "BILINEAR",
        "units": "meters",
        "scale": 1,
    },
    {
        "key": "s1_vh_vv_db",
        "filename": "uz_s1_vh_vv_2025.tif",
        "dtype": "int16",
        "nodata": -32768,
        "resampling": "BILINEAR",
        "units": "dB",
        "scale": 0.01,
    },
    {
        "key": "spring_vpd_kpa",
        "filename": "uz_spring_vpd_2025.tif",
        "dtype": "uint16",
        "nodata": 65535,
        "resampling": "BILINEAR",
        "units": "kPa",
        "scale": 0.01,
    },
    {
        "key": "spring_precip_mm",
        "filename": "uz_spring_precip_2025.tif",
        "dtype": "uint16",
        "nodata": 65535,
        "resampling": "BILINEAR",
        "units": "mm",
        "scale": 1,
    },
]

OSM_ROAD_HIGHWAYS = (
    "('motorway','trunk','primary','secondary','tertiary',"
    "'unclassified','residential','service','track','path','bridleway')"
)


def run_cmd(cmd: list[str]) -> None:
    print("+", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True)


def build_vrt(input_dir: Path, vrt_path: Path) -> list[str]:
    tiles = sorted(glob.glob(str(input_dir / "uz_cov_*.tif")))
    if not tiles:
        raise FileNotFoundError(f"No uz_cov_*.tif tiles found in {input_dir}")
    print(f"Found {len(tiles)} exported GeoTIFF tile(s) in {input_dir}")
    run_cmd([
        "gdalbuildvrt",
        "-overwrite",
        "-srcnodata", str(SRC_NODATA),
        "-vrtnodata", str(SRC_NODATA),
        str(vrt_path),
        *tiles,
    ])
    return tiles


def translate_to_cog(src_tif: Path, dst_cog: Path, resampling: str) -> None:
    if dst_cog.exists():
        dst_cog.unlink()
    run_cmd([
        "gdal_translate",
        str(src_tif),
        str(dst_cog),
        "-of", "COG",
        "-co", "COMPRESS=DEFLATE",
        "-co", "PREDICTOR=2",
        "-co", f"BLOCKSIZE={BLOCK_SIZE}",
        "-co", f"RESAMPLING={resampling}",
        "-co", "OVERVIEWS=IGNORE_EXISTING",
        "-co", "NUM_THREADS=ALL_CPUS",
        "-co", "BIGTIFF=IF_SAFER",
    ])


def export_primary_cogs(vrt_path: Path, tmp_dir: Path, out_dir: Path) -> None:
    with rasterio.open(vrt_path) as src:
        width, height = src.width, src.height
        transform = src.transform
        crs = src.crs
        print(f"Mosaic dimensions: {width} x {height} px, CRS={crs}, res=({transform.a:.7f}, {abs(transform.e):.7f})")

        for spec in PRIMARY_BANDS:
            cog_path = out_dir / spec["filename"]
            if cog_path.exists():
                print(f"[skip] {cog_path.name} already exists")
                continue

            tmp_tif = tmp_dir / f"raw_{spec['filename']}"
            dtype = np.dtype(spec["dtype"])
            dst_nodata = spec["nodata"]
            vmin, vmax = spec["min"], spec["max"]
            bidx = spec["src_band"]

            profile = {
                "driver": "GTiff",
                "width": width,
                "height": height,
                "count": 1,
                "dtype": spec["dtype"],
                "crs": crs,
                "transform": transform,
                "nodata": dst_nodata,
                "tiled": True,
                "blockxsize": BLOCK_SIZE,
                "blockysize": BLOCK_SIZE,
                "compress": "DEFLATE",
                "BIGTIFF": "IF_SAFER",
            }

            print(f"[1/2] Streaming band {bidx} -> {tmp_tif.name} ({spec['dtype']}, nodata={dst_nodata})")
            with rasterio.open(tmp_tif, "w", **profile) as dst:
                for row_off in range(0, height, CHUNK_SIZE):
                    win_h = min(CHUNK_SIZE, height - row_off)
                    for col_off in range(0, width, CHUNK_SIZE):
                        win_w = min(CHUNK_SIZE, width - col_off)
                        win = Window(col_off, row_off, win_w, win_h)
                        arr = src.read(bidx, window=win)
                        valid = arr != SRC_NODATA
                        out = np.full(arr.shape, dst_nodata, dtype=dtype)
                        if np.any(valid):
                            clipped = np.clip(arr[valid], vmin, vmax).astype(dtype)
                            out[valid] = clipped
                        dst.write(out, 1, window=win)

            print(f"[2/2] Converting {tmp_tif.name} -> COG {cog_path.name}")
            translate_to_cog(tmp_tif, cog_path, spec["resampling"])
            tmp_tif.unlink(missing_ok=True)


def export_distance_cogs(landcover_cog: Path, tmp_dir: Path, out_dir: Path) -> None:
    with rasterio.open(landcover_cog) as lc:
        width, height = lc.width, lc.height
        transform = lc.transform
        crs = lc.crs
        lc_nodata = int(lc.nodata if lc.nodata is not None else 255)
        res_lon = abs(transform.a)
        res_lat = abs(transform.e)
        dy_m = res_lat * 111320.0

        for spec in DISTANCE_BANDS:
            cog_path = out_dir / spec["filename"]
            if cog_path.exists():
                print(f"[skip] {cog_path.name} already exists")
                continue

            tmp_tif = tmp_dir / f"raw_{spec['filename']}"
            target_code = spec["target_class"]
            dst_nodata = spec["nodata"]

            profile = {
                "driver": "GTiff",
                "width": width,
                "height": height,
                "count": 1,
                "dtype": "uint16",
                "crs": crs,
                "transform": transform,
                "nodata": dst_nodata,
                "tiled": True,
                "blockxsize": BLOCK_SIZE,
                "blockysize": BLOCK_SIZE,
                "compress": "DEFLATE",
                "BIGTIFF": "IF_SAFER",
            }

            print(f"[1/2] Computing metric distance to WorldCover={target_code} -> {tmp_tif.name}")
            with rasterio.open(tmp_tif, "w", **profile) as dst:
                for row_off in range(0, height, DIST_TILE_PX):
                    core_h = min(DIST_TILE_PX, height - row_off)
                    pad_top = max(0, row_off - DIST_HALO_PX)
                    pad_bot = min(height, row_off + core_h + DIST_HALO_PX)
                    pad_h = pad_bot - pad_top
                    rel_y0 = row_off - pad_top

                    # Latitude at tile center for exact longitudinal meters/pixel
                    mid_lat = transform.f + (row_off + core_h * 0.5) * transform.e
                    dx_m = res_lon * 111320.0 * max(0.1, math.cos(math.radians(mid_lat)))

                    for col_off in range(0, width, DIST_TILE_PX):
                        core_w = min(DIST_TILE_PX, width - col_off)
                        pad_left = max(0, col_off - DIST_HALO_PX)
                        pad_right = min(width, col_off + core_w + DIST_HALO_PX)
                        pad_w = pad_right - pad_left
                        rel_x0 = col_off - pad_left

                        pad_win = Window(pad_left, pad_top, pad_w, pad_h)
                        lc_pad = lc.read(1, window=pad_win)
                        lc_core = lc_pad[rel_y0:rel_y0 + core_h, rel_x0:rel_x0 + core_w]
                        valid_core = lc_core != lc_nodata

                        out_core = np.full((core_h, core_w), dst_nodata, dtype=np.uint16)
                        if np.any(valid_core):
                            is_target = lc_pad == target_code
                            if np.any(is_target):
                                dist_pad = distance_transform_edt(~is_target, sampling=(dy_m, dx_m))
                                dist_core = dist_pad[rel_y0:rel_y0 + core_h, rel_x0:rel_x0 + core_w]
                                dist_u16 = np.clip(np.rint(dist_core), 0, MAX_DIST_M).astype(np.uint16)
                                out_core[valid_core] = dist_u16[valid_core]
                            else:
                                # No settlement/cropland within ~54km halo -> cap at MAX_DIST_M
                                out_core[valid_core] = MAX_DIST_M

                        dst.write(out_core, 1, window=Window(col_off, row_off, core_w, core_h))

            print(f"[2/2] Converting {tmp_tif.name} -> COG {cog_path.name}")
            translate_to_cog(tmp_tif, cog_path, spec["resampling"])
            tmp_tif.unlink(missing_ok=True)


def compute_binary_distance_cog(
    src_ds: rasterio.DatasetReader,
    band_idx: int,
    predicate: Callable[[np.ndarray], np.ndarray],
    cog_path: Path,
    tmp_dir: Path,
    *,
    valid_mask_ds: rasterio.DatasetReader | None = None,
    valid_nodata: int = 255,
    nodata: int = 65535,
    resampling: str = "BILINEAR",
    label: str = "binary target",
) -> None:
    if cog_path.exists():
        print(f"[skip] {cog_path.name} already exists")
        return

    width, height = src_ds.width, src_ds.height
    transform = src_ds.transform
    crs = src_ds.crs
    res_lon = abs(transform.a)
    res_lat = abs(transform.e)
    dy_m = res_lat * 111320.0
    src_nodata = src_ds.nodata
    tmp_tif = tmp_dir / f"raw_{cog_path.name}"

    profile = {
        "driver": "GTiff",
        "width": width,
        "height": height,
        "count": 1,
        "dtype": "uint16",
        "crs": crs,
        "transform": transform,
        "nodata": nodata,
        "tiled": True,
        "blockxsize": BLOCK_SIZE,
        "blockysize": BLOCK_SIZE,
        "compress": "DEFLATE",
        "BIGTIFF": "IF_SAFER",
    }

    print(f"[1/2] Computing metric distance to {label} -> {tmp_tif.name}")
    with rasterio.open(tmp_tif, "w", **profile) as dst:
        for row_off in range(0, height, DIST_TILE_PX):
            core_h = min(DIST_TILE_PX, height - row_off)
            pad_top = max(0, row_off - DIST_HALO_PX)
            pad_bot = min(height, row_off + core_h + DIST_HALO_PX)
            pad_h = pad_bot - pad_top
            rel_y0 = row_off - pad_top

            mid_lat = transform.f + (row_off + core_h * 0.5) * transform.e
            dx_m = res_lon * 111320.0 * max(0.1, math.cos(math.radians(mid_lat)))

            for col_off in range(0, width, DIST_TILE_PX):
                core_w = min(DIST_TILE_PX, width - col_off)
                pad_left = max(0, col_off - DIST_HALO_PX)
                pad_right = min(width, col_off + core_w + DIST_HALO_PX)
                pad_w = pad_right - pad_left
                rel_x0 = col_off - pad_left

                pad_win = Window(pad_left, pad_top, pad_w, pad_h)
                core_win = Window(col_off, row_off, core_w, core_h)
                arr_pad = src_ds.read(band_idx, window=pad_win)
                arr_core = arr_pad[rel_y0:rel_y0 + core_h, rel_x0:rel_x0 + core_w]

                if valid_mask_ds is not None:
                    valid_core = valid_mask_ds.read(1, window=core_win) != valid_nodata
                elif src_nodata is not None:
                    valid_core = arr_core != src_nodata
                else:
                    valid_core = np.ones_like(arr_core, dtype=bool)

                out_core = np.full((core_h, core_w), nodata, dtype=np.uint16)
                if np.any(valid_core):
                    is_target = predicate(arr_pad)
                    if np.any(is_target):
                        dist_pad = distance_transform_edt(~is_target, sampling=(dy_m, dx_m))
                        dist_core = dist_pad[rel_y0:rel_y0 + core_h, rel_x0:rel_x0 + core_w]
                        dist_u16 = np.clip(np.rint(dist_core), 0, MAX_DIST_M).astype(np.uint16)
                        out_core[valid_core] = dist_u16[valid_core]
                    else:
                        out_core[valid_core] = MAX_DIST_M

                dst.write(out_core, 1, window=core_win)

    print(f"[2/2] Converting {tmp_tif.name} -> COG {cog_path.name}")
    translate_to_cog(tmp_tif, cog_path, resampling)
    tmp_tif.unlink(missing_ok=True)


def export_water_distance_cog(
    water_src: Path,
    ref_cog: Path,
    tmp_dir: Path,
    out_dir: Path,
    water_threshold: int = 20,
) -> None:
    water_cog = out_dir / "uz_dist_water_m.tif"
    if water_cog.exists():
        print(f"[skip] {water_cog.name} already exists")
        return

    with rasterio.open(ref_cog) as ref, rasterio.open(water_src) as src:
        ref_nodata = int(ref.nodata if ref.nodata is not None else 255)
        with WarpedVRT(
            src,
            crs=ref.crs,
            transform=ref.transform,
            width=ref.width,
            height=ref.height,
            resampling=Resampling.nearest,
        ) as aligned:
            # Handle both binary (0/1) masks and JRC occurrence (0..100%) rasters cleanly
            compute_binary_distance_cog(
                aligned,
                1,
                lambda a: (a == 1) if np.nanmax(a) <= 1 else (a >= water_threshold),
                water_cog,
                tmp_dir,
                valid_mask_ds=ref,
                valid_nodata=ref_nodata,
                nodata=65535,
                label=f"JRC surface water (mask==1 or >= {water_threshold}%)",
            )


def export_osm_roads_cog(osm_pbf: Path, ref_cog: Path, tmp_dir: Path, out_dir: Path) -> None:
    roads_cog = out_dir / "uz_dist_roads_m.tif"
    if roads_cog.exists():
        print(f"[skip] {roads_cog.name} already exists")
        return

    roads_gpkg = tmp_dir / "uz_roads.gpkg"
    roads_mask_tif = tmp_dir / "uz_roads_mask.tif"
    with rasterio.open(ref_cog) as ref:
        bounds = ref.bounds
        width, height = ref.width, ref.height
        ref_nodata = int(ref.nodata if ref.nodata is not None else 255)

        run_cmd([
            "ogr2ogr", "-f", "GPKG", "-overwrite", str(roads_gpkg), str(osm_pbf), "lines",
            "-where", f"highway IN {OSM_ROAD_HIGHWAYS}",
            "-nln", "roads", "--config", "OSM_USE_CUSTOM_INDEXING", "NO",
        ])
        run_cmd([
            "gdal_rasterize", "-l", "roads", "-burn", "1", "-init", "0", "-a_nodata", "255", "-ot", "Byte",
            "-ts", str(width), str(height),
            "-te", str(bounds.left), str(bounds.bottom), str(bounds.right), str(bounds.top),
            "-co", "TILED=YES", "-co", f"BLOCKXSIZE={BLOCK_SIZE}", "-co", f"BLOCKYSIZE={BLOCK_SIZE}",
            "-co", "COMPRESS=DEFLATE", "-co", "BIGTIFF=IF_SAFER",
            str(roads_gpkg), str(roads_mask_tif),
        ])
        with rasterio.open(roads_mask_tif) as rmask:
            compute_binary_distance_cog(
                rmask,
                1,
                lambda a: a == 1,
                roads_cog,
                tmp_dir,
                valid_mask_ds=ref,
                valid_nodata=ref_nodata,
                nodata=65535,
                label="OSM unpaved tracks & roads",
            )
    roads_mask_tif.unlink(missing_ok=True)
    roads_gpkg.unlink(missing_ok=True)


def export_aligned_v3_cog(
    src_path: Path,
    src_band: int,
    spec: dict[str, Any],
    ref_cog: Path | None,
    tmp_dir: Path,
    out_dir: Path,
    *,
    align_to_ref: bool = True,
) -> None:
    cog_path = out_dir / spec["filename"]
    if cog_path.exists():
        print(f"[skip] {cog_path.name} already exists")
        return

    tmp_tif = tmp_dir / f"raw_{spec['filename']}"
    if align_to_ref and ref_cog is not None and ref_cog.exists():
        with rasterio.open(ref_cog) as ref, rasterio.open(src_path) as src:
            dst_dtype = np.dtype(spec["dtype"])
            dst_nodata = spec["nodata"]
            src_nodata = src.nodata
            resamp = Resampling.bilinear if spec["resampling"] == "BILINEAR" else Resampling.nearest
            profile = {
                "driver": "GTiff",
                "width": ref.width,
                "height": ref.height,
                "count": 1,
                "dtype": spec["dtype"],
                "crs": ref.crs,
                "transform": ref.transform,
                "nodata": dst_nodata,
                "tiled": True,
                "blockxsize": BLOCK_SIZE,
                "blockysize": BLOCK_SIZE,
                "compress": "DEFLATE",
                "BIGTIFF": "IF_SAFER",
            }
            with WarpedVRT(
                src,
                crs=ref.crs,
                transform=ref.transform,
                width=ref.width,
                height=ref.height,
                resampling=resamp,
                src_nodata=src_nodata,
                nodata=dst_nodata,
            ) as aligned, rasterio.open(tmp_tif, "w", **profile) as dst:
                for row_off in range(0, ref.height, CHUNK_SIZE):
                    win_h = min(CHUNK_SIZE, ref.height - row_off)
                    for col_off in range(0, ref.width, CHUNK_SIZE):
                        win_w = min(CHUNK_SIZE, ref.width - col_off)
                        win = Window(col_off, row_off, win_w, win_h)
                        arr = aligned.read(src_band, window=win).astype(dst_dtype)
                        dst.write(arr, 1, window=win)
    else:
        # Preserve native coarse grid (e.g., ERA5-Land 0.1 deg / CHIRPS 0.05 deg) as compact COG
        run_cmd([
            "gdal_translate",
            "-b", str(src_band),
            "-a_nodata", str(spec["nodata"]),
            "-co", "COMPRESS=DEFLATE",
            str(src_path),
            str(tmp_tif),
        ])

    translate_to_cog(tmp_tif, cog_path, spec["resampling"])
    tmp_tif.unlink(missing_ok=True)


def validate_and_smoke_test(out_dir: Path) -> dict[str, Any]:
    all_specs: list[dict[str, Any]] = list(PRIMARY_BANDS) + list(DISTANCE_BANDS)
    for spec in OPTIONAL_V3_BANDS:
        if (out_dir / spec["filename"]).exists():
            all_specs.append(spec)
    band_info: dict[str, Any] = {}
    has_v3_bands = any((out_dir / spec["filename"]).exists() for spec in OPTIONAL_V3_BANDS)

    for spec in all_specs:
        cog_path = out_dir / spec["filename"]
        if not cog_path.exists():
            raise FileNotFoundError(f"Missing output COG: {cog_path}")

        # Validate COG internal tiling + overviews via rio-cogeo if installed
        subprocess.run(["rio", "cogeo", "validate", str(cog_path)], check=True)

        with rasterio.open(cog_path) as ds:
            bounds = [round(float(x), 6) for x in ds.bounds]
            entry: dict[str, Any] = {
                "filename": spec["filename"],
                "dtype": spec["dtype"],
                "nodata": spec["nodata"],
                "units": spec["units"],
                "width": ds.width,
                "height": ds.height,
                "sizeBytes": cog_path.stat().st_size,
            }
            if "scale" in spec:
                entry["scale"] = spec["scale"]
            band_info[spec["key"]] = entry
            ref_bounds = bounds
            ref_res = [abs(float(ds.transform.a)), abs(float(ds.transform.e))]

    # Sample well-known Uzbekistan mountain/tugai/arid validation coordinates
    probes = [
        ("Charvak Forest", 70.05, 41.68),
        ("Baysun Juniper", 67.20, 38.33),
        ("Nuratau Ridge", 66.75, 40.58),
        ("Tugai Amudarya", 60.57, 42.00),
        ("Kyzylkum Saxaul", 64.05, 40.60),
    ]
    print("\n--- Covariate Smoke Test at Reference Coordinates ---")
    for label, lon, lat in probes:
        vals: dict[str, Any] = {}
        for spec in all_specs:
            with rasterio.open(out_dir / spec["filename"]) as ds:
                row, col = ds.index(lon, lat)
                if 0 <= row < ds.height and 0 <= col < ds.width:
                    raw_val = int(ds.read(1, window=Window(col, row, 1, 1))[0, 0])
                    if raw_val == spec["nodata"]:
                        vals[spec["key"]] = None
                    else:
                        scale = spec.get("scale", 1)
                        vals[spec["key"]] = round(raw_val * scale, 4) if scale != 1 else raw_val
                else:
                    vals[spec["key"]] = None
        if vals.get("slope") is not None:
            vals["qiyalik"] = 1 if vals["slope"] >= 15 else 0
        print(f"  {label} ({lon}, {lat}): {vals}")

    manifest = {
        "version": "uz-covariates-30m-v3" if has_v3_bands else "uz-covariates-30m-v1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "crs": "EPSG:4326",
        "bbox": ref_bounds,
        "resolutionDeg": ref_res,
        "qiyalikSlopeThresholdDeg": 15,
        "bands": band_info,
    }
    manifest_path = out_dir / "uz_covariates_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nSaved manifest -> {manifest_path}")
    return manifest


def upload_to_r2(out_dir: Path, prefix: str) -> None:
    import boto3
    from botocore.config import Config

    account_id = os.environ["R2_ACCOUNT_ID"].strip()
    access_key = os.environ["R2_ACCESS_KEY_ID"].strip()
    secret_key = os.environ["R2_SECRET_ACCESS_KEY"].strip()
    bucket = os.environ["R2_BUCKET"].strip()
    clean_prefix = prefix.strip("/")

    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name="auto",
        config=Config(signature_version="s3v4"),
    )

    files = sorted(out_dir.glob("*.tif")) + [out_dir / "uz_covariates_manifest.json"]
    for p in files:
        key = f"{clean_prefix}/{p.name}" if clean_prefix else p.name
        is_json = p.suffix == ".json"
        extra = {
            "ContentType": "application/json" if is_json else "image/tiff",
            "CacheControl": "public, max-age=300" if is_json else "public, max-age=31536000, immutable",
        }
        size_mb = p.stat().st_size / (1024 * 1024)
        print(f"Uploading {p.name} ({size_mb:.1f} MB) -> r2://{bucket}/{key}")
        s3.upload_file(str(p), bucket, key, ExtraArgs=extra)

    print("Upload to Cloudflare R2 complete!")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input-dir", required=True, help="Directory with exported uz_cov_*.tif tiles")
    ap.add_argument("--work-dir", default="./cog_build", help="Working/output directory")
    ap.add_argument("--upload-r2", action="store_true", help="Upload built COGs to Cloudflare R2 via env vars")
    ap.add_argument("--r2-prefix", default="greenmount-uz-v1", help="Object prefix inside the R2 bucket")
    # Optional v3 layer inputs (skipped safely when omitted)
    ap.add_argument("--water-tif", help="Optional JRC GSW binary/occurrence GeoTIFF or VRT for uz_dist_water_m.tif")
    ap.add_argument("--osm-pbf", help="Optional OSM .osm.pbf extract for uz_dist_roads_m.tif")
    ap.add_argument("--s1-tif", help="Optional Sentinel-1 VH-VV (scaled*100 int16) GeoTIFF/VRT for uz_s1_vh_vv_2025.tif")
    ap.add_argument("--climate-tif", help="Optional 2-band (spring VPD*100, spring precip mm) GeoTIFF for native-res COGs")
    ap.add_argument("--vpd-tif", help="Optional single-band spring VPD GeoTIFF (overrides band 1 of --climate-tif)")
    ap.add_argument("--precip-tif", help="Optional single-band spring precip GeoTIFF (overrides band 2 of --climate-tif)")
    args = ap.parse_args()

    input_dir = Path(args.input_dir).expanduser().resolve()
    work_dir = Path(args.work_dir).expanduser().resolve()
    tmp_dir = work_dir / "tmp"
    out_dir = work_dir / "cogs"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)

    vrt_path = tmp_dir / "uz_covariates_src.vrt"
    build_vrt(input_dir, vrt_path)
    export_primary_cogs(vrt_path, tmp_dir, out_dir)
    landcover_cog = out_dir / "uz_landcover_esa.tif"
    export_distance_cogs(landcover_cog, tmp_dir, out_dir)

    if args.water_tif:
        export_water_distance_cog(Path(args.water_tif).expanduser().resolve(), landcover_cog, tmp_dir, out_dir)
    if args.osm_pbf:
        export_osm_roads_cog(Path(args.osm_pbf).expanduser().resolve(), landcover_cog, tmp_dir, out_dir)
    if args.s1_tif:
        s1_spec = next(s for s in OPTIONAL_V3_BANDS if s["key"] == "s1_vh_vv_db")
        export_aligned_v3_cog(Path(args.s1_tif).expanduser().resolve(), 1, s1_spec, landcover_cog, tmp_dir, out_dir, align_to_ref=True)

    vpd_spec = next(s for s in OPTIONAL_V3_BANDS if s["key"] == "spring_vpd_kpa")
    precip_spec = next(s for s in OPTIONAL_V3_BANDS if s["key"] == "spring_precip_mm")
    if args.vpd_tif:
        export_aligned_v3_cog(Path(args.vpd_tif).expanduser().resolve(), 1, vpd_spec, landcover_cog, tmp_dir, out_dir, align_to_ref=False)
    elif args.climate_tif:
        export_aligned_v3_cog(Path(args.climate_tif).expanduser().resolve(), 1, vpd_spec, landcover_cog, tmp_dir, out_dir, align_to_ref=False)
    if args.precip_tif:
        export_aligned_v3_cog(Path(args.precip_tif).expanduser().resolve(), 1, precip_spec, landcover_cog, tmp_dir, out_dir, align_to_ref=False)
    elif args.climate_tif:
        export_aligned_v3_cog(Path(args.climate_tif).expanduser().resolve(), 2, precip_spec, landcover_cog, tmp_dir, out_dir, align_to_ref=False)

    validate_and_smoke_test(out_dir)

    if args.upload_r2:
        upload_to_r2(out_dir, args.r2_prefix)


if __name__ == "__main__":
    main()

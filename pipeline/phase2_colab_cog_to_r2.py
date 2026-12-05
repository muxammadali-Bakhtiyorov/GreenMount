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

Outputs (8 single-band COGs + manifest.json):
  - uz_elevation_m.tif        (int16,  nodata=-32768)
  - uz_slope_deg.tif          (uint8,  nodata=255)
  - uz_aspect_deg.tif         (uint16, nodata=65535)
  - uz_treecover2000_pct.tif  (uint8,  nodata=255)
  - uz_protected_flag.tif     (uint8,  nodata=255)
  - uz_landcover_esa.tif      (uint8,  nodata=255)
  - uz_dist_settlement_m.tif  (uint16, nodata=65535, meters to WorldCover=50)
  - uz_dist_cropland_m.tif    (uint16, nodata=65535, meters to WorldCover=40)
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
from typing import Any

import numpy as np
import rasterio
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


def validate_and_smoke_test(out_dir: Path) -> dict[str, Any]:
    all_specs = PRIMARY_BANDS + DISTANCE_BANDS
    band_info: dict[str, Any] = {}

    for spec in all_specs:
        cog_path = out_dir / spec["filename"]
        if not cog_path.exists():
            raise FileNotFoundError(f"Missing output COG: {cog_path}")

        # Validate COG internal tiling + overviews via rio-cogeo if installed
        subprocess.run(["rio", "cogeo", "validate", str(cog_path)], check=True)

        with rasterio.open(cog_path) as ds:
            bounds = [round(float(x), 6) for x in ds.bounds]
            band_info[spec["key"]] = {
                "filename": spec["filename"],
                "dtype": spec["dtype"],
                "nodata": spec["nodata"],
                "units": spec["units"],
                "width": ds.width,
                "height": ds.height,
                "sizeBytes": cog_path.stat().st_size,
            }
            ref_bounds = bounds
            ref_res = [abs(float(ds.transform.a)), abs(float(ds.transform.e))]

    # Sample well-known Uzbekistan mountain/tugai validation coordinates
    probes = [
        ("Charvak Forest", 70.05, 41.68),
        ("Baysun Juniper", 67.20, 38.33),
        ("Nuratau Ridge", 66.75, 40.58),
        ("Tugai Amudarya", 60.57, 42.00),
    ]
    print("\n--- Covariate Smoke Test at Reference Coordinates ---")
    for label, lon, lat in probes:
        vals: dict[str, Any] = {}
        for spec in all_specs:
            with rasterio.open(out_dir / spec["filename"]) as ds:
                row, col = ds.index(lon, lat)
                if 0 <= row < ds.height and 0 <= col < ds.width:
                    v = int(ds.read(1, window=Window(col, row, 1, 1))[0, 0])
                    vals[spec["key"]] = None if v == spec["nodata"] else v
                else:
                    vals[spec["key"]] = None
        if vals.get("slope") is not None:
            vals["qiyalik"] = 1 if vals["slope"] >= 15 else 0
        print(f"  {label} ({lon}, {lat}): {vals}")

    manifest = {
        "version": "uz-covariates-30m-v1",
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
    export_distance_cogs(out_dir / "uz_landcover_esa.tif", tmp_dir, out_dir)
    validate_and_smoke_test(out_dir)

    if args.upload_r2:
        upload_to_r2(out_dir, args.r2_prefix)


if __name__ == "__main__":
    main()

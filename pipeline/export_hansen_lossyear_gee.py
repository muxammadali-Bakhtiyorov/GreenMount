#!/usr/bin/env python3
"""
export_hansen_lossyear_gee.py
===============================================================================
Exports Hansen Global Forest Change `lossyear` (2001..2024, values 1..24;
nodata=255) clipped to the nationwide Uzbekistan + 30 km COG bounding box
(`src/lib/cogConfig.ts`) at 30 m EPSG:4326 and packages a single-band
Cloud Optimized GeoTIFF (`uz_hansen_lossyear.tif`, uint8, nodata=255) ready
for Cloudflare R2 (`greenmount-uz-v1`).

Also includes an optional helper to update `uz_covariates_manifest.json`
with the `hansen_lossyear` entry under `bands` so the frontend loads it
automatically without 404s when absent.

Usage:
  1) Trigger GEE batch export to Google Drive:
       python pipeline/export_hansen_lossyear_gee.py --mode gee-export

  2) Build R2 COG from downloaded Drive GeoTIFF tile(s) & optionally upload:
       python pipeline/export_hansen_lossyear_gee.py \
           --mode build-cog \
           --input-dir /path/to/drive_tiles \
           --work-dir ./cogs_out \
           [--manifest ./cogs_out/uz_covariates_manifest.json] \
           [--upload-r2]
===============================================================================
"""

from __future__ import annotations

import argparse
import glob
import json
import subprocess
from pathlib import Path

UZ_COG_BBOX = [55.499984, 36.799755, 73.600049, 46.000031]  # [minLon, minLat, maxLon, maxLat]
SCALE_DEG = 0.0002695  # ~30 m EPSG:4326 matching phase2_colab_cog_to_r2.py
OUTPUT_FILENAME = "uz_hansen_lossyear.tif"
NODATA_VAL = 255
BLOCK_SIZE = 512


def run_gee_export(drive_folder: str, prefix: str) -> None:
    import ee  # type: ignore

    ee.Initialize()
    region = ee.Geometry.Rectangle(UZ_COG_BBOX, proj="EPSG:4326", geodesic=False)
    hansen = ee.Image("UMD/hansen/global_forest_change_2024_v1_12")
    lossyear = (
        hansen.select("lossyear")
        .unmask(0)
        .uint8()
        .clip(region)
    )

    task = ee.batch.Export.image.toDrive(
        image=lossyear,
        description="GreenMount_UZ_Hansen_Lossyear_2024",
        folder=drive_folder,
        fileNamePrefix=prefix,
        region=region,
        scale=30,
        crs="EPSG:4326",
        maxPixels=1e13,
        fileFormat="GeoTIFF",
        formatOptions={"cloudOptimized": True},
    )
    task.start()
    print(
        f"[GEE] Started export task '{task.id}' -> Drive/{drive_folder}/{prefix}*.tif"
    )


def build_cog(input_dir: Path, work_dir: Path, manifest_path: Path | None, upload_r2: bool) -> None:
    tiles = sorted(glob.glob(str(input_dir / "*hansen*lossyear*.tif")))
    if not tiles:
        tiles = sorted(glob.glob(str(input_dir / "*.tif")))
    if not tiles:
        raise FileNotFoundError(f"No GeoTIFF tiles found in {input_dir}")

    work_dir.mkdir(parents=True, exist_ok=True)
    vrt_path = work_dir / "hansen_lossyear.vrt"
    raw_path = work_dir / "hansen_lossyear_raw.tif"
    cog_path = work_dir / OUTPUT_FILENAME

    subprocess.run(["gdalbuildvrt", "-overwrite", str(vrt_path), *tiles], check=True)

    xmin, ymin, xmax, ymax = [str(v) for v in UZ_COG_BBOX]
    subprocess.run(
        [
            "gdalwarp",
            "-overwrite",
            "-t_srs",
            "EPSG:4326",
            "-te",
            xmin,
            ymin,
            xmax,
            ymax,
            "-tr",
            str(SCALE_DEG),
            str(SCALE_DEG),
            "-tap",
            "-r",
            "near",
            "-ot",
            "Byte",
            "-dstnodata",
            str(NODATA_VAL),
            "-co",
            "COMPRESS=DEFLATE",
            "-co",
            "BIGTIFF=YES",
            str(vrt_path),
            str(raw_path),
        ],
        check=True,
    )

    subprocess.run(
        [
            "gdal_translate",
            str(raw_path),
            str(cog_path),
            "-of",
            "COG",
            "-co",
            "COMPRESS=DEFLATE",
            "-co",
            f"BLOCKSIZE={BLOCK_SIZE}",
            "-co",
            "RESAMPLING=NEAREST",
            "-co",
            "BIGTIFF=YES",
            "-a_nodata",
            str(NODATA_VAL),
        ],
        check=True,
    )
    print(f"[COG] Built {cog_path}")

    if manifest_path and manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        bands = manifest.setdefault("bands", {})
        bands["hansen_lossyear"] = {
            "filename": OUTPUT_FILENAME,
            "dtype": "uint8",
            "nodata": NODATA_VAL,
            "resampling": "NEAREST",
            "units": "year_since_2000",
            "min": 0,
            "max": 25,
        }
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        print(f"[MANIFEST] Updated {manifest_path} with bands.hansen_lossyear")

    if upload_r2:
        import os

        import boto3  # type: ignore

        endpoint = os.environ["R2_ENDPOINT_URL"]
        bucket = os.environ.get("R2_BUCKET", "greenmount-uz-v1")
        s3 = boto3.client(
            "s3",
            endpoint_url=endpoint,
            aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
            aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
            region_name="auto",
        )
        s3.upload_file(
            str(cog_path),
            bucket,
            OUTPUT_FILENAME,
            ExtraArgs={"ContentType": "image/tiff", "CacheControl": "public, max-age=2592000"},
        )
        print(f"[R2] Uploaded {OUTPUT_FILENAME} to s3://{bucket}/{OUTPUT_FILENAME}")
        if manifest_path and manifest_path.exists():
            s3.upload_file(
                str(manifest_path),
                bucket,
                "uz_covariates_manifest.json",
                ExtraArgs={"ContentType": "application/json", "CacheControl": "public, max-age=300"},
            )
            print("[R2] Uploaded updated uz_covariates_manifest.json")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Export and package nationwide Hansen GFC lossyear COG for GreenMount R2"
    )
    parser.add_argument(
        "--mode",
        choices=["gee-export", "build-cog"],
        required=True,
    )
    parser.add_argument("--drive-folder", default="GreenMount_Phase2_Covariates")
    parser.add_argument("--prefix", default="uz_hansen_lossyear")
    parser.add_argument("--input-dir", type=Path, default=Path("./drive_tiles"))
    parser.add_argument("--work-dir", type=Path, default=Path("./cogs_out"))
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--upload-r2", action="store_true")
    args = parser.parse_args()

    if args.mode == "gee-export":
        run_gee_export(args.drive_folder, args.prefix)
    else:
        build_cog(args.input_dir, args.work_dir, args.manifest, args.upload_r2)


if __name__ == "__main__":
    main()

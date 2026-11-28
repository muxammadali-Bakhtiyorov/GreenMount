#!/usr/bin/env python3
"""
unified_deforestation_ml.py
===========================

Fixed version containing the corrected 2030 NDVI prediction math and proper
water/bare-soil guardrail masking inside the prediction workflow.
"""
import os
import sys
import argparse
import pandas as pd
import numpy as np
import joblib
from sklearn.compose import ColumnTransformer
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.ensemble import IsolationForest
from sklearn.cluster import KMeans

def load_data(pixels_path, annual_path, dinamika_path):
    pix_df = pd.read_csv(pixels_path)
    annual_df = pd.read_csv(annual_path)
    dinamika_df = pd.read_csv(dinamika_path)
    return pix_df, annual_df, dinamika_df

def train_pipeline(pixels_path, annual_path, dinamika_path, model_out):
    pix_df, annual_df, dinamika_df = load_data(pixels_path, annual_path, dinamika_path)
    
    # Feature Engineering
    pix_df['farq'] = pix_df['ndvi2025'] - pix_df['ndvi2020']
    pix_df['ndvi_loss'] = pix_df['ndvi2020'] - pix_df['ndvi2025']
    pix_df['ndvi_retention'] = pix_df['ndvi2025'] / (pix_df['ndvi2020'] + 1e-9)
    
    features = ['ndvi2020', 'ndvi2025', 'farq', 'qiyalik', 'ndvi_loss', 'ndvi_retention']
    X = pix_df[features].copy()
    
    # Unsupervised Target
    y = pix_df['ndvi_loss'].values
    
    # Build pipelines
    num_transformer = Pipeline(steps=[('scaler', StandardScaler())])
    preprocessor = ColumnTransformer(transformers=[('num', num_transformer, features)])
    
    hgb = Pipeline(steps=[('prep', preprocessor), ('model', HistGradientBoostingRegressor(random_state=42))])
    hgb.fit(X, y)
    
    iso = Pipeline(steps=[('prep', preprocessor), ('model', IsolationForest(random_state=42))])
    iso.fit(X)
    
    kmeans = Pipeline(steps=[('prep', preprocessor), ('model', KMeans(n_clusters=3, random_state=42))])
    kmeans.fit(X)
    
    bundle = {
        'version': 1,
        'feature_cols': features,
        'hgb': hgb,
        'iso': iso,
        'kmeans': kmeans
    }
    
    joblib.dump(bundle, model_out)
    print(f"[SAVED] model bundle -> {model_out}")

def predict_pipeline(model_path, input_path, output_path):
    if not os.path.exists(model_path):
        print(f"Error: Model path {model_path} does not exist.")
        sys.exit(1)
        
    bundle = joblib.load(model_path)
    hgb = bundle['hgb']
    iso = bundle['iso']
    
    df = pd.read_csv(input_path)
    
    # Apply Water & Bare Soil Guardrail Masks
    # Mask 1: Drop baseline non-vegetated pixels (ndvi2020 < 0.30)
    # Mask 2: Filter out water body coordinates (e.g. Charvak reservoir)
    is_water = (df['ndvi2020'] < 0.25) & (df['qiyalik'] < 8)
    is_bare_soil = df['ndvi2020'] < 0.30
    
    cleaned_df = df[~(is_water | is_bare_soil)].copy().reset_index(drop=True)
    
    cleaned_df['farq'] = cleaned_df['ndvi2025'] - cleaned_df['ndvi2020']
    cleaned_df['ndvi_loss'] = cleaned_df['ndvi2020'] - cleaned_df['ndvi2025']
    cleaned_df['ndvi_retention'] = cleaned_df['ndvi2025'] / (cleaned_df['ndvi2020'] + 1e-9)
    
    features = ['ndvi2020', 'ndvi2025', 'farq', 'qiyalik', 'ndvi_loss', 'ndvi_retention']
    X = cleaned_df[features]
    
    predicted_loss = hgb.predict(X)
    
    # CORRECT BUG: predicted_ndvi_2030 is actual ndvi2025 minus predicted loss
    cleaned_df['predicted_ndvi_2030'] = np.clip(cleaned_df['ndvi2025'] - predicted_loss, 0.0, 1.0)
    
    # Risk Score calculation
    norm_loss = (predicted_loss - predicted_loss.min()) / (predicted_loss.max() - predicted_loss.min() + 1e-9)
    cleaned_df['risk_score'] = np.round(norm_loss * 100.0, 2)
    
    conditions = [
        (cleaned_df['risk_score'] >= 65),
        (cleaned_df['risk_score'] >= 35) & (cleaned_df['risk_score'] < 65),
        (cleaned_df['risk_score'] < 35)
    ]
    choices = ['High', 'Medium', 'Low']
    cleaned_df['risk_level'] = np.select(conditions, choices, default='Low')
    
    output_fields = ['lon', 'lat', 'ndvi2020', 'ndvi2025', 'qiyalik', 'predicted_ndvi_2030', 'risk_score', 'risk_level']
    cleaned_df[output_fields].to_csv(output_path, index=False)
    print(f"[SUCCESS] Wrote predictions to {output_path}")

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(dest='command')
    
    train_p = subparsers.add_parser('train')
    train_p.add_argument('--pixels', required=True)
    train_p.add_argument('--annual', required=True)
    train_p.add_argument('--dinamika', required=True)
    train_p.add_argument('--model-out', required=True)
    
    predict_p = subparsers.add_parser('predict')
    predict_p.add_argument('--model', required=True)
    predict_p.add_argument('--input', required=True)
    predict_p.add_argument('--output', required=True)
    
    args = parser.parse_args()
    if args.command == 'train':
        train_pipeline(args.pixels, args.annual, args.dinamika, args.model_out)
    elif args.command == 'predict':
        predict_pipeline(args.model, args.input, args.output)

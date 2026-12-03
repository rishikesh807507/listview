import json
import threading
import time
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from typing import List, Optional, Dict, Any
from backend.database import get_db, SessionLocal
from backend.models import Stock, StockPrice, IPO, Prediction
from backend.ml.stock_predictor import stock_predictor
from backend.ml.ipo_predictor import ipo_predictor
from backend.config import settings

router = APIRouter(prefix="/predictions", tags=["AI Predictions"])

from backend.data.historical_candles_service import get_historical_candles_for_symbol

_pred_lock = threading.Lock()
_batch_compute_lock = threading.Lock()
_batch_cache: Optional[tuple[float, Dict[str, Any]]] = None
_single_cache: Dict[tuple[str, str], tuple[float, Dict[str, Any]]] = {}
_BATCH_TTL = 600.0
_SINGLE_TTL = 300.0


def get_cached_stock_prediction(symbol: str, records: list[dict], model: str = "RandomForest") -> Dict[str, Any]:
    clean_sym = symbol.upper().strip()
    key = (clean_sym, model)
    now = time.monotonic()
    with _pred_lock:
        cached = _single_cache.get(key)
        if cached and (now - cached[0]) < _SINGLE_TTL:
            return cached[1]

    predictor = stock_predictor if model != "XGBoost" else stock_predictor.__class__(model_type="XGBoost")
    result = predictor.train_and_predict(records)
    if "error" not in result:
        with _pred_lock:
            _single_cache[key] = (time.monotonic(), result)
    return result


@router.get("/stock/{symbol}")
def get_stock_prediction(
    symbol: str,
    model: str = "RandomForest",  # RandomForest or XGBoost
    db: Session = Depends(get_db)
):
    clean_sym = symbol.upper().strip()
    key = (clean_sym, model)
    now = time.monotonic()
    with _pred_lock:
        cached = _single_cache.get(key)
        if cached and (now - cached[0]) < _SINGLE_TTL:
            res_copy = dict(cached[1])
            res_copy["target_symbol"] = clean_sym
            res_copy["financial_disclaimer"] = settings.FINANCIAL_DISCLAIMER
            return res_copy

    records = get_historical_candles_for_symbol(clean_sym, db, min_bars=60)
    
    if not records or len(records) < 60:
        raise HTTPException(
            status_code=400,
            detail=f"Historical data unavailable for {clean_sym} (need at least 60 daily bars for ML model training)."
        )

    result = get_cached_stock_prediction(clean_sym, records, model=model)
    
    if "error" in result:
        raise HTTPException(status_code=400, detail=result["error"])

    res_out = dict(result)
    res_out["target_symbol"] = clean_sym
    res_out["financial_disclaimer"] = settings.FINANCIAL_DISCLAIMER
    return res_out

@router.get("/ipo/{ipo_id}")
def get_ipo_prediction(ipo_id: int, db: Session = Depends(get_db)):
    ipo = db.query(IPO).filter(IPO.id == ipo_id).first()
    if not ipo:
        raise HTTPException(status_code=404, detail=f"IPO {ipo_id} not found.")

    gmp = ipo.gmp
    sub = ipo.subscription

    ipo_dict = {
        "price_band_high": ipo.price_band_high,
        "issue_size": ipo.issue_size,
        "roe": ipo.roe,
        "roce": ipo.roce,
        "debt": ipo.debt
    }
    gmp_dict = {
        "gmp": gmp.gmp if gmp else 0.0,
        "gmp_percent": gmp.gmp_percent if gmp else 0.0
    } if gmp else None
    
    sub_dict = {
        "qib": sub.qib if sub else 0.0,
        "nii": sub.nii if sub else 0.0,
        "retail": sub.retail if sub else 0.0,
        "total": sub.total if sub else 0.0
    } if sub else None

    pred = ipo_predictor.predict(ipo_dict, gmp_dict, sub_dict)
    pred["ipo_name"] = ipo.company_name
    pred["financial_disclaimer"] = settings.FINANCIAL_DISCLAIMER
    return pred

@router.get("/batch")
def get_predictions_batch(db: Session = Depends(get_db)):
    """Pre-runs lightweight predictions on key tracked stocks for the predictions dashboard (cached)."""
    global _batch_cache
    now = time.monotonic()
    with _pred_lock:
        if _batch_cache and (now - _batch_cache[0]) < _BATCH_TTL:
            return _batch_cache[1]

    with _batch_compute_lock:
        now = time.monotonic()
        with _pred_lock:
            if _batch_cache and (now - _batch_cache[0]) < _BATCH_TTL:
                return _batch_cache[1]

        # Select top stocks by market cap that actually have >= 40 historical candles
        eligible_syms_stmt = (
            select(StockPrice.symbol)
            .group_by(StockPrice.symbol)
            .having(func.count(StockPrice.id) >= 40)
        )
        stocks = (
            db.query(Stock)
            .filter(Stock.is_active == True, Stock.symbol.in_(eligible_syms_stmt))
            .order_by(Stock.market_cap.desc().nullslast())
            .limit(8)
            .all()
        )

        results = []
        for s in stocks:
            prices = db.query(StockPrice).filter(StockPrice.symbol == s.symbol).order_by(StockPrice.timestamp.asc()).all()
            if len(prices) >= 40:
                records = [{"timestamp": p.timestamp.strftime("%Y-%m-%d"), "open": p.open, "high": p.high, "low": p.low, "close": p.close, "volume": p.volume} for p in prices]
                res = get_cached_stock_prediction(s.symbol, records, model="RandomForest")
                if "error" not in res:
                    results.append({
                        "symbol": s.symbol,
                        "name": s.name,
                        "current_price": s.current_price,
                        "positive_prob": res["positive_prob"],
                        "expected_return_range": f"{res['expected_return_min']}% to {res['expected_return_max']}%",
                        "confidence": res["confidence"],
                        "model_name": res["model_name"],
                        "walk_forward_accuracy": res["metrics"]["walk_forward_accuracy"],
                        "updated_at": res["prediction_timestamp"]
                    })

        payload = {"predictions": results, "disclaimer": settings.FINANCIAL_DISCLAIMER}
        with _pred_lock:
            _batch_cache = (time.monotonic(), payload)
        return payload


def warm_predictions_cache():
    db = SessionLocal()
    try:
        get_predictions_batch(db)
    except Exception:
        pass
    finally:
        db.close()

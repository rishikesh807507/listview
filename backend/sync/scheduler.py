"""
Automated Synchronization Engine for Listview Platform.
Handles background scheduled refresh of:
1. Official NSE/BSE securities universe (daily)
2. IPO announcements, timelines, subscriptions, and verified listing prices
3. Unofficial GMP updates with timestamps and source labeling
4. Historical OHLCV synchronization
Never fabricates data.
"""
import asyncio
import logging
import threading
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import datetime
from typing import Dict, Any

from backend.database import SessionLocal
from backend.data.securities_master import refresh_securities_master
from backend.data_providers.ipo.ipo_provider_manager import ipo_provider_manager
from backend.data.symbol_mapper import INDEX_REGISTRY
from backend.data.index_provider import index_provider
from backend.data.cache_manager import cache_manager

logger = logging.getLogger("ListviewSyncEngine")

_scheduler_running = False
_sync_thread_lock = threading.Lock()
_last_sync_info = {
    "last_stock_sync": None,
    "last_ipo_sync": None,
    "last_index_sync": None,
    "status": "Idle",
    "details": {}
}

def sync_indices(db) -> Dict[str, Any]:
    """
    Independently refreshes benchmark indices concurrently and persists verified quotes to the database.
    Does not block securities or IPO synchronization on failure.
    """
    logger.info("[SyncEngine] Starting benchmark indices refresh...")
    results = {"success": 0, "failed": 0, "indices": {}}
    try:
        names = list(INDEX_REGISTRY.keys())
        fetched: Dict[str, Any] = {}
        errors: Dict[str, str] = {}

        executor = ThreadPoolExecutor(max_workers=len(names) or 5)
        try:
            future_map = {
                executor.submit(index_provider.get_index_quote, name): name
                for name in names
            }
            wait(list(future_map.keys()), timeout=4.0)
            for future, canonical_name in future_map.items():
                if future.done():
                    try:
                        fetched[canonical_name] = future.result()
                    except Exception as e:
                        errors[canonical_name] = str(e)
                        logger.warning(f"[SyncEngine] Failed to refresh index {canonical_name}: {e}")
                else:
                    errors[canonical_name] = "Timed out"
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

        for canonical_name in names:
            if canonical_name in errors:
                results["failed"] += 1
                results["indices"][canonical_name] = {
                    "status": "Error",
                    "error": errors[canonical_name]
                }
                continue
            quote = fetched.get(canonical_name)
            if quote and quote.get("price", 0) > 0:
                cache_manager.save_index_quote(db, quote)
                results["success"] += 1
                results["indices"][canonical_name] = {
                    "status": "Updated",
                    "price": quote["price"],
                    "source": quote.get("source"),
                    "timestamp": str(quote.get("timestamp"))
                }
            else:
                results["failed"] += 1
                results["indices"][canonical_name] = {
                    "status": "Unavailable",
                    "reason": "Provider returned no valid quote"
                }
    except Exception as e:
        logger.error(f"[SyncEngine] Fatal error in sync_indices: {e}")
        results["error"] = str(e)
    return results


def _run_securities_job() -> dict:
    db = SessionLocal()
    try:
        return refresh_securities_master(db)
    finally:
        db.close()


def _run_ipos_job() -> dict:
    db = SessionLocal()
    try:
        return ipo_provider_manager.refresh_ipo_database(db)
    finally:
        db.close()


def _run_indices_job() -> dict:
    db = SessionLocal()
    try:
        return sync_indices(db)
    finally:
        db.close()


async def run_sync_cycle():
    """Executes a single unified sync cycle in worker threads with strict fault isolation across jobs."""
    global _last_sync_info
    if not _sync_thread_lock.acquire(blocking=False):
        logger.info("[SyncEngine] Sync cycle already in progress; skipping duplicate trigger.")
        return

    try:
        _last_sync_info["status"] = "Syncing"
        logger.info("[SyncEngine] Starting automated synchronization cycle...")
        cycle_details = {}

        # 1. Sync official securities universe (independent error boundary)
        try:
            sec_report = await asyncio.to_thread(_run_securities_job)
            _last_sync_info["last_stock_sync"] = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
            cycle_details["securities"] = sec_report
            logger.info(f"[SyncEngine] Securities master updated: {sec_report.get('inserted', 0)} new, {sec_report.get('updated', 0)} refreshed.")
        except Exception as e:
            logger.error(f"[SyncEngine] Securities master sync failed: {e}")
            cycle_details["securities_error"] = str(e)

        # 2. Sync official IPO disclosures, timelines, GMP, and listing data (independent error boundary)
        try:
            ipo_report = await asyncio.to_thread(_run_ipos_job)
            _last_sync_info["last_ipo_sync"] = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
            cycle_details["ipos"] = ipo_report
            logger.info(f"[SyncEngine] IPO database updated: {ipo_report.get('records_valid', 0)} records processed.")
        except Exception as e:
            logger.error(f"[SyncEngine] IPO database sync failed: {e}")
            cycle_details["ipo_error"] = str(e)

        # 3. Sync benchmark market indices (independent error boundary)
        try:
            idx_report = await asyncio.to_thread(_run_indices_job)
            _last_sync_info["last_index_sync"] = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
            cycle_details["indices"] = idx_report
            logger.info(f"[SyncEngine] Benchmark indices updated: {idx_report.get('success', 0)} succeeded, {idx_report.get('failed', 0)} failed.")
        except Exception as e:
            logger.error(f"[SyncEngine] Index sync failed: {e}")
            cycle_details["index_error"] = str(e)

        has_error = any("error" in k for k in cycle_details)
        _last_sync_info["status"] = "Degraded" if has_error else "Healthy"
        _last_sync_info["details"] = cycle_details
    except Exception as e:
        logger.error(f"[SyncEngine] Unexpected error during sync cycle: {e}")
        _last_sync_info["status"] = "Degraded"
        _last_sync_info["last_error"] = str(e)
    finally:
        _sync_thread_lock.release()


async def background_index_worker(interval_seconds: int = 900):
    """Periodically refreshes benchmark indices every 15 minutes in a worker thread to keep cache warm."""
    logger.info(f"[SyncEngine] Periodic index worker active (interval: {interval_seconds}s).")
    try:
        await asyncio.sleep(20)
    except asyncio.CancelledError:
        return

    while _scheduler_running:
        try:
            await asyncio.to_thread(_run_indices_job)
            _last_sync_info["last_index_sync"] = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.warning(f"[SyncEngine] Periodic index worker iteration error: {e}")
        try:
            await asyncio.sleep(interval_seconds)
        except asyncio.CancelledError:
            break


async def background_sync_worker(interval_seconds: int = 86400):
    """Periodic worker running daily (or on configured interval) with dedicated index refresher."""
    global _scheduler_running
    _scheduler_running = True
    logger.info(f"[SyncEngine] Background sync worker started (daily interval: {interval_seconds}s).")

    # Start independent periodic index refresher
    index_task = asyncio.create_task(background_index_worker(interval_seconds=900))

    try:
        # Initial full cycle after short startup delay so initial user page loads stay snappy
        await asyncio.sleep(10)
        await run_sync_cycle()

        while _scheduler_running:
            await asyncio.sleep(interval_seconds)
            await run_sync_cycle()
    except asyncio.CancelledError:
        logger.info("[SyncEngine] Background sync worker received cancellation.")
    except Exception as e:
        logger.error(f"[SyncEngine] Unexpected worker loop error: {e}")
    finally:
        _scheduler_running = False
        index_task.cancel()


def get_sync_status():
    return _last_sync_info

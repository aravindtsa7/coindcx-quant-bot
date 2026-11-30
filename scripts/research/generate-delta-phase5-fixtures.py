"""Offline deterministic Phase 5 strategy parity fixture generator (10 custom + 7 built-ins).

Dynamically loads `C:\\TSA\\delta-futures-bot\\strategies.py` (verifying its exact pinned
SHA-256 `98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775`), executes
`evaluate_custom_strategy`, `STRATEGIES[name].generate`, `apply_entry_filters`,
`trend_filter_4h`, and `cost_gate`, and writes 17 new JSON fixture files under
`tests/fixtures/delta-strategies/` (`phase5-<id>.json`) without modifying any retained
Phase 3/4A/4B fixtures.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import math
import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

TARGET_REPO = Path(__file__).resolve().parents[2]
DELTA_REPO = Path(r"C:\TSA\delta-futures-bot")
EXPECTED_STRATEGIES_SHA256 = "98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775"
GENERATOR_VERSION = "1.0.0"
FIXTURE_SCHEMA_VERSION = "DELTA_PHASE5_STRATEGY_PARITY_V1"
OUT_DIR = TARGET_REPO / "tests" / "fixtures" / "delta-strategies"

TF_LABELS = {1: "1m", 3: "3m", 5: "5m", 15: "15m", 30: "30m", 45: "45m", 60: "1h", 120: "2h", 240: "4h"}
ALL_TFS = [1, 3, 5, 15, 30, 45, 60, 120, 240]
T0_UTC = 1_704_067_200_000  # 2024-01-01T00:00:00Z
ONE_DAY_MS = 86_400_000


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sha256_json(obj: Any) -> str:
    encoded = json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def load_pinned_strategies() -> tuple[Any, str, str]:
    head = subprocess.check_output(["git", "-C", str(DELTA_REPO), "rev-parse", "HEAD"], text=True).strip()
    strategies_path = DELTA_REPO / "strategies.py"
    actual_hash = sha256_file(strategies_path)
    if actual_hash != EXPECTED_STRATEGIES_SHA256:
        raise RuntimeError(f"strategies.py hash mismatch: {actual_hash} != {EXPECTED_STRATEGIES_SHA256}")

    sys.path.insert(0, str(DELTA_REPO))
    spec = importlib.util.spec_from_file_location("delta_pinned_strategies", strategies_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("Unable to load Delta strategies.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod, head, actual_hash


def clean_num_series(series: pd.Series) -> list[float | None]:
    out: list[float | None] = []
    for v in series.tolist():
        if v is None or (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
            out.append(None)
        elif isinstance(v, (np.floating, np.integer)):
            fv = float(v)
            out.append(None if math.isnan(fv) or math.isinf(fv) else fv)
        else:
            out.append(float(v))
    return out


def make_df(candles: list[dict[str, Any]], tf_minutes: int) -> pd.DataFrame:
    idx = pd.to_datetime([c["openTimeMs"] for c in candles], unit="ms", utc=True)
    df = pd.DataFrame(
        {
            "open": [float(c["open"]) for c in candles],
            "high": [float(c["high"]) for c in candles],
            "low": [float(c["low"]) for c in candles],
            "close": [float(c["close"]) for c in candles],
            "volume": [float(c["volume"]) for c in candles],
        },
        index=idx,
    )
    df.attrs["timeframe"] = TF_LABELS[tf_minutes]
    return df


def candle(open_ms: int, tf_min: int, o: float, h: float, l: float, c: float, v: float) -> dict[str, Any]:
    return {
        "openTimeMs": open_ms,
        "closeTimeMs": open_ms + tf_min * 60_000,
        "open": round(float(o), 10),
        "high": round(float(max(h, o, c)), 10),
        "low": round(float(min(l, o, c)), 10),
        "close": round(float(c), 10),
        "volume": round(float(max(0.0, v)), 10),
    }


def midnight_crossing_start_ms(tf_min: int, pre_midnight_bars: int = 120) -> int:
    """Start timestamp chosen so `tf_min` bars cross at least one UTC midnight boundary inside the sample."""
    return T0_UTC + ONE_DAY_MS - pre_midnight_bars * tf_min * 60_000


def make_4h_trend_series(
    count: int,
    start_ms: int,
    mode: str = "bull",
    flip_bear_at: int = 160,
    base_px: float = 100.0,
) -> list[dict[str, Any]]:
    step = 240 * 60_000
    scale = base_px / 100.0
    bars = []
    px = base_px * (3.2 if mode == "bear" else 1.0)
    for i in range(count):
        if mode == "bull":
            delta = 0.65 * scale
        elif mode == "bear":
            delta = -0.85 * scale
        elif mode == "bull_then_bear":
            delta = (0.65 if i < flip_bear_at else -2.8) * scale
        else:
            delta = (-0.85 if i < flip_bear_at else 2.8) * scale
        o = px
        c = max(base_px * 0.08, px + delta)
        h = max(o, c) + 0.8 * scale
        l = max(base_px * 0.02, min(o, c) - 0.8 * scale)
        bars.append(candle(start_ms + i * step, 240, o, h, l, c, 1000.0 + (i % 7) * 50.0))
        px = c
    return bars


def make_4h_for_tf(
    candles: list[dict[str, Any]],
    mode: str = "bull_then_bear",
    base_px: float = 100.0,
    total_4h: int = 320,
) -> list[dict[str, Any]]:
    step4h = 240 * 60_000
    last_close_ms = candles[-1]["closeTimeMs"]
    end_bucket_open = ((last_close_ms // step4h) + 1) * step4h
    start_ms = end_bucket_open - total_4h * step4h
    if mode in ("bull", "bear"):
        return make_4h_trend_series(total_4h, start_ms, mode=mode, flip_bear_at=total_4h, base_px=base_px)
    # Place bear flip well before start_overlap so EMA50 crosses EMA200 around midpoint of chart candles
    first_close_ms = candles[0]["closeTimeMs"]
    mid_ms = (first_close_ms + last_close_ms) // 2
    mid_idx = max(210, min(total_4h - 10, int((mid_ms - start_ms) // step4h)))
    # Cross EMA50 below EMA200 requires ~25 bars of -4.5 drop after +0.65 bull; trigger flip 18 bars before mid_idx
    flip_idx = max(195, mid_idx - 18)
    step = 240 * 60_000
    scale = base_px / 100.0
    bars = []
    px = base_px
    for i in range(total_4h):
        if mode == "bull_then_bear":
            delta = (0.65 if i < flip_idx else -4.8) * scale
        else:
            delta = (-0.65 if i < flip_idx else 4.8) * scale
        o = px
        c = max(base_px * 0.05, px + delta)
        h = max(o, c) + 0.8 * scale
        l = max(base_px * 0.01, min(o, c) - 0.8 * scale)
        bars.append(candle(start_ms + i * step, 240, o, h, l, c, 1000.0 + (i % 7) * 50.0))
        px = c
    return bars


# ---------------------------------------------------------------------------
# Synthetic OHLCV Pattern Builders for Phase 5 Strategies
# ---------------------------------------------------------------------------

def make_vwap_ema_pullback_series(tf_min: int, n: int = 600, base_px: float = 400.0) -> list[dict[str, Any]]:
    """Steady sawtooth uptrend (ADX >= 18, RSI 52..62) with EMA pullback touches -> downtrend with spikes."""
    step = tf_min * 60_000
    start_ms = midnight_crossing_start_ms(tf_min, n // 3)
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    mid = (n * 3) // 5
    for i in range(n):
        if i < mid:
            if i < 60:
                # Quick initial lift above VWAP then switch into controlled RSI-band wave
                o = px
                c = px + (0.90 if i % 3 != 0 else -0.35) * scale
                l = min(o, c) - 0.35 * scale
                h = max(o, c) + 0.35 * scale
                vol = 200.0
            else:
                m = (i - 60) % 10
                if m == 0:
                    # Reclaim candle after 4-bar dip: RSI stays ~53..62!
                    o = px - 0.10 * scale
                    c = px + 0.70 * scale
                    l = px - 3.6 * scale
                    h = c + 0.25 * scale
                    vol = 480.0
                elif m in (6, 7, 8, 9):
                    o = px
                    c = px - 0.42 * scale
                    h = o + 0.25 * scale
                    l = c - 0.35 * scale
                    vol = 120.0
                else:
                    o = px
                    c = px + 0.58 * scale
                    h = c + 0.28 * scale
                    l = o - 0.28 * scale
                    vol = 200.0
        else:
            if i < mid + 48:
                o = px
                c = max(base_px * 0.15, px - 2.2 * scale)
                h = o + 0.25 * scale
                l = c - 0.30 * scale
                vol = 240.0
            else:
                m = (i - mid - 48) % 10
                if m == 0:
                    o = px + 0.10 * scale
                    c = max(base_px * 0.05, px - 0.72 * scale)
                    h = px + 3.8 * scale
                    l = c - 0.25 * scale
                    vol = 490.0
                elif m in (6, 7, 8, 9):
                    o = px
                    c = px + 0.42 * scale
                    h = c + 0.35 * scale
                    l = o - 0.25 * scale
                    vol = 120.0
                else:
                    o = px
                    c = max(base_px * 0.05, px - 0.58 * scale)
                    h = o + 0.28 * scale
                    l = c - 0.28 * scale
                    vol = 200.0
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = bars[-1]["close"]
    return bars


def make_snapback_series(
    tf_min: int,
    n: int = 580,
    base_px: float = 400.0,
    zero_range_indices: tuple[int, ...] = (),
) -> list[dict[str, Any]]:
    """Moderate-ADX regimes (>EMA200 warmup) containing extreme wick liquidation sweeps and RSI snapbacks."""
    step = tf_min * 60_000
    start_ms = midnight_crossing_start_ms(tf_min, n // 3)
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    mid = (n * 3) // 5
    for i in range(n):
        if i in zero_range_indices:
            bars.append(candle(start_ms + i * step, tf_min, px, px, px, px, 100.0))
            continue
        if i < mid:
            if i < 205:
                delta = (1.15 if i % 2 == 0 else -0.65) * scale
                o = px
                c = px + delta
                h = max(o, c) + 0.55 * scale
                l = min(o, c) - 0.55 * scale
                vol = 160.0
            else:
                cycle = (i - 205) % 18
                if cycle in (9, 10):
                    o = px
                    c = px - (2.3 if cycle == 9 else 2.2) * scale
                    l = c - (5.8 if cycle == 10 else 2.2) * scale
                    h = o + 0.25 * scale
                    vol = 310.0
                elif cycle == 11:
                    o = px
                    c = px + 4.9 * scale
                    l = o - 4.0 * scale
                    h = c + 0.30 * scale
                    vol = 350.0
                else:
                    delta = (1.25 if cycle % 2 == 0 else -0.65) * scale
                    o = px
                    c = px + delta
                    h = max(o, c) + 0.50 * scale
                    l = min(o, c) - 0.50 * scale
                    vol = 150.0
        else:
            if i < mid + 60:
                delta = (-2.4 if i % 4 != 0 else 0.7) * scale
                o = px
                c = max(base_px * 0.10, px + delta)
                h = max(o, c) + 0.35 * scale
                l = min(o, c) - 0.35 * scale
                vol = 200.0
            else:
                cycle = (i - mid - 60) % 18
                if cycle in (8, 9, 10):
                    o = px
                    c = px + 3.0 * scale
                    h = c + (5.8 if cycle == 10 else 2.2) * scale
                    l = o - 0.25 * scale
                    vol = 310.0
                elif cycle == 11:
                    o = px
                    c = max(base_px * 0.05, px - 6.2 * scale)
                    h = o + 4.2 * scale
                    l = c - 0.30 * scale
                    vol = 350.0
                else:
                    delta = (-1.35 if cycle % 2 == 0 else 0.35) * scale
                    o = px
                    c = max(base_px * 0.05, px + delta)
                    h = max(o, c) + 0.50 * scale
                    l = min(o, c) - 0.50 * scale
                    vol = 150.0
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = bars[-1]["close"]
    return bars


def make_squeeze_breakout_series(tf_min: int, n: int = 380, base_px: float = 100.0) -> list[dict[str, Any]]:
    """Volatile background -> dead-flat squeeze (triggers KC & BB quantile compression) -> volume breakout UP & DOWN."""
    step = tf_min * 60_000
    start_ms = midnight_crossing_start_ms(tf_min, n // 3)
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    for i in range(n):
        if i < 110:
            # High volatility warmup (>100 bars for bbw 100-bar p25 & ema100)
            delta = (3.1 if i % 2 == 0 else -2.95) * scale
            o = px
            c = max(base_px * 0.4, px + delta)
            h = max(o, c) + 1.4 * scale
            l = min(o, c) - 1.4 * scale
            vol = 110.0
        elif i < 145:
            # Tight squeeze: std20 shrinks well below 1.5*atr14 & 100-bar p25
            delta = (0.015 if i % 2 == 0 else -0.015) * scale
            o = px
            c = px + delta
            h = max(o, c) + 0.03 * scale
            l = min(o, c) - 0.03 * scale
            vol = 80.0
        elif i < 185:
            # Clean-body bullish volume breakout wave
            burst = i in (147, 148, 149, 152, 156, 161, 168, 175)
            delta = (3.4 if burst else 0.95) * scale
            wick = (0.10 if burst else 0.25) * scale
            o = px
            c = px + delta
            h = c + wick
            l = o - wick
            vol = 520.0 if burst else 160.0
        elif i < 255:
            # High volatility regime above high base before short squeeze
            delta = (2.9 if i % 2 == 0 else -3.3) * scale
            o = px
            c = max(base_px * 0.35, px + delta)
            h = max(o, c) + 1.3 * scale
            l = min(o, c) - 1.3 * scale
            vol = 115.0
        elif i < 292:
            # Tight squeeze again
            delta = (0.015 if i % 2 == 0 else -0.015) * scale
            o = px
            c = px + delta
            h = max(o, c) + 0.03 * scale
            l = min(o, c) - 0.03 * scale
            vol = 80.0
        else:
            # Clean-body bearish volume breakdown wave (drop below ema50/ema100)
            burst = i in (294, 295, 296, 299, 304, 310, 318, 328, 342, 358)
            delta = (-4.0 if burst else -1.45) * scale
            wick = (0.10 if burst else 0.25) * scale
            o = px
            c = max(base_px * 0.08, px + delta)
            h = o + wick
            l = c - wick
            vol = 580.0 if burst else 180.0
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = bars[-1]["close"]
    return bars


def make_ribbon_macd_series(tf_min: int, n: int = 560, base_px: float = 100.0) -> list[dict[str, Any]]:
    """Waves after EMA200 warmup crossing MACD(8,21,5) & (12,26,9) zero/hooks while keeping RSI in band."""
    step = tf_min * 60_000
    start_ms = midnight_crossing_start_ms(tf_min, n // 3)
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    for i in range(n):
        if i < 205:
            delta = (0.95 if i % 3 != 0 else -0.55) * scale
            o = px
            c = px + delta
            h = max(o, c) + 0.35 * scale
            l = min(o, c) - 0.35 * scale
            vol = 180.0
        elif i < 310:
            mod = (i - 205) % 14
            if mod in (0, 1, 2, 3):
                delta = -1.15 * scale
                vol = 130.0
            elif mod in (4, 5, 6, 7):
                delta = 1.75 * scale
                vol = 420.0
            else:
                delta = 0.25 * scale
                vol = 190.0
            o = px
            c = px + delta
            h = max(o, c) + 0.30 * scale
            l = min(o, c) - 0.30 * scale
        elif i < 420:
            delta = -3.4 * scale if i % 5 != 0 else 0.70 * scale
            o = px
            c = max(base_px * 0.20, px + delta)
            h = max(o, c) + 0.30 * scale
            l = min(o, c) - 0.30 * scale
            vol = 260.0
        else:
            mod = (i - 420) % 14
            if mod in (0, 1, 2, 3):
                delta = 1.15 * scale
                vol = 130.0
            elif mod in (4, 5, 6, 7):
                delta = -1.80 * scale
                vol = 440.0
            else:
                delta = -0.35 * scale
                vol = 190.0
            o = px
            c = max(base_px * 0.08, px + delta)
            h = max(o, c) + 0.30 * scale
            l = min(o, c) - 0.30 * scale
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = bars[-1]["close"]
    return bars


def make_volume_supertrend_series(tf_min: int, n: int = 500, base_px: float = 100.0) -> list[dict[str, Any]]:
    """Cycles of quiet pullback -> RVOL >= 2.5 surge breakout, SuperTrend flips & ema21 crossDn, RSI in band."""
    step = tf_min * 60_000
    start_ms = midnight_crossing_start_ms(tf_min, n // 3)
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    for i in range(n):
        if i < 195:
            delta = (0.80 if i % 4 != 0 else -0.50) * scale
            o = px
            c = px + delta
            h = max(o, c) + 0.55 * scale
            l = min(o, c) - 0.55 * scale
            vol = 200.0
        elif i < 295:
            mod = (i - 195) % 16
            if 3 <= mod <= 7:
                delta = -0.75 * scale
                wick = 0.08 * scale
                vol = 30.0
            elif 8 <= mod <= 11:
                delta = 1.85 * scale
                wick = 0.12 * scale
                vol = 740.0
            else:
                delta = 0.35 * scale
                wick = 0.35 * scale
                vol = 210.0
            o = px
            c = px + delta
            h = max(o, c) + wick
            l = min(o, c) - wick
        elif i < 365:
            delta = -3.4 * scale if i % 5 != 0 else 0.45 * scale
            o = px
            c = max(base_px * 0.25, px + delta)
            h = max(o, c) + 0.35 * scale
            l = min(o, c) - 0.35 * scale
            vol = 300.0
        elif i < 475:
            mod = (i - 365) % 16
            if 3 <= mod <= 6:
                delta = 0.90 * scale
                wick = 0.08 * scale
                vol = 30.0
            elif 7 <= mod <= 10:
                delta = -2.65 * scale
                wick = 0.12 * scale
                vol = 780.0
            else:
                delta = -0.35 * scale
                wick = 0.35 * scale
                vol = 210.0
            o = px
            c = max(base_px * 0.08, px + delta)
            h = max(o, c) + wick
            l = min(o, c) - wick
        else:
            delta = 4.8 * scale
            o = px
            c = px + delta
            h = c + 0.2 * scale
            l = o - 0.2 * scale
            vol = 520.0
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = bars[-1]["close"]
    return bars


# ---------------------------------------------------------------------------
# Effective Parameter Normalizer + Runner Helpers
# ---------------------------------------------------------------------------

def effective_custom_params(rule_type: str, raw: dict[str, Any]) -> dict[str, Any]:
    p = raw or {}
    def _b(k: str, d: int) -> bool:
        v = p.get(k, d)
        return bool(v) if isinstance(v, bool) else bool(int(v))

    if rule_type == "scalp_vwap_ema":
        fast_n = max(2, int(p.get("fast_ema", 9)))
        slow_n = max(fast_n + 1, int(p.get("slow_ema", 21)))
        trend_n = max(slow_n + 1, int(p.get("trend_ema", 50)))
        macro_n = int(p.get("macro_ema", 200))
        brk_n = int(p.get("breakout_bars", 0))
        return {
            "fast_ema": fast_n, "slow_ema": slow_n, "trend_ema": trend_n,
            "macro_ema": max(1, macro_n) if macro_n > 0 else 0,
            "rsi_period": max(2, int(p.get("rsi_period", 7))),
            "rsi_long_min": float(p.get("rsi_long_min", 45.0)),
            "rsi_long_max": float(p.get("rsi_long_max", 68.0)),
            "rsi_short_min": float(p.get("rsi_short_min", 32.0)),
            "rsi_short_max": float(p.get("rsi_short_max", 55.0)),
            "pullback_tol": float(p.get("pullback_tol", 0.0015)),
            "adx_min": float(p.get("adx_min", 16.0)),
            "vol_mult": float(p.get("vol_mult", 1.1)),
            "breakout_bars": max(1, brk_n) if brk_n > 0 else 0,
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.2)),
            "rt_cost": float(p.get("rt_cost", 0.0006)),
            "use_4h_trend": _b("use_4h_trend", 0),
        }
    if rule_type == "scalp_rsi4_bb":
        ema_n = int(p.get("ema_filter", 200))
        return {
            "bb_period": max(5, int(p.get("bb_period", 20))),
            "bb_std": max(0.5, float(p.get("bb_std", 2.0))),
            "rsi_period": max(2, int(p.get("rsi_period", 4))),
            "rsi_os": float(p.get("rsi_os", 20.0)),
            "rsi_ob": float(p.get("rsi_ob", 80.0)),
            "ema_filter": max(10, ema_n) if ema_n > 0 else 0,
            "adx_max": float(p.get("adx_max", 45.0)),
            "bb_tol": float(p.get("bb_tol", 0.001)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.2)),
            "rt_cost": float(p.get("rt_cost", 0.0006)),
            "use_4h_trend": _b("use_4h_trend", 0),
        }
    if rule_type == "scalp_vol_burst":
        ema_n = int(p.get("ema_filter", 50))
        return {
            "dc_period": max(4, int(p.get("dc_period", 15))),
            "vol_mult": max(0.5, float(p.get("vol_mult", 2.0))),
            "body_ratio": float(p.get("body_ratio", 0.55)),
            "adx_min": float(p.get("adx_min", 20.0)),
            "ema_filter": max(5, ema_n) if ema_n > 0 else 0,
            "squeeze_q": float(p.get("squeeze_q", 0.70)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.5)),
            "rt_cost": float(p.get("rt_cost", 0.0008)),
            "use_4h_trend": _b("use_4h_trend", 1),
        }
    if rule_type == "scalp_ema_ribbon":
        e1 = max(2, int(p.get("ema1", 8)))
        e2 = max(e1 + 1, int(p.get("ema2", 13)))
        e3 = max(e2 + 1, int(p.get("ema3", 21)))
        e4 = max(e3 + 1, int(p.get("ema4", 55)))
        macro_n = int(p.get("macro_ema", 200))
        brk_n = int(p.get("breakout_bars", 0))
        return {
            "ema1": e1, "ema2": e2, "ema3": e3, "ema4": e4,
            "macro_ema": max(1, macro_n) if macro_n > 0 else 0,
            "adx_min": float(p.get("adx_min", 18.0)),
            "vol_mult": float(p.get("vol_mult", 1.25)),
            "breakout_bars": max(1, brk_n) if brk_n > 0 else 0,
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.5)),
            "rt_cost": float(p.get("rt_cost", 0.0008)),
            "use_4h_trend": _b("use_4h_trend", 1),
        }
    if rule_type == "meme_liq_snapback":
        ema_n = int(p.get("ema_filter", 200))
        return {
            "bb_period": max(5, int(p.get("bb_period", 20))),
            "bb_std": max(0.5, float(p.get("bb_std", 2.0))),
            "dc_period": max(4, int(p.get("dc_period", 15))),
            "rsi_period": max(2, int(p.get("rsi_period", 7))),
            "rsi_os": float(p.get("rsi_os", 28.0)),
            "rsi_ob": float(p.get("rsi_ob", 72.0)),
            "wick_ratio": float(p.get("wick_ratio", 0.35)),
            "ema_filter": max(10, ema_n) if ema_n > 0 else 0,
            "adx_max": float(p.get("adx_max", 45.0)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.5)),
            "rt_cost": float(p.get("rt_cost", 0.0010)),
            "use_4h_trend": _b("use_4h_trend", 1),
        }
    if rule_type == "meme_pump_ignition":
        ema_n = int(p.get("ema_filter", 50))
        return {
            "bb_period": max(5, int(p.get("bb_period", 20))),
            "bb_std": max(0.5, float(p.get("bb_std", 2.0))),
            "dc_period": max(4, int(p.get("dc_period", 15))),
            "vol_mult": max(0.5, float(p.get("vol_mult", 2.0))),
            "body_ratio": float(p.get("body_ratio", 0.50)),
            "adx_min": float(p.get("adx_min", 20.0)),
            "bbw_max": float(p.get("bbw_max", 0.08)),
            "squeeze_q": float(p.get("squeeze_q", 0.65)),
            "ema_filter": max(5, ema_n) if ema_n > 0 else 0,
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.8)),
            "rt_cost": float(p.get("rt_cost", 0.0012)),
            "use_4h_trend": _b("use_4h_trend", 1),
        }
    if rule_type == "alt_ema_wave":
        fast_n = max(2, int(p.get("fast_ema", 9)))
        mid_n = max(fast_n + 1, int(p.get("mid_ema", 21)))
        slow_n = max(mid_n + 1, int(p.get("slow_ema", 50)))
        return {
            "fast_ema": fast_n, "mid_ema": mid_n, "slow_ema": slow_n,
            "adx_min": float(p.get("adx_min", 18.0)),
            "pullback_tol": float(p.get("pullback_tol", 0.003)),
            "rsi_long_min": float(p.get("rsi_long_min", 42.0)),
            "rsi_long_max": float(p.get("rsi_long_max", 65.0)),
            "rsi_short_min": float(p.get("rsi_short_min", 35.0)),
            "rsi_short_max": float(p.get("rsi_short_max", 58.0)),
            "vol_mult": float(p.get("vol_mult", 1.0)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.5)),
            "rt_cost": float(p.get("rt_cost", 0.0010)),
            "use_4h_trend": _b("use_4h_trend", 1),
        }
    if rule_type == "vol_obv_breakout":
        ema_n = int(p.get("ema_filter", 50))
        dc_n = int(p.get("dc_period", 12))
        return {
            "obv_span": max(2, int(p.get("obv_span", 20))),
            "vol_ma_period": max(2, int(p.get("vol_ma_period", 20))),
            "rvol_min": max(0.5, float(p.get("rvol_min", 1.3))),
            "ema_filter": max(5, ema_n) if ema_n > 0 else 0,
            "dc_period": max(1, dc_n) if dc_n > 0 else 0,
            "adx_min": float(p.get("adx_min", 18.0)),
            "body_ratio": float(p.get("body_ratio", 0.40)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.6)),
            "rt_cost": float(p.get("rt_cost", 0.0010)),
            "use_4h_trend": _b("use_4h_trend", 1),
        }
    if rule_type == "vol_vwap_expansion":
        dc_n = int(p.get("dc_period", 10))
        return {
            "rvol_min": max(1.0, float(p.get("rvol_min", 2.0))),
            "vol_ma_period": max(2, int(p.get("vol_ma_period", 20))),
            "ema_period": max(5, int(p.get("ema_period", 20))),
            "body_ratio": float(p.get("body_ratio", 0.50)),
            "adx_min": float(p.get("adx_min", 20.0)),
            "dc_period": max(1, dc_n) if dc_n > 0 else 0,
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.6)),
            "rt_cost": float(p.get("rt_cost", 0.0010)),
            "use_4h_trend": _b("use_4h_trend", 1),
        }
    if rule_type == "vol_dryup_breakout":
        ema_n = int(p.get("ema_filter", 50))
        return {
            "dryup_bars": max(2, int(p.get("dryup_bars", 3))),
            "dryup_max_ratio": float(p.get("dryup_max_ratio", 0.65)),
            "burst_mult": max(1.2, float(p.get("burst_mult", 2.4))),
            "dc_period": max(4, int(p.get("dc_period", 15))),
            "body_ratio": float(p.get("body_ratio", 0.45)),
            "adx_min": float(p.get("adx_min", 18.0)),
            "ema_filter": max(5, ema_n) if ema_n > 0 else 0,
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.6)),
            "rt_cost": float(p.get("rt_cost", 0.0010)),
            "use_4h_trend": _b("use_4h_trend", 1),
        }
    raise KeyError(rule_type)


def build_ext_filters(
    strategies_mod: Any,
    df: pd.DataFrame,
    df4: pd.DataFrame | None,
    tf_min: int,
    out: pd.DataFrame,
    external_filters: dict[str, Any] | None,
) -> dict[str, Any] | None:
    if external_filters is None:
        return None
    masks: dict[str, tuple[pd.Series, pd.Series]] = {}
    mask_payload: dict[str, dict[str, list[bool]]] = {}
    if external_filters.get("trend4h") and df4 is not None:
        tf4 = strategies_mod.trend_filter_4h(df, df4, tf_min)
        masks["trend4h"] = (tf4["allow_long"], tf4["allow_short"])
        mask_payload["trend4h"] = {
            "allowLong": [bool(x) for x in tf4["allow_long"].tolist()],
            "allowShort": [bool(x) for x in tf4["allow_short"].tolist()],
        }
    if external_filters.get("costgate"):
        cg = strategies_mod.cost_gate(
            df,
            float(external_filters.get("taker_fee", 0.0005)),
            float(external_filters.get("gst_rate", 0.18)),
            float(external_filters.get("slippage_bps", 2.0)),
            multiplier=float(external_filters.get("cost_mult", 2.0)),
        )
        masks["costgate"] = (cg["allow"], cg["allow"])
        mask_payload["costgate"] = {
            "allowLong": [bool(x) for x in cg["allow"].tolist()],
            "allowShort": [bool(x) for x in cg["allow"].tolist()],
        }
    win_start = int(external_filters.get("count_mask_start", 0))
    count_mask = np.array([i >= win_start for i in range(len(df))], dtype=bool)
    ext_sig, stats = strategies_mod.apply_entry_filters(out, masks, count_mask=count_mask)
    return {
        "masks": mask_payload,
        "countMask": count_mask.tolist(),
        "signal": [int(x) for x in ext_sig.tolist()],
        "stats": stats,
    }


def run_custom_eval(
    strategies_mod: Any,
    rule_id: str,
    name: str,
    candles: list[dict[str, Any]],
    params: dict[str, Any],
    tf_min: int,
    bars_4h: list[dict[str, Any]] | None = None,
    external_filters: dict[str, Any] | None = None,
    include_indicators: bool = True,
) -> dict[str, Any]:
    df = make_df(candles, tf_min)
    df4 = make_df(bars_4h, 240) if bars_4h is not None else None
    out = strategies_mod.evaluate_custom_strategy(rule_id, params, df, bars_4h=df4)

    cond_long = [bool(x) for x in out["cond_long"].tolist()]
    cond_short = [bool(x) for x in out["cond_short"].tolist()]
    signal = [int(x) for x in out["signal"].tolist()]
    signal_timestamps = [candles[i]["openTimeMs"] for i, sig in enumerate(signal) if sig != 0]

    raw_params = dict(params)
    raw_params["cost_gate_mult"] = 0.0
    raw_params["use_4h_trend"] = 0
    raw_out = strategies_mod.evaluate_custom_strategy(rule_id, raw_params, df, bars_4h=df4)
    raw_cond_long = [bool(x) for x in raw_out["cond_long"].tolist()]
    raw_cond_short = [bool(x) for x in raw_out["cond_short"].tolist()]

    ind_cols: dict[str, list[float | None]] = {}
    if include_indicators:
        for col in out.columns:
            if col in ("cond_long", "cond_short", "signal"):
                continue
            ind_cols[col] = clean_num_series(out[col])

    ext_block = build_ext_filters(strategies_mod, df, df4, tf_min, out, external_filters)
    payload: dict[str, Any] = {
        "name": name,
        "kind": "custom",
        "catalogId": rule_id,
        "sourceRuleType": rule_id,
        "timeframeMinutes": tf_min,
        "originalParams": params,
        "effectiveNormalizedParams": effective_custom_params(rule_id, params),
        "rawConditionVerification": "DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED",
        "candles": candles,
        "bars4h": bars_4h,
        "indicators": ind_cols,
        "rawCondLong": raw_cond_long,
        "rawCondShort": raw_cond_short,
        "condLong": cond_long,
        "condShort": cond_short,
        "signal": signal,
        "exitSignal": None,
        "signalTimestamps": signal_timestamps,
        "longCount": sum(1 for s in signal if s == 1),
        "shortCount": sum(1 for s in signal if s == -1),
        "exitLongCount": 0,
        "exitShortCount": 0,
        "externalFilterResult": ext_block,
    }
    payload["inputHash"] = sha256_json(
        {"candles": candles, "bars4h": bars_4h, "params": params, "timeframeMinutes": tf_min, "ruleId": rule_id}
    )
    payload["outputHash"] = sha256_json(
        {
            "rawCondLong": raw_cond_long,
            "rawCondShort": raw_cond_short,
            "condLong": cond_long,
            "condShort": cond_short,
            "signal": signal,
            "exitSignal": None,
            "externalFilterResult": ext_block,
        }
    )
    return payload


def run_builtin_eval(
    strategies_mod: Any,
    builtin_id: str,
    name: str,
    candles: list[dict[str, Any]],
    tf_min: int,
    bars_4h: list[dict[str, Any]] | None = None,
    external_filters: dict[str, Any] | None = None,
    include_indicators: bool = True,
) -> dict[str, Any]:
    df = make_df(candles, tf_min)
    df4 = make_df(bars_4h, 240) if bars_4h is not None else None
    out = strategies_mod.STRATEGIES[builtin_id].generate(df)

    cond_long = [bool(x) for x in out["cond_long"].tolist()]
    cond_short = [bool(x) for x in out["cond_short"].tolist()]
    signal = [int(x) for x in out["signal"].tolist()]
    exit_signal = [int(x) for x in out["exit_signal"].tolist()] if "exit_signal" in out.columns else None
    signal_timestamps = [candles[i]["openTimeMs"] for i, sig in enumerate(signal) if sig != 0]

    ind_cols: dict[str, list[float | None]] = {}
    if include_indicators:
        for col in out.columns:
            if col in ("cond_long", "cond_short", "signal", "exit_signal"):
                continue
            ind_cols[col] = clean_num_series(out[col])

    ext_block = build_ext_filters(strategies_mod, df, df4, tf_min, out, external_filters)
    payload: dict[str, Any] = {
        "name": name,
        "kind": "builtin",
        "catalogId": builtin_id,
        "sourceRuleType": builtin_id,
        "timeframeMinutes": tf_min,
        "originalParams": {},
        "effectiveNormalizedParams": {},
        "rawConditionVerification": "BUILTIN_NO_INLINE_GATES",
        "candles": candles,
        "bars4h": bars_4h,
        "indicators": ind_cols,
        "rawCondLong": list(cond_long),
        "rawCondShort": list(cond_short),
        "condLong": cond_long,
        "condShort": cond_short,
        "signal": signal,
        "exitSignal": exit_signal,
        "signalTimestamps": signal_timestamps,
        "longCount": sum(1 for s in signal if s == 1),
        "shortCount": sum(1 for s in signal if s == -1),
        "exitLongCount": sum(1 for e in (exit_signal or []) if e == 1),
        "exitShortCount": sum(1 for e in (exit_signal or []) if e == -1),
        "externalFilterResult": ext_block,
    }
    payload["inputHash"] = sha256_json(
        {"candles": candles, "bars4h": bars_4h, "params": {}, "timeframeMinutes": tf_min, "ruleId": builtin_id}
    )
    payload["outputHash"] = sha256_json(
        {
            "rawCondLong": cond_long,
            "rawCondShort": cond_short,
            "condLong": cond_long,
            "condShort": cond_short,
            "signal": signal,
            "exitSignal": exit_signal,
            "externalFilterResult": ext_block,
        }
    )
    return payload


def main() -> None:
    mod, delta_head, strategies_sha = load_pinned_strategies()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    summary_rows: list[tuple[str, int, int, int, int, int, int]] = []

    def write_fixture(rule_id: str, scenarios: list[dict[str, Any]]) -> None:
        total_bars = sum(len(s["candles"]) for s in scenarios)
        total_long = sum(s["longCount"] for s in scenarios)
        total_short = sum(s["shortCount"] for s in scenarios)
        total_ex_l = sum(s["exitLongCount"] for s in scenarios)
        total_ex_s = sum(s["exitShortCount"] for s in scenarios)
        if total_long == 0 or total_short == 0:
            raise RuntimeError(f"Strategy {rule_id} failed bidirectional signal coverage: L={total_long} S={total_short}")
        if rule_id == "supertrend_donchian_trend" and (total_ex_l == 0 or total_ex_s == 0):
            raise RuntimeError(f"supertrend_donchian_trend missing bidirectional exit_signal: EL={total_ex_l} ES={total_ex_s}")

        out_path = OUT_DIR / f"phase5-{rule_id}.json"
        doc = {
            "provenance": {
                "fixtureSchemaVersion": FIXTURE_SCHEMA_VERSION,
                "generatorVersion": GENERATOR_VERSION,
                "deltaCommit": delta_head,
                "strategiesPySha256": strategies_sha,
                "catalogId": rule_id,
                "sourceRuleType": rule_id,
            },
            "scenarios": scenarios,
        }
        out_path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
        summary_rows.append((rule_id, len(scenarios), total_bars, total_long, total_short, total_ex_l, total_ex_s))

    # 1. scalp_vwap_ema
    s_vw_15 = make_vwap_ema_pullback_series(15, 600)
    s_vw_60 = make_vwap_ema_pullback_series(60, 600)
    write_fixture("scalp_vwap_ema", [
        run_custom_eval(mod, "scalp_vwap_ema", "default_15m_utc_midnight", s_vw_15, {}, 15),
        run_custom_eval(mod, "scalp_vwap_ema", "use4h_bull_1h", s_vw_60, {"use_4h_trend": 1, "adx_min": 14}, 60, bars_4h=make_4h_for_tf(s_vw_60, "bull")),
        run_custom_eval(mod, "scalp_vwap_ema", "use4h_bear_1h", s_vw_60, {"use_4h_trend": 1, "adx_min": 14}, 60, bars_4h=make_4h_for_tf(s_vw_60, "bear"), include_indicators=False),
        run_custom_eval(mod, "scalp_vwap_ema", "breakout_bars_macro_off_5m", make_vwap_ema_pullback_series(5, 420), {"macro_ema": 0, "breakout_bars": 4, "cost_gate_mult": 0}, 5, include_indicators=False),
        run_custom_eval(mod, "scalp_vwap_ema", "external_filters_15m", s_vw_15, {"use_4h_trend": 0, "vol_mult": 0}, 15, bars_4h=make_4h_for_tf(s_vw_15, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 60}),
    ])

    # 2. scalp_rsi4_bb
    s_rsi4_15 = make_snapback_series(15, 580, zero_range_indices=(150, 420))
    s_rsi4_3 = make_snapback_series(3, 580)
    write_fixture("scalp_rsi4_bb", [
        run_custom_eval(mod, "scalp_rsi4_bb", "default_15m_with_zero_range", s_rsi4_15, {}, 15),
        run_custom_eval(mod, "scalp_rsi4_bb", "use4h_ema100_bull_3m", s_rsi4_3, {"use_4h_trend": 1, "adx_max": 100, "ema_filter": 0}, 3, bars_4h=make_4h_for_tf(s_rsi4_3, "bull")),
        run_custom_eval(mod, "scalp_rsi4_bb", "use4h_ema100_bear_3m", s_rsi4_3, {"use_4h_trend": 1, "adx_max": 100, "ema_filter": 0}, 3, bars_4h=make_4h_for_tf(s_rsi4_3, "bear"), include_indicators=False),
        run_custom_eval(mod, "scalp_rsi4_bb", "external_filters_15m", s_rsi4_15, {"adx_max": 100, "cost_gate_mult": 0}, 15, bars_4h=make_4h_for_tf(s_rsi4_15, "bear_then_bull"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 40}),
    ])

    # 3. scalp_vol_burst
    s_svb_15 = make_squeeze_breakout_series(15, 380)
    s_svb_4h = make_squeeze_breakout_series(240, 380)
    write_fixture("scalp_vol_burst", [
        run_custom_eval(mod, "scalp_vol_burst", "default_15m_use4h_bull", s_svb_15, {"squeeze_q": 0.75}, 15, bars_4h=make_4h_for_tf(s_svb_15, "bull")),
        run_custom_eval(mod, "scalp_vol_burst", "default_15m_use4h_bear", s_svb_15, {"squeeze_q": 0.75}, 15, bars_4h=make_4h_for_tf(s_svb_15, "bear"), include_indicators=False),
        run_custom_eval(mod, "scalp_vol_burst", "squeeze_off_body_off_1m", make_squeeze_breakout_series(1, 360), {"squeeze_q": 1.0, "body_ratio": 0.0, "ema_filter": 0, "use_4h_trend": 0, "cost_gate_mult": 0}, 1, include_indicators=False),
        run_custom_eval(mod, "scalp_vol_burst", "external_filters_4h", s_svb_4h, {"use_4h_trend": 1}, 240, bars_4h=make_4h_for_tf(s_svb_4h, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 50}),
    ])

    # 4. scalp_ema_ribbon
    s_rib_15 = make_ribbon_macd_series(15, 560)
    s_rib_30 = make_ribbon_macd_series(30, 560)
    write_fixture("scalp_ema_ribbon", [
        run_custom_eval(mod, "scalp_ema_ribbon", "default_15m_macd_8_21_5_bull4h", s_rib_15, {}, 15, bars_4h=make_4h_for_tf(s_rib_15, "bull")),
        run_custom_eval(mod, "scalp_ema_ribbon", "default_15m_macd_8_21_5_bear4h", s_rib_15, {}, 15, bars_4h=make_4h_for_tf(s_rib_15, "bear"), include_indicators=False),
        run_custom_eval(mod, "scalp_ema_ribbon", "breakout_bars_macro_off_30m", s_rib_30, {"macro_ema": 0, "breakout_bars": 5, "vol_mult": 0, "use_4h_trend": 0, "cost_gate_mult": 0}, 30, include_indicators=False),
        run_custom_eval(mod, "scalp_ema_ribbon", "external_filters_15m", s_rib_15, {"use_4h_trend": 1, "adx_min": 14}, 15, bars_4h=make_4h_for_tf(s_rib_15, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 200}),
    ])

    # 5. meme_liq_snapback
    s_mls_15 = make_snapback_series(15, 580, zero_range_indices=(120, 420))
    s_mls_45 = make_snapback_series(45, 580)
    write_fixture("meme_liq_snapback", [
        run_custom_eval(mod, "meme_liq_snapback", "default_15m_use4h_100_bull", s_mls_15, {}, 15, bars_4h=make_4h_for_tf(s_mls_15, "bull")),
        run_custom_eval(mod, "meme_liq_snapback", "default_15m_use4h_100_bear", s_mls_15, {}, 15, bars_4h=make_4h_for_tf(s_mls_15, "bear"), include_indicators=False),
        run_custom_eval(mod, "meme_liq_snapback", "adx_off_ema_off_45m", s_mls_45, {"adx_max": 100, "ema_filter": 0, "use_4h_trend": 0, "cost_gate_mult": 0}, 45, include_indicators=False),
        run_custom_eval(mod, "meme_liq_snapback", "external_filters_15m", s_mls_15, {"use_4h_trend": 1}, 15, bars_4h=make_4h_for_tf(s_mls_15, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 50}),
    ])

    # 6. meme_pump_ignition
    s_mpi_15 = make_squeeze_breakout_series(15, 380)
    s_mpi_120 = make_squeeze_breakout_series(120, 380)
    write_fixture("meme_pump_ignition", [
        run_custom_eval(mod, "meme_pump_ignition", "default_15m_bbw_squeeze_bull4h", s_mpi_15, {"bbw_max": 0.25, "squeeze_q": 0.70}, 15, bars_4h=make_4h_for_tf(s_mpi_15, "bull")),
        run_custom_eval(mod, "meme_pump_ignition", "default_15m_bbw_squeeze_bear4h", s_mpi_15, {"bbw_max": 0.25, "squeeze_q": 0.70}, 15, bars_4h=make_4h_for_tf(s_mpi_15, "bear"), include_indicators=False),
        run_custom_eval(mod, "meme_pump_ignition", "squeeze_q1_ema_off_2h", s_mpi_120, {"bbw_max": 0.25, "squeeze_q": 1.0, "ema_filter": 0, "body_ratio": 0.0, "use_4h_trend": 0, "cost_gate_mult": 0}, 120, include_indicators=False),
        run_custom_eval(mod, "meme_pump_ignition", "external_filters_15m", s_mpi_15, {"bbw_max": 0.25, "use_4h_trend": 1}, 15, bars_4h=make_4h_for_tf(s_mpi_15, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 60}),
    ])

    # 7. alt_ema_wave
    s_aew_15 = make_vwap_ema_pullback_series(15, 600)
    s_aew_60 = make_vwap_ema_pullback_series(60, 600)
    write_fixture("alt_ema_wave", [
        run_custom_eval(mod, "alt_ema_wave", "default_15m_utc_midnight_bull4h", s_aew_15, {"adx_min": 14}, 15, bars_4h=make_4h_for_tf(s_aew_15, "bull")),
        run_custom_eval(mod, "alt_ema_wave", "default_15m_utc_midnight_bear4h", s_aew_15, {"adx_min": 14}, 15, bars_4h=make_4h_for_tf(s_aew_15, "bear"), include_indicators=False),
        run_custom_eval(mod, "alt_ema_wave", "vol_off_macro_off_1h", s_aew_60, {"vol_mult": 0, "use_4h_trend": 0, "cost_gate_mult": 0, "adx_min": 14}, 60, include_indicators=False),
        run_custom_eval(mod, "alt_ema_wave", "external_filters_15m", s_aew_15, {"adx_min": 14, "use_4h_trend": 1}, 15, bars_4h=make_4h_for_tf(s_aew_15, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 60}),
    ])

    # 8. vol_obv_breakout
    s_obv_15 = make_volume_supertrend_series(15, 500)
    s_obv_30 = make_volume_supertrend_series(30, 500)
    write_fixture("vol_obv_breakout", [
        run_custom_eval(mod, "vol_obv_breakout", "default_15m_dc12_obv_ema_bull4h", s_obv_15, {}, 15, bars_4h=make_4h_for_tf(s_obv_15, "bull")),
        run_custom_eval(mod, "vol_obv_breakout", "default_15m_dc12_obv_ema_bear4h", s_obv_15, {}, 15, bars_4h=make_4h_for_tf(s_obv_15, "bear"), include_indicators=False),
        run_custom_eval(mod, "vol_obv_breakout", "dc0_obv_cross_ema_off_30m", s_obv_30, {"dc_period": 0, "ema_filter": 0, "use_4h_trend": 0, "cost_gate_mult": 0}, 30, include_indicators=False),
        run_custom_eval(mod, "vol_obv_breakout", "external_filters_15m", s_obv_15, {"use_4h_trend": 1}, 15, bars_4h=make_4h_for_tf(s_obv_15, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 60}),
    ])

    # 9. vol_vwap_expansion
    s_vve_15 = make_volume_supertrend_series(15, 500)
    s_vve_5 = make_volume_supertrend_series(5, 500)
    write_fixture("vol_vwap_expansion", [
        run_custom_eval(mod, "vol_vwap_expansion", "default_15m_dc10_bull4h", s_vve_15, {}, 15, bars_4h=make_4h_for_tf(s_vve_15, "bull")),
        run_custom_eval(mod, "vol_vwap_expansion", "default_15m_dc10_bear4h", s_vve_15, {}, 15, bars_4h=make_4h_for_tf(s_vve_15, "bear"), include_indicators=False),
        run_custom_eval(mod, "vol_vwap_expansion", "dc0_vwap_cross_5m", s_vve_5, {"dc_period": 0, "body_ratio": 0.0, "use_4h_trend": 0, "cost_gate_mult": 0}, 5, include_indicators=False),
        run_custom_eval(mod, "vol_vwap_expansion", "external_filters_15m", s_vve_15, {"use_4h_trend": 1}, 15, bars_4h=make_4h_for_tf(s_vve_15, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 60}),
    ])

    # 10. vol_dryup_breakout
    s_vdb_15 = make_volume_supertrend_series(15, 500)
    s_vdb_60 = make_volume_supertrend_series(60, 500)
    write_fixture("vol_dryup_breakout", [
        run_custom_eval(mod, "vol_dryup_breakout", "default_15m_dry3_bull4h", s_vdb_15, {}, 15, bars_4h=make_4h_for_tf(s_vdb_15, "bull")),
        run_custom_eval(mod, "vol_dryup_breakout", "default_15m_dry3_bear4h", s_vdb_15, {}, 15, bars_4h=make_4h_for_tf(s_vdb_15, "bear"), include_indicators=False),
        run_custom_eval(mod, "vol_dryup_breakout", "dry5_ema_off_1h", s_vdb_60, {"dryup_bars": 5, "ema_filter": 0, "body_ratio": 0.0, "use_4h_trend": 0, "cost_gate_mult": 0}, 60, include_indicators=False),
        run_custom_eval(mod, "vol_dryup_breakout", "external_filters_15m", s_vdb_15, {"use_4h_trend": 1}, 15, bars_4h=make_4h_for_tf(s_vdb_15, "bull_then_bear"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 60}),
    ])

    # 11..17: Seven Delta Built-Ins
    s_st_rsi_15 = make_volume_supertrend_series(15, 500)
    write_fixture("supertrend_ema_rsi", [
        run_builtin_eval(mod, "supertrend_ema_rsi", "default_15m", s_st_rsi_15, 15, bars_4h=make_4h_for_tf(s_st_rsi_15, "bull"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 200}),
        run_builtin_eval(mod, "supertrend_ema_rsi", "default_4h", make_volume_supertrend_series(240, 500), 240, include_indicators=False),
    ])

    s_bvb_15 = make_squeeze_breakout_series(15, 380)
    write_fixture("bollinger_volume_breakout", [
        run_builtin_eval(mod, "bollinger_volume_breakout", "default_15m", s_bvb_15, 15, bars_4h=make_4h_for_tf(s_bvb_15, "bull"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 60}),
        run_builtin_eval(mod, "bollinger_volume_breakout", "default_30m", make_squeeze_breakout_series(30, 380), 30, include_indicators=False),
    ])

    s_wep_15 = make_vwap_ema_pullback_series(15, 600)
    write_fixture("vwap_ema_pullback", [
        run_builtin_eval(mod, "vwap_ema_pullback", "default_15m_utc_midnight", s_wep_15, 15, bars_4h=make_4h_for_tf(s_wep_15, "bull"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 50}),
        run_builtin_eval(mod, "vwap_ema_pullback", "default_5m", make_vwap_ema_pullback_series(5, 600), 5, include_indicators=False),
    ])

    s_dab_15 = make_volume_supertrend_series(15, 500)
    write_fixture("donchian_atr_breakout", [
        run_builtin_eval(mod, "donchian_atr_breakout", "default_15m", s_dab_15, 15, bars_4h=make_4h_for_tf(s_dab_15, "bull"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 200}),
        run_builtin_eval(mod, "donchian_atr_breakout", "default_1h", make_volume_supertrend_series(60, 500), 60, include_indicators=False),
    ])

    s_emt_15 = make_ribbon_macd_series(15, 560)
    write_fixture("ema_macd_trend", [
        run_builtin_eval(mod, "ema_macd_trend", "default_15m", s_emt_15, 15, bars_4h=make_4h_for_tf(s_emt_15, "bull"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 200}),
        run_builtin_eval(mod, "ema_macd_trend", "default_45m", make_ribbon_macd_series(45, 560), 45, include_indicators=False),
    ])

    s_ksm_15 = make_squeeze_breakout_series(15, 380)
    write_fixture("keltner_squeeze_momentum", [
        run_builtin_eval(mod, "keltner_squeeze_momentum", "default_15m_squeeze_vs_p25", s_ksm_15, 15, bars_4h=make_4h_for_tf(s_ksm_15, "bull"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 100}),
        run_builtin_eval(mod, "keltner_squeeze_momentum", "default_2h", make_squeeze_breakout_series(120, 380), 120, include_indicators=False),
    ])

    s_sdt_15 = make_volume_supertrend_series(15, 500)
    write_fixture("supertrend_donchian_trend", [
        run_builtin_eval(mod, "supertrend_donchian_trend", "default_15m_with_exit_signals", s_sdt_15, 15, bars_4h=make_4h_for_tf(s_sdt_15, "bull"), external_filters={"trend4h": True, "costgate": True, "count_mask_start": 100}),
        run_builtin_eval(mod, "supertrend_donchian_trend", "default_3m", make_volume_supertrend_series(3, 500), 3, include_indicators=False),
    ])

    print(f"Generated 17 Phase 5 fixtures (commit={delta_head}, sha256={strategies_sha[:12]}...):")
    tot_s = tot_b = tot_l = tot_sh = tot_el = tot_es = 0
    for rid, sc, bars, lc, shc, el, es in summary_rows:
        tot_s += sc
        tot_b += bars
        tot_l += lc
        tot_sh += shc
        tot_el += el
        tot_es += es
        print(f"  {rid:28s} scenarios={sc} bars={bars} LONG={lc} SHORT={shc} EXIT_L={el} EXIT_S={es}")
    print(f"TOTAL: strategies={len(summary_rows)} scenarios={tot_s} bars={tot_b} LONG={tot_l} SHORT={tot_sh} EXIT_L={tot_el} EXIT_S={tot_es}")


if __name__ == "__main__":
    main()

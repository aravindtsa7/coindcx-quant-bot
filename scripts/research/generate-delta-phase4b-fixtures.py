"""Offline deterministic Phase 4B strategy parity fixture generator.

Dynamically loads pinned `C:\\TSA\\delta-futures-bot\\strategies.py` (commit
`956adbc6c7e6ca313d00678e89bf6436312e6d65`, SHA-256
`98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775`), calls
`strategies.evaluate_custom_strategy(...)` and `strategies.apply_entry_filters(...)`
directly, and writes 8 new JSON fixtures under `tests/fixtures/delta-strategies/`
without modifying any of the 11 retained Phase 3/4A fixture files.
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
EXPECTED_DELTA_COMMIT = "956adbc6c7e6ca313d00678e89bf6436312e6d65"
EXPECTED_STRATEGIES_SHA256 = "98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775"
GENERATOR_VERSION = "1.0.0"
FIXTURE_SCHEMA_VERSION = "DELTA_PHASE4B_STRATEGY_PARITY_V1"
OUT_DIR = TARGET_REPO / "tests" / "fixtures" / "delta-strategies"

TF_LABELS = {1: "1m", 3: "3m", 5: "5m", 15: "15m", 30: "30m", 45: "45m", 60: "1h", 120: "2h", 240: "4h"}
ALL_TFS = [1, 3, 5, 15, 30, 45, 60, 120, 240]
T0_UTC = 1_704_067_200_000  # 2024-01-01T00:00:00Z


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sha256_json(obj: Any) -> str:
    encoded = json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def load_pinned_strategies() -> tuple[Any, str, str]:
    head = subprocess.check_output(["git", "-C", str(DELTA_REPO), "rev-parse", "HEAD"], text=True).strip()
    if head != EXPECTED_DELTA_COMMIT:
        raise RuntimeError(f"Delta commit mismatch: {head} != {EXPECTED_DELTA_COMMIT}")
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
        else:
            delta = (0.65 if i < flip_bear_at else -2.8) * scale
        o = px
        c = max(base_px * 0.08, px + delta)
        h = max(o, c) + 0.8 * scale
        l = max(base_px * 0.02, min(o, c) - 0.8 * scale)
        bars.append(candle(start_ms + i * step, 240, o, h, l, c, 1000.0 + (i % 7) * 50.0))
        px = c
    return bars


def make_4h_for_tf(
    candles: list[dict[str, Any]],
    mode: str = "bull",
    base_px: float = 100.0,
    total_4h: int = 260,
) -> list[dict[str, Any]]:
    """Build genuine 4h macro candles covering the full range of `candles` with desired regime mode."""
    step4h = 240 * 60_000
    last_close_ms = candles[-1]["closeTimeMs"]
    end_bucket_open = ((last_close_ms // step4h) + 1) * step4h
    start_ms = end_bucket_open - total_4h * step4h
    first_close_ms = candles[0]["closeTimeMs"]
    start_overlap_idx = max(1, int((first_close_ms - start_ms) // step4h))
    # For flip mode, start bearish transition early enough before end so EMA50 crosses EMA200 well inside overlapping bars
    flip_idx = max(180, min(total_4h - 15, start_overlap_idx + max(0, (total_4h - start_overlap_idx) // 3)))
    return make_4h_trend_series(total_4h, start_ms, mode=mode, flip_bear_at=flip_idx, base_px=base_px)


def make_squeeze_breakout_series(
    tf_min: int,
    n: int = 280,
    base_px: float = 100.0,
    start_ms: int = T0_UTC,
    zero_range_indices: tuple[int, ...] = (),
) -> list[dict[str, Any]]:
    """High volatility -> tight squeeze -> strong-body directional volume breakout (UP then DOWN)."""
    step = tf_min * 60_000
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    for i in range(n):
        if i < 60:
            delta = (3.4 if i % 2 == 0 else -3.3) * scale
            wick = 1.6 * scale
            vol = 100.0
        elif i < 100:
            delta = (0.015 if i % 2 == 0 else -0.015) * scale
            wick = 0.03 * scale
            vol = 80.0
        elif i < 128:
            # Strong clean-body bullish breakout bars (body_ratio >= 0.70) pushing ADX > 22 and positive MACD slope
            burst = i in (102, 103, 104, 106, 109, 113, 118, 123)
            delta = (3.1 if burst else 0.9) * scale
            wick = (0.12 if burst else 0.2) * scale
            vol = 480.0 if burst else 150.0
        elif i < 168:
            delta = (3.2 if i % 2 == 0 else -3.25) * scale
            wick = 1.5 * scale
            vol = 105.0
        elif i < 208:
            delta = (0.015 if i % 2 == 0 else -0.015) * scale
            wick = 0.03 * scale
            vol = 80.0
        else:
            burst = i in (210, 211, 212, 215, 220, 226, 235, 248, 262)
            delta = (-3.2 if burst else -0.8) * scale
            wick = (0.12 if burst else 0.2) * scale
            vol = 520.0 if burst else 150.0

        o = px
        c = max(base_px * 0.06, o + delta)
        h = max(o, c) + wick
        l = max(base_px * 0.03, min(o, c) - wick)
        if i in zero_range_indices:
            o = c
            h = c
            l = c
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = c
    return bars


def make_pullback_series(
    tf_min: int,
    n: int = 340,
    base_px: float = 100.0,
    start_ms: int = T0_UTC,
    exact_touch: bool = False,
) -> list[dict[str, Any]]:
    """Oscillating uptrend + pullback-to-EMA + downtrend + pullback-to-EMA keeping RSI in 30..70 and triggering both LONG & SHORT."""
    step = tf_min * 60_000
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    mid = n // 2
    for i in range(n):
        phase = i % 14
        if i < 48:
            delta = (0.6 if i % 2 == 0 else -0.45) * scale
            wick_dn = 0.4 * scale
            wick_up = 0.4 * scale
            vol = 120.0
        elif i < mid:
            # Uptrend cycle (net positive but alternating pullbacks so RSI stays 50..66 & triggers pullback + Donchian break)
            if phase in (3, 4, 5):
                delta = -0.75 * scale
                wick_dn = 0.25 * scale
                wick_up = 0.25 * scale
                vol = 125.0
            elif phase == 6:
                # Reclaim bar right off EMA: stays slightly above previous close, tight small range
                delta = 0.25 * scale
                wick_dn = 0.1 * scale
                wick_up = 0.15 * scale
                vol = 135.0
            elif phase == 7:
                # Pullback-rejection bar: low wicks down through fast EMA, closes strong above EMA and high[t-1]!
                delta = 1.65 * scale
                wick_dn = 2.6 * scale if not exact_touch else 1.25 * scale
                wick_up = 0.2 * scale
                vol = 360.0
            elif phase == 11:
                # Extra breakout impulse for Donchian / ADX
                delta = 1.4 * scale
                wick_dn = 0.25 * scale
                wick_up = 0.2 * scale
                vol = 310.0
            else:
                delta = 0.35 * scale
                wick_dn = 0.3 * scale
                wick_up = 0.3 * scale
                vol = 140.0
        elif i < mid + 24:
            # Transition chop to flip SuperTrend -1 and EMAs bearish cleanly
            delta = -1.6 * scale
            wick_dn = 0.35 * scale
            wick_up = 0.35 * scale
            vol = 200.0
        else:
            # Downtrend cycle mirroring uptrend
            if phase in (3, 4, 5):
                delta = 0.70 * scale
                wick_dn = 0.25 * scale
                wick_up = 0.25 * scale
                vol = 125.0
            elif phase == 6:
                delta = -0.25 * scale
                wick_dn = 0.15 * scale
                wick_up = 0.1 * scale
                vol = 135.0
            elif phase == 7:
                delta = -1.75 * scale
                wick_dn = 0.2 * scale
                wick_up = 2.7 * scale if not exact_touch else 1.25 * scale
                vol = 370.0
            elif phase == 11:
                delta = -1.45 * scale
                wick_dn = 0.2 * scale
                wick_up = 0.25 * scale
                vol = 320.0
            else:
                delta = -0.35 * scale
                wick_dn = 0.3 * scale
                wick_up = 0.3 * scale
                vol = 140.0

        o = px
        c = max(base_px * 0.06, o + delta)
        h = max(o, c) + wick_up
        l = max(base_px * 0.03, min(o, c) - wick_dn)
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = c
    return bars


def make_snapback_series(
    tf_min: int,
    n: int = 240,
    base_px: float = 100.0,
    start_ms: int = T0_UTC,
) -> list[dict[str, Any]]:
    """Exercises both same-bar and cross-candle (`t-2` band + `t-1` RSI and `t-1` band + `t-2` RSI) snapback reversals."""
    step = tf_min * 60_000
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    for i in range(n):
        wick_up = 0.25 * scale
        wick_dn = 0.25 * scale
        if i < 45:
            delta = (0.3 * math.sin(i * 0.5)) * scale
        elif i < 125:
            cyc = i % 22
            if cyc in (10, 11, 12, 13, 14):
                # Sustained oversold dump with t-2 deep wick and t-1 lower close (cross-candle stretch!)
                delta = -1.7 * scale
                if cyc == 13:
                    wick_dn = 3.2 * scale
            elif cyc == 15:
                # Rebound back inside bb_lower with close > open and close > prev close
                delta = 3.8 * scale
                wick_dn = 0.1 * scale
            else:
                delta = 0.55 * scale
        else:
            cyc = i % 22
            if cyc in (10, 11, 12, 13, 14):
                delta = 1.7 * scale
                if cyc == 13:
                    wick_up = 3.2 * scale
            elif cyc == 15:
                delta = -3.8 * scale
                wick_up = 0.1 * scale
            else:
                delta = -0.55 * scale

        o = px
        c = max(base_px * 0.1, o + delta)
        h = max(o, c) + wick_up
        l = max(base_px * 0.05, min(o, c) - wick_dn)
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, 150.0 + (i % 6) * 20.0))
        px = c
    return bars


def make_vwap_burst_series(
    tf_min: int,
    n: int = 300,
    base_px: float = 100.0,
    start_ms: int = T0_UTC,
    gap_after_idx: int | None = None,
    zero_vol_range: tuple[int, int] | None = None,
) -> list[dict[str, Any]]:
    """Constructs bullish & bearish transitions crossing 24h rolling VWAP + EMA + SuperTrend."""
    step = tf_min * 60_000
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    extra_gap = 0
    mid = n // 2
    for i in range(n):
        if gap_after_idx is not None and i == gap_after_idx:
            extra_gap += 3 * step
        open_ms = start_ms + i * step + extra_gap
        if i < 45:
            delta = (0.45 * math.sin(i * 0.45)) * scale
            vol = 110.0
        elif i < 72:
            # Drift down below VWAP & EMA so crossover is unmistakable
            delta = -0.65 * scale
            vol = 105.0
        elif i < mid:
            # Breakout up across VWAP & EMA with strong body & volume surge
            burst = i in (74, 75, 76, 84, 96, 110, 126)
            delta = (3.1 if burst else 0.75) * scale
            vol = 480.0 if burst else 130.0
        elif i < mid + 28:
            # Steady top buildup then sharp plunge below VWAP & EMA to flip SuperTrend -1
            delta = (0.15 if i < mid + 8 else -1.55) * scale
            vol = 115.0
        else:
            burst = i in (mid + 30, mid + 31, mid + 33, mid + 45, mid + 62, mid + 82)
            delta = (-3.2 if burst else -0.75) * scale
            vol = 500.0 if burst else 130.0

        if zero_vol_range is not None and zero_vol_range[0] <= i < zero_vol_range[1]:
            vol = 0.0

        o = px
        c = max(base_px * 0.08, o + delta)
        h = max(o, c) + 0.35 * scale
        l = max(base_px * 0.04, min(o, c) - 0.35 * scale)
        bars.append(candle(open_ms, tf_min, o, h, l, c, vol))
        px = c
    return bars


def make_strict_vol_boundary_series(tf_min: int = 60, base_px: float = 100.0) -> list[dict[str, Any]]:
    """Constructs bars including exact `volume == 1.2 * vol_sma20` on a breakout bar to test strict `>`."""
    bars = make_squeeze_breakout_series(tf_min, n=260, base_px=base_px)
    # Find a breakout window at i=103 and tune bar 103's volume to sit cleanly right around SMA20 * 1.2
    vols = [b["volume"] for b in bars]
    if len(vols) > 105:
        prior19 = sum(vols[84:103])
        # Choose vol_mult = 1.2 => solve v = 1.2 * (prior19 + v) / 20 => v = (1.2 * prior19) / (20 - 1.2) = (1.2 * prior19)/18.8
        exact_v = round((1.2 * prior19) / 18.8, 10)
        bars[103]["volume"] = exact_v
    return bars


def effective_params(rule_type: str, params: dict[str, Any]) -> dict[str, Any]:
    p = params or {}
    if rule_type == "bb_squeeze_quick_tp":
        raw_ema = int(p.get("ema_filter", 50))
        return {
            "bb_period": max(5, int(p.get("bb_period", 20))),
            "bb_std": max(0.5, float(p.get("bb_std", 2.0))),
            "adx_min": float(p.get("adx_min", 20.0)),
            "adx_rising": bool(int(p.get("adx_rising", 1))) if isinstance(p.get("adx_rising"), int) else bool(p.get("adx_rising", True)),
            "vol_mult": max(0.1, float(p.get("vol_mult", 1.3))),
            "body_ratio": float(p.get("body_ratio", 0.45)),
            "ema_filter": max(5, raw_ema) if raw_ema > 0 else 0,
            "squeeze_q": float(p.get("squeeze_q", 0.60)),
            "squeeze_lookback": max(1, int(p.get("squeeze_lookback", 4))),
            "bbw_expanding": bool(int(p.get("bbw_expanding", 1))) if isinstance(p.get("bbw_expanding"), int) else bool(p.get("bbw_expanding", True)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 2.0)),
            "rt_cost": float(p.get("rt_cost", 0.00158)),
            "use_4h_trend": bool(int(p.get("use_4h_trend", 1))) if isinstance(p.get("use_4h_trend"), int) else bool(p.get("use_4h_trend", True)),
        }
    if rule_type == "supertrend_ema_pullback":
        return {
            "atr_period": max(2, int(p.get("atr_period", 10))),
            "atr_mult": max(0.5, float(p.get("atr_mult", 3.0))),
            "pullback_ema": max(5, int(p.get("pullback_ema", 21))),
            "pullback_tol": max(0.0, float(p.get("pullback_tol", 0.003))),
            "ema_4h": max(20, int(p.get("ema_4h", 100))),
            "adx_min": float(p.get("adx_min", 18.0)),
            "rsi_period": max(2, int(p.get("rsi_period", 14))),
            "rsi_long_min": float(p.get("rsi_long_min", 40.0)),
            "rsi_long_max": float(p.get("rsi_long_max", 62.0)),
            "rsi_short_min": float(p.get("rsi_short_min", 38.0)),
            "rsi_short_max": float(p.get("rsi_short_max", 60.0)),
            "vol_mult": float(p.get("vol_mult", 1.1)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 2.0)),
            "rt_cost": float(p.get("rt_cost", 0.00158)),
            "use_4h_200": bool(int(p.get("use_4h_200", 1))) if isinstance(p.get("use_4h_200"), int) else bool(p.get("use_4h_200", True)),
        }
    if rule_type == "donchian_adx_breakout":
        raw_ema = int(p.get("ema_filter", 50))
        return {
            "dc_period": max(5, int(p.get("dc_period", 20))),
            "adx_min": float(p.get("adx_min", 20.0)),
            "vol_mult": max(0.1, float(p.get("vol_mult", 1.2))),
            "ema_filter": max(10, raw_ema) if raw_ema > 0 else 0,
            "squeeze_q": float(p.get("squeeze_q", 0.65)),
            "body_ratio": float(p.get("body_ratio", 0.40)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 2.0)),
            "rt_cost": float(p.get("rt_cost", 0.00158)),
            "use_4h_trend": bool(int(p.get("use_4h_trend", 1))) if isinstance(p.get("use_4h_trend"), int) else bool(p.get("use_4h_trend", True)),
        }
    if rule_type == "ema_swing_4h":
        fast_n = max(2, int(p.get("fast_ema", 21)))
        slow_n = max(fast_n + 1, int(p.get("slow_ema", 55)))
        raw_trend = int(p.get("trend_ema", 100))
        raw_bo = int(p.get("breakout_bars", 10))
        return {
            "fast_ema": fast_n,
            "slow_ema": slow_n,
            "trend_ema": max(10, raw_trend) if raw_trend > 0 else 0,
            "adx_min": float(p.get("adx_min", 20.0)),
            "breakout_bars": max(1, raw_bo) if raw_bo > 0 else 0,
            "rsi_long": float(p.get("rsi_long", 52.0)),
            "rsi_short": float(p.get("rsi_short", 48.0)),
            "vol_mult": float(p.get("vol_mult", 1.2)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 2.0)),
            "rt_cost": float(p.get("rt_cost", 0.00158)),
        }
    if rule_type == "keltner_momentum":
        raw_ema = int(p.get("ema_filter", 50))
        return {
            "kc_period": max(5, int(p.get("kc_period", 20))),
            "kc_mult": max(0.5, float(p.get("kc_mult", 1.5))),
            "atr_period": max(2, int(p.get("atr_period", 14))),
            "adx_min": float(p.get("adx_min", 20.0)),
            "ema_filter": max(10, raw_ema) if raw_ema > 0 else 0,
            "vol_mult": float(p.get("vol_mult", 1.25)),
            "squeeze_q": float(p.get("squeeze_q", 0.60)),
            "body_ratio": float(p.get("body_ratio", 0.40)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 2.0)),
            "rt_cost": float(p.get("rt_cost", 0.00158)),
            "use_4h_trend": bool(int(p.get("use_4h_trend", 1))) if isinstance(p.get("use_4h_trend"), int) else bool(p.get("use_4h_trend", True)),
        }
    if rule_type == "ema_pullback_scalp":
        fast_n = max(5, int(p.get("fast_ema", 20)))
        slow_n = max(fast_n + 1, int(p.get("slow_ema", 50)))
        return {
            "fast_ema": fast_n,
            "slow_ema": slow_n,
            "pullback_tol": max(0.0, float(p.get("pullback_tol", 0.002))),
            "adx_min": float(p.get("adx_min", 18.0)),
            "rsi_period": max(2, int(p.get("rsi_period", 14))),
            "rsi_long_min": float(p.get("rsi_long_min", 42.0)),
            "rsi_long_max": float(p.get("rsi_long_max", 60.0)),
            "rsi_short_min": float(p.get("rsi_short_min", 40.0)),
            "rsi_short_max": float(p.get("rsi_short_max", 58.0)),
            "vol_mult": float(p.get("vol_mult", 1.0)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.8)),
            "rt_cost": float(p.get("rt_cost", 0.00138)),
            "use_4h_trend": bool(int(p.get("use_4h_trend", 1))) if isinstance(p.get("use_4h_trend"), int) else bool(p.get("use_4h_trend", True)),
        }
    if rule_type == "bb_rsi_snapback":
        return {
            "bb_period": max(5, int(p.get("bb_period", 20))),
            "bb_std": max(0.5, float(p.get("bb_std", 2.0))),
            "rsi_period": max(2, int(p.get("rsi_period", 14))),
            "rsi_os": float(p.get("rsi_os", 34.0)),
            "rsi_ob": float(p.get("rsi_ob", 66.0)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.8)),
            "rt_cost": float(p.get("rt_cost", 0.00138)),
            "use_4h_trend": bool(int(p.get("use_4h_trend", 0))) if isinstance(p.get("use_4h_trend"), int) else bool(p.get("use_4h_trend", False)),
        }
    if rule_type == "vwap_st_burst":
        return {
            "atr_period": max(2, int(p.get("atr_period", 10))),
            "atr_mult": max(0.5, float(p.get("atr_mult", 2.5))),
            "ema_period": max(5, int(p.get("ema_period", 20))),
            "vol_mult": max(0.1, float(p.get("vol_mult", 1.25))),
            "adx_min": float(p.get("adx_min", 18.0)),
            "body_ratio": float(p.get("body_ratio", 0.35)),
            "cost_gate_mult": float(p.get("cost_gate_mult", 1.8)),
            "rt_cost": float(p.get("rt_cost", 0.00138)),
            "use_4h_trend": bool(int(p.get("use_4h_trend", 1))) if isinstance(p.get("use_4h_trend"), int) else bool(p.get("use_4h_trend", True)),
        }
    raise KeyError(rule_type)


def run_eval(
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

    # Direct Python raw condition extraction (for rules whose inline gates can all be disabled)
    raw_cond_long: list[bool] | None = None
    raw_cond_short: list[bool] | None = None
    if rule_id == "supertrend_ema_pullback":
        # allow_long_100/allow_short_100 (custom ema_4h) cannot be toggled off in Python
        raw_verification = "PARTIAL_MANDATORY_CUSTOM_4H_GATE"
    else:
        raw_params = dict(params)
        raw_params["cost_gate_mult"] = 0.0
        if rule_id != "ema_swing_4h":
            raw_params["use_4h_trend"] = 0
        raw_out = strategies_mod.evaluate_custom_strategy(rule_id, raw_params, df, bars_4h=df4)
        raw_cond_long = [bool(x) for x in raw_out["cond_long"].tolist()]
        raw_cond_short = [bool(x) for x in raw_out["cond_short"].tolist()]
        raw_verification = "DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED"

    # Also verify exact `bb_squeeze_quick_tp` === `bb_squeeze_adx` branch identity in Python
    if rule_id == "bb_squeeze_quick_tp":
        peer = strategies_mod.evaluate_custom_strategy("bb_squeeze_adx", params, df, bars_4h=df4)
        if (
            [bool(x) for x in peer["cond_long"].tolist()] != cond_long
            or [bool(x) for x in peer["cond_short"].tolist()] != cond_short
            or [int(x) for x in peer["signal"].tolist()] != signal
        ):
            raise RuntimeError(f"Python bb_squeeze_quick_tp diverged from bb_squeeze_adx in {name}")

    ext_block: dict[str, Any] | None = None
    if external_filters is not None:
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
        ext_block = {
            "masks": mask_payload,
            "countMask": count_mask.tolist(),
            "signal": [int(x) for x in ext_sig.tolist()],
            "stats": stats,
        }

    ind_cols: dict[str, list[float | None]] = {}
    if include_indicators:
        for col in out.columns:
            if col in ("cond_long", "cond_short", "signal"):
                continue
            ind_cols[col] = clean_num_series(out[col])

    payload: dict[str, Any] = {
        "name": name,
        "catalogId": rule_id,
        "sourceRuleType": rule_id,
        "timeframeMinutes": tf_min,
        "originalParams": params,
        "effectiveNormalizedParams": effective_params(rule_id, params),
        "rawConditionVerification": raw_verification,
        "candles": candles,
        "bars4h": bars_4h,
        "indicators": ind_cols,
        "rawCondLong": raw_cond_long,
        "rawCondShort": raw_cond_short,
        "condLong": cond_long,
        "condShort": cond_short,
        "signal": signal,
        "signalTimestamps": signal_timestamps,
        "longCount": sum(1 for s in signal if s == 1),
        "shortCount": sum(1 for s in signal if s == -1),
        "inputHash": sha256_json({"candles": candles, "params": params, "tf": tf_min, "bars4h": bars_4h}),
        "outputHash": sha256_json({"condLong": cond_long, "condShort": cond_short, "signal": signal}),
    }
    if ext_block is not None:
        payload["externalFilterResult"] = ext_block
    return payload


def build_rule_scenarios(mod: Any) -> dict[str, tuple[str, str, list[dict[str, Any]]]]:
    specs: dict[str, tuple[str, str, list[dict[str, Any]]]] = {}

    def with_4h(bars: list[dict[str, Any]], base_px: float = 100.0, mode: str = "bull") -> list[dict[str, Any]]:
        return make_4h_for_tf(bars, mode=mode, base_px=base_px)

    # 1. bb_squeeze_quick_tp
    b_sq_15 = make_squeeze_breakout_series(15)
    b_sq_5 = make_squeeze_breakout_series(5, base_px=0.006)
    b_sq_30 = make_squeeze_breakout_series(30, base_px=92000.0, zero_range_indices=(40, 41))
    b_sq_45 = make_squeeze_breakout_series(45)
    b_sq_60 = make_squeeze_breakout_series(60)
    b_sq_1 = make_squeeze_breakout_series(1)
    b_sq_3 = make_squeeze_breakout_series(3)
    b_sq_120 = make_squeeze_breakout_series(120)
    b_sq_240 = make_squeeze_breakout_series(240, n=300)
    sc_qtp = [
        run_eval(mod, "bb_squeeze_quick_tp", "default_python_15m_bull_4h", b_sq_15, {}, 15, bars_4h=with_4h(b_sq_15, mode="bull")),
        run_eval(mod, "bb_squeeze_quick_tp", "ui_preset_adx18_vol125_body040_bear_4h_15m", b_sq_15, {"adx_min": 18, "vol_mult": 1.25, "body_ratio": 0.40}, 15, bars_4h=with_4h(b_sq_15, mode="bear")),
        run_eval(mod, "bb_squeeze_quick_tp", "nondefault_1h_tight_squeeze", b_sq_60, {"bb_period": 14, "bb_std": 1.6, "adx_min": 12, "vol_mult": 1.15, "ema_filter": 30}, 60, bars_4h=with_4h(b_sq_60, mode="flip")),
        run_eval(mod, "bb_squeeze_quick_tp", "low_scale_5m_squeeze_off_body_zero", b_sq_5, {"squeeze_q": 1.1, "body_ratio": 0.0, "adx_min": 10}, 5, bars_4h=with_4h(b_sq_5, 0.006, mode="bull")),
        run_eval(mod, "bb_squeeze_quick_tp", "high_scale_30m_ema_disabled_and_use4h_false", b_sq_30, {"ema_filter": 0, "adx_rising": False, "bbw_expanding": False, "use_4h_trend": False, "adx_min": 10}, 30),
        run_eval(mod, "bb_squeeze_quick_tp", "tf45m_external_filters", b_sq_45, {"adx_min": 14, "vol_mult": 1.2}, 45, bars_4h=with_4h(b_sq_45, mode="bull"), external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 60}),
        run_eval(mod, "bb_squeeze_quick_tp", "tf1m_replay", b_sq_1, {"adx_min": 14}, 1, bars_4h=with_4h(b_sq_1, mode="bull"), include_indicators=False),
        run_eval(mod, "bb_squeeze_quick_tp", "tf3m_replay", b_sq_3, {"adx_min": 14}, 3, bars_4h=with_4h(b_sq_3, mode="bear"), include_indicators=False),
        run_eval(mod, "bb_squeeze_quick_tp", "tf2h_replay", b_sq_120, {"adx_min": 14}, 120, bars_4h=with_4h(b_sq_120, mode="bear"), include_indicators=False),
        run_eval(mod, "bb_squeeze_quick_tp", "tf4h_continuous_replay", b_sq_240, {"adx_min": 12, "use_4h_trend": False}, 240, include_indicators=False),
    ]
    specs["bb-squeeze-quick-tp-parity.json"] = ("bb_squeeze_quick_tp", "bb_squeeze_quick_tp", sc_qtp)

    # 2. supertrend_ema_pullback
    b_st_15 = make_pullback_series(15, n=360)
    b_st_60 = make_pullback_series(60, n=360)
    b_st_5 = make_pullback_series(5, n=340, base_px=0.008)
    b_st_30 = make_pullback_series(30, n=340, base_px=91000.0, exact_touch=True)
    b_st_45 = make_pullback_series(45, n=340)
    b_st_1 = make_pullback_series(1, n=320)
    b_st_3 = make_pullback_series(3, n=320)
    b_st_120 = make_pullback_series(120, n=320)
    b_st_240 = make_pullback_series(240, n=420)
    sc_step = [
        run_eval(mod, "supertrend_ema_pullback", "default_15m_bull_4h", b_st_15, {"rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65, "adx_min": 10}, 15, bars_4h=with_4h(b_st_15, mode="bull")),
        run_eval(mod, "supertrend_ema_pullback", "ema4h_20_use4h200_false_bear_4h_1h", b_st_60, {"ema_4h": 20, "use_4h_200": False, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65, "adx_min": 10}, 60, bars_4h=with_4h(b_st_60, mode="bear")),
        run_eval(mod, "supertrend_ema_pullback", "ema4h_250_adx_zero_vol_zero_5m", b_st_5, {"ema_4h": 250, "adx_min": 0, "vol_mult": 0, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 5, bars_4h=make_4h_for_tf(b_st_5, mode="bear", base_px=0.008, total_4h=320)),
        run_eval(mod, "supertrend_ema_pullback", "cost_gate_zero_pullback_tol_zero_30m", b_st_30, {"ema_4h": 50, "pullback_tol": 0.0, "cost_gate_mult": 0, "adx_min": 8, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 30, bars_4h=with_4h(b_st_30, 91000.0, mode="bear")),
        run_eval(mod, "supertrend_ema_pullback", "tf45m_external_filters_and_ema4h_200", b_st_45, {"ema_4h": 200, "adx_min": 10, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 45, bars_4h=with_4h(b_st_45, mode="bull"), external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 60}),
        run_eval(mod, "supertrend_ema_pullback", "tf1m_replay", b_st_1, {"adx_min": 10, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 1, bars_4h=with_4h(b_st_1, mode="bull"), include_indicators=False),
        run_eval(mod, "supertrend_ema_pullback", "tf3m_replay", b_st_3, {"adx_min": 10, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 3, bars_4h=with_4h(b_st_3, mode="bear"), include_indicators=False),
        run_eval(mod, "supertrend_ema_pullback", "tf2h_replay", b_st_120, {"adx_min": 10, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 120, bars_4h=with_4h(b_st_120, mode="bear"), include_indicators=False),
        run_eval(mod, "supertrend_ema_pullback", "tf4h_self_aggregated_replay", b_st_240, {"ema_4h": 50, "use_4h_200": True, "adx_min": 10, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 240, include_indicators=False),
    ]
    specs["supertrend-ema-pullback-parity.json"] = ("supertrend_ema_pullback", "supertrend_ema_pullback", sc_step)

    # 3. donchian_adx_breakout
    b_dc_15 = make_squeeze_breakout_series(15)
    b_dc_strict = make_strict_vol_boundary_series(60)
    b_dc_5 = make_squeeze_breakout_series(5, base_px=0.007)
    b_dc_30 = make_squeeze_breakout_series(30, base_px=93000.0, zero_range_indices=(40, 41))
    b_dc_45 = make_squeeze_breakout_series(45)
    b_dc_1 = make_squeeze_breakout_series(1)
    b_dc_3 = make_squeeze_breakout_series(3)
    b_dc_120 = make_squeeze_breakout_series(120)
    b_dc_240 = make_squeeze_breakout_series(240, n=300)
    sc_dc = [
        run_eval(mod, "donchian_adx_breakout", "default_15m_bidir_breakout", b_dc_15, {"adx_min": 12}, 15, bars_4h=with_4h(b_dc_15)),
        run_eval(mod, "donchian_adx_breakout", "strict_vol_gt_boundary_1h", b_dc_strict, {"vol_mult": 1.2, "adx_min": 12, "ema_filter": 25}, 60, bars_4h=with_4h(b_dc_strict)),
        run_eval(mod, "donchian_adx_breakout", "ema_filter_off_squeeze_off_body_zero_5m", b_dc_5, {"ema_filter": 0, "squeeze_q": 1.1, "body_ratio": 0.0, "adx_min": 10, "use_4h_trend": False}, 5),
        run_eval(mod, "donchian_adx_breakout", "adx_zero_cost_zero_high_scale_30m", b_dc_30, {"adx_min": 0, "cost_gate_mult": 0, "use_4h_trend": False}, 30),
        run_eval(mod, "donchian_adx_breakout", "ui_preset_ema200_45m_ext_filters", b_dc_45, {"ema_filter": 200, "adx_min": 12}, 45, bars_4h=with_4h(b_dc_45), external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 60}),
        run_eval(mod, "donchian_adx_breakout", "tf1m_replay", b_dc_1, {"adx_min": 12}, 1, bars_4h=with_4h(b_dc_1), include_indicators=False),
        run_eval(mod, "donchian_adx_breakout", "tf3m_replay", b_dc_3, {"adx_min": 12}, 3, bars_4h=with_4h(b_dc_3), include_indicators=False),
        run_eval(mod, "donchian_adx_breakout", "tf2h_replay", b_dc_120, {"adx_min": 12}, 120, bars_4h=with_4h(b_dc_120), include_indicators=False),
        run_eval(mod, "donchian_adx_breakout", "tf4h_replay", b_dc_240, {"adx_min": 12, "use_4h_trend": False}, 240, include_indicators=False),
    ]
    specs["donchian-adx-breakout-parity.json"] = ("donchian_adx_breakout", "donchian_adx_breakout", sc_dc)

    # 4. ema_swing_4h (NO _closed_4h_regime call!)
    b_sw_240 = make_pullback_series(240, n=360)
    b_sw_60 = make_pullback_series(60, n=360)
    b_sw_15 = make_pullback_series(15, n=340)
    b_sw_5 = make_pullback_series(5, n=340, base_px=0.009)
    b_sw_45 = make_pullback_series(45, n=320)
    sc_sw = [
        run_eval(mod, "ema_swing_4h", "default_4h_donchian_mode", b_sw_240, {"adx_min": 8, "rsi_long": 46, "rsi_short": 54, "trend_ema": 40, "breakout_bars": 5}, 240),
        run_eval(mod, "ema_swing_4h", "ema_crossover_mode_breakout_zero_1h", b_sw_60, {"breakout_bars": 0, "fast_ema": 10, "slow_ema": 25, "trend_ema": 40, "adx_min": 10, "rsi_long": 45, "rsi_short": 55, "vol_mult": 0.5}, 60),
        run_eval(mod, "ema_swing_4h", "trend_zero_vol_zero_adx_zero_15m", b_sw_15, {"trend_ema": 0, "vol_mult": 0, "adx_min": 0, "cost_gate_mult": 0, "rsi_long": 48, "rsi_short": 52}, 15),
        run_eval(mod, "ema_swing_4h", "slow_clamped_above_fast_low_scale_5m", b_sw_5, {"fast_ema": 18, "slow_ema": 10, "adx_min": 8, "rsi_long": 46, "rsi_short": 54, "breakout_bars": 5}, 5),
        run_eval(mod, "ema_swing_4h", "tf45m_external_filters", b_sw_45, {"adx_min": 8, "rsi_long": 46, "rsi_short": 54, "breakout_bars": 5}, 45, bars_4h=with_4h(b_sw_45), external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 60}),
        run_eval(mod, "ema_swing_4h", "tf1m_replay", make_pullback_series(1, n=320), {"adx_min": 8, "rsi_long": 46, "rsi_short": 54, "breakout_bars": 5}, 1, include_indicators=False),
        run_eval(mod, "ema_swing_4h", "tf3m_replay", make_pullback_series(3, n=320), {"adx_min": 8, "rsi_long": 46, "rsi_short": 54, "breakout_bars": 5}, 3, include_indicators=False),
        run_eval(mod, "ema_swing_4h", "tf30m_high_scale_replay", make_pullback_series(30, n=320, base_px=95000.0), {"adx_min": 8, "rsi_long": 46, "rsi_short": 54, "breakout_bars": 5}, 30, include_indicators=False),
        run_eval(mod, "ema_swing_4h", "tf2h_replay", make_pullback_series(120, n=320), {"adx_min": 8, "rsi_long": 46, "rsi_short": 54, "breakout_bars": 5}, 120, include_indicators=False),
    ]
    specs["ema-swing-4h-parity.json"] = ("ema_swing_4h", "ema_swing_4h", sc_sw)

    # 5. keltner_momentum
    b_kc_15 = make_squeeze_breakout_series(15)
    b_kc_60 = make_squeeze_breakout_series(60)
    b_kc_5 = make_squeeze_breakout_series(5, base_px=0.008)
    b_kc_30 = make_squeeze_breakout_series(30, base_px=91000.0, zero_range_indices=(40, 41))
    b_kc_45 = make_squeeze_breakout_series(45)
    b_kc_240 = make_squeeze_breakout_series(240, n=300)
    sc_kc = [
        run_eval(mod, "keltner_momentum", "default_15m_kc_squeeze_macd_hist", b_kc_15, {"adx_min": 12}, 15, bars_4h=with_4h(b_kc_15)),
        run_eval(mod, "keltner_momentum", "ui_preset_ema100_1h", b_kc_60, {"ema_filter": 100, "adx_min": 12, "kc_mult": 1.2}, 60, bars_4h=with_4h(b_kc_60)),
        run_eval(mod, "keltner_momentum", "squeeze_off_ema_off_vol_off_body_zero_5m", b_kc_5, {"squeeze_q": 1.2, "ema_filter": 0, "vol_mult": 0, "body_ratio": 0, "adx_min": 10, "use_4h_trend": False}, 5),
        run_eval(mod, "keltner_momentum", "adx_zero_cost_zero_high_scale_30m", b_kc_30, {"adx_min": 0, "cost_gate_mult": 0, "use_4h_trend": False, "kc_mult": 1.2}, 30),
        run_eval(mod, "keltner_momentum", "tf45m_external_filters", b_kc_45, {"adx_min": 12, "kc_mult": 1.2}, 45, bars_4h=with_4h(b_kc_45), external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 60}),
        run_eval(mod, "keltner_momentum", "tf1m_replay", make_squeeze_breakout_series(1), {"adx_min": 12, "kc_mult": 1.2}, 1, bars_4h=with_4h(b_kc_15), include_indicators=False),
        run_eval(mod, "keltner_momentum", "tf3m_replay", make_squeeze_breakout_series(3), {"adx_min": 12, "kc_mult": 1.2}, 3, bars_4h=with_4h(make_squeeze_breakout_series(3)), include_indicators=False),
        run_eval(mod, "keltner_momentum", "tf2h_replay", make_squeeze_breakout_series(120), {"adx_min": 12, "kc_mult": 1.2}, 120, bars_4h=with_4h(make_squeeze_breakout_series(120)), include_indicators=False),
        run_eval(mod, "keltner_momentum", "tf4h_replay", b_kc_240, {"adx_min": 12, "kc_mult": 1.2, "use_4h_trend": False}, 240, include_indicators=False),
    ]
    # Note fix tf1m_replay bars_4h alignment for kc:
    sc_kc[5] = run_eval(mod, "keltner_momentum", "tf1m_replay", b_sq_1, {"adx_min": 12, "kc_mult": 1.2}, 1, bars_4h=with_4h(b_sq_1), include_indicators=False)
    specs["keltner-momentum-parity.json"] = ("keltner_momentum", "keltner_momentum", sc_kc)

    # 6. ema_pullback_scalp
    b_ep_5 = make_pullback_series(5, n=340)
    b_ep_15 = make_pullback_series(15, n=340, exact_touch=True)
    b_ep_30 = make_pullback_series(30, n=340, base_px=0.008)
    b_ep_60 = make_pullback_series(60, n=340, base_px=91000.0)
    b_ep_45 = make_pullback_series(45, n=340)
    b_ep_240 = make_pullback_series(240, n=340)
    sc_ep = [
        run_eval(mod, "ema_pullback_scalp", "default_5m_bull_4h", b_ep_5, {"adx_min": 10, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65, "pullback_tol": 0.005}, 5, bars_4h=with_4h(b_ep_5, mode="bull")),
        run_eval(mod, "ema_pullback_scalp", "pullback_tol_zero_vol_zero_bear_4h_15m", b_ep_15, {"pullback_tol": 0.0, "vol_mult": 0.0, "adx_min": 10, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 15, bars_4h=with_4h(b_ep_15, mode="bear")),
        run_eval(mod, "ema_pullback_scalp", "cost_zero_adx_zero_use4h_false_low_scale_30m", b_ep_30, {"cost_gate_mult": 0, "adx_min": 0, "use_4h_trend": False, "pullback_tol": 0.006, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 30),
        run_eval(mod, "ema_pullback_scalp", "slow_clamped_high_scale_1h", b_ep_60, {"fast_ema": 18, "slow_ema": 12, "adx_min": 10, "pullback_tol": 0.006, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 60, bars_4h=with_4h(b_ep_60, 91000.0, mode="bear")),
        run_eval(mod, "ema_pullback_scalp", "tf45m_external_filters", b_ep_45, {"adx_min": 10, "pullback_tol": 0.005, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 45, bars_4h=with_4h(b_ep_45, mode="bull"), external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 60}),
        run_eval(mod, "ema_pullback_scalp", "tf1m_replay", b_st_1, {"adx_min": 10, "pullback_tol": 0.005, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 1, bars_4h=with_4h(b_st_1, mode="bull"), include_indicators=False),
        run_eval(mod, "ema_pullback_scalp", "tf3m_replay", b_st_3, {"adx_min": 10, "pullback_tol": 0.005, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 3, bars_4h=with_4h(b_st_3, mode="bear"), include_indicators=False),
        run_eval(mod, "ema_pullback_scalp", "tf2h_replay", b_st_120, {"adx_min": 10, "pullback_tol": 0.005, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65}, 120, bars_4h=with_4h(b_st_120, mode="bear"), include_indicators=False),
        run_eval(mod, "ema_pullback_scalp", "tf4h_replay", b_ep_240, {"adx_min": 10, "pullback_tol": 0.006, "rsi_long_min": 35, "rsi_long_max": 75, "rsi_short_min": 25, "rsi_short_max": 65, "use_4h_trend": False}, 240, include_indicators=False),
    ]
    specs["ema-pullback-scalp-parity.json"] = ("ema_pullback_scalp", "ema_pullback_scalp", sc_ep)

    # 7. bb_rsi_snapback
    b_sn_5 = make_snapback_series(5, n=260)
    b_sn_15 = make_snapback_series(15, n=260)
    b_sn_30 = make_snapback_series(30, n=260, base_px=0.007)
    b_sn_60 = make_snapback_series(60, n=260, base_px=93000.0)
    b_sn_45 = make_snapback_series(45, n=260)
    b_sn_1 = make_snapback_series(1, n=240)
    b_sn_3 = make_snapback_series(3, n=240)
    b_sn_120 = make_snapback_series(120, n=240)
    b_sn_240 = make_snapback_series(240, n=260)
    sc_sn = [
        run_eval(mod, "bb_rsi_snapback", "default_5m_cross_candle_stretch", b_sn_5, {}, 5),
        run_eval(mod, "bb_rsi_snapback", "use4h_trend_true_15m", b_sn_15, {"use_4h_trend": True, "rsi_os": 38, "rsi_ob": 62}, 15, bars_4h=with_4h(b_sn_15)),
        run_eval(mod, "bb_rsi_snapback", "cost_gate_disabled_low_scale_30m", b_sn_30, {"cost_gate_mult": 0}, 30),
        run_eval(mod, "bb_rsi_snapback", "tight_bb_std_high_scale_1h", b_sn_60, {"bb_period": 12, "bb_std": 1.6, "rsi_os": 40, "rsi_ob": 60}, 60),
        run_eval(mod, "bb_rsi_snapback", "tf45m_external_filters", b_sn_45, {"use_4h_trend": True, "rsi_os": 38, "rsi_ob": 62}, 45, bars_4h=with_4h(b_sn_45), external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 40}),
        run_eval(mod, "bb_rsi_snapback", "tf1m_replay", b_sn_1, {}, 1, include_indicators=False),
        run_eval(mod, "bb_rsi_snapback", "tf3m_replay", b_sn_3, {}, 3, include_indicators=False),
        run_eval(mod, "bb_rsi_snapback", "tf2h_replay", b_sn_120, {}, 120, include_indicators=False),
        run_eval(mod, "bb_rsi_snapback", "tf4h_replay", b_sn_240, {}, 240, include_indicators=False),
    ]
    specs["bb-rsi-snapback-parity.json"] = ("bb_rsi_snapback", "bb_rsi_snapback", sc_sn)

    # 8. vwap_st_burst
    b_vw_15 = make_vwap_burst_series(15, n=320)
    b_vw_5 = make_vwap_burst_series(5, n=320, base_px=0.008, gap_after_idx=80, zero_vol_range=(45, 55))
    b_vw_30 = make_vwap_burst_series(30, n=300)
    b_vw_60 = make_vwap_burst_series(60, n=300, base_px=94000.0)
    b_vw_45 = make_vwap_burst_series(45, n=300)
    b_vw_1 = make_vwap_burst_series(1, n=300)
    b_vw_3 = make_vwap_burst_series(3, n=300)
    b_vw_120 = make_vwap_burst_series(120, n=300)
    b_vw_240 = make_vwap_burst_series(240, n=320)
    sc_vw = [
        run_eval(mod, "vwap_st_burst", "default_15m_vwap_st_cross", b_vw_15, {"adx_min": 10}, 15, bars_4h=with_4h(b_vw_15, mode="bull")),
        run_eval(mod, "vwap_st_burst", "later_gap_after_bar2_zero_vol_body_zero_5m", b_vw_5, {"adx_min": 10, "body_ratio": 0.0, "use_4h_trend": False}, 5),
        run_eval(mod, "vwap_st_burst", "cost_gate_off_use4h_false_30m", b_vw_30, {"cost_gate_mult": 0, "use_4h_trend": False, "adx_min": 10}, 30),
        run_eval(mod, "vwap_st_burst", "nondefault_1h_high_scale", b_vw_60, {"atr_period": 6, "atr_mult": 1.8, "ema_period": 12, "adx_min": 10}, 60, bars_4h=with_4h(b_vw_60, 94000.0, mode="bear")),
        run_eval(mod, "vwap_st_burst", "tf45m_external_filters", b_vw_45, {"adx_min": 10}, 45, bars_4h=with_4h(b_vw_45, mode="bull"), external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 50}),
        run_eval(mod, "vwap_st_burst", "tf1m_replay", b_vw_1, {"adx_min": 10}, 1, bars_4h=with_4h(b_vw_1, mode="bull"), include_indicators=False),
        run_eval(mod, "vwap_st_burst", "tf3m_replay", b_vw_3, {"adx_min": 10}, 3, bars_4h=with_4h(b_vw_3, mode="bear"), include_indicators=False),
        run_eval(mod, "vwap_st_burst", "tf2h_replay", b_vw_120, {"adx_min": 10}, 120, bars_4h=with_4h(b_vw_120, mode="bear"), include_indicators=False),
        run_eval(mod, "vwap_st_burst", "tf4h_replay", b_vw_240, {"adx_min": 10, "use_4h_trend": False}, 240, include_indicators=False),
    ]
    specs["vwap-st-burst-parity.json"] = ("vwap_st_burst", "vwap_st_burst", sc_vw)

    return specs


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    mod, delta_commit, strategies_sha = load_pinned_strategies()
    generator_sha = sha256_file(Path(__file__))
    all_specs = build_rule_scenarios(mod)

    for filename, (catalog_id, python_rule_type, scenarios) in all_specs.items():
        covered_tfs = sorted({s["timeframeMinutes"] for s in scenarios})
        total_bars = sum(len(s["candles"]) for s in scenarios)
        total_long = sum(s["longCount"] for s in scenarios)
        total_short = sum(s["shortCount"] for s in scenarios)
        if covered_tfs != ALL_TFS:
            raise RuntimeError(f"{filename}: missing TFs: got {covered_tfs}, expected {ALL_TFS}")
        if total_long <= 0 or total_short <= 0:
            raise RuntimeError(f"{filename}: insufficient bidirectional signals: long={total_long} short={total_short}")

        doc = {
            "provenance": {
                "fixtureSchemaVersion": FIXTURE_SCHEMA_VERSION,
                "generatorVersion": GENERATOR_VERSION,
                "generatorScript": "scripts/research/generate-delta-phase4b-fixtures.py",
                "generatorSha256": generator_sha,
                "deltaCommit": delta_commit,
                "strategiesPySha256": strategies_sha,
                "pythonVersion": sys.version.split()[0],
                "pandasVersion": pd.__version__,
                "numpyVersion": np.__version__,
                "catalogId": catalog_id,
                "sourceRuleType": python_rule_type,
                "rawConditionVerification": (
                    "PARTIAL_MANDATORY_CUSTOM_4H_GATE"
                    if catalog_id == "supertrend_ema_pullback"
                    else "DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED"
                ),
            },
            "summary": {
                "scenarioCount": len(scenarios),
                "coveredTimeframes": covered_tfs,
                "totalBars": total_bars,
                "totalLongSignals": total_long,
                "totalShortSignals": total_short,
            },
            "scenarios": scenarios,
        }
        out_path = OUT_DIR / filename
        out_path.write_text(json.dumps(doc, indent=2), encoding="utf-8")
        print(
            f"{filename}: scenarios={len(scenarios)} bars={total_bars} long={total_long} short={total_short} tfs={len(covered_tfs)}"
        )


if __name__ == "__main__":
    main()

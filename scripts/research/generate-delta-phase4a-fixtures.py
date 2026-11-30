"""Offline deterministic Phase 4A strategy parity fixture generator.

Dynamically loads pinned `C:\\TSA\\delta-futures-bot\\strategies.py` (commit
`956adbc6c7e6ca313d00678e89bf6436312e6d65`, SHA-256
`98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775`), calls
`strategies.evaluate_custom_strategy(...)` and `strategies.apply_entry_filters(...)`
directly, and writes 7 new JSON fixtures under `tests/fixtures/delta-strategies/`
without modifying any of the 4 retained Phase 3 fixture files.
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
FIXTURE_SCHEMA_VERSION = "DELTA_PHASE4A_STRATEGY_PARITY_V1"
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
    head = subprocess.check_output(
        ["git", "-C", str(DELTA_REPO), "rev-parse", "HEAD"], text=True
    ).strip()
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


def make_4h_trend_series(count: int, start_ms: int, flip_bear_at: int = 216, base_px: float = 100.0) -> list[dict[str, Any]]:
    step = 240 * 60_000
    scale = base_px / 100.0
    bars = []
    px = base_px
    for i in range(count):
        delta = (0.6 if i < flip_bear_at else -4.5) * scale
        o = px
        c = max(base_px * 0.1, px + delta)
        h = max(o, c) + 1.0 * scale
        l = min(o, c) - 1.0 * scale
        bars.append(candle(start_ms + i * step, 240, o, h, l, c, 1000.0 + (i % 7) * 50.0))
        px = c
    return bars


def make_trend_cycle_series(
    n: int,
    tf_min: int,
    start_ms: int = T0_UTC,
    base_px: float = 100.0,
    seed: int = 101,
    zero_range_indices: tuple[int, ...] = (),
    zero_vol_indices: tuple[int, ...] = (),
    orb_friendly: bool = False,
) -> list[dict[str, Any]]:
    """Deterministic multi-regime series (sideways -> uptrend -> pullback -> downtrend -> bounce)."""
    step = tf_min * 60_000
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    rng_state = seed

    for i in range(n):
        rng_state = (rng_state * 1_664_525 + 1_013_904_223) & 0xFFFF_FFFF
        noise = ((rng_state % 201) - 100) / 100.0
        phase = (i % 240)
        if orb_friendly:
            hour = ((start_ms + i * step) // 3_600_000) % 24
            if i < 65:
                drift = 0.02 * math.sin(i * 0.4)
            elif phase < 120:
                drift = (0.95 if 7 <= hour < 19 else 0.05) + 0.12 * noise
            elif phase < 150:
                drift = -0.35 + 0.15 * math.sin(i * 0.8)
            else:
                drift = (-0.95 if 7 <= hour < 19 else -0.05) + 0.12 * noise
            vol = 300.0 if (phase >= 65 and 7 <= hour < 19 and i % 3 == 0) else 100.0 + (i % 5) * 8.0
        else:
            if i < 55:
                drift = 0.25 * math.sin(i * 0.35) + 0.08 * noise
            elif phase < 115:
                # Uptrend with periodic 2-bar pullbacks for pullback / crossback strategies
                drift = -0.75 if (i % 13 in (5, 6)) else 0.85 + 0.18 * noise
            elif phase < 145:
                drift = 0.55 * math.sin(i * 0.6) + 0.15 * noise
            elif phase < 210:
                drift = 0.75 if (i % 13 in (5, 6)) else -0.85 + 0.18 * noise
            else:
                drift = 0.30 * math.sin(i * 0.5) + 0.12 * noise
            vol = 120.0 + (i % 9) * 18.0 + (220.0 if i % 11 == 0 else 0.0)

        o = px
        c = max(base_px * 0.15, o + drift * scale)
        wick = (0.35 + 0.25 * abs(noise)) * scale
        h = max(o, c) + wick
        l = max(base_px * 0.05, min(o, c) - wick)

        if i in zero_range_indices:
            h = c
            l = c
            o = c
        if i in zero_vol_indices:
            vol = 0.0

        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = c
    return bars


def make_bb_squeeze_breakout_series(tf_min: int, base_px: float = 100.0, start_ms: int = T0_UTC) -> list[dict[str, Any]]:
    step = tf_min * 60_000
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    for i in range(260):
        if i < 60:
            # High volatility phase to set p60 bandwidth high
            delta = (2.8 if i % 2 == 0 else -2.7) * scale
            wick = 1.6 * scale
            vol = 100.0
        elif i < 95:
            # Tight squeeze compression phase
            delta = (0.04 if i % 2 == 0 else -0.04) * scale
            wick = 0.08 * scale
            vol = 90.0
        elif i == 95:
            # Bullish breakout above upper BB & EMA50 with 2.2x vol
            delta = 4.5 * scale
            wick = 0.3 * scale
            vol = 260.0
        elif i < 125:
            delta = 0.4 * scale
            wick = 0.3 * scale
            vol = 100.0
        elif i < 170:
            # Second wide volatility phase to elevate 50-bar bw p60
            delta = (3.1 if i % 2 == 0 else -3.2) * scale
            wick = 1.8 * scale
            vol = 100.0
        elif i < 205:
            # Second tight squeeze + downward drift below ema50
            delta = (-0.06 if i % 2 == 0 else 0.02) * scale
            wick = 0.07 * scale
            vol = 85.0
        elif i == 205:
            # Bearish breakout below lower BB & EMA50 with 2.4x vol
            delta = -5.2 * scale
            wick = 0.3 * scale
            vol = 280.0
        else:
            delta = (0.15 if i % 2 == 0 else -0.15) * scale
            wick = 0.25 * scale
            vol = 100.0

        o = px
        c = max(base_px * 0.1, o + delta)
        h = max(o, c) + wick
        l = max(base_px * 0.05, min(o, c) - wick)
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol))
        px = c
    return bars


def make_supertrend_series(tf_min: int, base_px: float = 100.0, start_ms: int = T0_UTC) -> list[dict[str, Any]]:
    step = tf_min * 60_000
    scale = base_px / 100.0
    bars: list[dict[str, Any]] = []
    px = base_px
    for i in range(360):
        if i < 210:
            # Gentle oscillating rise so EMA200 settles around ~115 while price fluctuates
            delta = (0.35 + 0.9 * math.sin(i * 0.35)) * scale
        elif i < 245:
            # Sharp dip then sharp rally crossing above EMA21 and flipping Supertrend +1 above EMA200
            delta = (-1.6 if i < 225 else 2.2) * scale
        elif i < 285:
            # Extended chop then sustained selloff crossing below EMA200, EMA21, and Supertrend -1
            delta = -2.4 * scale
        elif i < 320:
            # Pullback then second bounce/breakdown
            delta = (0.6 if i % 3 == 0 else -0.8) * scale
        else:
            delta = (1.9 if i % 10 >= 4 else -1.5) * scale

        o = px
        c = max(base_px * 0.1, o + delta)
        wick = (0.45 + 0.2 * (i % 4)) * scale
        h = max(o, c) + wick
        l = max(base_px * 0.05, min(o, c) - wick)
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, 120.0 + (i % 7) * 20.0))
        px = c
    return bars


def make_orb_boundary_series(tf_min: int = 15, base_px: float = 100.0) -> list[dict[str, Any]]:
    """Specifically exercises UTC midnight, open-hour boundary [7, 19), and LONG/SHORT ORB breakouts."""
    # Start at 2024-01-01T00:00:00Z with 3 days of bars
    step = tf_min * 60_000
    n = max(160, (24 * 60 // tf_min) * 3)
    bars: list[dict[str, Any]] = []
    px = base_px
    for i in range(n):
        open_ms = T0_UTC + i * step
        hour = (open_ms // 3_600_000) % 24
        # Gentle drift up on day 1-2 session hours, sharp breakout inside [7, 19), then rollover down on day 2-3
        if i < 65:
            delta = 0.08 * math.sin(i * 0.5)
            vol = 100.0
        elif i < 130:
            # Inside session: green breakout candles, outside session (hour 6 or hour 19): spike outside window should NOT fire!
            if hour == 6 or hour == 19:
                delta = 2.8  # outside [7, 19) even though open+close breakout!
                vol = 350.0
            elif 7 <= hour < 19:
                delta = 0.65 if i % 4 == 0 else 0.12
                vol = 280.0 if i % 4 == 0 else 100.0
            else:
                delta = 0.05
                vol = 95.0
        else:
            if hour == 6 or hour == 19:
                delta = -2.8
                vol = 350.0
            elif 7 <= hour < 19:
                delta = -0.85 if i % 4 == 0 else -0.18
                vol = 290.0 if i % 4 == 0 else 100.0
            else:
                delta = -0.05
                vol = 95.0

        o = px
        c = max(base_px * 0.2, o + delta)
        h = max(o, c) + 0.22
        l = max(base_px * 0.1, min(o, c) - 0.22)
        bars.append(candle(open_ms, tf_min, o, h, l, c, vol))
        px = c
    return bars


def effective_params(rule_type: str, params: dict[str, Any]) -> dict[str, Any]:
    p = params or {}
    if rule_type == "ema_cross":
        fast_n = max(2, int(p.get("fast_ema", 9)))
        slow_n = max(fast_n + 1, int(p.get("slow_ema", 21)))
        raw_trend = int(p.get("trend_ema", 50))
        return {
            "fast_ema": fast_n,
            "slow_ema": slow_n,
            "trend_ema": max(5, raw_trend) if raw_trend > 0 else 0,
            "rsi_period": max(2, int(p.get("rsi_period", 14))),
            "rsi_ob": float(p.get("rsi_ob", 75.0)),
            "rsi_os": float(p.get("rsi_os", 25.0)),
        }
    if rule_type == "supertrend":
        return {
            "atr_period": max(2, int(p.get("atr_period", 10))),
            "atr_mult": max(0.5, float(p.get("atr_mult", 3.0))),
            "ema_filter": max(5, int(p.get("ema_filter", 200))),
            "rsi_period": max(2, int(p.get("rsi_period", 14))),
            "adx_min": float(p.get("adx_min", 18.0)),
        }
    if rule_type == "rsi_reversal":
        return {
            "rsi_period": max(2, int(p.get("rsi_period", 14))),
            "rsi_os": float(p.get("rsi_os", 35.0)),
            "rsi_ob": float(p.get("rsi_ob", 65.0)),
            "ema_filter": max(5, int(p.get("ema_filter", 50))),
        }
    if rule_type == "bollinger_breakout":
        return {
            "bb_period": max(5, int(p.get("bb_period", 20))),
            "bb_std": max(0.5, float(p.get("bb_std", 2.0))),
            "vol_mult": max(0.1, float(p.get("vol_mult", 1.3))),
            "ema_filter": max(5, int(p.get("ema_filter", 50))),
        }
    if rule_type == "macd_cross":
        fast_n = max(2, int(p.get("fast_ema", 12)))
        slow_n = max(fast_n + 1, int(p.get("slow_ema", 26)))
        return {
            "fast_ema": fast_n,
            "slow_ema": slow_n,
            "signal_ema": max(2, int(p.get("signal_ema", 9))),
            "ema_filter": max(5, int(p.get("ema_filter", 200))),
        }
    if rule_type == "ema_macd_pullback":
        return {
            "fast_ema": max(2, int(p.get("fast_ema", 20))),
            "mid_ema": max(2, int(p.get("mid_ema", 50))),
            "slow_ema": max(2, int(p.get("slow_ema", 200))),
            "pullback_tol": float(p.get("pullback_tol", 0.003)),
            "rsi_period": max(2, int(p.get("rsi_period", 14))),
            "adx_min": float(p.get("adx_min", 18.0)),
        }
    if rule_type == "session_orb_breakout":
        return {
            "box_lookback": max(2, int(p.get("box_lookback", 16))),
            "session_start_utc": int(p.get("session_start_utc", 7)),
            "session_end_utc": int(p.get("session_end_utc", 19)),
            "ema_trend": max(2, int(p.get("ema_trend", 50))),
            "rvol_min": float(p.get("rvol_min", 1.15)),
            "rsi_period": max(2, int(p.get("rsi_period", 14))),
        }
    raise KeyError(rule_type)


def run_eval(
    strategies_mod: Any,
    catalog_id: str,
    python_rule_type: str,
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
    out = strategies_mod.evaluate_custom_strategy(python_rule_type, params, df, bars_4h=df4)

    cond_long = [bool(x) for x in out["cond_long"].tolist()]
    cond_short = [bool(x) for x in out["cond_short"].tolist()]
    signal = [int(x) for x in out["signal"].tolist()]
    signal_timestamps = [
        candles[i]["openTimeMs"] for i, sig in enumerate(signal) if sig != 0
    ]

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
        "catalogId": catalog_id,
        "sourceRuleType": python_rule_type,
        "timeframeMinutes": tf_min,
        "originalParams": params,
        "effectiveNormalizedParams": effective_params(python_rule_type, params),
        "candles": candles,
        "bars4h": bars_4h,
        "indicators": ind_cols,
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
    macro_4h = make_4h_trend_series(260, T0_UTC - 222 * 240 * 60_000, flip_bear_at=232, base_px=100.0)
    specs: dict[str, tuple[str, str, list[dict[str, Any]]]] = {}

    # 1. ema_cross
    sc_ema_cross = [
        run_eval(mod, "ema_cross", "ema_cross", "default_15m_bidir_cycles", make_trend_cycle_series(300, 15, seed=11), {}, 15),
        run_eval(mod, "ema_cross", "ema_cross", "ui_preset_rsi70_30_1h", make_trend_cycle_series(260, 60, seed=22), {"rsi_ob": 70, "rsi_os": 30}, 60),
        run_eval(mod, "ema_cross", "ema_cross", "trend_ema_disabled_and_alpha_half_30m", make_trend_cycle_series(200, 30, seed=33), {"fast_ema": 3, "slow_ema": 8, "trend_ema": 0, "rsi_period": 5}, 30),
        run_eval(mod, "ema_cross", "ema_cross", "slow_clamped_above_fast_and_scale_low_5m", make_trend_cycle_series(180, 5, base_px=0.005, seed=44), {"fast_ema": 9, "slow_ema": 5, "trend_ema": 2}, 5),
        run_eval(mod, "ema_cross", "ema_cross", "tf45m_with_external_filters", make_trend_cycle_series(240, 45, seed=55), {"fast_ema": 5, "slow_ema": 13, "trend_ema": 21}, 45, bars_4h=macro_4h, external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.2, "count_mask_start": 50}),
        run_eval(mod, "ema_cross", "ema_cross", "tf1m_zero_range_and_zero_vol_scale_high", make_trend_cycle_series(180, 1, base_px=95000.0, seed=66, zero_range_indices=(0, 1, 80, 81), zero_vol_indices=(10, 85)), {"trend_ema": 25}, 1),
        run_eval(mod, "ema_cross", "ema_cross", "tf3m_short_warmup", make_trend_cycle_series(160, 3, seed=77), {}, 3, include_indicators=False),
        run_eval(mod, "ema_cross", "ema_cross", "tf2h_extended", make_trend_cycle_series(220, 120, seed=88), {"fast_ema": 7, "slow_ema": 18, "trend_ema": 40}, 120, include_indicators=False),
        run_eval(mod, "ema_cross", "ema_cross", "tf4h_continuous_replay", make_trend_cycle_series(400, 240, seed=99), {"fast_ema": 9, "slow_ema": 21, "trend_ema": 50}, 240, include_indicators=False),
    ]
    specs["ema-cross-parity.json"] = ("ema_cross", "ema_cross", sc_ema_cross)

    # 2. delta_supertrend (source rule 'supertrend')
    sc_st = [
        run_eval(mod, "delta_supertrend", "supertrend", "default_15m_flip_and_ema21_cross", make_supertrend_series(15), {}, 15),
        run_eval(mod, "delta_supertrend", "supertrend", "nondefault_tight_atr_mult_1h", make_supertrend_series(60), {"atr_period": 7, "atr_mult": 1.8, "ema_filter": 80, "rsi_period": 10, "adx_min": 12}, 60),
        run_eval(mod, "delta_supertrend", "supertrend", "adx_min_zero_high_scale_5m", make_supertrend_series(5, base_px=92000.0), {"atr_period": 5, "atr_mult": 1.5, "ema_filter": 50, "adx_min": 0}, 5),
        run_eval(mod, "delta_supertrend", "supertrend", "low_scale_and_post_seed_zero_range_30m", make_trend_cycle_series(260, 30, base_px=0.008, seed=202, zero_range_indices=(40, 41)), {"atr_period": 5, "atr_mult": 1.6, "ema_filter": 30, "adx_min": 10}, 30),
        run_eval(mod, "delta_supertrend", "supertrend", "tf45m_with_external_filters", make_supertrend_series(45), {"atr_period": 8, "atr_mult": 2.0, "ema_filter": 60, "adx_min": 12}, 45, bars_4h=macro_4h, external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 100}),
        run_eval(mod, "delta_supertrend", "supertrend", "tf1m_warmup", make_supertrend_series(1), {"ema_filter": 50, "adx_min": 10}, 1, include_indicators=False),
        run_eval(mod, "delta_supertrend", "supertrend", "tf3m_replay", make_supertrend_series(3), {"ema_filter": 50, "adx_min": 10}, 3, include_indicators=False),
        run_eval(mod, "delta_supertrend", "supertrend", "tf2h_replay", make_supertrend_series(120), {"atr_period": 10, "atr_mult": 2.2, "ema_filter": 100, "adx_min": 14}, 120, include_indicators=False),
        run_eval(mod, "delta_supertrend", "supertrend", "tf4h_extended", make_trend_cycle_series(420, 240, seed=212), {"atr_period": 8, "atr_mult": 2.0, "ema_filter": 80, "adx_min": 12}, 240, include_indicators=False),
    ]
    specs["delta-supertrend-parity.json"] = ("delta_supertrend", "supertrend", sc_st)

    # 3. rsi_reversal
    sc_rsi = [
        run_eval(mod, "rsi_reversal", "rsi_reversal", "default_15m_bidir_crossback", make_trend_cycle_series(320, 15, seed=301), {"rsi_os": 45, "rsi_ob": 55}, 15),
        run_eval(mod, "rsi_reversal", "rsi_reversal", "default_params_wide_swings_1h", make_trend_cycle_series(360, 60, seed=302), {}, 60),
        run_eval(mod, "rsi_reversal", "rsi_reversal", "rsi_period2_alpha_half_30m", make_trend_cycle_series(220, 30, seed=303), {"rsi_period": 2, "rsi_os": 25, "rsi_ob": 75, "ema_filter": 25}, 30),
        run_eval(mod, "rsi_reversal", "rsi_reversal", "low_scale_and_flat_bars_5m", make_trend_cycle_series(260, 5, base_px=0.005, seed=304, zero_range_indices=(0, 1, 2, 110, 111)), {"rsi_os": 42, "rsi_ob": 58, "ema_filter": 20}, 5),
        run_eval(mod, "rsi_reversal", "rsi_reversal", "tf45m_external_filters", make_trend_cycle_series(280, 45, seed=305), {"rsi_os": 44, "rsi_ob": 56, "ema_filter": 30}, 45, bars_4h=macro_4h, external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 60}),
        run_eval(mod, "rsi_reversal", "rsi_reversal", "tf1m_high_scale", make_trend_cycle_series(240, 1, base_px=95000.0, seed=306), {"rsi_os": 42, "rsi_ob": 58, "ema_filter": 30}, 1, include_indicators=False),
        run_eval(mod, "rsi_reversal", "rsi_reversal", "tf3m_warmup", make_trend_cycle_series(220, 3, seed=307), {"rsi_os": 44, "rsi_ob": 56}, 3, include_indicators=False),
        run_eval(mod, "rsi_reversal", "rsi_reversal", "tf2h_replay", make_trend_cycle_series(260, 120, seed=308), {"rsi_os": 44, "rsi_ob": 56}, 120, include_indicators=False),
        run_eval(mod, "rsi_reversal", "rsi_reversal", "tf4h_continuous_replay", make_trend_cycle_series(450, 240, seed=309), {"rsi_os": 44, "rsi_ob": 56}, 240, include_indicators=False),
    ]
    specs["rsi-reversal-parity.json"] = ("rsi_reversal", "rsi_reversal", sc_rsi)

    # 4. bollinger_breakout
    sc_bb = [
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "default_15m_bidir_squeeze_breakout", make_bb_squeeze_breakout_series(15), {}, 15),
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "nondefault_1h_params", make_bb_squeeze_breakout_series(60), {"bb_period": 15, "bb_std": 1.6, "vol_mult": 1.1, "ema_filter": 30}, 60),
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "low_scale_5m", make_bb_squeeze_breakout_series(5, base_px=0.006), {"bb_std": 1.8}, 5),
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "high_scale_zero_vol_window_30m", make_trend_cycle_series(240, 30, base_px=88000.0, seed=404, zero_vol_indices=tuple(range(100, 125))), {"bb_period": 10, "bb_std": 1.4, "vol_mult": 0.5, "ema_filter": 20}, 30),
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "tf45m_external_filters", make_bb_squeeze_breakout_series(45), {}, 45, bars_4h=macro_4h, external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 70}),
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "tf1m_squeeze", make_bb_squeeze_breakout_series(1), {}, 1, include_indicators=False),
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "tf3m_squeeze", make_bb_squeeze_breakout_series(3), {}, 3, include_indicators=False),
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "tf2h_squeeze", make_bb_squeeze_breakout_series(120), {}, 120, include_indicators=False),
        run_eval(mod, "bollinger_breakout", "bollinger_breakout", "tf4h_squeeze", make_bb_squeeze_breakout_series(240), {}, 240, include_indicators=False),
    ]
    specs["bollinger-breakout-parity.json"] = ("bollinger_breakout", "bollinger_breakout", sc_bb)

    # 5. macd_cross
    sc_macd = [
        run_eval(mod, "macd_cross", "macd_cross", "default_15m_zero_cross_and_turn", make_trend_cycle_series(420, 15, seed=501), {}, 15),
        run_eval(mod, "macd_cross", "macd_cross", "alpha_half_small_periods_3_6_3_1h", make_trend_cycle_series(280, 60, seed=502), {"fast_ema": 3, "slow_ema": 6, "signal_ema": 3, "ema_filter": 50}, 60),
        run_eval(mod, "macd_cross", "macd_cross", "slow_clamped_above_fast_and_low_scale_5m", make_trend_cycle_series(260, 5, base_px=0.005, seed=503), {"fast_ema": 10, "slow_ema": 5, "signal_ema": 4, "ema_filter": 40}, 5),
        run_eval(mod, "macd_cross", "macd_cross", "high_scale_zero_range_30m", make_trend_cycle_series(260, 30, base_px=91000.0, seed=504, zero_range_indices=(150, 151)), {"ema_filter": 80}, 30),
        run_eval(mod, "macd_cross", "macd_cross", "tf45m_external_filters", make_trend_cycle_series(320, 45, seed=505), {"ema_filter": 100}, 45, bars_4h=macro_4h, external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 100}),
        run_eval(mod, "macd_cross", "macd_cross", "tf1m_replay", make_trend_cycle_series(300, 1, seed=506), {"ema_filter": 80}, 1, include_indicators=False),
        run_eval(mod, "macd_cross", "macd_cross", "tf3m_replay", make_trend_cycle_series(300, 3, seed=507), {"ema_filter": 80}, 3, include_indicators=False),
        run_eval(mod, "macd_cross", "macd_cross", "tf2h_replay", make_trend_cycle_series(300, 120, seed=508), {"ema_filter": 80}, 120, include_indicators=False),
        run_eval(mod, "macd_cross", "macd_cross", "tf4h_continuous_replay", make_trend_cycle_series(450, 240, seed=509), {}, 240, include_indicators=False),
    ]
    specs["macd-cross-parity.json"] = ("macd_cross", "macd_cross", sc_macd)

    # 6. ema_macd_pullback
    sc_pullback = [
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "default_15m_bidir_pullback", make_trend_cycle_series(420, 15, seed=601), {}, 15),
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "pullback_tol_zero_1h", make_trend_cycle_series(360, 60, seed=602), {"fast_ema": 12, "mid_ema": 26, "slow_ema": 80, "pullback_tol": 0.0, "adx_min": 10}, 60),
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "adx_min_zero_high_scale_5m", make_trend_cycle_series(320, 5, base_px=93000.0, seed=603), {"fast_ema": 10, "mid_ema": 25, "slow_ema": 60, "pullback_tol": 0.008, "adx_min": 0}, 5),
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "low_scale_and_post_seed_zero_range_30m", make_trend_cycle_series(320, 30, base_px=0.005, seed=604, zero_range_indices=(45, 46)), {"fast_ema": 10, "mid_ema": 25, "slow_ema": 60, "pullback_tol": 0.01, "adx_min": 10}, 30),
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "tf45m_external_filters", make_trend_cycle_series(340, 45, seed=605), {"fast_ema": 12, "mid_ema": 30, "slow_ema": 90, "pullback_tol": 0.008, "adx_min": 10}, 45, bars_4h=macro_4h, external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 90}),
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "tf1m_replay", make_trend_cycle_series(320, 1, seed=606), {"slow_ema": 80, "pullback_tol": 0.008, "adx_min": 10}, 1, include_indicators=False),
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "tf3m_replay", make_trend_cycle_series(320, 3, seed=607), {"slow_ema": 80, "pullback_tol": 0.008, "adx_min": 10}, 3, include_indicators=False),
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "tf2h_replay", make_trend_cycle_series(320, 120, seed=608), {"slow_ema": 80, "pullback_tol": 0.008, "adx_min": 10}, 120, include_indicators=False),
        run_eval(mod, "ema_macd_pullback", "ema_macd_pullback", "tf4h_continuous_replay", make_trend_cycle_series(450, 240, seed=609), {"pullback_tol": 0.008, "adx_min": 12}, 240, include_indicators=False),
    ]
    specs["ema-macd-pullback-parity.json"] = ("ema_macd_pullback", "ema_macd_pullback", sc_pullback)

    # 7. session_orb_breakout (strict UTC hours!)
    sc_orb = [
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "default_15m_utc_7_19_boundaries_and_midnight", make_orb_boundary_series(15), {}, 15),
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "full_24h_utc_window_0_24_1h", make_trend_cycle_series(260, 60, seed=702, orb_friendly=True), {"session_start_utc": 0, "session_end_utc": 24, "box_lookback": 8, "ema_trend": 25, "rvol_min": 1.05}, 60),
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "early_utc_window_0_12_and_rvol_zero_zero_vol_5m", make_trend_cycle_series(260, 5, base_px=0.007, seed=703, orb_friendly=True, zero_vol_indices=(80, 81)), {"session_start_utc": 0, "session_end_utc": 12, "box_lookback": 10, "ema_trend": 20, "rvol_min": 0.0}, 5),
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "late_utc_window_12_24_high_scale_30m", make_trend_cycle_series(260, 30, base_px=96000.0, seed=704, orb_friendly=True), {"session_start_utc": 12, "session_end_utc": 24, "box_lookback": 10, "ema_trend": 25}, 30),
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "tf45m_open_hour_18_close_19_boundary_and_ext_filters", make_orb_boundary_series(45), {"box_lookback": 8, "ema_trend": 25, "rvol_min": 1.0}, 45, bars_4h=macro_4h, external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.0, "count_mask_start": 40}),
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "tf1m_utc_0_24", make_trend_cycle_series(260, 1, seed=706, orb_friendly=True), {"session_start_utc": 0, "session_end_utc": 24, "box_lookback": 8, "ema_trend": 20}, 1, include_indicators=False),
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "tf3m_utc_0_24", make_trend_cycle_series(260, 3, seed=707, orb_friendly=True), {"session_start_utc": 0, "session_end_utc": 24, "box_lookback": 8, "ema_trend": 20}, 3, include_indicators=False),
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "tf2h_utc_6_20", make_trend_cycle_series(260, 120, seed=708, orb_friendly=True), {"session_start_utc": 6, "session_end_utc": 20, "box_lookback": 8, "ema_trend": 20}, 120, include_indicators=False),
        run_eval(mod, "session_orb_breakout", "session_orb_breakout", "tf4h_default_7_19_utc", make_trend_cycle_series(320, 240, seed=709, orb_friendly=True), {"box_lookback": 8, "ema_trend": 25, "rvol_min": 1.05}, 240, include_indicators=False),
    ]
    specs["session-orb-breakout-parity.json"] = ("session_orb_breakout", "session_orb_breakout", sc_orb)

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
                "generatorScript": "scripts/research/generate-delta-phase4a-fixtures.py",
                "generatorSha256": generator_sha,
                "deltaCommit": delta_commit,
                "strategiesPySha256": strategies_sha,
                "pythonVersion": sys.version.split()[0],
                "pandasVersion": pd.__version__,
                "numpyVersion": np.__version__,
                "catalogId": catalog_id,
                "sourceRuleType": python_rule_type,
                "rawConditionVerification": "DIRECT_SOURCE_EQUAL_NO_INLINE_GATES",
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

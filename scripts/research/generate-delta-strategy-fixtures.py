"""Offline deterministic Phase 3R strategy parity fixture generator.

Dynamically loads pinned `C:\\TSA\\delta-futures-bot\\strategies.py` (commit
`956adbc6c7e6ca313d00678e89bf6436312e6d65`, SHA-256
`98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775`), calls
`strategies.evaluate_custom_strategy(...)` (both full-gated and pre-inline-gate raw
modes) and `strategies.apply_entry_filters(...)` directly, and writes retained JSON
fixtures under `tests/fixtures/delta-strategies/`.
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
GENERATOR_VERSION = "2.0.0"
FIXTURE_SCHEMA_VERSION = "DELTA_STRATEGY_PARITY_V2"
OUT_DIR = TARGET_REPO / "tests" / "fixtures" / "delta-strategies"

TF_LABELS = {1: "1m", 3: "3m", 5: "5m", 15: "15m", 30: "30m", 45: "45m", 60: "1h", 120: "2h", 240: "4h"}
ALL_TFS = [1, 3, 5, 15, 30, 45, 60, 120, 240]
T0_UTC = 1_704_067_200_000  # 2024-01-01T00:00:00Z (exact multiple of all 9 TFs including 45m and 4h)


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


def make_calm_base(
    n: int,
    start_ms: int,
    tf_min: int,
    mid: float = 100.0,
    vol: float = 100.0,
    amp: float = 1.0,
) -> list[dict[str, Any]]:
    step = tf_min * 60_000
    bars = []
    for i in range(n):
        wave = 0.25 * amp * math.sin(i * 0.45)
        o = mid + wave
        c = mid + wave + amp * (0.08 if i % 2 == 0 else -0.08)
        h = max(o, c) + 0.35 * amp
        l = min(o, c) - 0.35 * amp
        bars.append(candle(start_ms + i * step, tf_min, o, h, l, c, vol + (i % 5) * 3.0))
    return bars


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


def pre_gate_raw_params(rule_type: str, params: dict[str, Any]) -> dict[str, Any]:
    raw_p = dict(params)
    raw_p["use_4h_trend"] = 0
    if rule_type in ("liquidity_sweep_sfp", "liquidity_sweep_mss"):
        raw_p["use_cost_gate"] = 0
    else:
        raw_p["cost_gate_mult"] = 0.0
    return raw_p


def run_eval(
    strategies_mod: Any,
    rule_type: str,
    candles: list[dict[str, Any]],
    params: dict[str, Any],
    tf_min: int,
    bars_4h: list[dict[str, Any]] | None = None,
    external_filters: dict[str, Any] | None = None,
    include_indicators: bool = True,
) -> dict[str, Any]:
    df = make_df(candles, tf_min)
    df4 = make_df(bars_4h, 240) if bars_4h is not None else None
    out = strategies_mod.evaluate_custom_strategy(rule_type, params, df, bars_4h=df4)
    raw_out = strategies_mod.evaluate_custom_strategy(rule_type, pre_gate_raw_params(rule_type, params), df, bars_4h=df4)

    python_raw_cond_long = [bool(x) for x in raw_out["cond_long"].tolist()]
    python_raw_cond_short = [bool(x) for x in raw_out["cond_short"].tolist()]
    cond_long = [bool(x) for x in out["cond_long"].tolist()]
    cond_short = [bool(x) for x in out["cond_short"].tolist()]
    signal = [int(x) for x in out["signal"].tolist()]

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
        "ruleType": rule_type,
        "timeframeMinutes": tf_min,
        "params": params,
        "candles": candles,
        "bars4h": bars_4h,
        "indicators": ind_cols,
        "pythonRawCondLong": python_raw_cond_long,
        "pythonRawCondShort": python_raw_cond_short,
        "condLong": cond_long,
        "condShort": cond_short,
        "signal": signal,
        "longCount": sum(1 for s in signal if s == 1),
        "shortCount": sum(1 for s in signal if s == -1),
        "rawOutputHash": sha256_json({"condLong": python_raw_cond_long, "condShort": python_raw_cond_short}),
        "outputHash": sha256_json({"condLong": cond_long, "condShort": cond_short, "signal": signal}),
    }
    if ext_block is not None:
        payload["externalFilterResult"] = ext_block
    return payload


def make_sfp_series(tf_min: int, mid: float = 100.0, scale: float = 1.0, start_ms: int = T0_UTC) -> list[dict[str, Any]]:
    step = tf_min * 60_000
    c = make_calm_base(90, start_ms, tf_min, mid=mid, vol=100.0, amp=scale)
    c[40] = candle(start_ms + 40 * step, tf_min, mid - 0.1 * scale, mid + 0.2 * scale, mid - 1.1 * scale, mid + 0.05 * scale, 250.0)
    c[41] = candle(start_ms + 41 * step, tf_min, mid - 0.05 * scale, mid + 0.2 * scale, mid - 1.15 * scale, mid, 260.0)
    c[65] = candle(start_ms + 65 * step, tf_min, mid + 0.1 * scale, mid + 1.2 * scale, mid - 0.2 * scale, mid, 280.0)
    return c


def make_mss_series(tf_min: int, mid: float = 100.0, scale: float = 1.0, start_ms: int = T0_UTC) -> list[dict[str, Any]]:
    step = tf_min * 60_000
    c = make_calm_base(110, start_ms, tf_min, mid=mid, vol=100.0, amp=scale)
    c[38] = candle(start_ms + 38 * step, tf_min, mid - 0.4 * scale, mid - 0.1 * scale, mid - 1.1 * scale, mid - 0.5 * scale, 120.0)
    c[39] = candle(start_ms + 39 * step, tf_min, mid - 0.8 * scale, mid + 0.6 * scale, mid - 0.9 * scale, mid + 0.5 * scale, 240.0)
    c[40] = candle(start_ms + 40 * step, tf_min, mid - 0.2 * scale, mid + 1.2 * scale, mid - 0.3 * scale, mid + 1.0 * scale, 250.0)
    c[41:75] = make_calm_base(34, start_ms + 41 * step, tf_min, mid=mid, vol=100.0, amp=scale)
    c[76] = candle(start_ms + 76 * step, tf_min, mid + 0.4 * scale, mid + 1.5 * scale, mid + 0.1 * scale, mid + 0.5 * scale, 120.0)
    c[77] = candle(start_ms + 77 * step, tf_min, mid + 0.6 * scale, mid + 0.7 * scale, mid - 0.8 * scale, mid - 0.7 * scale, 250.0)
    return c


def make_vol_climax_series(tf_min: int, start_ms: int = T0_UTC) -> list[dict[str, Any]]:
    step = tf_min * 60_000
    c = make_calm_base(260, start_ms, tf_min, mid=100.0, vol=100.0)
    for i in range(210):
        c[i] = candle(start_ms + i * step, tf_min, 95.0 + 0.03 * i, 95.5 + 0.03 * i, 94.5 + 0.03 * i, 95.1 + 0.03 * i, 100.0)
    c[218] = candle(start_ms + 218 * step, tf_min, 100.8, 101.0, 99.6, 99.8, 120.0)
    c[219] = candle(start_ms + 219 * step, tf_min, 99.8, 100.0, 98.4, 98.6, 140.0)
    c[220] = candle(start_ms + 220 * step, tf_min, 98.6, 98.7, 97.6, 97.8, 450.0)
    c[221] = candle(start_ms + 221 * step, tf_min, 98.2, 102.0, 98.1, 101.8, 100.0)
    for i in range(222, 240):
        c[i] = candle(start_ms + i * step, tf_min, 102.0, 102.3, 101.7, 102.1, 100.0)
    for i in range(240, 248):
        c[i] = candle(start_ms + i * step, tf_min, 96.5, 96.8, 96.2, 96.3, 100.0)
    c[248] = candle(start_ms + 248 * step, tf_min, 96.4, 97.6, 96.3, 97.4, 480.0)
    c[249] = candle(start_ms + 249 * step, tf_min, 97.4, 99.6, 96.8, 96.9, 120.0)
    return c


def make_bb_squeeze_series(tf_min: int, start_ms: int = T0_UTC) -> list[dict[str, Any]]:
    step = tf_min * 60_000
    c = []
    for i in range(60):
        px = 100.0 + 3.0 * math.sin(i * 0.7)
        c.append(candle(start_ms + i * step, tf_min, px, px + 0.6, px - 0.6, px + 0.1, 100.0))
    for i in range(60, 85):
        c.append(candle(start_ms + i * step, tf_min, 100.0, 100.08, 99.92, 100.0 + (0.02 if i % 2 == 0 else -0.02), 80.0))
    c.append(candle(start_ms + 85 * step, tf_min, 100.0, 100.4, 99.9, 100.3, 110.0))
    c.append(candle(start_ms + 86 * step, tf_min, 103.5, 103.6, 101.8, 102.0, 300.0))
    for i in range(87, 130):
        px = 100.0 + 3.0 * math.sin(i * 0.7)
        c.append(candle(start_ms + i * step, tf_min, px, px + 0.6, px - 0.6, px - 0.1, 100.0))
    for i in range(130, 155):
        c.append(candle(start_ms + i * step, tf_min, 100.0, 100.08, 99.92, 100.0 + (0.02 if i % 2 == 0 else -0.02), 80.0))
    c.append(candle(start_ms + 155 * step, tf_min, 100.0, 100.1, 99.6, 99.7, 110.0))
    c.append(candle(start_ms + 156 * step, tf_min, 96.5, 98.2, 96.4, 98.0, 300.0))
    return c


def make_long_multiregime_series(tf_min: int, total_bars: int = 1600, seed: int = 7) -> list[dict[str, Any]]:
    rng = np.random.default_rng(seed)
    step = tf_min * 60_000
    bars = []
    px = 500.0
    for i in range(total_bars):
        phase = (i // 160) % 4
        if phase == 0:
            # tight squeeze
            ret = float(rng.normal(0.0, 0.0004))
            vol = float(rng.uniform(70.0, 95.0))
            wick = 0.0004
        elif phase == 1:
            # bull trend + expansion
            ret = float(rng.normal(0.0022, 0.008))
            vol = float(rng.uniform(120.0, 320.0))
            wick = 0.005
        elif phase == 2:
            # volatile range / sweep spikes
            ret = float(rng.normal(0.0, 0.015))
            vol = float(rng.uniform(90.0, 420.0))
            wick = 0.014
        else:
            # bear trend + expansion
            ret = float(rng.normal(-0.0022, 0.008))
            vol = float(rng.uniform(110.0, 340.0))
            wick = 0.006
        o = px
        c = max(5.0, o * (1.0 + ret))
        hi_w = abs(float(rng.normal(0.0, wick))) * max(o, c)
        lo_w = abs(float(rng.normal(0.0, wick))) * min(o, c)
        bars.append(candle(T0_UTC + i * step, tf_min, o, max(o, c) + hi_w, max(1.0, min(o, c) - lo_w), c, vol))
        px = c
    return bars


def build_sfp_scenarios(mod: Any) -> list[dict[str, Any]]:
    step = 15 * 60_000
    scenarios: list[dict[str, Any]] = []

    # 1. Default parameters with genuine LONG sweep (+ continuation bar) and SHORT sweep
    s1 = run_eval(mod, "liquidity_sweep_sfp", make_sfp_series(15), {}, 15)
    s1["name"] = "sfp_defaults_long_and_short"
    scenarios.append(s1)

    # 2. Adversarial rejections + boundary scales
    c2 = make_calm_base(95, T0_UTC, 15, mid=100.0, vol=100.0)
    c2[25] = candle(T0_UTC + 25 * step, 15, 100.0, 100.0, 100.0, 100.0, 0.0)
    c2[35] = candle(T0_UTC + 35 * step, 15, 99.9, 100.1, 96.0, 99.95, 300.0)
    c2[45] = candle(T0_UTC + 45 * step, 15, 99.1, 100.2, 99.0, 100.05, 300.0)
    c2[55] = candle(T0_UTC + 55 * step, 15, 99.9, 100.2, 98.9, 100.05, 80.0)
    c2[65] = candle(T0_UTC + 65 * step, 15, 99.9, 100.2, 98.9, 100.05, 250.0)
    c2[80] = candle(T0_UTC + 80 * step, 15, 100.1, 101.2, 99.8, 100.0, 280.0)
    s2 = run_eval(mod, "liquidity_sweep_sfp", c2, {"swing_lookback": 15, "rsi_max_long": 65, "rsi_min_short": 35}, 15)
    s2["name"] = "sfp_adversarial_rejections"
    scenarios.append(s2)

    # 3. Cost gate enabled with cost_gate_mult=0 (must still reject NaN ATR before bar 14!)
    c3 = make_sfp_series(15)
    c3[10] = candle(T0_UTC + 10 * step, 15, 99.9, 100.2, 99.1, 100.05, 250.0)
    s3 = run_eval(
        mod,
        "liquidity_sweep_sfp",
        c3,
        {"swing_lookback": 5, "use_cost_gate": 1, "cost_gate_mult": 0.0, "rt_cost": 0.001226},
        15,
    )
    s3["name"] = "sfp_cost_gate_zero_mult_warmup"
    scenarios.append(s3)

    # 4. Macro 4h filter + 45m UTC-aligned timeframe (anchor 207 is multiple of 3 -> multiple of 45m!)
    bars4h = make_4h_trend_series(280, T0_UTC, flip_bear_at=220)
    t_mid = bars4h[207]["openTimeMs"]
    c4 = make_calm_base(180, t_mid, 45, mid=220.0, vol=100.0)
    c4[25] = candle(t_mid + 25 * 45 * 60_000, 45, 219.9, 220.2, 218.8, 220.05, 250.0)
    c4[35] = candle(t_mid + 35 * 45 * 60_000, 45, 220.1, 221.2, 219.8, 220.0, 280.0)
    bear_idx = min(170, max(120, int((bars4h[238]["closeTimeMs"] - t_mid) // (45 * 60_000)) + 2))
    c4[bear_idx] = candle(t_mid + bear_idx * 45 * 60_000, 45, 220.1, 221.2, 219.8, 220.0, 290.0)
    s4 = run_eval(mod, "liquidity_sweep_sfp", c4, {"use_4h_trend": 1, "use_cost_gate": 1, "cost_gate_mult": 0.4}, 45, bars_4h=bars4h)
    s4["name"] = "sfp_45m_macro_4h_dual_gated"
    scenarios.append(s4)

    # 5. Dual external apply_entry_filters (trend4h + costgate) + countMask
    c5 = make_calm_base(80, T0_UTC, 15, mid=100.0, vol=100.0)
    c5[40] = candle(T0_UTC + 40 * step, 15, 99.9, 100.1, 99.2, 100.05, 250.0)
    c5[41] = candle(T0_UTC + 41 * step, 15, 99.9, 101.5, 98.7, 100.05, 260.0)
    c5[60] = candle(T0_UTC + 60 * step, 15, 100.1, 101.8, 99.6, 100.0, 280.0)
    s5 = run_eval(
        mod,
        "liquidity_sweep_sfp",
        c5,
        {},
        15,
        bars_4h=bars4h,
        external_filters={"trend4h": True, "costgate": True, "cost_mult": 1.2, "count_mask_start": 30},
    )
    s5["name"] = "sfp_external_apply_entry_filters_dual"
    scenarios.append(s5)

    # 6. High/low price scales + all 9 timeframes matrix
    s6 = run_eval(mod, "liquidity_sweep_sfp", make_sfp_series(15, mid=64000.0, scale=640.0), {"rsi_max_long": 65, "rsi_min_short": 35}, 15)
    s6["name"] = "sfp_high_price_btc_scale"
    scenarios.append(s6)

    for tf_min in ALL_TFS:
        if tf_min == 15:
            continue
        series = make_sfp_series(tf_min, mid=0.05, scale=0.0005) if tf_min == 3 else make_sfp_series(tf_min)
        stf = run_eval(mod, "liquidity_sweep_sfp", series, {"rsi_max_long": 65, "rsi_min_short": 35}, tf_min, include_indicators=False)
        stf["name"] = f"sfp_tf_{TF_LABELS[tf_min]}"
        scenarios.append(stf)

    # 7. Long continuous multi-regime 1,600-bar replay (15m self-aggregated macro + cost gate)
    long_bars = make_long_multiregime_series(15, 1600, seed=101)
    s_long = run_eval(
        mod,
        "liquidity_sweep_sfp",
        long_bars,
        {"swing_lookback": 15, "rsi_max_long": 65, "rsi_min_short": 35, "use_cost_gate": 1, "cost_gate_mult": 0.4, "use_4h_trend": 1},
        15,
        include_indicators=False,
    )
    s_long["name"] = "sfp_long_multiregime_1600"
    scenarios.append(s_long)
    return scenarios


def build_mss_scenarios(mod: Any) -> list[dict[str, Any]]:
    step = 15 * 60_000
    scenarios: list[dict[str, Any]] = []

    s1 = run_eval(mod, "liquidity_sweep_mss", make_mss_series(15), {}, 15)
    s1["name"] = "mss_defaults_long_and_short"
    scenarios.append(s1)

    c2 = make_calm_base(100, T0_UTC, 15, mid=100.0, vol=100.0)
    c2[28] = candle(T0_UTC + 28 * step, 15, 99.8, 100.2, 97.5, 99.9, 100.0)
    c2[29] = candle(T0_UTC + 29 * step, 15, 99.0, 100.7, 98.9, 100.5, 250.0)
    c2[45] = candle(T0_UTC + 45 * step, 15, 100.0, 100.0, 100.0, 100.0, 0.0)
    c2[65] = candle(T0_UTC + 65 * step, 15, 100.4, 101.5, 100.1, 100.5, 120.0)
    c2[66] = candle(T0_UTC + 66 * step, 15, 100.5, 100.6, 99.4, 99.5, 240.0)
    s2 = run_eval(mod, "liquidity_sweep_mss", c2, {"swing_lookback": 12, "sweep_window": 3, "body_ratio": 0.4}, 15)
    s2["name"] = "mss_double_shift_and_zero_range"
    scenarios.append(s2)

    bars4h = make_4h_trend_series(280, T0_UTC, flip_bear_at=220)
    t_mid = bars4h[207]["openTimeMs"]
    c3 = make_calm_base(150, t_mid, 60, mid=220.0, vol=100.0)
    c3[25] = candle(t_mid + 25 * 60 * 60_000, 60, 220.0, 220.3, 219.7, 220.1, 100.0)
    c3[26] = candle(t_mid + 26 * 60 * 60_000, 60, 218.5, 221.5, 218.2, 221.3, 260.0)
    bear_i = min(145, max(100, int((bars4h[235]["closeTimeMs"] - t_mid) // (60 * 60_000)) + 2))
    c3[bear_i - 1] = candle(t_mid + (bear_i - 1) * 60 * 60_000, 60, 220.0, 220.3, 219.7, 219.9, 100.0)
    c3[bear_i] = candle(t_mid + bear_i * 60 * 60_000, 60, 221.5, 221.7, 218.5, 218.7, 270.0)
    s3 = run_eval(
        mod,
        "liquidity_sweep_mss",
        c3,
        {"sweep_window": 1, "swing_lookback": 10, "use_cost_gate": 1, "cost_gate_mult": 0.5, "use_4h_trend": 1},
        60,
        bars_4h=bars4h,
    )
    s3["name"] = "mss_window1_cost_and_4h"
    scenarios.append(s3)

    for tf_min in ALL_TFS:
        if tf_min == 15:
            continue
        series = make_mss_series(tf_min, mid=55000.0, scale=550.0) if tf_min == 45 else make_mss_series(tf_min)
        stf = run_eval(mod, "liquidity_sweep_mss", series, {}, tf_min, include_indicators=False)
        stf["name"] = f"mss_tf_{TF_LABELS[tf_min]}"
        scenarios.append(stf)

    long_bars = make_long_multiregime_series(5, 1600, seed=202)
    s_long = run_eval(
        mod,
        "liquidity_sweep_mss",
        long_bars,
        {"swing_lookback": 18, "sweep_window": 3, "body_ratio": 0.4, "rvol_min": 1.1, "use_cost_gate": 1, "cost_gate_mult": 0.5, "use_4h_trend": 1},
        5,
        include_indicators=False,
    )
    s_long["name"] = "mss_long_multiregime_1600"
    scenarios.append(s_long)
    return scenarios


def build_vol_climax_scenarios(mod: Any) -> list[dict[str, Any]]:
    step = 15 * 60_000
    scenarios: list[dict[str, Any]] = []

    s1 = run_eval(
        mod,
        "vol_climax_reversal",
        make_vol_climax_series(15),
        {"ema_filter": 50, "use_4h_trend": 0, "adx_max": 80, "cost_gate_mult": 0.5, "rsi_os": 45, "rsi_ob": 55},
        15,
    )
    s1["name"] = "vol_climax_prev_rsi_prev_vol_both_dirs"
    scenarios.append(s1)

    c2 = make_calm_base(75, T0_UTC, 15, mid=100.0, vol=100.0)
    c2[25] = candle(T0_UTC + 25 * step, 15, 100.0, 100.0, 100.0, 100.0, 300.0)
    c2[34] = candle(T0_UTC + 34 * step, 15, 99.6, 99.8, 97.8, 99.3, 450.0)
    c2[35] = candle(T0_UTC + 35 * step, 15, 99.3, 100.6, 99.2, 100.4, 90.0)
    c2[55] = candle(T0_UTC + 55 * step, 15, 100.2, 102.5, 100.0, 100.3, 500.0)
    s2 = run_eval(
        mod,
        "vol_climax_reversal",
        c2,
        {"ema_filter": 0, "adx_max": 100.0, "cost_gate_mult": 0.0, "vol_ma_period": 10, "use_4h_trend": 0},
        15,
    )
    s2["name"] = "vol_climax_disabled_filters_early_warmup"
    scenarios.append(s2)

    bars4h = make_4h_trend_series(280, T0_UTC, flip_bear_at=220)
    t_mid = bars4h[207]["openTimeMs"]
    c3 = make_calm_base(150, t_mid, 60, mid=220.0, vol=100.0)
    c3[24] = candle(t_mid + 24 * 60 * 60_000, 60, 219.5, 219.8, 217.5, 219.0, 480.0)
    c3[25] = candle(t_mid + 25 * 60 * 60_000, 60, 220.2, 222.5, 220.0, 222.2, 120.0)
    bear_i = min(145, max(105, int((bars4h[238]["closeTimeMs"] - t_mid) // (60 * 60_000)) + 2))
    c3[bear_i - 1] = candle(t_mid + (bear_i - 1) * 60 * 60_000, 60, 220.0, 222.5, 219.8, 221.8, 480.0)
    c3[bear_i] = candle(t_mid + bear_i * 60 * 60_000, 60, 221.0, 223.5, 219.0, 219.2, 120.0)
    s3 = run_eval(mod, "vol_climax_reversal", c3, {"ema_filter": 15, "use_4h_trend": 1, "adx_max": 95, "cost_gate_mult": 0.5}, 60, bars_4h=bars4h)
    s3["name"] = "vol_climax_macro_4h_enabled"
    scenarios.append(s3)

    for tf_min in ALL_TFS:
        if tf_min == 15:
            continue
        series = make_vol_climax_series(tf_min)
        stf = run_eval(
            mod,
            "vol_climax_reversal",
            series,
            {"ema_filter": 50, "use_4h_trend": 0, "adx_max": 80, "cost_gate_mult": 0.5, "rsi_os": 45, "rsi_ob": 55},
            tf_min,
            include_indicators=False,
        )
        stf["name"] = f"vol_climax_tf_{TF_LABELS[tf_min]}"
        scenarios.append(stf)

    long_bars = make_long_multiregime_series(30, 1600, seed=303)
    s_long = run_eval(
        mod,
        "vol_climax_reversal",
        long_bars,
        {"ema_filter": 200, "use_4h_trend": 1, "adx_max": 60, "cost_gate_mult": 0.5, "climax_mult": 2.0, "rsi_os": 45, "rsi_ob": 55},
        30,
        include_indicators=False,
    )
    s_long["name"] = "vol_climax_long_multiregime_1600"
    scenarios.append(s_long)
    return scenarios


def build_bb_squeeze_scenarios(mod: Any) -> list[dict[str, Any]]:
    step = 15 * 60_000
    scenarios: list[dict[str, Any]] = []

    s1 = run_eval(
        mod,
        "bb_squeeze_adx",
        make_bb_squeeze_series(15),
        {"use_4h_trend": 0, "adx_min": 5, "adx_rising": 0, "cost_gate_mult": 1.0, "bbw_expanding": 1},
        15,
    )
    s1["name"] = "bb_squeeze_color_agnostic_long_and_short"
    scenarios.append(s1)

    bars4h = make_4h_trend_series(290, T0_UTC, flip_bear_at=220)
    t_mid = bars4h[207]["openTimeMs"]
    c2 = []
    for i in range(200):
        wave = 3.0 * math.sin(i * 0.7)
        c2.append(candle(t_mid + i * 60 * 60_000, 60, 220.0 + wave, 220.6 + wave, 219.4 + wave, 220.0 + wave, 100.0))
    for i in range(60, 75):
        c2[i] = candle(t_mid + i * 60 * 60_000, 60, 220.0, 220.05, 219.95, 220.0, 80.0)
    c2[74] = candle(t_mid + 74 * 60 * 60_000, 60, 220.0, 220.6, 219.9, 220.5, 110.0)
    c2[75] = candle(t_mid + 75 * 60 * 60_000, 60, 220.5, 224.5, 220.4, 224.2, 350.0)
    c2[76] = candle(t_mid + 76 * 60 * 60_000, 60, 224.2, 228.5, 224.0, 228.0, 400.0)
    bear_i = min(195, max(165, int((bars4h[255]["closeTimeMs"] - t_mid) // (60 * 60_000)) + 2))
    for i in range(bear_i - 18, bear_i - 1):
        c2[i] = candle(t_mid + i * 60 * 60_000, 60, 220.0, 220.05, 219.95, 220.0, 80.0)
    c2[bear_i - 1] = candle(t_mid + (bear_i - 1) * 60 * 60_000, 60, 220.0, 220.1, 219.3, 219.4, 110.0)
    c2[bear_i] = candle(t_mid + bear_i * 60 * 60_000, 60, 219.4, 219.5, 215.5, 215.8, 350.0)
    c2[bear_i + 1] = candle(t_mid + (bear_i + 1) * 60 * 60_000, 60, 215.8, 215.9, 211.0, 211.3, 400.0)
    s2 = run_eval(mod, "bb_squeeze_adx", c2, {"use_4h_trend": 1, "adx_min": 5, "adx_rising": 1}, 60, bars_4h=bars4h)
    s2["name"] = "bb_squeeze_macro_4h_ema200_and_rising_adx"
    scenarios.append(s2)

    c3 = make_calm_base(95, T0_UTC, 15, mid=100.0, vol=0.0)
    c3[35] = candle(T0_UTC + 35 * step, 15, 100.0, 100.0, 100.0, 100.0, 0.0)
    c3[45] = candle(T0_UTC + 45 * step, 15, 102.0, 102.0, 102.0, 102.0, 0.0)
    c3[70] = candle(T0_UTC + 70 * step, 15, 97.5, 97.5, 97.5, 97.5, 0.0)
    s3 = run_eval(
        mod,
        "bb_squeeze_adx",
        c3,
        {
            "squeeze_q": 1.0,
            "bbw_expanding": 0,
            "adx_min": 0,
            "adx_rising": 0,
            "ema_filter": 0,
            "body_ratio": 0.0,
            "cost_gate_mult": 0.0,
            "use_4h_trend": 0,
        },
        15,
    )
    s3["name"] = "bb_squeeze_disabled_gates_zero_vol_and_range"
    scenarios.append(s3)

    for tf_min in ALL_TFS:
        if tf_min == 15:
            continue
        series = make_bb_squeeze_series(tf_min)
        stf = run_eval(
            mod,
            "bb_squeeze_adx",
            series,
            {"use_4h_trend": 0, "adx_min": 5, "adx_rising": 0, "cost_gate_mult": 1.0, "bbw_expanding": 1},
            tf_min,
            include_indicators=False,
        )
        stf["name"] = f"bb_squeeze_tf_{TF_LABELS[tf_min]}"
        scenarios.append(stf)

    long_bars = make_long_multiregime_series(15, 1600, seed=404)
    s_long = run_eval(
        mod,
        "bb_squeeze_adx",
        long_bars,
        {"use_4h_trend": 1, "adx_min": 15, "adx_rising": 0, "cost_gate_mult": 0.5, "bbw_expanding": 1, "squeeze_q": 0.75},
        15,
        include_indicators=False,
    )
    s_long["name"] = "bb_squeeze_long_multiregime_1600"
    scenarios.append(s_long)
    return scenarios


def write_fixture(filename: str, scenarios: list[dict[str, Any]], commit: str, strat_hash: str, gen_hash: str) -> None:
    total_long = sum(s["longCount"] for s in scenarios)
    total_short = sum(s["shortCount"] for s in scenarios)
    covered_tfs = sorted({s["timeframeMinutes"] for s in scenarios})
    if covered_tfs != ALL_TFS:
        raise RuntimeError(f"{filename} missing TF coverage: {covered_tfs} != {ALL_TFS}")
    if total_long <= 0 or total_short <= 0:
        raise RuntimeError(f"{filename} must have positive long AND short signals (got L={total_long}, S={total_short})")
    doc = {
        "provenance": {
            "fixtureSchemaVersion": FIXTURE_SCHEMA_VERSION,
            "generatorVersion": GENERATOR_VERSION,
            "generatorSha256": gen_hash,
            "deltaCommit": commit,
            "strategiesPySha256": strat_hash,
            "pythonVersion": sys.version.split()[0],
            "pandasVersion": pd.__version__,
            "numpyVersion": np.__version__,
        },
        "summary": {
            "scenarioCount": len(scenarios),
            "coveredTimeframes": covered_tfs,
            "totalBars": sum(len(s["candles"]) for s in scenarios),
            "totalLongSignals": total_long,
            "totalShortSignals": total_short,
        },
        "scenarios": scenarios,
    }
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / filename
    out_path.write_text(json.dumps(doc, indent=2, allow_nan=False), encoding="utf-8")
    print(
        f"WROTE {out_path.name} bytes={out_path.stat().st_size} sha256={sha256_file(out_path)} "
        f"scenarios={len(scenarios)} bars={doc['summary']['totalBars']} long={total_long} short={total_short}"
    )


def main() -> None:
    mod, commit, strat_hash = load_pinned_strategies()
    gen_hash = sha256_file(Path(__file__).resolve())
    write_fixture("sfp-parity.json", build_sfp_scenarios(mod), commit, strat_hash, gen_hash)
    write_fixture("mss-parity.json", build_mss_scenarios(mod), commit, strat_hash, gen_hash)
    write_fixture("vol-climax-parity.json", build_vol_climax_scenarios(mod), commit, strat_hash, gen_hash)
    write_fixture("bb-squeeze-parity.json", build_bb_squeeze_scenarios(mod), commit, strat_hash, gen_hash)


if __name__ == "__main__":
    main()

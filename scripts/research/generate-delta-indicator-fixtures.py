"""Offline Python reference fixture generator using pinned delta-futures-bot/strategies.py directly."""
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

DELTA_REPO = Path(r"C:\TSA\delta-futures-bot")
DELTA_STRATEGIES_PATH = DELTA_REPO / "strategies.py"
EXPECTED_DELTA_COMMIT = "956adbc6c7e6ca313d00678e89bf6436312e6d65"
EXPECTED_STRATEGIES_SHA256 = "98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775"

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = REPO_ROOT / "tests" / "fixtures" / "delta-indicators"
GENERATOR_VERSION = "1.0.0"
FIXTURE_SCHEMA_VERSION = "DELTA_INDICATOR_PARITY_V1"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_hash(obj: Any) -> str:
    encoded = json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    return sha256_bytes(encoded)


def clean_num_series(values: Any) -> list[float | None]:
    out: list[float | None] = []
    for v in values:
        if v is None:
            out.append(None)
            continue
        fv = float(v)
        out.append(fv if math.isfinite(fv) else None)
    return out


def clean_bool_series(values: Any) -> list[bool]:
    return [bool(v) for v in values]


def load_pinned_strategies():
    actual_sha = sha256_bytes(DELTA_STRATEGIES_PATH.read_bytes())
    if actual_sha != EXPECTED_STRATEGIES_SHA256:
        raise RuntimeError(f"strategies.py SHA-256 mismatch: {actual_sha} != {EXPECTED_STRATEGIES_SHA256}")
    head = subprocess.check_output(["git", "-C", str(DELTA_REPO), "rev-parse", "HEAD"], text=True).strip()
    if head != EXPECTED_DELTA_COMMIT:
        raise RuntimeError(f"Delta HEAD mismatch: {head} != {EXPECTED_DELTA_COMMIT}")
    spec = importlib.util.spec_from_file_location("pinned_delta_strategies", DELTA_STRATEGIES_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError("Failed to load strategies.py spec")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def make_df(rows: list[dict[str, float]], start_ms: int, tf_minutes: int, *, timeframe_attr: str | None = None) -> pd.DataFrame:
    idx = pd.to_datetime([start_ms + i * tf_minutes * 60_000 for i in range(len(rows))], unit="ms", utc=True)
    df = pd.DataFrame(rows, index=idx)
    if timeframe_attr is not None:
        df.attrs["timeframe"] = timeframe_attr
    return df


def df_to_candles(df: pd.DataFrame, tf_minutes: int) -> list[dict[str, float | int]]:
    tf_ms = tf_minutes * 60_000
    candles: list[dict[str, float | int]] = []
    for ts, row in df.iterrows():
        open_ms = int(ts.timestamp() * 1000)
        candles.append({
            "openTimeMs": open_ms,
            "closeTimeMs": open_ms + tf_ms,
            "open": float(row["open"]),
            "high": float(row["high"]),
            "low": float(row["low"]),
            "close": float(row["close"]),
            "volume": float(row["volume"]),
        })
    return candles


def build_scenarios() -> list[dict[str, Any]]:
    rng = np.random.default_rng(424242)
    base_ms = 1_750_000_000_000  # deterministic UTC base aligned? Let's align cleanly to UTC midnight
    day_ms = 86_400_000
    utc_midnight_base = ((base_ms // day_ms) * day_ms) - 12 * 15 * 60_000

    def from_closes(closes: list[float], vols: list[float] | None = None, wick: float = 0.01) -> list[dict[str, float]]:
        rows = []
        for i, cl in enumerate(closes):
            op = closes[i - 1] if i > 0 else cl
            hi = max(op, cl) * (1.0 + wick)
            lo = max(1e-8, min(op, cl) * (1.0 - wick))
            rows.append({
                "open": float(op),
                "high": float(hi),
                "low": float(lo),
                "close": float(cl),
                "volume": float(vols[i] if vols is not None else 100.0 + (i % 7) * 25.0),
            })
        return rows

    scenarios: list[dict[str, Any]] = []

    # 1. Constant price
    scenarios.append({
        "name": "constant_price",
        "tfMinutes": 15,
        "startMs": utc_midnight_base,
        "rows": [{"open": 100.0, "high": 100.0, "low": 100.0, "close": 100.0, "volume": 50.0} for _ in range(70)],
    })

    # 2. Monotonically increasing
    scenarios.append({
        "name": "monotonic_up",
        "tfMinutes": 15,
        "startMs": utc_midnight_base,
        "rows": from_closes([100.0 + i * 1.25 for i in range(80)], [200.0 + i * 5.0 for i in range(80)]),
    })

    # 3. Monotonically decreasing
    scenarios.append({
        "name": "monotonic_down",
        "tfMinutes": 15,
        "startMs": utc_midnight_base,
        "rows": from_closes([500.0 - i * 3.0 for i in range(80)], [300.0 - i * 2.0 for i in range(80)]),
    })

    # 4. Sideways oscillating + reversal
    side_closes = [100.0 + 3.5 * math.sin(i * 0.45) + (0.0 if i < 65 else (i - 64) * 1.8) for i in range(130)]
    scenarios.append({
        "name": "sideways_and_reversal",
        "tfMinutes": 15,
        "startMs": utc_midnight_base,
        "rows": from_closes(side_closes, [150.0 + 40.0 * math.cos(i * 0.3) for i in range(130)], wick=0.008),
    })

    # 5. Price gaps, long upper/lower wicks, zero-range candles, zero-volume candles, volume spikes
    edge_rows: list[dict[str, float]] = []
    px = 250.0
    for i in range(120):
        step = float(rng.normal(0.0, 2.2))
        op = max(10.0, px + (15.0 if i in (25, 55) else -14.0 if i == 40 else 0.0))
        cl = max(10.0, op + step)
        if i in (10, 35, 70):
            # zero-range candle
            edge_rows.append({"open": cl, "high": cl, "low": cl, "close": cl, "volume": 0.0 if i == 35 else 120.0})
        elif i in (18, 62):
            # long upper wick
            edge_rows.append({"open": op, "high": max(op, cl) + 18.0, "low": min(op, cl) - 0.1, "close": cl, "volume": 2500.0})
        elif i in (22, 78):
            # long lower wick
            edge_rows.append({"open": op, "high": max(op, cl) + 0.1, "low": max(1.0, min(op, cl) - 18.0), "close": cl, "volume": 1800.0})
        else:
            vol = 0.0 if i in (15, 16, 48) else (4000.0 if i in (30, 85) else float(round(50.0 + abs(rng.normal(80.0, 40.0)), 6)))
            hi = max(op, cl) + float(abs(rng.normal(0.8, 0.5)))
            lo = max(1.0, min(op, cl) - float(abs(rng.normal(0.8, 0.5))))
            edge_rows.append({"open": op, "high": hi, "low": lo, "close": cl, "volume": vol})
        px = cl
    scenarios.append({
        "name": "gaps_wicks_zero_range_zero_vol_spikes",
        "tfMinutes": 15,
        "startMs": utc_midnight_base,
        "rows": edge_rows,
    })

    # 6. Mixed volatility + UTC midnight spanning 3 UTC days
    mixed_closes = [1000.0]
    for i in range(1, 220):
        amp = 2.0 if i < 70 else (28.0 if i < 140 else 7.0)
        mixed_closes.append(max(20.0, mixed_closes[-1] + float(rng.normal(0.2, amp))))
    scenarios.append({
        "name": "mixed_volatility_utc_midnight",
        "tfMinutes": 15,
        "startMs": utc_midnight_base,
        "rows": from_closes(mixed_closes, [float(max(0.0, 400.0 + rng.normal(0, 180))) for _ in mixed_closes], wick=0.005),
    })

    # 7. Low-price fractional-volume & high-price BTC-scale
    low_closes = [0.00012 * (1.0 + 0.03 * math.sin(i * 0.25) + 0.002 * i) for i in range(90)]
    scenarios.append({
        "name": "low_price_fractional_volume",
        "tfMinutes": 5,
        "startMs": utc_midnight_base,
        "rows": from_closes(low_closes, [0.00015 * ((i % 9) + 1) for i in range(90)], wick=0.012),
    })

    high_closes = [95000.0 + 120.0 * math.sin(i * 0.3) + float(rng.normal(0, 35.0)) for i in range(120)]
    scenarios.append({
        "name": "high_price_btc_scale",
        "tfMinutes": 60,
        "startMs": utc_midnight_base,
        "rows": from_closes(high_closes, [12.345 + (i % 5) * 3.25 for i in range(120)], wick=0.004),
    })

    # 8. Short insufficient warm-up (< 10 and exact 14 / 20 boundary)
    scenarios.append({
        "name": "short_insufficient_warmup",
        "tfMinutes": 15,
        "startMs": utc_midnight_base,
        "rows": from_closes([100.0 + i * 0.7 for i in range(12)], wick=0.006),
    })
    scenarios.append({
        "name": "exact_warmup_boundary_15",
        "tfMinutes": 15,
        "startMs": utc_midnight_base,
        "rows": from_closes([100.0 + i * 0.8 * ((-1) ** (i // 4)) for i in range(15)], wick=0.006),
    })

    return scenarios


def generate_core_fixture(delta_mod: Any) -> dict[str, Any]:
    raw_scenarios = build_scenarios()
    scenario_entries = []

    for sc in raw_scenarios:
        tf = int(sc["tfMinutes"])
        df = make_df(sc["rows"], int(sc["startMs"]), tf, timeframe_attr=f"{tf}m" if tf < 60 else f"{tf // 60}h")
        c = df["close"]

        st_default = delta_mod.supertrend(df, 10, 3.0)
        st_alt = delta_mod.supertrend(df, 7, 2.5)
        bb_default = delta_mod.bollinger_bands(c, 20, 2.0)
        bb_alt = delta_mod.bollinger_bands(c, 10, 1.5)
        kc_default = delta_mod.keltner_channels(df, 20, 14, 1.5)
        kc_alt = delta_mod.keltner_channels(df, 15, 10, 2.0)
        adx_14 = delta_mod.adx(df, 14)
        adx_7 = delta_mod.adx(df, 7)
        macd_12 = delta_mod.macd(c, 12, 26, 9)
        macd_8 = delta_mod.macd(c, 8, 21, 5)
        dc_20 = delta_mod.donchian(df, 20)
        dc_10 = delta_mod.donchian(df, 10)
        obv_20 = delta_mod.obv(df, 20)
        obv_10 = delta_mod.obv(df, 10)
        cg_default = delta_mod.cost_gate(df, taker_fee=0.0005, gst_rate=0.18, slippage_bps=2.0, multiplier=2.0, atr_n=14)
        cg_alt = delta_mod.cost_gate(df, taker_fee=0.0002, gst_rate=0.0, slippage_bps=5.0, multiplier=1.5, atr_n=10)

        # Bar-count rolling 24h VWAP extracted directly via delta_mod.evaluate_custom_strategy('vwap_st_burst', ...)
        # Note: pass use_4h_trend=0 so no macro 4h series is needed on short/arbitrary scenarios.
        vwap_st_out = delta_mod.evaluate_custom_strategy("vwap_st_burst", {"use_4h_trend": 0, "cost_gate_mult": 0}, df)

        # Inline rolling computations used across the 29 custom & 7 built-in rules
        rng = (df["high"] - df["low"]).replace(0.0, np.nan)
        body_ratio = (c - df["open"]).abs() / rng
        upper_wick_ratio = (df["high"] - np.maximum(df["open"], c)) / rng
        lower_wick_ratio = (np.minimum(df["open"], c) - df["low"]) / rng

        bbw = bb_default["bb_bandwidth"]
        rolling_dict = {
            "bbwQ60Min50": clean_num_series(bbw.rolling(50, min_periods=50).quantile(0.60)),
            "bbwQ65Min25": clean_num_series(bbw.rolling(50, min_periods=25).quantile(0.65)),
            "bbwQ25_100": clean_num_series(bbw.rolling(100, min_periods=100).quantile(0.25)),
            "bbwShiftMin4_min1": clean_num_series(bbw.shift(1).rolling(4, min_periods=1).min()),
            "bbwShiftMin15_min3": clean_num_series(bbw.shift(1).rolling(15, min_periods=3).min()),
            "volMean3_min2": clean_num_series(df["volume"].shift(1).rolling(3, min_periods=2).mean()),
            "highRollingStd20": clean_num_series(c.rolling(20, min_periods=20).std(ddof=0)),
            "squeezeRecent6": clean_bool_series(
                ((bb_default["bb_upper"] < kc_default["kc_upper"]) & (bb_default["bb_lower"] > kc_default["kc_lower"]))
                .astype(float).shift(1).rolling(6, min_periods=6).max().fillna(0.0) > 0
            ),
            "bodyRatio": clean_num_series(body_ratio),
            "upperWickRatio": clean_num_series(upper_wick_ratio),
            "lowerWickRatio": clean_num_series(lower_wick_ratio),
        }

        outputs = {
            "sma20": clean_num_series(delta_mod.sma(c, 20)),
            "ema9": clean_num_series(delta_mod.ema(c, 9)),
            "ema21": clean_num_series(delta_mod.ema(c, 21)),
            "ema50": clean_num_series(delta_mod.ema(c, 50)),
            "rma14": clean_num_series(delta_mod.rma(c, 14)),
            "trueRange": clean_num_series(delta_mod.true_range(df)),
            "atr14": clean_num_series(delta_mod.atr(df, 14)),
            "atr7": clean_num_series(delta_mod.atr(df, 7)),
            "rsi14": clean_num_series(delta_mod.rsi(c, 14)),
            "rsi4": clean_num_series(delta_mod.rsi(c, 4)),
            "rsi7": clean_num_series(delta_mod.rsi(c, 7)),
            "adx14": {
                "plusDi": clean_num_series(adx_14["plus_di"]),
                "minusDi": clean_num_series(adx_14["minus_di"]),
                "adx": clean_num_series(adx_14["adx"]),
            },
            "adx7": {
                "plusDi": clean_num_series(adx_7["plus_di"]),
                "minusDi": clean_num_series(adx_7["minus_di"]),
                "adx": clean_num_series(adx_7["adx"]),
            },
            "supertrend10_3": {
                "supertrend": clean_num_series(st_default["supertrend"]),
                "stDirection": [None if pd.isna(x) else int(x) for x in st_default["st_direction"]],
                "stUpper": clean_num_series(st_default["st_upper"]),
                "stLower": clean_num_series(st_default["st_lower"]),
            },
            "supertrend7_25": {
                "supertrend": clean_num_series(st_alt["supertrend"]),
                "stDirection": [None if pd.isna(x) else int(x) for x in st_alt["st_direction"]],
                "stUpper": clean_num_series(st_alt["st_upper"]),
                "stLower": clean_num_series(st_alt["st_lower"]),
            },
            "bb20_2": {
                "bbMid": clean_num_series(bb_default["bb_mid"]),
                "bbUpper": clean_num_series(bb_default["bb_upper"]),
                "bbLower": clean_num_series(bb_default["bb_lower"]),
                "bbBandwidth": clean_num_series(bb_default["bb_bandwidth"]),
            },
            "bb10_15": {
                "bbMid": clean_num_series(bb_alt["bb_mid"]),
                "bbUpper": clean_num_series(bb_alt["bb_upper"]),
                "bbLower": clean_num_series(bb_alt["bb_lower"]),
                "bbBandwidth": clean_num_series(bb_alt["bb_bandwidth"]),
            },
            "kc20_14_15": {
                "kcMid": clean_num_series(kc_default["kc_mid"]),
                "kcUpper": clean_num_series(kc_default["kc_upper"]),
                "kcLower": clean_num_series(kc_default["kc_lower"]),
            },
            "kc15_10_2": {
                "kcMid": clean_num_series(kc_alt["kc_mid"]),
                "kcUpper": clean_num_series(kc_alt["kc_upper"]),
                "kcLower": clean_num_series(kc_alt["kc_lower"]),
            },
            "macd12_26_9": {
                "macd": clean_num_series(macd_12["macd"]),
                "macdSignal": clean_num_series(macd_12["macd_signal"]),
                "macdHist": clean_num_series(macd_12["macd_hist"]),
            },
            "macd8_21_5": {
                "macd": clean_num_series(macd_8["macd"]),
                "macdSignal": clean_num_series(macd_8["macd_signal"]),
                "macdHist": clean_num_series(macd_8["macd_hist"]),
            },
            "donchian20": {
                "dcHigh": clean_num_series(dc_20["dc_high"]),
                "dcLow": clean_num_series(dc_20["dc_low"]),
            },
            "donchian10": {
                "dcHigh": clean_num_series(dc_10["dc_high"]),
                "dcLow": clean_num_series(dc_10["dc_low"]),
            },
            "utcVwap": clean_num_series(delta_mod.vwap(df)),
            "rolling24hVwapMin4": clean_num_series(vwap_st_out["vwap"]),
            "obv20": {
                "obv": [float(x) for x in obv_20["obv"]],
                "obvEma": clean_num_series(obv_20["obv_ema"]),
            },
            "obv10": {
                "obv": [float(x) for x in obv_10["obv"]],
                "obvEma": clean_num_series(obv_10["obv_ema"]),
            },
            "rvol20": clean_num_series(delta_mod.rvol(df, 20)),
            "rvol5": clean_num_series(delta_mod.rvol(df, 5)),
            "costGateDefault": {
                "rawAtrRatio": clean_num_series(cg_default["raw_atr_ratio"]),
                "rtCostFrac": [float(x) for x in cg_default["rt_cost_frac"]],
                "allow": clean_bool_series(cg_default["allow"]),
            },
            "costGateAlt": {
                "rawAtrRatio": clean_num_series(cg_alt["raw_atr_ratio"]),
                "rtCostFrac": [float(x) for x in cg_alt["rt_cost_frac"]],
                "allow": clean_bool_series(cg_alt["allow"]),
            },
            "rolling": rolling_dict,
        }

        candles = df_to_candles(df, tf)
        scenario_entries.append({
            "name": sc["name"],
            "tfMinutes": tf,
            "candles": candles,
            "outputs": outputs,
        })

    inputs_payload = [{"name": s["name"], "tfMinutes": s["tfMinutes"], "candles": s["candles"]} for s in scenario_entries]
    outputs_payload = [{"name": s["name"], "outputs": s["outputs"]} for s in scenario_entries]

    return {
        "provenance": {
            "deltaCommit": EXPECTED_DELTA_COMMIT,
            "strategiesPySha256": EXPECTED_STRATEGIES_SHA256,
            "pythonVersion": sys.version.split()[0],
            "pandasVersion": pd.__version__,
            "numpyVersion": np.__version__,
            "generatorVersion": GENERATOR_VERSION,
            "fixtureSchemaVersion": FIXTURE_SCHEMA_VERSION,
            "inputSha256": canonical_hash(inputs_payload),
            "outputSha256": canonical_hash(outputs_payload),
        },
        "scenarios": scenario_entries,
    }


def generate_macro_fixture(delta_mod: Any) -> dict[str, Any]:
    # Build > 220 complete 4h bars aligned strictly on UTC 4h boundaries + 1 incomplete trailing 4h bar in 1m source.
    day_ms = 86_400_000
    start_ms = (1_740_000_000_000 // day_ms) * day_ms
    num_complete_4h = 225
    # Generate synthetic 15m base bars (16 bars per 4h) plus exact 1m for timeframe checks?
    # Better: generate 60m bars across all 225*4 = 900h plus genuine 4h bars, AND for each of the 9 timeframes generate aligned tail windows over a rich >= 225 closed 4h history.
    four_h_rows: list[dict[str, float]] = []
    px = 42000.0
    for i in range(num_complete_4h):
        # Smooth upward then downward trend across >200 bars so EMA50/100/200 cross over realistically
        delta = 45.0 * math.sin(i * 0.04) + (28.0 if i < 160 else -65.0)
        op = px
        cl = max(100.0, px + delta)
        hi = max(op, cl) + 35.0
        lo = min(op, cl) - 35.0
        four_h_rows.append({"open": op, "high": hi, "low": lo, "close": cl, "volume": 1000.0 + (i % 9) * 120.0})
        px = cl
    df_4h = make_df(four_h_rows, start_ms, 240, timeframe_attr="4h")
    candles_4h = df_to_candles(df_4h, 240)

    # Also construct a divisible 1h series over the exact same window PLUS 2 trailing hours (incomplete 4h bucket)
    one_h_rows: list[dict[str, float]] = []
    for i, r in enumerate(four_h_rows):
        for q in range(4):
            seg_open = r["open"] + (r["close"] - r["open"]) * (q / 4.0)
            seg_close = r["open"] + (r["close"] - r["open"]) * ((q + 1) / 4.0)
            seg_high = max(seg_open, seg_close) + (35.0 if q == 1 else 8.0)
            seg_low = min(seg_open, seg_close) - (35.0 if q == 2 else 8.0)
            one_h_rows.append({"open": seg_open, "high": seg_high, "low": seg_low, "close": seg_close, "volume": r["volume"] / 4.0})
    # Add 2 incomplete trailing 1h bars (not a full 4h bucket!)
    last_close = one_h_rows[-1]["close"]
    one_h_rows.append({"open": last_close, "high": last_close + 50.0, "low": last_close - 10.0, "close": last_close + 25.0, "volume": 200.0})
    one_h_rows.append({"open": last_close + 25.0, "high": last_close + 60.0, "low": last_close + 5.0, "close": last_close + 40.0, "volume": 210.0})

    df_1h = make_df(one_h_rows, start_ms, 60, timeframe_attr="1h")
    reg_1h_agg = delta_mod._closed_4h_regime(df_1h, ema_custom=100, bars_4h=None)
    reg_1h_custom50 = delta_mod._closed_4h_regime(df_1h, ema_custom=50, bars_4h=df_4h)
    tf4h_1h = delta_mod.trend_filter_4h(df_1h, df_4h, 60)

    # Evaluate trend_filter_4h and _closed_4h_regime across all 9 timeframes covering boundary 4h close timestamps.
    # Anchor strategy slices starting at closed 4h bar #207 (`49680m` divides all 9 TFs incl. 45m & 4h cleanly).
    anchor_4h_idx = 207
    anchor_ms = start_ms + anchor_4h_idx * 240 * 60_000
    tf_cases: list[dict[str, Any]] = []
    for tf_min, tf_label in [(1, "1m"), (3, "3m"), (5, "5m"), (15, "15m"), (30, "30m"), (45, "45m"), (60, "1h"), (120, "2h"), (240, "4h")]:
        bars_count = max(12, math.ceil((16 * 60) / tf_min))
        rows = []
        cur = 41500.0
        for j in range(bars_count):
            nxt = cur + 15.0 * math.cos(j * 0.2)
            rows.append({"open": cur, "high": max(cur, nxt) + 6.0, "low": min(cur, nxt) - 6.0, "close": nxt, "volume": 50.0 + j})
            cur = nxt
        df_tf = make_df(rows, anchor_ms, tf_min, timeframe_attr=tf_label)
        t_filter = delta_mod.trend_filter_4h(df_tf, df_4h, tf_min)
        c_regime = delta_mod._closed_4h_regime(df_tf, ema_custom=100, bars_4h=df_4h)
        tf_cases.append({
            "tfMinutes": tf_min,
            "tfLabel": tf_label,
            "candles": df_to_candles(df_tf, tf_min),
            "trendFilter4h": {
                "close4h": clean_num_series(t_filter["close_4h"]),
                "ema50_4h": clean_num_series(t_filter["ema50_4h"]),
                "ema200_4h": clean_num_series(t_filter["ema200_4h"]),
                "allowLong": clean_bool_series(t_filter["allow_long"]),
                "allowShort": clean_bool_series(t_filter["allow_short"]),
            },
            "closed4hRegime": {
                "close4h": clean_num_series(c_regime["close_4h"]),
                "ema50_4h": clean_num_series(c_regime["ema50_4h"]),
                "ema100_4h": clean_num_series(c_regime["ema100_4h"]),
                "ema200_4h": clean_num_series(c_regime["ema200_4h"]),
                "allowLong200": clean_bool_series(c_regime["allow_long_200"]),
                "allowShort200": clean_bool_series(c_regime["allow_short_200"]),
                "allowLong100": clean_bool_series(c_regime["allow_long_100"]),
                "allowShort100": clean_bool_series(c_regime["allow_short_100"]),
            },
        })

    inputs_payload = {"bars4h": candles_4h, "bars1h": df_to_candles(df_1h, 60), "tfCases": [{"tf": t["tfLabel"], "candles": t["candles"]} for t in tf_cases]}
    outputs_payload = {
        "oneH": {
            "allowLong200": clean_bool_series(reg_1h_agg["allow_long_200"]),
            "allowShort200": clean_bool_series(reg_1h_agg["allow_short_200"]),
            "allowLong100": clean_bool_series(reg_1h_agg["allow_long_100"]),
            "allowShort100": clean_bool_series(reg_1h_agg["allow_short_100"]),
            "custom50AllowLong100": clean_bool_series(reg_1h_custom50["allow_long_100"]),
            "trendFilterAllowLong": clean_bool_series(tf4h_1h["allow_long"]),
        },
        "tfCases": [{"tf": t["tfLabel"], "trendFilter4h": t["trendFilter4h"], "closed4hRegime": t["closed4hRegime"]} for t in tf_cases],
    }

    return {
        "provenance": {
            "deltaCommit": EXPECTED_DELTA_COMMIT,
            "strategiesPySha256": EXPECTED_STRATEGIES_SHA256,
            "pythonVersion": sys.version.split()[0],
            "pandasVersion": pd.__version__,
            "numpyVersion": np.__version__,
            "generatorVersion": GENERATOR_VERSION,
            "fixtureSchemaVersion": FIXTURE_SCHEMA_VERSION,
            "inputSha256": canonical_hash(inputs_payload),
            "outputSha256": canonical_hash(outputs_payload),
        },
        "bars4h": candles_4h,
        "bars1h": df_to_candles(df_1h, 60),
        "oneHOutputs": {
            "regAgg": {
                "close4h": clean_num_series(reg_1h_agg["close_4h"]),
                "ema50_4h": clean_num_series(reg_1h_agg["ema50_4h"]),
                "ema100_4h": clean_num_series(reg_1h_agg["ema100_4h"]),
                "ema200_4h": clean_num_series(reg_1h_agg["ema200_4h"]),
                "allowLong200": clean_bool_series(reg_1h_agg["allow_long_200"]),
                "allowShort200": clean_bool_series(reg_1h_agg["allow_short_200"]),
                "allowLong100": clean_bool_series(reg_1h_agg["allow_long_100"]),
                "allowShort100": clean_bool_series(reg_1h_agg["allow_short_100"]),
            },
            "regCustom50": {
                "ema100_4h": clean_num_series(reg_1h_custom50["ema100_4h"]),
                "allowLong100": clean_bool_series(reg_1h_custom50["allow_long_100"]),
                "allowShort100": clean_bool_series(reg_1h_custom50["allow_short_100"]),
            },
            "trendFilter": {
                "close4h": clean_num_series(tf4h_1h["close_4h"]),
                "ema50_4h": clean_num_series(tf4h_1h["ema50_4h"]),
                "ema200_4h": clean_num_series(tf4h_1h["ema200_4h"]),
                "allowLong": clean_bool_series(tf4h_1h["allow_long"]),
                "allowShort": clean_bool_series(tf4h_1h["allow_short"]),
            },
        },
        "tfCases": tf_cases,
    }


def generate_ewm_missing_fixture(delta_mod: Any) -> dict[str, Any]:
    """Generate EWM missing-value parity fixtures directly from Python Pandas & normalized EWM recurrence."""
    def analytical_norm_seeded(vals: list[float | None], period: int, alpha: float) -> list[float | None]:
        out: list[float | None] = [None] * len(vals)
        valid_positions = [i for i, x in enumerate(vals) if x is not None and math.isfinite(x)]
        if len(valid_positions) < period:
            return out
        first = valid_positions[0]
        seed_idx = first + period - 1
        seg = [vals[i] for i in range(first, seed_idx + 1) if vals[i] is not None]
        if not seg:
            return out
        w = sum(seg) / len(seg)
        out[seed_idx] = w
        gap = 0
        for i in range(seed_idx + 1, len(vals)):
            v = vals[i]
            if v is not None and math.isfinite(v):
                if gap == 0:
                    w = alpha * v + (1.0 - alpha) * w
                else:
                    d = (1.0 - alpha) ** (gap + 1)
                    w = (d * w + alpha * v) / (d + alpha)
                    gap = 0
                out[i] = w
            else:
                gap += 1
                out[i] = w
        return out

    cases: list[dict[str, Any]] = [
        {"name": "alpha_0_5_one_internal_null", "values": [1.0, 1.0, None, 3.0], "period": 2, "alpha": 0.5},
        {"name": "alpha_0_5_multi_gap_and_resume", "values": [1.0, 1.0, None, None, 3.0, 5.0, None, 7.0], "period": 2, "alpha": 0.5},
        {"name": "alpha_0_5_leading_and_trailing_nulls", "values": [None, None, 10.0, 20.0, None, 50.0, 60.0, None], "period": 3, "alpha": 0.5},
        {"name": "ema_3_alpha_0_5_multi_gaps", "values": [10.0, 12.0, 14.0, None, 18.0, None, None, 22.0, 24.0], "period": 3, "alpha": 2.0 / 4.0},
        {"name": "rma_2_alpha_0_5_multi_gaps", "values": [100.0, 104.0, None, 112.0, None, None, 124.0, 128.0], "period": 2, "alpha": 1.0 / 2.0},
        {"name": "ema_9_repeated_gaps", "values": [None, 100.0, 101.0, 102.0, 103.0, 104.0, 105.0, 106.0, 107.0, 108.0, None, 112.0, None, None, 120.0, 122.0, None], "period": 9, "alpha": 2.0 / 10.0},
        {"name": "wilder_14_multi_gap", "values": [float(10 + i) if i not in (16, 17, 20, 21, 22) else None for i in range(28)], "period": 14, "alpha": 1.0 / 14.0},
        {"name": "ema_20_gaps", "values": [float(50 + i * 2) if i not in (22, 23, 27) else None for i in range(32)], "period": 20, "alpha": 2.0 / 21.0},
        {"name": "ema_21_gaps", "values": [float(80 + i * 1.5) if i not in (24, 28, 29) else None for i in range(35)], "period": 21, "alpha": 2.0 / 22.0},
        {"name": "ema_50_gaps", "values": [float(200 + i) if i not in (52, 55, 56, 60) else None for i in range(65)], "period": 50, "alpha": 2.0 / 51.0},
        {"name": "ema_200_gaps", "values": [float(1000 + i * 0.5) if i not in (202, 205, 206, 207) else None for i in range(215)], "period": 200, "alpha": 2.0 / 201.0},
    ]

    entries: list[dict[str, Any]] = []
    for case in cases:
        vals = case["values"]
        period = int(case["period"])
        alpha = float(case["alpha"])
        s = pd.Series([np.nan if v is None else float(v) for v in vals], dtype=float)
        py_seeded = clean_num_series(delta_mod._seeded_ewm(s, period, alpha).tolist())
        py_first = clean_num_series(s.ewm(alpha=alpha, adjust=False, ignore_na=False, min_periods=period).mean().tolist())
        norm_seeded = analytical_norm_seeded(vals, period, alpha)
        matches_norm = all(
            (a is None and b is None) or (a is not None and b is not None and abs(a - b) <= 1e-11)
            for a, b in zip(py_seeded, norm_seeded)
        )
        entries.append({
            "name": case["name"],
            "values": vals,
            "period": period,
            "alpha": alpha,
            "expectedNormalizedSeeded": norm_seeded,
            "pandas306Seeded": py_seeded,
            "pandas306FirstValue": py_first,
            "matchesNormalizedEwm": matches_norm,
        })

    first_val_cases = []
    for span in (3, 10, 20):
        vals = [None if i in (0, span + 2, span + 3) else float(100 + i * 5) for i in range(span + 10)]
        s = pd.Series([np.nan if v is None else float(v) for v in vals], dtype=float)
        py_fv = clean_num_series(s.ewm(span=span, adjust=False, min_periods=span, ignore_na=False).mean().tolist())
        first_val_cases.append({"name": f"obv_first_val_span_{span}", "span": span, "values": vals, "expectedFirstValue": py_fv})

    # Direct Python strategy-helper checks (EMA 3, RMA 2, RSI 2 with gaps, MACD(3,6,3), OBV EMA span 3)
    gap_closes = pd.Series([100.0, 102.0, 101.0, 104.0, np.nan, 107.0, 105.0, np.nan, np.nan, 111.0, 110.0, 113.0], dtype=float)
    cont_closes = pd.Series([100.0, 102.0, 101.0, 104.0, 103.5, 107.0, 105.0, 105.0, 108.0, 111.0, 110.0, 113.0], dtype=float)
    idx_15m = pd.date_range("2024-01-01", periods=len(cont_closes), freq="15min", tz="UTC")
    cont_arr = cont_closes.to_numpy()
    cont_df = pd.DataFrame({
        "open": cont_arr - 0.5,
        "high": cont_arr + 1.0,
        "low": cont_arr - 1.0,
        "close": cont_arr,
        "volume": [100.0 + i * 10.0 for i in range(len(cont_arr))],
    }, index=idx_15m)
    macd_df = delta_mod.macd(cont_closes, 3, 6, 3)
    obv_df = delta_mod.obv(cont_df, 3)

    return {
        "provenance": {
            "deltaCommit": EXPECTED_DELTA_COMMIT,
            "strategiesPySha256": EXPECTED_STRATEGIES_SHA256,
            "pythonVersion": sys.version.split()[0],
            "pandasVersion": pd.__version__,
            "numpyVersion": np.__version__,
            "generatorVersion": GENERATOR_VERSION,
            "fixtureSchemaVersion": "DELTA_EWM_MISSING_PARITY_V2",
        },
        "seededCases": entries,
        "firstValueCases": first_val_cases,
        "helperOracleCases": {
            "gapCloses": [None if pd.isna(v) else float(v) for v in gap_closes.tolist()],
            "contCandles": df_to_candles(cont_df, 15),
            "ema3Gap": clean_num_series(delta_mod.ema(gap_closes, 3).tolist()),
            "rma2Gap": clean_num_series(delta_mod.rma(gap_closes, 2).tolist()),
            "rsi2Cont": clean_num_series(delta_mod.rsi(cont_closes, 2).tolist()),
            "macd3_6_3": {
                "macd": clean_num_series(macd_df["macd"].tolist()),
                "macdSignal": clean_num_series(macd_df["macd_signal"].tolist()),
                "macdHist": clean_num_series(macd_df["macd_hist"].tolist()),
            },
            "obvEma3": clean_num_series(obv_df["obv_ema"].tolist()),
        },
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    delta_mod = load_pinned_strategies()

    core = generate_core_fixture(delta_mod)
    macro = generate_macro_fixture(delta_mod)
    ewm_missing = generate_ewm_missing_fixture(delta_mod)

    core_path = OUT_DIR / "core-scenarios.json"
    macro_path = OUT_DIR / "macro-alignment.json"
    ewm_path = OUT_DIR / "ewm-missing-values.json"
    core_bytes = json.dumps(core, indent=2, allow_nan=False).encode("utf-8") + b"\n"
    macro_bytes = json.dumps(macro, indent=2, allow_nan=False).encode("utf-8") + b"\n"
    ewm_bytes = json.dumps(ewm_missing, indent=2, allow_nan=False).encode("utf-8") + b"\n"
    core_path.write_bytes(core_bytes)
    macro_path.write_bytes(macro_bytes)
    ewm_path.write_bytes(ewm_bytes)

    print(f"CORE_FIXTURE={core_path} bytes={len(core_bytes)} sha256={sha256_bytes(core_bytes)}")
    print(f"MACRO_FIXTURE={macro_path} bytes={len(macro_bytes)} sha256={sha256_bytes(macro_bytes)}")
    print(f"EWM_FIXTURE={ewm_path} bytes={len(ewm_bytes)} sha256={sha256_bytes(ewm_bytes)}")
    print(f"PROVENANCE commit={EXPECTED_DELTA_COMMIT} py={sys.version.split()[0]} pd={pd.__version__} np={np.__version__}")


if __name__ == "__main__":
    main()

/* Offline, zero-CDN HTML5 Canvas candlestick & strategy overlay chart. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    const mod = factory();
    root.ResearchChart = mod;
    if (root.window && root.window !== root) root.window.ResearchChart = mod;
  }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const EXIT_COLORS = {
    TAKE_PROFIT: '#4bd6b7',
    BREAKEVEN: '#7caaed',
    TRAILING_STOP: '#f2b861',
    STOP_LOSS: '#ee7482',
    LIQUIDATION: '#e879f9',
    DAILY: '#f97316',
    XSIG: '#c084fc',
    TARGET_CHANGE: '#94a3b8',
    SIGNAL_EXIT: '#94a3b8',
    END_OF_DATA: '#8b9aae',
  };

  function h(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function fmtNum(val, digits = 2) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
    return Number(val).toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits });
  }

  function fmtPrice(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '—';
    return fmtNum(num, Math.abs(num) < 10 ? 4 : 2);
  }

  function fmtTime(ms, timezone) {
    const d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return '—';
    try {
      return d.toLocaleString('en-IN', {
        timeZone: timezone || 'Asia/Calcutta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return d.toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function clampWindow(total, startIdx, endIdx) {
    if (total <= 0) return { startIdx: 0, endIdx: 0 };
    const minSpan = Math.min(total, 12);
    let span = Math.max(minSpan, Math.min(total, endIdx - startIdx));
    let s = Math.max(0, Math.min(total - span, Math.round(startIdx)));
    let e = Math.min(total, s + span);
    if (e - s < minSpan) s = Math.max(0, e - minSpan);
    return { startIdx: s, endIdx: e };
  }

  function createChartState(payload, options) {
    const candles = Array.isArray(payload?.candles) ? payload.candles : [];
    const total = candles.length;
    const defaultBars = Math.min(total, Math.max(12, Number(options?.initialBars || 140)));
    const initial = clampWindow(total, Math.max(0, total - defaultBars), total);
    return {
      payload: payload || { candles: [], overlays: [], markers: [], tradeLines: [] },
      candles,
      overlays: Array.isArray(payload?.overlays) ? payload.overlays : [],
      markers: Array.isArray(payload?.markers) ? payload.markers : [],
      tradeLines: Array.isArray(payload?.tradeLines) ? payload.tradeLines : [],
      startIdx: initial.startIdx,
      endIdx: initial.endIdx,
      hiddenOverlays: new Set(options?.hiddenOverlays || []),
      showTradeLines: options?.showTradeLines !== false,
      hoverIdx: -1,
      fullscreen: false,
      timezone: options?.timezone || 'Asia/Calcutta',
    };
  }

  function computeViewport(state) {
    const total = state.candles.length;
    if (!total) {
      return {
        candles: [],
        startIdx: 0,
        endIdx: 0,
        priceLo: 0,
        priceHi: 1,
        volMax: 1,
        oscOverlays: [],
        priceOverlays: [],
        oscLo: 0,
        oscHi: 100,
        markers: [],
        tradeLines: [],
      };
    }
    const win = clampWindow(total, state.startIdx, state.endIdx);
    const slice = state.candles.slice(win.startIdx, win.endIdx);
    const firstMs = slice[0].timeMs;
    const lastMs = slice[slice.length - 1].timeMs;

    const visibleOverlays = state.overlays.filter(o => !state.hiddenOverlays.has(o.id));
    const priceOverlays = visibleOverlays.filter(o => o.pane !== 'OSCILLATOR');
    const oscOverlays = visibleOverlays.filter(o => o.pane === 'OSCILLATOR');

    const visibleMarkers = state.markers.filter(m => m.timeMs >= firstMs && m.timeMs <= lastMs);
    const visibleTradeLines = state.showTradeLines
      ? state.tradeLines.filter(t => t.exitTimeMs >= firstMs && t.entryTimeMs <= lastMs)
      : [];

    let pMin = Infinity;
    let pMax = -Infinity;
    let vMax = 1;
    for (const c of slice) {
      if (Number(c.low) < pMin) pMin = Number(c.low);
      if (Number(c.high) > pMax) pMax = Number(c.high);
      if (Number(c.volume) > vMax) vMax = Number(c.volume);
    }
    for (const ov of priceOverlays) {
      for (let i = win.startIdx; i < win.endIdx; i++) {
        const pt = ov.points?.[i];
        if (pt && pt.value !== null && pt.value !== undefined && Number.isFinite(Number(pt.value))) {
          const val = Number(pt.value);
          if (val < pMin) pMin = val;
          if (val > pMax) pMax = val;
        }
      }
    }
    for (const tl of visibleTradeLines) {
      for (const lv of [tl.stopPrice, tl.takeProfitPrice, tl.breakevenPrice, tl.trailingStopPrice]) {
        if (lv !== null && lv !== undefined && Number.isFinite(Number(lv))) {
          const val = Number(lv);
          // Only expand axis for reasonably near stops/targets so distant levels do not flatten candles.
          if (val >= pMin * 0.5 && val <= pMax * 1.5) {
            if (val < pMin) pMin = val;
            if (val > pMax) pMax = val;
          }
        }
      }
    }
    if (!Number.isFinite(pMin) || !Number.isFinite(pMax)) {
      pMin = 0;
      pMax = 1;
    }
    const pPad = (pMax - pMin) * 0.08 || Math.abs(pMax) * 0.01 || 1;

    let oscLo = Infinity;
    let oscHi = -Infinity;
    for (const ov of oscOverlays) {
      for (let i = win.startIdx; i < win.endIdx; i++) {
        const pt = ov.points?.[i];
        if (pt && pt.value !== null && pt.value !== undefined && Number.isFinite(Number(pt.value))) {
          const val = Number(pt.value);
          if (val < oscLo) oscLo = val;
          if (val > oscHi) oscHi = val;
        }
      }
    }
    if (!Number.isFinite(oscLo) || !Number.isFinite(oscHi)) {
      oscLo = 0;
      oscHi = 100;
    } else {
      const oPad = (oscHi - oscLo) * 0.1 || 1;
      oscLo -= oPad;
      oscHi += oPad;
    }

    return {
      candles: slice,
      startIdx: win.startIdx,
      endIdx: win.endIdx,
      priceLo: pMin - pPad,
      priceHi: pMax + pPad,
      volMax: vMax,
      priceOverlays,
      oscOverlays,
      oscLo,
      oscHi,
      markers: visibleMarkers,
      tradeLines: visibleTradeLines,
    };
  }

  function formatTooltipData(state, absIdx) {
    if (absIdx < 0 || absIdx >= state.candles.length) return null;
    const candle = state.candles[absIdx];
    const overlayValues = state.overlays
      .filter(o => !state.hiddenOverlays.has(o.id))
      .map(o => {
        const val = o.points?.[absIdx]?.value;
        return val === null || val === undefined || !Number.isFinite(Number(val))
          ? null
          : { id: o.id, label: o.label, colorHint: o.colorHint, value: Number(val) };
      })
      .filter(Boolean);

    const stepMs = state.candles.length > 1
      ? Math.max(60_000, state.candles[1].timeMs - state.candles[0].timeMs)
      : 900_000;
    const nearbyMarkers = state.markers.filter(m => m.timeMs >= candle.timeMs && m.timeMs < candle.timeMs + stepMs);
    return {
      timeLabel: fmtTime(candle.timeMs, state.timezone),
      open: fmtPrice(candle.open),
      high: fmtPrice(candle.high),
      low: fmtPrice(candle.low),
      close: fmtPrice(candle.close),
      volume: fmtNum(candle.volume, 2),
      bullish: Number(candle.close) >= Number(candle.open),
      overlayValues,
      markers: nearbyMarkers,
    };
  }

  function findBarIndexByTime(candles, startIdx, endIdx, timeMs) {
    if (startIdx >= endIdx) return startIdx;
    let bestIdx = startIdx;
    let bestDist = Infinity;
    for (let i = startIdx; i < endIdx; i++) {
      const dist = Math.abs(candles[i].timeMs - timeMs);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function renderHtmlShell(state, t) {
    const tr = typeof t === 'function' ? t : s => s;
    const meta = state.payload || {};
    const pair = meta.pair || '—';
    const tf = meta.timeframe || '';
    const strat = meta.strategy || '';
    const pills = state.overlays.map(ov => {
      const active = !state.hiddenOverlays.has(ov.id);
      return `<button type="button" class="rc-pill ${active ? 'active' : ''}" data-chart-overlay="${h(ov.id)}" aria-pressed="${active}"><i style="background:${h(ov.colorHint || '#7caaed')}"></i>${h(ov.label || ov.id)}</button>`;
    }).join('');

    return `<div class="rc-shell ${state.fullscreen ? 'rc-fullscreen' : ''}" data-rc-root>
      <div class="rc-toolbar">
        <div class="rc-meta">
          <strong>${h(pair)}</strong>
          ${tf ? `<span class="pill blue">${h(tf)}</span>` : ''}
          ${strat ? `<span class="pill">${h(strat)}</span>` : ''}
          ${meta.window?.downsampled ? `<span class="pill amber">${h(meta.window.returnedBars)}/${h(meta.window.totalBars)} bars</span>` : ''}
        </div>
        <div class="rc-actions">
          <button type="button" data-chart-ctrl="zoom-in" title="${h(tr('Zoom In'))}">+</button>
          <button type="button" data-chart-ctrl="zoom-out" title="${h(tr('Zoom Out'))}">−</button>
          <button type="button" data-chart-ctrl="pan-left" title="Pan left">←</button>
          <button type="button" data-chart-ctrl="pan-right" title="Pan right">→</button>
          <button type="button" data-chart-ctrl="reset">${h(tr('Reset View'))}</button>
          <button type="button" data-chart-ctrl="trade-lines" class="${state.showTradeLines ? 'active' : ''}" aria-pressed="${state.showTradeLines}">${h(tr('Trade Lines'))}</button>
          <button type="button" data-chart-ctrl="fullscreen">${h(tr(state.fullscreen ? 'Exit Expand' : 'Expand'))}</button>
        </div>
      </div>
      <div class="rc-legend">${pills || `<span class="small muted">${h(tr('Candlestick Chart'))}</span>`}</div>
      <div class="rc-stage">
        <canvas class="rc-canvas" tabindex="0" aria-label="${h(pair)} ${h(tr('Candlestick Chart'))}"></canvas>
        <div class="rc-tooltip" hidden></div>
      </div>
      <div class="rc-caption">
        <span data-rc-range></span>
        <span class="small muted">Wheel: zoom · Drag: pan · Hover / Arrows: inspect · SL/TP/BE/Liq lines</span>
      </div>
    </div>`;
  }

  function mount(container, payload, options) {
    if (!container) return { destroy() {} };
    const tr = typeof options?.t === 'function' ? options.t : s => s;

    if (!payload || !Array.isArray(payload.candles) || payload.candles.length === 0) {
      container.innerHTML = `<div class="empty"><h2>${h(tr('Candlestick Chart'))}</h2><p>Run or select a backtest to load closed-candle price action, overlays, and trade markers.</p></div>`;
      return {
        state: createChartState(payload, options),
        destroy() {},
        update() {},
      };
    }

    const state = createChartState(payload, options);
    container.innerHTML = renderHtmlShell(state, tr);

    const shell = container.querySelector?.('[data-rc-root]') || null;
    const canvas = container.querySelector?.('.rc-canvas') || null;
    const tooltip = container.querySelector?.('.rc-tooltip') || null;
    const rangeLabel = container.querySelector?.('[data-rc-range]') || null;

    let rafId = null;
    let dragging = false;
    let dragStartX = 0;
    let dragStartIdx = 0;
    let dragEndIdx = 0;
    let destroyed = false;

    function drawNow() {
      rafId = null;
      if (destroyed) return;
      const vp = computeViewport(state);
      if (rangeLabel && vp.candles.length) {
        rangeLabel.textContent = `${fmtTime(vp.candles[0].timeMs, state.timezone)} – ${fmtTime(vp.candles[vp.candles.length - 1].timeMs, state.timezone)} · ${vp.candles.length} / ${state.candles.length} bars`;
      }

      const ctx = typeof canvas?.getContext === 'function' ? canvas.getContext('2d') : null;
      if (!ctx) return;

      const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? Math.min(2, window.devicePixelRatio) : 1;
      const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { width: 920, height: 420 };
      const width = Math.max(320, Math.round(rect.width || 920));
      const hasOsc = vp.oscOverlays.length > 0;
      const height = state.fullscreen ? Math.max(500, Math.round(rect.height || 560)) : hasOsc ? 480 : 380;

      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.save();
      ctx.scale(dpr, dpr);

      // Background
      ctx.fillStyle = '#0c141f';
      ctx.fillRect(0, 0, width, height);

      const left = 12;
      const right = 78;
      const top = 16;
      const bottom = 26;
      const plotW = Math.max(60, width - left - right);
      const oscHeight = hasOsc ? 96 : 0;
      const oscGap = hasOsc ? 18 : 0;
      const priceBottom = height - bottom - oscHeight - oscGap;
      const priceH = Math.max(100, priceBottom - top);
      const count = vp.candles.length;
      const step = plotW / Math.max(1, count);
      const xAt = relIdx => left + step * (relIdx + 0.5);
      const yPrice = val => top + ((vp.priceHi - Number(val)) / Math.max(1e-9, vp.priceHi - vp.priceLo)) * priceH;

      // Grid lines
      ctx.strokeStyle = '#1e2c3e';
      ctx.lineWidth = 1;
      ctx.fillStyle = '#8b9aae';
      ctx.font = '10px Consolas, monospace';
      for (let g = 0; g <= 4; g++) {
        const val = vp.priceLo + ((vp.priceHi - vp.priceLo) * g) / 4;
        const yy = Math.round(yPrice(val)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(left, yy);
        ctx.lineTo(width - right, yy);
        ctx.stroke();
        ctx.fillText(fmtPrice(val), width - right + 6, yy + 3);
      }

      // Volume histogram inside lower 18% of price pane
      const volHMax = priceH * 0.18;
      for (let i = 0; i < count; i++) {
        const c = vp.candles[i];
        const barW = Math.max(1.5, step * 0.58);
        const xx = xAt(i) - barW / 2;
        const vh = (Number(c.volume) / Math.max(1e-9, vp.volMax)) * volHMax;
        ctx.fillStyle = Number(c.close) >= Number(c.open) ? 'rgba(75,214,183,0.18)' : 'rgba(238,116,130,0.18)';
        ctx.fillRect(xx, priceBottom - vh, barW, vh);
      }

      // Trade protective price lines (SL/TP/BE/TSL/Liquidation)
      if (vp.tradeLines.length) {
        const lineSpecs = [
          ['stopPrice', '#ee7482', [4, 3]],
          ['takeProfitPrice', '#4bd6b7', [4, 3]],
          ['breakevenPrice', '#7caaed', [2, 2]],
          ['trailingStopPrice', '#f2b861', [2, 2]],
          ['liquidationPrice', '#e879f9', [1, 3]],
        ];
        for (const tl of vp.tradeLines) {
          const i1 = findBarIndexByTime(state.candles, vp.startIdx, vp.endIdx, tl.entryTimeMs) - vp.startIdx;
          const i2 = findBarIndexByTime(state.candles, vp.startIdx, vp.endIdx, tl.exitTimeMs) - vp.startIdx;
          const x1 = xAt(Math.max(0, i1));
          const x2 = Math.max(x1 + step * 0.4, xAt(Math.min(count - 1, i2)));
          for (const [key, color, dash] of lineSpecs) {
            const level = tl[key];
            if (level === null || level === undefined || !Number.isFinite(Number(level))) continue;
            const yy = yPrice(Number(level));
            if (yy < top - 4 || yy > priceBottom + 4) continue;
            ctx.save();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.2;
            ctx.setLineDash(dash);
            ctx.beginPath();
            ctx.moveTo(x1, yy);
            ctx.lineTo(x2, yy);
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      // Candlesticks
      const bodyW = Math.max(1.5, Math.min(18, step * 0.62));
      for (let i = 0; i < count; i++) {
        const c = vp.candles[i];
        const bull = Number(c.close) >= Number(c.open);
        const color = bull ? '#4bd6b7' : '#ee7482';
        const xx = xAt(i);
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xx, yPrice(c.high));
        ctx.lineTo(xx, yPrice(c.low));
        ctx.stroke();

        const yOpen = yPrice(c.open);
        const yClose = yPrice(c.close);
        const rectY = Math.min(yOpen, yClose);
        const rectH = Math.max(1.5, Math.abs(yOpen - yClose));
        ctx.fillRect(xx - bodyW / 2, rectY, bodyW, rectH);
      }

      // Price overlays
      for (const ov of vp.priceOverlays) {
        ctx.save();
        ctx.strokeStyle = ov.colorHint || '#7caaed';
        ctx.lineWidth = ov.kind === 'SUPERTREND' ? 2 : 1.5;
        ctx.beginPath();
        let active = false;
        for (let i = 0; i < count; i++) {
          const val = ov.points?.[vp.startIdx + i]?.value;
          if (val === null || val === undefined || !Number.isFinite(Number(val))) {
            active = false;
            continue;
          }
          const xx = xAt(i);
          const yy = yPrice(Number(val));
          if (!active) {
            ctx.moveTo(xx, yy);
            active = true;
          } else {
            ctx.lineTo(xx, yy);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // Entry/exit markers
      for (const m of vp.markers) {
        const relIdx = findBarIndexByTime(state.candles, vp.startIdx, vp.endIdx, m.timeMs) - vp.startIdx;
        if (relIdx < 0 || relIdx >= count) continue;
        const xx = xAt(relIdx);
        const bar = vp.candles[relIdx];
        if (m.kind === 'ENTRY') {
          const isLong = m.side === 'LONG';
          const yy = isLong ? yPrice(bar.low) + 12 : yPrice(bar.high) - 12;
          ctx.fillStyle = isLong ? '#4bd6b7' : '#ee7482';
          ctx.beginPath();
          if (isLong) {
            ctx.moveTo(xx, yy - 7);
            ctx.lineTo(xx - 5, yy + 3);
            ctx.lineTo(xx + 5, yy + 3);
          } else {
            ctx.moveTo(xx, yy + 7);
            ctx.lineTo(xx - 5, yy - 3);
            ctx.lineTo(xx + 5, yy - 3);
          }
          ctx.closePath();
          ctx.fill();
        } else {
          const yy = m.side === 'LONG' ? yPrice(bar.high) - 10 : yPrice(bar.low) + 10;
          ctx.fillStyle = EXIT_COLORS[m.exitReason] || '#8b9aae';
          ctx.beginPath();
          ctx.arc(xx, yy, 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0c141f';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // Oscillator sub-pane
      if (hasOsc) {
        const oscTop = priceBottom + oscGap;
        const oscBot = height - bottom;
        const yOsc = val => oscTop + ((vp.oscHi - Number(val)) / Math.max(1e-9, vp.oscHi - vp.oscLo)) * Math.max(20, oscBot - oscTop);
        ctx.strokeStyle = '#243142';
        ctx.beginPath();
        ctx.moveTo(left, oscTop);
        ctx.lineTo(width - right, oscTop);
        ctx.stroke();
        ctx.fillStyle = '#8b9aae';
        ctx.fillText(fmtNum(vp.oscHi, 1), width - right + 6, oscTop + 10);
        ctx.fillText(fmtNum(vp.oscLo, 1), width - right + 6, oscBot - 2);

        for (const ov of vp.oscOverlays) {
          ctx.save();
          ctx.strokeStyle = ov.colorHint || '#f2b861';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          let active = false;
          for (let i = 0; i < count; i++) {
            const val = ov.points?.[vp.startIdx + i]?.value;
            if (val === null || val === undefined || !Number.isFinite(Number(val))) {
              active = false;
              continue;
            }
            const xx = xAt(i);
            const yy = yOsc(Number(val));
            if (!active) {
              ctx.moveTo(xx, yy);
              active = true;
            } else {
              ctx.lineTo(xx, yy);
            }
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      // X-axis time ticks
      ctx.fillStyle = '#8b9aae';
      const ticks = Math.min(5, count);
      for (let t = 0; t < ticks; t++) {
        const relIdx = ticks === 1 ? 0 : Math.round((t * (count - 1)) / (ticks - 1));
        const xx = xAt(relIdx);
        const label = fmtTime(vp.candles[relIdx].timeMs, state.timezone);
        ctx.fillText(label, Math.max(left, Math.min(width - right - 75, xx - 30)), height - 8);
      }

      // Hover crosshair
      if (state.hoverIdx >= vp.startIdx && state.hoverIdx < vp.endIdx) {
        const relHover = state.hoverIdx - vp.startIdx;
        const hx = xAt(relHover);
        const hy = yPrice(vp.candles[relHover].close);
        ctx.save();
        ctx.strokeStyle = 'rgba(138,158,180,0.65)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, top);
        ctx.lineTo(hx, height - bottom);
        ctx.moveTo(left, hy);
        ctx.lineTo(width - right, hy);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    function scheduleDraw() {
      if (rafId !== null) return;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(drawNow);
      } else {
        drawNow();
      }
    }

    function updateTooltip(absIdx) {
      state.hoverIdx = absIdx;
      const info = formatTooltipData(state, absIdx);
      if (!info) {
        if (tooltip) tooltip.hidden = true;
        scheduleDraw();
        return;
      }
      if (!tooltip) {
        scheduleDraw();
        return;
      }
      const ovHtml = info.overlayValues
        .slice(0, 5)
        .map(o => `<span style="color:${h(o.colorHint || '#7caaed')}">${h(o.label)} ${h(fmtPrice(o.value))}</span>`)
        .join(' · ');
      const mHtml = info.markers
        .map(m => `<div><strong>${h(m.kind === 'ENTRY' ? `${m.side} Entry` : `${m.exitReason || 'Exit'}`)}</strong> @ ${h(fmtPrice(m.price))}${m.netPnlInr !== undefined ? ` · ₹${h(fmtNum(m.netPnlInr, 2))}` : ''}</div>`)
        .join('');
      tooltip.innerHTML = `<div class="mono">${h(info.timeLabel)} · O ${h(info.open)} H ${h(info.high)} L ${h(info.low)} C <span class="${info.bullish ? 'positive' : 'negative'}">${h(info.close)}</span> · Vol ${h(info.volume)}</div>${ovHtml ? `<div class="small">${ovHtml}</div>` : ''}${mHtml}`;
      tooltip.hidden = false;
      scheduleDraw();
    }

    function zoomBy(factor, anchorRatio = 0.7) {
      const total = state.candles.length;
      if (!total) return;
      const curSpan = state.endIdx - state.startIdx;
      const nextSpan = Math.max(Math.min(total, 12), Math.min(total, Math.round(curSpan * factor)));
      const anchor = state.startIdx + curSpan * anchorRatio;
      const next = clampWindow(total, anchor - nextSpan * anchorRatio, anchor + nextSpan * (1 - anchorRatio));
      state.startIdx = next.startIdx;
      state.endIdx = next.endIdx;
      scheduleDraw();
    }

    function panBy(deltaBars) {
      const total = state.candles.length;
      const span = state.endIdx - state.startIdx;
      const s = Math.max(0, Math.min(total - span, state.startIdx + deltaBars));
      state.startIdx = s;
      state.endIdx = s + span;
      scheduleDraw();
    }

    function resetView() {
      const total = state.candles.length;
      const def = Math.min(total, Math.max(12, Number(options?.initialBars || 140)));
      const win = clampWindow(total, Math.max(0, total - def), total);
      state.startIdx = win.startIdx;
      state.endIdx = win.endIdx;
      scheduleDraw();
    }

    function onClick(e) {
      const ovBtn = e.target?.closest?.('[data-chart-overlay]');
      if (ovBtn) {
        const id = ovBtn.dataset.chartOverlay;
        if (state.hiddenOverlays.has(id)) state.hiddenOverlays.delete(id);
        else state.hiddenOverlays.add(id);
        const active = !state.hiddenOverlays.has(id);
        ovBtn.classList?.toggle?.('active', active);
        ovBtn.setAttribute?.('aria-pressed', String(active));
        scheduleDraw();
        return;
      }
      const ctrl = e.target?.closest?.('[data-chart-ctrl]');
      if (!ctrl) return;
      const act = ctrl.dataset.chartCtrl;
      const span = Math.max(1, state.endIdx - state.startIdx);
      if (act === 'zoom-in') zoomBy(0.72);
      else if (act === 'zoom-out') zoomBy(1.38);
      else if (act === 'pan-left') panBy(-Math.max(3, Math.round(span * 0.25)));
      else if (act === 'pan-right') panBy(Math.max(3, Math.round(span * 0.25)));
      else if (act === 'reset') resetView();
      else if (act === 'trade-lines') {
        state.showTradeLines = !state.showTradeLines;
        ctrl.classList?.toggle?.('active', state.showTradeLines);
        ctrl.setAttribute?.('aria-pressed', String(state.showTradeLines));
        scheduleDraw();
      } else if (act === 'fullscreen') {
        state.fullscreen = !state.fullscreen;
        shell?.classList?.toggle?.('rc-fullscreen', state.fullscreen);
        ctrl.textContent = tr(state.fullscreen ? 'Exit Expand' : 'Expand');
        scheduleDraw();
      }
    }

    function onWheel(e) {
      if (!canvas) return;
      e.preventDefault?.();
      const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, width: 900 };
      const ratio = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / Math.max(100, rect.width - 78)));
      zoomBy(e.deltaY > 0 ? 1.2 : 0.82, ratio);
    }

    function onPointerDown(e) {
      dragging = true;
      dragStartX = e.clientX;
      dragStartIdx = state.startIdx;
      dragEndIdx = state.endIdx;
    }

    function onPointerMove(e) {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, width: 900 };
      const plotW = Math.max(60, rect.width - 90);
      const span = Math.max(1, state.endIdx - state.startIdx);
      if (dragging) {
        const pxDelta = e.clientX - dragStartX;
        const barDelta = Math.round((-pxDelta / plotW) * span);
        const total = state.candles.length;
        const nextSpan = dragEndIdx - dragStartIdx;
        const nextStart = Math.max(0, Math.min(total - nextSpan, dragStartIdx + barDelta));
        state.startIdx = nextStart;
        state.endIdx = nextStart + nextSpan;
        scheduleDraw();
        return;
      }
      const relX = Math.max(0, Math.min(plotW, e.clientX - rect.left - 12));
      const relBar = Math.min(span - 1, Math.max(0, Math.round((relX / plotW) * (span - 1))));
      updateTooltip(state.startIdx + relBar);
    }

    function onPointerUp() {
      dragging = false;
    }

    function onPointerLeave() {
      dragging = false;
      state.hoverIdx = -1;
      if (tooltip) tooltip.hidden = true;
      scheduleDraw();
    }

    function onKeyDown(e) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault?.();
        updateTooltip(Math.max(state.startIdx, (state.hoverIdx < 0 ? state.endIdx - 1 : state.hoverIdx) - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault?.();
        updateTooltip(Math.min(state.endIdx - 1, (state.hoverIdx < 0 ? state.startIdx : state.hoverIdx) + 1));
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault?.();
        zoomBy(0.75);
      } else if (e.key === '-') {
        e.preventDefault?.();
        zoomBy(1.3);
      } else if (e.key === '0') {
        e.preventDefault?.();
        resetView();
      } else if (e.key === 'Escape' && state.fullscreen) {
        state.fullscreen = false;
        shell?.classList?.toggle?.('rc-fullscreen', false);
        scheduleDraw();
      }
    }

    container.addEventListener?.('click', onClick);
    canvas?.addEventListener?.('wheel', onWheel, { passive: false });
    canvas?.addEventListener?.('pointerdown', onPointerDown);
    canvas?.addEventListener?.('pointermove', onPointerMove);
    canvas?.addEventListener?.('pointerup', onPointerUp);
    canvas?.addEventListener?.('pointerleave', onPointerLeave);
    canvas?.addEventListener?.('keydown', onKeyDown);

    drawNow();

    return {
      state,
      zoomBy,
      panBy,
      resetView,
      scheduleDraw,
      update(nextPayload) {
        const next = createChartState(nextPayload, options);
        state.payload = next.payload;
        state.candles = next.candles;
        state.overlays = next.overlays;
        state.markers = next.markers;
        state.tradeLines = next.tradeLines;
        state.startIdx = next.startIdx;
        state.endIdx = next.endIdx;
        state.hoverIdx = -1;
        drawNow();
      },
      destroy() {
        destroyed = true;
        if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
        container.removeEventListener?.('click', onClick);
        canvas?.removeEventListener?.('wheel', onWheel);
        canvas?.removeEventListener?.('pointerdown', onPointerDown);
        canvas?.removeEventListener?.('pointermove', onPointerMove);
        canvas?.removeEventListener?.('pointerup', onPointerUp);
        canvas?.removeEventListener?.('pointerleave', onPointerLeave);
        canvas?.removeEventListener?.('keydown', onKeyDown);
      },
    };
  }

  return { createChartState, computeViewport, formatTooltipData, mount };
});

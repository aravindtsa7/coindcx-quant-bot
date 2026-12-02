/* Shared, dependency-free view model. Also loaded by the navigation/data-quality tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkspaceUI = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const catalog = [
    ['unlock', 'Welcome back', 'Access', 'Open your local research workspace.'],
    ['overview', 'Overview', 'Workspace', 'Your research, paper accounts and system readiness in one place.'],
    ['markets', 'Markets', 'Workspace', 'A focused watchlist for INR-margined perpetual futures.'],
    ['instrument', 'Market Workspace', 'Workspace', 'Closed CoinDCX candles · Quote USDT · Margin INR.'],
    ['data', 'Data Lake', 'Research', 'Find verified datasets, inspect their coverage and understand their source.'],
    ['quality', 'Data Quality', 'Research', 'See what is complete, what is missing and what needs review.'],
    ['backfill', 'Sync & Backfill', 'Research', 'Fetch a bounded history window and retain its integrity evidence.'],
    ['strategies', 'Strategy Library', 'Research', 'Ten shared closed-candle strategy kernels for futures research.'],
    ['builder', 'Strategy Builder', 'Research', 'Configure a named preset with explicit protection and parameters.'],
    ['matrix', 'Research Matrix', 'Research', 'Compare a predeclared strategy, coin and parameter universe.'],
    ['backtest', 'New Backtest', 'Research', 'Choose a strategy, virtual capital and explicit execution costs.'],
    ['results', 'Backtest Results', 'Research', 'Performance, accounting and limitations from a real historical replay.'],
    ['ledger', 'Trade & Event Ledger', 'Research', 'Reconcile every modeled trade to its decision and fill history.'],
    ['validation', 'Research Validation', 'Research', 'Chronological training, out-of-sample evaluation and final holdout.'],
    ['rankings', 'Strategy Rankings', 'Research', 'Pair-local research rankings. Ranking never grants trading permission.'],
    ['paper', 'Paper Accounts', 'Execution', 'Independent virtual balances and ledgers for each research account.'],
    ['paper-workspace', 'Paper Workspace', 'Execution', 'Follow virtual sessions, modeled orders and exposure.'],
    ['paper-deploy', 'Deploy to Paper', 'Execution', 'Inspect research candidates before a future paper deployment.'],
    ['orders', 'Orders', 'Execution', 'Virtual orders remain separate from read-only venue observations.'],
    ['order-detail', 'Order Details', 'Execution', 'Inspect retained paper order state.'],
    ['positions', 'Positions', 'Execution', 'Understand the source and ownership of virtual exposure.'],
    ['risk', 'Risk & Limits', 'Control', 'Inspect M7 decisions and their evidence before new admissions.'],
    ['readiness', 'Sync & Readiness', 'Control', 'Observed agreement is information. It does not grant trading authority.'],
    ['recovery', 'Recovery & Review', 'Control', 'Resolve uncertainty with retained evidence.'],
    ['shadow', 'Shadow Monitor', 'Control', 'Read-only observation cycles with explicit blockers.'],
    ['operations', 'Operations', 'Control', 'Inspect process state and the operator admission latch.'],
    ['alerts', 'Alerts & Notifications', 'Control', 'Actionable workspace issues and their acknowledgement state.'],
    ['audit', 'Audit & Evidence', 'System', 'Trace research decisions to retained evidence.'],
    ['lineage', 'Ownership Diagnostics', 'Control', 'Offline diagnostics do not establish venue ownership.'],
    ['budget', 'Shared Rate Budget', 'Control', 'Managed consumers, pressure and conservative read admission.'],
    ['connections', 'Connections', 'System', 'Inspect the evidence and permissions of each connection.'],
    ['settings', 'Settings', 'System', 'Workspace preferences and display configuration.'],
    ['live-review', 'Live Readiness Review', 'Control', 'Review evidence with all live trading permissions locked.'],
    ['onboarding', 'Coin Onboarding', 'Workspace', 'Instrument discovery, research and separately reviewed execution.'],
    ['allocation', 'Portfolio & Regimes', 'Control', 'Virtual exposure from isolated paper accounts.'],
    ['accounting', 'Accounting & Costs', 'Execution', 'Modeled margin, fees and explicit perpetual funding assumptions.'],
    ['news', 'News & Event Risk', 'Control', 'Event risk requires an explicitly connected source.'],
    ['reports', 'Reports & Exports', 'System', 'Inspect bounded reports with their evidence and limitations.'],
    ['position-detail', 'Position Details', 'Execution', 'Inspect retained virtual position evidence.'],
    ['empty', 'First Run & Empty State', 'Workspace', 'Start with a verified dataset, then configure research.'],
    ['connection-error', 'Connection Lost State', 'Control', 'Recover a workspace connection while live entry stays locked.'],
    ['stop-confirm', 'Emergency Stop Confirmation', 'Control', 'Admission state does not promise an automatic position exit.']
  ];
  const screens = catalog.map(([id, title, section, description], i) => ({ id, title, section, description, number: i + 1 }));
  const nav = [
    ['WORKSPACE', [['overview', 'Overview', 'grid'], ['markets', 'Markets', 'chart']]],
    ['RESEARCH', [['data', 'Data Lake', 'data'], ['strategies', 'Strategies', 'sliders'], ['backtest', 'Backtests', 'chart'], ['validation', 'Validation', 'shield'], ['rankings', 'Rankings', 'bars']]],
    ['EXECUTION', [['paper', 'Paper Trading', 'wallet'], ['orders', 'Orders', 'list'], ['positions', 'Positions', 'bars']]],
    ['CONTROL', [['risk', 'Risk & Limits', 'shield'], ['readiness', 'Sync & Recovery', 'sync'], ['shadow', 'Shadow Monitor', 'chart'], ['operations', 'Operations', 'pulse'], ['alerts', 'Alerts', 'bell']]],
    ['SYSTEM', [['audit', 'Audit & Evidence', 'list'], ['connections', 'Connections', 'plug'], ['settings', 'Settings', 'sliders']]]
  ];
  const families = [
    ['markets', 'instrument', 'onboarding'], ['data', 'quality', 'backfill'], ['strategies', 'builder', 'matrix'],
    ['backtest', 'results', 'ledger'], ['validation', 'rankings'], ['paper', 'paper-workspace', 'paper-deploy'],
    ['orders', 'order-detail'], ['positions', 'position-detail', 'accounting'], ['risk', 'allocation', 'news'],
    ['readiness', 'recovery', 'lineage'], ['operations', 'budget', 'live-review', 'stop-confirm'], ['audit', 'reports'],
    ['connections', 'connection-error'], ['settings'], ['shadow'], ['alerts'], ['overview'], ['unlock'], ['empty']
  ];
  function family(id) { return families.find(group => group.includes(id)) || ['overview']; }
  function parent(id) {
    if (['rankings', 'validation', 'connections'].includes(id)) return id;
    if (id === 'empty') return 'data';
    return family(id)[0];
  }
  const kernels = [
    { id: 'ema-trend', name: 'EMA Trend', description: 'Fast and slow moving-average trend signals.', tag: 'Trend', defaults: { fastPeriod: 9, slowPeriod: 21, priceSource: 'CLOSE' } },
    { id: 'atr-breakout', name: 'ATR Breakout', description: 'Volatility-aware breakouts using true range.', tag: 'Volatility', defaults: { atrPeriod: 14, breakoutMultiplier: '1.5' } },
    { id: 'rsi-momentum', name: 'RSI Momentum', description: 'Directional momentum with explicit RSI thresholds.', tag: 'Momentum', defaults: { period: 14, longThreshold: '55', shortThreshold: '45', priceSource: 'CLOSE' } },
    { id: 'multi-timeframe-trend', name: 'Multi-Timeframe Trend', description: 'Aligned EMA trends across two timeframes.', tag: 'Multi-timeframe', defaults: { fastPeriod: 9, slowPeriod: 21, priceSource: 'CLOSE' } },
    { id: 'supertrend', name: 'SuperTrend', description: 'Wilder ATR bands with persistent trend and deterministic flips.', tag: 'Futures trend', defaults: { atrPeriod: 10, multiplier: '3' } },
    { id: 'vwap-mean-reversion', name: 'VWAP Mean Reversion', description: 'Rolling volume-weighted price and deviation bands; exit at VWAP.', tag: 'Mean reversion', defaults: { vwapPeriod: 24, bandStdDev: '2' } }
  ];
  const futuresKernels = [
    { id: 'liquidity_sweep_sfp', name: 'Liquidity Sweep · SFP', description: 'Swing failure, wick reclaim and volume confirmation. Eligible transitions only.', tag: 'Liquidity reversal',
      defaults: { swingLookback: 20, maxPierceAtr: 1.8, wickRatio: .38, rvolMin: 1.2, rsiPeriod: 14, rsiMaxLong: 60, rsiMinShort: 40 }, gates: { use4hTrend100: false, use4hTrend200: false, costGateMult: 0 } },
    { id: 'liquidity_sweep_mss', name: 'Liquidity Sweep · MSS', description: 'A swept prior swing followed by a closed-candle structure shift.', tag: 'Structure reversal',
      defaults: { swingLookback: 24, sweepWindow: 3, bodyRatio: .48, rvolMin: 1.2 }, gates: { use4hTrend100: false, use4hTrend200: false, costGateMult: 0 } },
    { id: 'vol_climax_reversal', name: 'Volume Climax Reversal', description: 'Bollinger extension and volume absorption with EMA, ADX and causal macro gates.', tag: 'Volume absorption',
      defaults: { bbPeriod: 20, bbStd: 2, rvolClimax: 2.8, rsiPeriod: 14, rsiLongMax: 38, rsiShortMin: 62, wickRatio: .4, emaFilter: 200, adxMax: 45 }, gates: { use4hTrend100: true, use4hTrend200: false, costGateMult: 1.5 } },
    { id: 'bb_squeeze_adx', name: 'BB Squeeze + ADX', description: 'Prior bandwidth compression, expansion and directional ADX breakout.', tag: 'Volatility breakout',
      defaults: { bbPeriod: 20, bbStd: 2, squeezeQ: .6, squeezeLookback: 4, adxMin: 20, adxRising: true, volMult: 1.3, bodyRatio: .45, emaFilter: 50 }, gates: { use4hTrend100: false, use4hTrend200: true, costGateMult: 2 } }
  ];
  kernels.push(...futuresKernels);
  function strategyDefaults(strategy) {
    const k = futuresKernels.find(k => k.id === strategy);
    return k ? { ...k.gates, holdSignalOnZero: true } : { use4hTrend100: false, use4hTrend200: false, costGateMult: 0, holdSignalOnZero: false };
  }
  const resolution = { '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30', '45m': '45', '1h': '60', '2h': '120', '4h': '240' };
  const futuresDefaults = { leverage: 3, marginMode: 'ISOLATED', maintenanceMarginRateBps: 50, liquidationFeeBps: 100,
    slAtrMult: 2, slMinPct: .8, slMaxPct: 4, tpAtrMult: 3, tpRrMultiple: 2, trailingAtrMult: 0, breakevenAt1R: false,
    sizingMode: 'FIXED_NOTIONAL', riskPerTradePct: 2, gstRatePct: 0, cooldownBars: 0, exitOnOppositeSignal: true, holdSignalOnZero: false,
    use4hTrend200: false, use4hTrend100: false, costGateMult: 0, trailingStopPct: 0, trailingActivationPct: 0, fundingMode: 'EXCLUDED', fundingRateBpsPer8h: 1 };
  const starterPresets = [
    { label: 'SFP 45m', strategy: 'liquidity_sweep_sfp', timeframe: '45m', stopLossMode: 'PERCENT', stopLossValue: 3, takeProfitMode: 'PERCENT', takeProfitValue: 2 },
    { label: 'MSS 30m', strategy: 'liquidity_sweep_mss', timeframe: '30m', stopLossMode: 'PERCENT', stopLossValue: 3, takeProfitMode: 'PERCENT', takeProfitValue: 2.5 },
    { label: 'Vol Climax 45m', strategy: 'vol_climax_reversal', timeframe: '45m', stopLossMode: 'PERCENT', stopLossValue: 1.5, takeProfitMode: 'PERCENT', takeProfitValue: 2.2 },
    { label: 'BB Squeeze 1h', strategy: 'bb_squeeze_adx', timeframe: '1h', stopLossMode: 'ATR', stopLossValue: 0, takeProfitMode: 'RR_MULTIPLE', takeProfitValue: 0, slAtrMult: 2, tpRrMultiple: 2 }
  ].map(p => ({ ...futuresDefaults, ...p, ...strategyDefaults(p.strategy), breakevenAt1R: true, gstRatePct: 18, rtCost: '' }));
  function futuresConfig(values = {}) {
    const result = Object.fromEntries(Object.entries(futuresDefaults).map(([key, fallback]) => [key,
      values[key] === undefined || values[key] === '' ? fallback : typeof fallback === 'number' ? Number(values[key])
        : typeof fallback === 'boolean' ? [true, 'true', 'on', '1'].includes(values[key]) : String(values[key])]));
    if (values.rtCost !== undefined && values.rtCost !== '') result.rtCost = Number(values.rtCost);
    return result;
  }
  function futuresPreview(values) {
    const c = futuresConfig(values), notional = Number(values.maxOrderNotionalInr);
    const distance = 100 / c.leverage - c.maintenanceMarginRateBps / 100;
    return { requiredMarginInr: Number.isFinite(notional) && notional > 0 && c.leverage >= 1 && c.leverage <= 20 ? notional / c.leverage : null,
      liquidationDistancePct: distance > 0 && Number.isFinite(distance) ? distance : null };
  }
  function fundingLabel(config = {}) { return config.fundingMode === 'MODELED_FIXED_BPS' ? `Modeled @ ${config.fundingRateBpsPer8h ?? 1} bps/8h` : 'Excluded'; }
  function parameters(strategy, timeframe, values = {}) {
    const kernel = kernels.find(k => k.id === strategy) || kernels[0];
    const minutes = Number(resolution[timeframe] || 15);
    const params = { ...kernel.defaults };
    for (const key of Object.keys(params)) if (values[key] !== undefined) params[key] = typeof params[key] === 'number' ? Number(values[key]) : typeof params[key] === 'boolean' ? [true, 'true', 'on', '1'].includes(values[key]) : String(values[key]);
    if (strategy === 'multi-timeframe-trend') params.timeframes = [minutes, minutes * 4];
    else params.timeframeMinutes = minutes;
    return params;
  }
  function coverage(dataset, count = 28) {
    if (!dataset || !Array.isArray(dataset.candles)) return Array.from({ length: count }, () => ({ status: 'unknown', expected: 0, received: 0 }));
    const step = Number(dataset.resolution) * 60000;
    const n = Math.max(0, Math.floor((dataset.toMs - dataset.fromMs) / step));
    const times = new Map();
    for (const bar of dataset.candles) {
      const [o, h, l, c, v] = ['open', 'high', 'low', 'close', 'volume'].map(k => Number(bar[k]));
      const valid = [o, h, l, c, v].every(Number.isFinite) && Math.min(o, h, l, c) > 0 && v >= 0 && h >= Math.max(o, l, c) && l <= Math.min(o, h, c);
      const previous = times.get(bar.timeMs);
      times.set(bar.timeMs, previous === undefined ? valid : false); // Duplicates are never verified.
    }
    return Array.from({ length: count }, (_, i) => {
      const fromIndex = Math.floor(i * n / count), toIndex = Math.floor((i + 1) * n / count);
      let received = 0, invalid = 0;
      for (let j = fromIndex; j < toIndex; j++) { const status = times.get(dataset.fromMs + j * step); if (status === true) received++; else if (status === false) invalid++; }
      const expected = toIndex - fromIndex;
      return { status: expected === 0 ? 'unknown' : received === expected ? 'verified' : 'gap', expected, received, invalid,
        fromMs: dataset.fromMs + fromIndex * step, toMs: dataset.fromMs + toIndex * step };
    });
  }
  function paperSummary(workspace, now = Date.now()) {
    const sessions = workspace?.paperSessions || [], zone = workspace?.settings?.timezone || 'Asia/Calcutta';
    const day = value => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
    const today = day(now);
    const fills = sessions.flatMap(s => s.fills || []);
    const fundingToday = sessions.flatMap(fundingEvents).filter(e => day(e.timestampMs) === today).reduce((sum, e) => sum + Number(e.details.fundingCashflowInr || 0), 0);
    return { equity: sessions.reduce((n, s) => n + Number(s.equityInr || 0), 0),
      capital: sessions.reduce((n, s) => n + Number(s.config.capitalInr || 0), 0),
      active: sessions.filter(s => s.status === 'RUNNING').length,
      todayPnl: fills.filter(f => day(f.timestampMs) === today).reduce((n, f) => n + Number(f.grossPnlInr || 0) - Number(f.feeInr || 0), fundingToday),
      fees: fills.reduce((n, f) => n + Number(f.feeInr || 0), 0) };
  }
  function paperCurve(workspace) {
    const sessions = workspace?.paperSessions || [];
    if (!sessions.length) return [];
    // Cash events only; never interpolate marks or invent a paper equity history.
    const events = sessions.flatMap(s => [{ timestampMs: s.createdAtMs, delta: Number(s.config.capitalInr) },
      ...(s.fills || []).map(f => ({ timestampMs: f.timestampMs, delta: Number(f.grossPnlInr || 0) - Number(f.feeInr || 0) })),
      ...fundingEvents(s).map(e => ({ timestampMs: e.timestampMs, delta: Number(e.details.fundingCashflowInr || 0) }))]).sort((a, b) => a.timestampMs - b.timestampMs);
    let cash = 0;
    return events.map(e => ({ timestampMs: e.timestampMs, equityInr: (cash += e.delta) }));
  }
  function tradeMatches(trade, query) {
    return JSON.stringify(trade).toLowerCase().includes(String(query).toLowerCase().trim());
  }
  function fundingEvents(session) { return [...(session.book?.trades || []).flatMap(t => t.events || []), ...(session.book?.position?.events || [])].filter(e => e.type === 'FUNDING_SETTLEMENT'); }
  function closedDayChange(candles) {
    if (!candles?.length) return null;
    const last = candles[candles.length - 1], previous = candles.find(c => c.timeMs === last.timeMs - 86400000);
    return previous && Number(previous.close) > 0 ? (Number(last.close) / Number(previous.close) - 1) * 100 : null;
  }
  function positionExposure(position, mark, fx) {
    if (!position || [position.quantity, position.contractMultiplier, mark, fx].some(v => v === null || v === undefined || !Number.isFinite(Number(v)) || Number(v) <= 0)) return null;
    return Number(position.quantity) * Number(position.contractMultiplier) * Number(mark) * Number(fx);
  }
  function sessionAccounting(session) {
    const fills = session?.fills || [];
    return { realizedGross: fills.reduce((n, f) => n + Number(f.grossPnlInr || 0), 0), fees: fills.reduce((n, f) => n + Number(f.feeInr || 0), 0),
      unrealized: session?.unrealizedPnlInr == null ? null : Number(session.unrealizedPnlInr),
      funding: session?.config?.fundingMode === 'MODELED_FIXED_BPS' ? (session.book?.trades || []).reduce((n, t) => n + Number(t.fundingInr || 0), Number(session.book?.position?.fundingInr || 0)) : null,
      transfers: null, executionCosts: 'EMBEDDED_IN_FILL_PRICES' };
  }
  function sessionCurve(session) {
    if (!session) return [];
    const points = paperCurve({ paperSessions: [session] });
    if (session.updatedAtMs != null && session.equityInr != null && session.updatedAtMs >= (points.at(-1)?.timestampMs || 0)) points.push({ timestampMs: session.updatedAtMs, equityInr: Number(session.equityInr) });
    return points;
  }
  function allOrders(workspace) {
    const paper = (workspace?.paperSessions || []).flatMap(s => (s.orders || []).map(o => ({ ...o, sessionId: s.id, sessionName: s.name, pair: `B-${s.config.coin}_USDT`, source: 'PAPER', displayId: o.id })));
    const account = workspace?.shadowReport?.account;
    const observed = (account?.records?.orders || []).map(o => ({ ...o, id: o.exchangeOrderId, displayId: `OBS-${o.exchangeOrderId}`, source: 'OBSERVED',
      status: o.venueStatus, quantity: o.orderedQuantity, updatedAtMs: o.providerEventTimeMs, sessionId: null }));
    return [...paper, ...observed];
  }
  function orderTimeline(session, order) {
    if (!session || !order) return [];
    const timeline = [];
    if (order.decisionId) timeline.push({ timestampMs: order.createdAtMs, title: 'Strategy target recorded', detail: `Decision reference: ${order.decisionId}` });
    if (order.riskDecisionId) timeline.push({ timestampMs: order.createdAtMs, title: 'M7 risk approval reference', detail: order.riskDecisionId });
    const groups = [session.book?.position?.events || [], ...(session.book?.trades || []).map(t => t.events || [])];
    // Only actual linked fill/arming events; a working order is never shown as protected.
    groups.filter(events => events.some(e => e.type === 'DECISION_RECORDED' && e.details?.decisionId === order.decisionId))
      .flatMap(events => events.filter(e => e.type === 'SL_TP_ARMED'))
      .forEach(e => timeline.push({ timestampMs: e.timestampMs, title: 'SL/TP armed', detail: JSON.stringify(e.details) }));
    for (const fill of session.fills || []) if (fill.orderId === order.id) timeline.push({ timestampMs: fill.timestampMs, title: `Virtual ${fill.kind.toLowerCase()} fill`, detail: `${fill.quantity} @ ${fill.price} · ${fill.reason}` });
    timeline.push({ timestampMs: order.updatedAtMs, title: `Virtual order ${order.status.toLowerCase()}`, detail: order.reason || 'Retained state · no venue mutation' });
    return timeline.sort((a, b) => a.timestampMs - b.timestampMs);
  }
  function filterAlerts(alerts, severity, acknowledgement, query) {
    return (alerts || []).filter(a => (severity === 'ALL' || a.severity === severity)
      && (acknowledgement === 'ALL' || (acknowledgement === 'OPEN' ? !a.acknowledgedAtMs : Boolean(a.acknowledgedAtMs)))
      && `${a.code} ${a.message} ${a.scope}`.toLowerCase().includes(String(query || '').toLowerCase()));
  }
  function preferences(workspace) {
    return { language: 'en', timezone: 'Asia/Kolkata', defaultCoin: 'SOL', defaultEquityInr: 5000, defaultMaxOrderNotionalInr: 700,
      defaultSlPct: 1, defaultTpPct: 2, notifications: { researchCompletion: true, routineStatus: true }, ...workspace?.settings };
  }
  function protectionDefaults(workspace) {
    const p = preferences(workspace); return { stopLossMode: p.defaultSlPct > 0 ? 'PERCENT' : 'NONE', stopLossValue: p.defaultSlPct,
      takeProfitMode: p.defaultTpPct > 0 ? 'PERCENT' : 'NONE', takeProfitValue: p.defaultTpPct };
  }
  const advancedDefaults = {
    feeMode: 'maker_maker',
    maxDailyLossPct: 5,
    warmupLookbackBars: '',
    signalExitTiming: 'NEXT_OPEN',
    slBeforeLiquidation: true,
    walkForwardWindows: 3,
    strictRiskLotCap: true,
    marginBufferRatio: 0.95,
    windowAnchor: 'LATEST_CANDLE',
    periodPreset: '180',
  };
  function advancedConfig(values = {}) {
    const out = {
      signalExitTiming: values.signalExitTiming === 'BAR_CLOSE' ? 'BAR_CLOSE' : (values.signalExitTiming === 'NEXT_OPEN' ? 'NEXT_OPEN' : advancedDefaults.signalExitTiming),
      slBeforeLiquidation: values.slBeforeLiquidation === undefined ? advancedDefaults.slBeforeLiquidation : [true, 'true', 'on', '1'].includes(values.slBeforeLiquidation),
      maxDailyLossPct: values.maxDailyLossPct !== undefined && values.maxDailyLossPct !== '' && Number.isFinite(Number(values.maxDailyLossPct)) && Number(values.maxDailyLossPct) >= 0
        ? Number(values.maxDailyLossPct) : 0,
    };
    if (values.feeMode && ['taker', 'taker_maker_tp', 'maker', 'maker_maker'].includes(String(values.feeMode))) {
      out.feeMode = String(values.feeMode);
    }
    if (values.warmupLookbackBars !== undefined && values.warmupLookbackBars !== '' && Number.isInteger(Number(values.warmupLookbackBars)) && Number(values.warmupLookbackBars) >= 0) {
      out.warmupLookbackBars = Number(values.warmupLookbackBars);
    }
    if (values.walkForwardWindows !== undefined && values.walkForwardWindows !== '' && Number.isInteger(Number(values.walkForwardWindows)) && Number(values.walkForwardWindows) >= 2 && Number(values.walkForwardWindows) <= 12) {
      out.walkForwardWindows = Number(values.walkForwardWindows);
    }
    if (values.windowAnchor && ['LATEST_CANDLE', 'CUSTOM_RANGE'].includes(String(values.windowAnchor))) {
      out.windowAnchor = String(values.windowAnchor);
    }
    if (values.strictRiskLotCap !== undefined) {
      out.strictRiskLotCap = [true, 'true', 'on', '1'].includes(values.strictRiskLotCap);
    }
    if (values.marginBufferRatio !== undefined && values.marginBufferRatio !== '' && Number.isFinite(Number(values.marginBufferRatio))) {
      out.marginBufferRatio = Number(values.marginBufferRatio);
    }
    return out;
  }
  function catalogEntries(workspace) {
    if (Array.isArray(workspace?.strategyCatalog) && workspace.strategyCatalog.length > 0) {
      return workspace.strategyCatalog;
    }
    return kernels.map(k => ({
      id: k.id,
      familyId: k.id,
      version: '1.0.0',
      displayName: k.name,
      category: k.tag ? k.tag.toUpperCase().replace(/[^A-Z0-9]+/g, '_') : 'TREND',
      origin: futuresKernels.some(fk => fk.id === k.id) ? 'COINDCX_FUTURES_EVENT' : 'COINDCX_RESEARCH',
      description: k.description,
      entryRuleSummary: k.description,
      defaults: { ...k.defaults },
      parameters: Object.entries(k.defaults || {}).map(([key, defaultValue]) => ({
        key,
        label: key,
        type: typeof defaultValue === 'boolean' ? 'boolean' : typeof defaultValue === 'string' && !/^\d+(\.\d+)?$/.test(defaultValue) ? 'string' : 'number',
        defaultValue,
        scope: 'SIGNAL',
        description: '',
      })),
      parameterGroups: {
        SIGNAL: Object.entries(k.defaults || {}).map(([key, defaultValue]) => ({
          key,
          label: key,
          type: typeof defaultValue === 'boolean' ? 'boolean' : 'number',
          defaultValue,
          scope: 'SIGNAL',
          description: '',
        })),
        MACRO_COST: [],
        SESSION: [],
      },
      supportedTimeframes: [1, 3, 5, 15, 30, 45, 60, 120, 240],
      defaultTimeframe: '15m',
    }));
  }
  function catalogById(workspace, id) {
    return catalogEntries(workspace).find(e => e.id === id) || null;
  }
  function parametersForStrategy(strategyId, timeframe, values = {}, workspace = null) {
    if (kernels.some(k => k.id === strategyId)) {
      return parameters(strategyId, timeframe, values);
    }
    const entry = catalogById(workspace, strategyId);
    if (!entry) return parameters(strategyId, timeframe, values);
    const params = {};
    for (const fieldDef of (entry.parameters || [])) {
      const raw = values[fieldDef.key];
      if (raw === undefined || raw === '') {
        if (fieldDef.defaultValue !== undefined) params[fieldDef.key] = fieldDef.defaultValue;
        continue;
      }
      if (fieldDef.type === 'integer') params[fieldDef.key] = Math.trunc(Number(raw));
      else if (fieldDef.type === 'number') params[fieldDef.key] = Number(raw);
      else if (fieldDef.type === 'boolean') params[fieldDef.key] = [true, 'true', 'on', '1'].includes(raw);
      else params[fieldDef.key] = String(raw);
    }
    return params;
  }
  const phase8I18nKeys = [
    'Research Lab', 'Setup', 'Strategy', 'Search strategies', 'All categories', 'Advanced Settings',
    'Open Strategy Lab', 'Stale preview', 'Re-run with current inputs', 'Run historical backtest',
    'Name & Save Backtest', 'Save Result', 'Overview', 'Trades', 'Equity / DD', 'Blocked & Diagnostics',
    'Walk-Forward', 'Fees & Funding', 'Audit / Evidence', 'Saved Results', 'Candlestick Chart',
    'Zoom In', 'Zoom Out', 'Reset View', 'Expand', 'Exit Expand', 'Trade Lines',
    'Max Daily Loss % · Backtest MTM Daily Breaker', 'Warmup Lookback Bars', 'Fee Mode',
    'Signal Exit Timing', 'SL Before Liquidation', 'Walk-Forward Windows',
    'Historical 8h Funding Feed', 'Mark-Price 1m Triggers', 'Unsupported Provider Capability',
    'Exact Replay', 'Compare Selected', 'Restore Config', 'Duplicate', 'Rename', 'Archive', 'Unarchive',
    'Restore Defaults', 'Load into Backtest', 'Revision History', 'Coin Assignment',
    'Deploy to Paper (Phase 9)', 'TREND', 'MEAN_REVERSION', 'BREAKOUT', 'LIQUIDITY_STRUCTURE',
    'VOLUME_FLOW', 'SCALPING', 'HIGH_BETA_ALT', 'EXACT_MATCH', 'DRIFT_DETECTED',
  ];
  const phase9I18nKeys = [
    'Deploy to Paper', 'Paper Eligibility & Operator Disclosure', 'Eligible for Paper',
    'Paper Blocked', 'Confirm Deploy to Paper', 'Close', 'Paper session name',
    'Paper leverage (1x–20x)', 'Replay freshness advisory', 'EXACT MATCH',
    'DRIFT DETECTED (advisory)', 'UNVERIFIED (advisory)',
    'Manual operator-stepped paper execution only (no autonomous background trading daemon).',
    'Enforces M7 risk limits, 1x–20x CoinDCX leverage bounds, and active protective stops.',
    'LIVE LOCKED: zero live order endpoints, historical 8h funding, or 1m mark triggers.',
    'Refusal reasons', 'Server eligibility checks', 'From Saved Result',
  ];
  const researchSetupI18nKeys = [
    'Backtest setup', 'Configure your research', '+ New', 'Edit Strategy', 'Period',
    'Capital (₹)', 'Risk per trade (%)', 'Advanced settings', 'Leverage, exits & filters',
    'Daily loss stop %', 'Stop Loss Type', 'SL Value', 'Take Profit Type', 'TP Value',
    'Trailing Stop', 'Trail ATR Mult', 'Slippage (bps)', 'Window anchor', 'Latest candle',
    'Custom range', 'SL/TP trigger', '4h EMA(50/200) trend filter', 'Raw ATR ≥ 2× cost gate',
    'Strict risk lot cap', 'Breakeven at 1R', 'Cancel', 'Apply settings', 'Run backtest',
    'Research only · No orders placed',
  ];
  const tamilTitles = ['மீண்டும் வருக', 'மேலோட்டம்', 'சந்தைகள்', 'சந்தைப் பணியிடம்', 'தரவுக் களஞ்சியம்', 'தரவுத் தரம்', 'ஒத்திசைவு மற்றும் வரலாற்றுத் தரவு',
    'உத்தி நூலகம்', 'உத்தி வடிவமைப்பு', 'ஆராய்ச்சி அணி', 'புதிய வரலாற்றுச் சோதனை', 'சோதனை முடிவுகள்', 'வர்த்தகம் மற்றும் நிகழ்வுப் பதிவேடு', 'ஆராய்ச்சி சரிபார்ப்பு', 'உத்தி தரவரிசைகள்',
    'மெய்நிகர் கணக்குகள்', 'மெய்நிகர் பணியிடம்', 'மெய்நிகர் இயக்கம்', 'ஆர்டர்கள்', 'ஆர்டர் விவரங்கள்', 'நிலைகள்', 'இடர் மற்றும் வரம்புகள்', 'ஒத்திசைவு மற்றும் தயார் நிலை',
    'மீட்பு மற்றும் ஆய்வு', 'நிழல் கண்காணிப்பு', 'செயல்பாடுகள்', 'எச்சரிக்கைகள்', 'தணிக்கை மற்றும் ஆதாரம்', 'உரிமை ஆய்வு', 'பகிர்ந்த கோரிக்கை வரம்பு',
    'இணைப்புகள்', 'அமைப்புகள்', 'நேரடி இயக்கத் தயார்நிலை', 'நாணயச் சேர்ப்பு', 'மூலதன ஒதுக்கீடு', 'கணக்கியல் மற்றும் செலவுகள்', 'செய்தி மற்றும் நிகழ்வு இடர்', 'அறிக்கைகள் மற்றும் ஏற்றுமதி', 'நிலை விவரங்கள்', 'முதல் இயக்க வழிகாட்டி', 'இணைப்பு துண்டிப்பு', 'அவசர நிறுத்த உறுதிப்படுத்தல்'];
  const tamil = { WORKSPACE: 'பணியிடம்', RESEARCH: 'ஆராய்ச்சி', EXECUTION: 'செயலாக்கம்', CONTROL: 'கட்டுப்பாடு', SYSTEM: 'அமைப்பு',
    Access: 'அணுகல்', Workspace: 'பணியிடம்', Research: 'ஆராய்ச்சி', Execution: 'செயலாக்கம்', Control: 'கட்டுப்பாடு', System: 'அமைப்பு',
    'Open screen index': 'அனைத்துத் திரைகளும்', 'Refresh': 'புதுப்பி', 'Personal workspace': 'தனிப்பட்ட பணியிடம்',
    'Research Lab': 'ஆராய்ச்சி ஆய்வகம்',
    'Setup': 'அமைப்பு',
    'Strategy': 'உத்தி',
    'Search strategies': 'உத்திகளைத் தேடு',
    'All categories': 'அனைத்து வகைகளும்',
    'Advanced Settings': 'மேம்பட்ட அமைப்புகள்',
    'Open Strategy Lab': 'உத்தி ஆய்வகத்தைத் திற',
    'Stale preview': 'முன்னோட்டம் காலாவதியானது',
    'Re-run with current inputs': 'தற்போதைய உள்ளீடுகளுடன் மீண்டும் இயக்கு',
    'Run historical backtest': 'வரலாற்றுச் சோதனையை இயக்கு',
    'Name & Save Backtest': 'பெயரிட்டு சோதனையைச் சேமி',
    'Save Result': 'முடிவைச் சேமி',
    'Overview': 'மேலோட்டம்',
    'Trades': 'வர்த்தகங்கள்',
    'Equity / DD': 'பங்கு / வீழ்ச்சி',
    'Blocked & Diagnostics': 'தடுக்கப்பட்டவை மற்றும் கண்டறிதல்',
    'Walk-Forward': 'நடை-முன்னோக்கு',
    'Fees & Funding': 'கட்டணம் மற்றும் நிதி',
    'Audit / Evidence': 'தணிக்கை மற்றும் ஆதாரம்',
    'Saved Results': 'சேமித்த முடிவுகள்',
    'Candlestick Chart': 'மெழுகுவர்த்தி வரைபடம்',
    'Zoom In': 'பெரிதாக்கு',
    'Zoom Out': 'சிறிதாக்கு',
    'Reset View': 'பார்வையை மீட்டமை',
    'Expand': 'விரிவாக்கு',
    'Exit Expand': 'விரிவாக்கத்தை மூடு',
    'Trade Lines': 'வர்த்தகக் கோடுகள்',
    'Max Daily Loss % · Backtest MTM Daily Breaker': 'அதிகபட்ச தினசரி இழப்பு % · சோதனை MTM தினசரி நிறுத்தி',
    'Warmup Lookback Bars': 'ஆயத்த பின்னோக்கு பட்டைகள்',
    'Fee Mode': 'கட்டண முறை',
    'Signal Exit Timing': 'சமிக்ஞை வெளியேறும் நேரம்',
    'SL Before Liquidation': 'தீர்வுக்கு முன் SL',
    'Walk-Forward Windows': 'நடை-முன்னோக்கு சாளரங்கள்',
    'Historical 8h Funding Feed': 'வரலாற்று 8மணி நிதி ஊட்டம்',
    'Mark-Price 1m Triggers': 'மார்க்-விலை 1நிமிட தூண்டிகள்',
    'Unsupported Provider Capability': 'ஆதரிக்கப்படாத வழங்குநர் திறன்',
    'Exact Replay': 'துல்லிய மறுஇயக்கம்',
    'Compare Selected': 'தேர்ந்தெடுத்தவற்றை ஒப்பிடு',
    'Restore Config': 'அமைப்பை மீட்டமை',
    'Duplicate': 'நகலெடு',
    'Rename': 'பெயர் மாற்று',
    'Archive': 'காப்பகப்படுத்து',
    'Unarchive': 'காப்பகத்திலிருந்து எடு',
    'Restore Defaults': 'இயல்புநிலைகளை மீட்டமை',
    'Load into Backtest': 'சோதனையில் ஏற்று',
    'Revision History': 'திருத்த வரலாறு',
    'Coin Assignment': 'நாணய ஒதுக்கீடு',
    'Deploy to Paper (Phase 9)': 'மெய்நிகருக்கு அனுப்பு (கட்டம் 9)',
    'TREND': 'போக்கு',
    'MEAN_REVERSION': 'சராசரி மீள்வு',
    'BREAKOUT': 'உடைப்பு',
    'LIQUIDITY_STRUCTURE': 'நீர்மை அமைப்பு',
    'VOLUME_FLOW': 'அளவு ஓட்டம்',
    'SCALPING': 'குறுகிய வர்த்தகம்',
    'HIGH_BETA_ALT': 'அதிக பீட்டா ஆல்ட்',
    'EXACT_MATCH': 'துல்லியப் பொருத்தம்',
    'DRIFT_DETECTED': 'மாற்றம் கண்டறியப்பட்டது',
    'Deploy to Paper': 'பேப்பர் வர்த்தகத்திற்கு அனுப்பு',
    'Paper Eligibility & Operator Disclosure': 'பேப்பர் தகுதி மற்றும் இயக்க வெளிப்பாடு',
    'Eligible for Paper': 'பேப்பர் வர்த்தகத்திற்கு தகுதியானது',
    'Paper Blocked': 'பேப்பர் வர்த்தகம் தடுக்கப்பட்டது',
    'Confirm Deploy to Paper': 'பேப்பர் வர்த்தகத்தை உறுதிப்படுத்து',
    'Close': 'மூடு',
    'Paper session name': 'பேப்பர் அமர்வு பெயர்',
    'Paper leverage (1x–20x)': 'பேப்பர் லெவரேஜ் (1x–20x)',
    'Replay freshness advisory': 'மீள்-இயக்க புதுமை ஆலோசனை',
    'EXACT MATCH': 'துல்லியப் பொருத்தம்',
    'DRIFT DETECTED (advisory)': 'மாற்றம் கண்டறியப்பட்டது (ஆலோசனை)',
    'UNVERIFIED (advisory)': 'சரிபார்க்கப்படவில்லை (ஆலோசனை)',
    'Manual operator-stepped paper execution only (no autonomous background trading daemon).': 'இயக்குநர் கையால் இயக்கும் பேப்பர் வர்த்தகம் மட்டுமே (தானியங்கி பின்னணி டீமன் இல்லை).',
    'Enforces M7 risk limits, 1x–20x CoinDCX leverage bounds, and active protective stops.': 'M7 இடர் வரம்புகள், 1x–20x CoinDCX லெவரேஜ் மற்றும் பாதுகாப்பு நிறுத்தத்தை கட்டாயமாக்குகிறது.',
    'LIVE LOCKED: zero live order endpoints, historical 8h funding, or 1m mark triggers.': 'லைவ் பூட்டப்பட்டது: நேரடி ஆர்டர்கள், வரலாற்று 8h நிதி விகிதம் அல்லது 1m மார்க் தூண்டுதல்கள் இல்லை.',
    'Refusal reasons': 'நிராகரிப்பு காரணங்கள்',
    'Server eligibility checks': 'சர்வர் தகுதி சோதனைகள்',
    'From Saved Result': 'சேமித்த முடிவிலிருந்து',
    'Backtest setup': 'பின்னோட்ட சோதனை அமைப்பு',
    'Configure your research': 'உங்கள் ஆராய்ச்சியை உள்ளமைக்கவும்',
    '+ New': '+ புதியது',
    'Edit Strategy': 'உத்தியைத் திருத்து',
    'Period': 'காலம்',
    'Capital (₹)': 'மூலதனம் (₹)',
    'Risk per trade (%)': 'ஒரு வர்த்தக இடர் (%)',
    'Advanced settings': 'மேம்பட்ட அமைப்புகள்',
    'Leverage, exits & filters': 'லெவரேஜ், வெளியேற்றங்கள் & வடிகட்டிகள்',
    'Daily loss stop %': 'தினசரி இழப்பு நிறுத்தம் %',
    'Stop Loss Type': 'நிறுத்த இழப்பு வகை',
    'SL Value': 'SL மதிப்பு',
    'Take Profit Type': 'லாப இலக்கு வகை',
    'TP Value': 'TP மதிப்பு',
    'Trailing Stop': 'பின்தொடர் நிறுத்தம்',
    'Trail ATR Mult': 'பின்தொடர் ATR மடங்கு',
    'Slippage (bps)': 'சறுக்கல் (bps)',
    'Window anchor': 'சாளர நங்கூரம்',
    'Latest candle': 'சமீபத்திய மெழுகுவர்த்தி',
    'Custom range': 'தனிப்பயன் வரம்பு',
    'SL/TP trigger': 'SL/TP தூண்டுதல்',
    '4h EMA(50/200) trend filter': '4மணி EMA(50/200) போக்கு வடிகட்டி',
    'Raw ATR ≥ 2× cost gate': 'மூல ATR ≥ 2× செலவு வாசல்',
    'Strict risk lot cap': 'கடுமையான இடர் லாட் வரம்பு',
    'Breakeven at 1R': '1R-இல் சமநிலை நிறுத்தம்',
    'Cancel': 'ரத்து செய்',
    'Apply settings': 'அமைப்புகளைப் பயன்படுத்து',
    'Run backtest': 'பின்னோட்ட சோதனையை இயக்கு',
    'Research only · No orders placed': 'ஆராய்ச்சி மட்டுமே · ஆர்டர்கள் இல்லை',
  };
  function screenTitle(id, language) { const screen = screens.find(s => s.id === id); return language === 'ta' ? tamilTitles[(screen?.number || 2) - 1] : screen?.title || id; }
  function translate(text, language) { return language === 'ta' ? tamil[text] || text : text; }
  return { trackedCoins: workspace => workspace?.trackedCoins || ['BTC', 'ETH', 'SOL'], screens, nav, families, family, parent, kernels, parameters, parametersForStrategy, catalogEntries, catalogById, resolution, coverage, paperSummary, paperCurve, tradeMatches, closedDayChange,
    futuresKernels, strategyDefaults, starterPresets, futuresDefaults, futuresConfig, futuresPreview, advancedDefaults, advancedConfig, phase8I18nKeys, phase9I18nKeys, researchSetupI18nKeys, fundingLabel, positionExposure, sessionAccounting, sessionCurve, allOrders, orderTimeline, filterAlerts, preferences, protectionDefaults, screenTitle, translate };
});

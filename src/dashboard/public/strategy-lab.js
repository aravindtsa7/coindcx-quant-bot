/* Research Lab, Strategy Library, Schema Builder, Curated Saved Results & Matrix UI module. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    const mod = factory();
    root.WorkspaceStrategyLab = mod;
    if (root.window && root.window !== root) root.window.WorkspaceStrategyLab = mod;
  }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  function createStrategyLab(C) {
    const {
      S, U, $, h, n, money, pct, date, sign, badge, panel, table, kpi, metrics, empty, link, select, field,
      options, kernelName, pairName, protectionLabel, protectionFields, backtestWindowFields, engineFields,
      api, errorText, evidence, notice, toast, refreshAfterMutation, render, formValues,
      backtestPayload, exportLinks, tradeTable, lineChart, coinOptions, timeOptions,
    } = C;

    const L = {
      advancedOpen: false,
      activeTab: 'overview',
      stalePreview: false,
      backtestSearch: '',
      backtestCategory: 'ALL',
      strategySearch: '',
      strategyCategory: 'ALL',
      strategyOrigin: 'ALL',
      strategyCoin: 'ALL',
      strategyTimeframe: 'ALL',
      strategyIncludeArchived: false,
      activeRevisionsFor: null,
      activeRevisions: null,
      savedQuery: '',
      savedStrategy: '',
      savedCoin: '',
      savedTag: '',
      savedSortBy: 'createdAt',
      savedSortDir: 'desc',
      savedIncludeArchived: false,
      savedEntriesCache: null,
      compareIds: new Set(),
      compareResult: null,
      replayResults: new Map(),
      editingSavedId: null,
      chartPayload: null,
      chartSourceId: null,
      chartLoadingId: null,
      chartError: null,
      chartInstance: null,
      modalStrategyId: null,
      paperEligibility: {
        loading: false,
        openForSavedId: null,
        report: null,
        error: null,
        leverageOverride: '',
      },
    };

    const lang = () => S.workspace?.settings?.language || 'en';
    const tr = text => U.translate(text, lang());
    const savedStrategies = () => S.workspace?.savedStrategies || [];
    const savedBacktests = () => Array.isArray(L.savedEntriesCache) ? L.savedEntriesCache : (S.workspace?.savedBacktests || []);
    const catalogList = () => U.catalogEntries(S.workspace);
    const catalogCategories = () => ['ALL', ...new Set(catalogList().map(c => c.category).filter(Boolean))];
    const activeReportId = () => S.report?._savedBacktestId || S.report?.runId || null;
    const isValidTimeframeForStrategy = (entry, tf) => {
      if (!entry || !Array.isArray(entry.supportedTimeframes)) return true;
      const mins = Number(U.resolution[tf] || 0);
      return !mins || entry.supportedTimeframes.includes(mins);
    };

    function renderCatalogSelectOptions(selectedId, searchText = '', categoryFilter = 'ALL') {
      const q = String(searchText || '').trim().toLowerCase();
      const presetMatches = savedStrategies().filter(p => !q || `${p.name} ${p.strategy}`.toLowerCase().includes(q));
      const catMatches = catalogList().filter(c => {
        if (categoryFilter !== 'ALL' && c.category !== categoryFilter) return false;
        if (!q) return true;
        return `${c.id} ${c.displayName} ${c.category} ${c.origin || ''} ${c.description || ''}`.toLowerCase().includes(q);
      });

      const groups = [];
      if (presetMatches.length) {
        groups.push(`<optgroup label="Saved Strategy Presets">${presetMatches.map(p => `<option value="${h(p.id)}"${String(p.id) === String(selectedId) ? ' selected' : ''}>Saved · ${h(p.name)} (v${h(p.revision || 1)} · ${h(p.strategy)})</option>`).join('')}</optgroup>`);
      }
      const cats = [...new Set(catMatches.map(c => c.category || 'GENERAL'))];
      for (const cat of cats) {
        const items = catMatches.filter(c => (c.category || 'GENERAL') === cat);
        groups.push(`<optgroup label="${h(tr(cat))}">${items.map(c => `<option value="${h(c.id)}"${String(c.id) === String(selectedId) ? ' selected' : ''}>${h(c.displayName)} (${h(c.id)})</option>`).join('')}</optgroup>`);
      }
      if (!groups.length) {
        groups.push(`<option value="${h(selectedId || 'ema-trend')}">${h(selectedId || 'EMA Trend')}</option>`);
      }
      return groups.join('');
    }

    function renderSchemaField(fieldDef, value) {
      const val = value === undefined ? fieldDef.defaultValue : value;
      const name = fieldDef.key;
      const label = fieldDef.label || name;
      if (fieldDef.type === 'boolean') {
        return select(label, name, [['true', 'On'], ['false', 'Off']], String(Boolean(val)));
      }
      if (Array.isArray(fieldDef.enumValues) && fieldDef.enumValues.length) {
        return select(label, name, fieldDef.enumValues, String(val));
      }
      if (fieldDef.type === 'integer' || fieldDef.type === 'number') {
        const minAttr = fieldDef.min !== undefined ? `min="${h(fieldDef.min)}"` : '';
        const maxAttr = fieldDef.max !== undefined ? `max="${h(fieldDef.max)}"` : '';
        const stepAttr = fieldDef.step !== undefined ? `step="${h(fieldDef.step)}"` : (fieldDef.type === 'integer' ? 'step="1"' : 'step="any"');
        return field(label, name, val ?? '', 'number', `${minAttr} ${maxAttr} ${stepAttr}`.trim());
      }
      return field(label, name, Array.isArray(val) ? JSON.stringify(val) : (val ?? ''), 'text');
    }

    function renderSchemaParameters(strategyId, params = {}, grouped = false) {
      if (U.kernels.some(k => k.id === strategyId) && typeof C.coreParameterFields === 'function') {
        return C.coreParameterFields(strategyId, params);
      }
      const entry = U.catalogById(S.workspace, strategyId);
      if (!entry || !Array.isArray(entry.parameters)) return '';
      const merged = { ...entry.defaults, ...(params || {}) };
      if (!grouped) {
        return entry.parameters.map(f => renderSchemaField(f, merged[f.key])).join('');
      }
      const scopes = [
        ['SIGNAL', 'Signal Parameters'],
        ['MACRO_COST', 'Macro & Cost Parameters'],
        ['SESSION', 'Session Parameters'],
      ];
      return scopes.map(([scopeKey, scopeTitle]) => {
        const fields = entry.parameterGroups?.[scopeKey] || entry.parameters.filter(f => f.scope === scopeKey);
        if (!fields.length) return '';
        return `<div class="param-group full"><p class="eyebrow">${h(scopeTitle)}</p><div class="form-grid">${fields.map(f => renderSchemaField(f, merged[f.key])).join('')}</div></div>`;
      }).join('');
    }

    function renderMatrixGridFields(strategyId) {
      const entry = U.catalogById(S.workspace, strategyId);
      const numericFields = (entry?.parameters || []).filter(p => p.type === 'integer' || p.type === 'number');
      if (!numericFields.length) {
        return '<p class="small muted full">Selected fixed strategy has no sweepable parameters (runs single baseline cell per coin).</p>';
      }
      const rows = numericFields.slice(0, 6).map(p => `<label class="matrix-grid-row"><span>${h(p.label || p.key)} <small class="mono">${h(p.key)}</small></span><input name="grid_${h(p.key)}" value="${h(p.defaultValue)}" placeholder="e.g. ${h(p.defaultValue)}" data-matrix-grid-key="${h(p.key)}"></label>`).join('');
      return `<div class="form-grid two full">${rows}</div>`;
    }

    function countMatrixCells(form) {
      if (!form) return 1;
      const v = formValues(form);
      const coinsCount = v.universe === 'ALL' ? Math.max(1, coinOptions.length) : 1;
      const strategy = C.selectedKernel ? C.selectedKernel(v) : (v.selection || 'ema-trend');
      let paramCombos = 1;
      const gridInputs = form.querySelectorAll ? [...form.querySelectorAll('[data-matrix-grid-key]')] : [];
      if (gridInputs.length) {
        for (const inp of gridInputs) {
          const vals = String(inp.value || '').split(',').map(s => s.trim()).filter(Boolean);
          if (vals.length > 0) paramCombos *= new Set(vals).size;
        }
      } else if (['ema-trend', 'multi-timeframe-trend'].includes(strategy)) {
        const fCount = new Set(String(v.fastPeriods || '9').split(',').map(s => s.trim()).filter(Boolean)).size || 1;
        const sCount = new Set(String(v.slowPeriods || '21').split(',').map(s => s.trim()).filter(Boolean)).size || 1;
        paramCombos = fCount * sCount;
      }
      return coinsCount * paramCombos;
    }

    function renderUnsupportedCapabilitiesBlock(capabilities) {
      const list = Array.isArray(capabilities) && capabilities.length ? capabilities : [
        {
          capability: 'HISTORICAL_8H_FUNDING_FEED',
          code: 'UNSUPPORTED_PROVIDER_CAPABILITY',
          status: 'UNAVAILABLE_UNVERIFIED_DATASET',
          summary: 'Historical 8h funding rates are unavailable on CoinDCX public feeds; only explicit fixed-rate simulation is supported.',
        },
        {
          capability: 'MARK_PRICE_1M_TRIGGERS',
          code: 'UNSUPPORTED_PROVIDER_CAPABILITY',
          status: 'UNAVAILABLE_UNVERIFIED_DATASET',
          summary: 'Historical 1m mark-price triggers are unavailable on CoinDCX public feeds; only traded OHLC triggers are supported.',
        },
      ];
      return `<div class="form-section capability-disabled">
        <h3>${h(tr('Unsupported Provider Capability'))}</h3>
        <div class="form-grid two">
          <label class="capability-field">${h(tr('Historical 8h Funding Feed'))} ${badge('UNSUPPORTED_PROVIDER_CAPABILITY', 'amber')}
            <select name="historicalFundingDisabled" disabled><option>HISTORICAL_8H · Unavailable</option></select>
            <small>${h(list[0]?.summary || '')}</small>
          </label>
          <label class="capability-field">${h(tr('Mark-Price 1m Triggers'))} ${badge('UNSUPPORTED_PROVIDER_CAPABILITY', 'amber')}
            <select name="triggerSource" disabled><option value="TRADE">TRADE · Closed OHLC (MARK Unavailable)</option></select>
            <small>${h(list[1]?.summary || '')}</small>
          </label>
        </div>
      </div>`;
    }

    function renderAdvancedDrawer(c) {
      const f = U.futuresConfig({ gstRatePct: 18, breakevenAt1R: false, ...U.strategyDefaults(c.strategy), ...c });
      const adv = { ...U.advancedDefaults, ...c };
      return `<div class="form-section">
        <button type="button" class="drawer-toggle" data-lab="toggle-advanced" aria-expanded="${L.advancedOpen}" aria-controls="advanced-settings-drawer">
          <span>${h(tr('Advanced Settings'))}</span>
          <small class="mono">${L.advancedOpen ? '▾ Hide' : '▸ Fee Mode · GST · MTM Breaker · Warmup · Walk-Forward · Margin & Funding'}</small>
        </button>
        <section id="advanced-settings-drawer" class="advanced-drawer" ${L.advancedOpen ? '' : 'hidden'}>
          <div class="form-section">
            <h3>Explicit Execution Costs &amp; Fee Mode</h3>
            <div class="form-grid two">
              ${select(tr('Fee Mode'), 'feeMode', [['', 'Default · Fill Liquidity bps'], ['taker', 'taker (entry & exit)'], ['taker_maker_tp', 'taker_maker_tp (maker TP)'], ['maker', 'maker (taker stop)'], ['maker_maker', 'maker_maker (0 slip/spread)']], adv.feeMode || '')}
              ${select('Fill liquidity', 'fillLiquidity', ['TAKER', 'MAKER'], c.fillLiquidity || 'TAKER')}
              ${field('Taker fee bps', 'takerFeeBps', c.takerFeeBps ?? 5, 'number', 'min="0" max="100" step="any" required')}
              ${field('Maker fee bps', 'makerFeeBps', c.makerFeeBps ?? 2, 'number', 'min="0" max="100" step="any" required')}
              ${field('Market slippage bps', 'slippageBps', c.slippageBps ?? 2, 'number', 'min="0" max="100" step="any" required')}
              ${field('Spread bps', 'spreadBps', c.spreadBps ?? 1, 'number', 'min="0" max="100" step="any" required')}
              ${field('Stop slippage bps', 'stopSlippageBps', c.stopSlippageBps ?? 5, 'number', 'min="0" max="100" step="any" required')}
              ${select('Margin Mode', 'marginMode', ['ISOLATED'], 'ISOLATED')}
            </div>
          </div>
          <div class="form-section">
            <h3>Engine Timing, Warmup &amp; Backtest Risk Controls</h3>
            <div class="form-grid two">
              ${field(tr('Max Daily Loss % · Backtest MTM Daily Breaker'), 'maxDailyLossPct', adv.maxDailyLossPct ?? 0, 'number', 'min="0" max="99.9" step="any"')}
              ${field(tr('Warmup Lookback Bars'), 'warmupLookbackBars', adv.warmupLookbackBars ?? '', 'number', 'min="0" max="5000" step="1" placeholder="Auto / 0"')}
              ${select(tr('Signal Exit Timing'), 'signalExitTiming', [['BAR_CLOSE', 'BAR_CLOSE (Default)'], ['NEXT_OPEN', 'NEXT_OPEN (Include XSIG)']], adv.signalExitTiming || 'BAR_CLOSE')}
              ${select(tr('SL Before Liquidation'), 'slBeforeLiquidation', [['false', 'Off (Conservative Liq First)'], ['true', 'On (SL Tighter Than Liq)']], String(Boolean(adv.slBeforeLiquidation)))}
              ${field(tr('Walk-Forward Windows'), 'walkForwardWindows', adv.walkForwardWindows ?? '', 'number', 'min="2" max="12" step="1" placeholder="Off (2–12 windows)"')}
              ${field('Maintenance Margin (bps)', 'maintenanceMarginRateBps', f.maintenanceMarginRateBps, 'number', 'min="0" max="1000" step="any" required data-futures-input')}
              ${field('Liquidation Fee (bps)', 'liquidationFeeBps', f.liquidationFeeBps, 'number', 'min="0" max="1000" step="any" required')}
            </div>
            <p class="small muted">Backtest MTM Daily Breaker checks UTC day-start MTM equity and is strictly distinct from M7 live/paper realized daily loss.</p>
          </div>
          <div class="futures-section">
            <h3>Futures Margin &amp; Leverage</h3>
            <div class="futures-preview" data-futures-preview>${C.marginPreview ? C.marginPreview(U.futuresPreview({ ...f, maxOrderNotionalInr: c.maxOrderNotionalInr })) : ''}</div>
          </div>
          ${engineFields(f)}
          <div class="form-section"><h3>Trailing Stop-Loss</h3><div class="form-grid two">${field('Trailing SL %', 'trailingStopPct', f.trailingStopPct, 'number', 'min="0" max="99.999" step="any" required')}${field('Activation %', 'trailingActivationPct', f.trailingActivationPct, 'number', 'min="0" max="1000" step="any" required')}</div><p class="small muted">Zero trail disables it. Closed-candle extremes tighten the stop for the following candle.</p></div>
          <div class="form-section"><h3>Perpetual Funding Model</h3><div class="form-grid two">${select('Funding', 'fundingMode', [['EXCLUDED', 'Excluded'], ['MODELED_FIXED_BPS', 'Modeled 8h Rate (bps)']], f.fundingMode, 'data-futures-input')}${field('Modeled 8h Rate (bps)', 'fundingRateBpsPer8h', f.fundingRateBpsPer8h, 'number', `min="-100" max="100" step="any" ${f.fundingMode === 'EXCLUDED' ? 'disabled' : 'required'}`)}</div><p class="small muted">Fixed rate at 00:00, 08:00 and 16:00 UTC. Positive: longs pay, shorts receive. Historical funding and mark prices are not reconstructed. LIVE LOCKED.</p></div>
          ${renderUnsupportedCapabilitiesBlock(S.report?.unsupportedProviderCapabilities)}
        </section>
      </div>`;
    }

    function renderDiagnosticsTab(r) {
      const d = r.diagnostics || {};
      const warmup = r.warmup || {};
      const rejections = Object.entries(d.filterRejections || {});
      return `<div class="kpis">
        ${kpi('Signals Triggered', n(d.signals ?? 0, 0), 'Raw eligible entry signals', 'blue-text')}
        ${kpi('Warmup Bars Loaded', n(warmup.warmupBarsLoaded ?? 0, 0), 'Pre-window causal priming', 'teal')}
        ${kpi('Cost-Gate Skips', n(d.skippedCostGate ?? 0, 0), 'ATR / Close below multiplier', 'amber-text')}
        ${kpi('Daily Halts', n(d.dailyHalts ?? 0, 0), d.dailyBreakerKind || 'BACKTEST_MTM_EQUITY_BREAKER', (d.dailyHalts || 0) > 0 ? 'negative' : 'positive')}
      </div>
      <div class="equal-columns">
        ${panel('Blocked & Skipped Counts', metrics([
          ['Skipped In Position', n(d.skippedInPosition ?? 0, 0)],
          ['Skipped Cooldown', n(d.skippedCooldown ?? 0, 0)],
          ['Skipped Min Notional', n(d.skippedMinNotional ?? d.SKIPPED_MIN_NOTIONAL ?? 0, 0)],
          ['Skipped Insufficient Margin', n(d.skippedMargin ?? d.INSUFFICIENT_MARGIN ?? 0, 0)],
          ['Skipped Risk Budget', n(d.skippedRiskBudget ?? 0, 0)],
          ['Skipped ATR Warmup', n(d.skippedAtrWarmup ?? 0, 0)],
          ['Skipped Daily Halt', n(d.skippedDailyHalt ?? 0, 0)],
          ['Skipped Cost Gate', n(d.skippedCostGate ?? 0, 0)],
        ]), 'Zero trades are emitted during pre-window warmup.')}
        ${panel('Filter Rejections', table(['Filter Reason', 'Rejected Signals'], rejections.map(([k, count]) => [`<span class="mono">${h(k)}</span>`, n(count, 0)]), 'No external filter rejections recorded.'), 'Macro, regime, and rule-specific exclusions', '', true)}
      </div>`;
    }

    function renderWalkForwardTab(r) {
      const wf = Array.isArray(r.walkForward) ? r.walkForward : [];
      if (!wf.length) {
        return empty('No walk-forward split computed', 'Open Advanced Settings → Walk-Forward Windows (2–12) and re-run to inspect sub-window stability.');
      }
      return panel('Inline Walk-Forward Sub-Windows', table(
        ['Window', 'UTC Range', 'Bars', 'Trades', 'Net P&L ₹', 'Return %', 'Profit Factor', 'Win Rate', 'Max DD'],
        wf.map(w => [
          badge(w.label, 'blue'),
          `<span class="mono">${h(date(w.fromMs))}<small>${h(date(w.toMs))}</small></span>`,
          n(w.bars, 0),
          n(w.totalTrades, 0),
          `<span class="${sign(w.netPnlInr)}">${money(w.netPnlInr)}</span>`,
          `<span class="${sign(w.returnPct)}">${pct(w.returnPct)}</span>`,
          w.profitFactor == null ? 'N/D' : n(w.profitFactor),
          pct(w.winRatePct),
          pct(w.maxDrawdownPct),
        ]),
      ), 'Sequential non-overlapping chronological evaluation sub-windows', '', true);
    }

    function renderSavedResultsWorkbench() {
      const all = savedBacktests();
      const q = L.savedQuery.trim().toLowerCase();
      const filtered = all.filter(e => {
        if (!L.savedIncludeArchived && e.archived) return false;
        if (L.savedStrategy && e.summary?.strategy !== L.savedStrategy) return false;
        if (L.savedCoin && e.summary?.coin !== L.savedCoin) return false;
        if (L.savedTag && !(e.tags || []).some(t => t.toLowerCase().includes(L.savedTag.toLowerCase()))) return false;
        if (q && ![e.name, e.notes, e.sourceRunId, e.summary?.strategy, e.summary?.coin, ...(e.tags || [])].join(' ').toLowerCase().includes(q)) return false;
        return true;
      }).sort((a, b) => {
        const dir = L.savedSortDir === 'asc' ? 1 : -1;
        if (L.savedSortBy === 'netPnlInr') return ((a.summary?.netPnlInr || 0) - (b.summary?.netPnlInr || 0)) * dir;
        if (L.savedSortBy === 'winRatePct') return ((a.summary?.winRatePct || 0) - (b.summary?.winRatePct || 0)) * dir;
        if (L.savedSortBy === 'maxDrawdownPct') return ((a.summary?.maxDrawdownPct || 0) - (b.summary?.maxDrawdownPct || 0)) * dir;
        if (L.savedSortBy === 'name') return String(a.name || '').localeCompare(String(b.name || '')) * dir;
        return ((a.createdAtMs || 0) - (b.createdAtMs || 0)) * dir;
      });

      const toolbar = `<div class="toolbar">
        <input class="search" type="search" value="${h(L.savedQuery)}" placeholder="Search saved results…" data-lab-input="saved-query">
        <select data-lab-change="saved-coin">${options([['', 'All coins'], ...coinOptions.map(c => [c, c])], L.savedCoin)}</select>
        <select data-lab-change="saved-sort">${options([
          ['createdAt', 'Newest first'], ['netPnlInr', 'Net P&L ₹'], ['winRatePct', 'Win Rate %'], ['maxDrawdownPct', 'Max DD %'], ['name', 'Name'],
        ], L.savedSortBy)}</select>
        <label class="check-field"><input type="checkbox" ${L.savedIncludeArchived ? 'checked' : ''} data-lab-change="saved-archived"> Include archived</label>
        <button type="button" class="${L.compareIds.size >= 2 ? 'primary' : ''}" data-lab="compare-saved" ${L.compareIds.size < 2 ? 'disabled' : ''}>${h(tr('Compare Selected'))} (${L.compareIds.size})</button>
      </div>`;

      const rows = filtered.map(item => {
        const checked = L.compareIds.has(item.id) ? 'checked' : '';
        const replay = L.replayResults.get(item.id);
        const replayBadge = replay
          ? badge(replay.status, replay.status === 'EXACT_MATCH' ? 'teal' : 'amber')
          : '';
        const metaEditor = L.editingSavedId === item.id
          ? `<form class="saved-edit-form" data-lab-form="edit-saved-meta" data-id="${h(item.id)}">
              <div class="form-grid two">
                ${field('Name', 'name', item.name, 'text', 'maxlength="120" required')}
                ${field('Tags (comma-separated)', 'tags', (item.tags || []).join(', '), 'text')}
                ${field('Notes', 'notes', item.notes || '', 'text', 'class="full" maxlength="2000"')}
              </div>
              <div class="toolbar"><button type="submit" class="primary">Save Metadata</button><button type="button" data-lab="cancel-edit-saved">Cancel</button><span class="small muted mono">reportHash preserved</span></div>
            </form>`
          : '';
        const replayDetail = replay
          ? `<div class="replay-box">
              <div class="badge-row">
                ${badge(tr(replay.status), replay.status === 'EXACT_MATCH' ? 'teal' : 'amber')}
                ${badge(`Dataset: ${replay.checks?.datasetHashMatch ? 'OK' : 'DRIFT'}`, replay.checks?.datasetHashMatch ? 'teal' : 'red')}
                ${badge(`Revision: ${replay.checks?.strategyRevisionMatch ? 'OK' : 'DRIFT'}`, replay.checks?.strategyRevisionMatch ? 'teal' : 'red')}
                ${badge(`Policy: ${replay.checks?.enginePolicyVersionMatch ? 'OK' : 'DRIFT'}`, replay.checks?.enginePolicyVersionMatch ? 'teal' : 'red')}
                ${badge(`Params: ${replay.checks?.paramsHashMatch ? 'OK' : 'DRIFT'}`, replay.checks?.paramsHashMatch ? 'teal' : 'red')}
                ${badge(`ReportHash: ${replay.checks?.reportHashMatch ? 'OK' : 'DRIFT'}`, replay.checks?.reportHashMatch ? 'teal' : 'red')}
              </div>
              ${replay.driftReasons?.length ? `<small class="negative">Drift reasons: ${h(replay.driftReasons.join(', '))}</small>` : '<small class="positive">Zero drift · 0 external HTTP calls</small>'}
            </div>`
          : '';

        return [
          `<input type="checkbox" aria-label="Select ${h(item.name)} for compare" ${checked} data-lab-change="compare-toggle" data-id="${h(item.id)}">`,
          `<strong>${h(item.name)}</strong>${item.archived ? ` ${badge('ARCHIVED', 'amber')}` : ''}<small class="mono">${h(item.id)} · ${h(item.summary?.coin)} ${h(item.summary?.timeframe)} · ${h(item.summary?.strategy)}</small><small>${h((item.tags || []).join(', ') || 'No tags')} · hash ${h(item.fingerprint?.reportHash?.slice(0, 12))}…</small>${metaEditor}${replayDetail}`,
          `<span class="${sign(item.summary?.netPnlInr)}">${money(item.summary?.netPnlInr)}</span><small>${n(item.summary?.totalTrades, 0)} trades · ${pct(item.summary?.winRatePct)} win</small>`,
          replayBadge || `<span class="small muted">${h(item.fingerprint?.datasetSource || '—')}</span>`,
          `<div class="toolbar">
            <button type="button" data-lab="view-saved" data-id="${h(item.id)}">View</button>
            <button type="button" data-lab="replay-saved" data-id="${h(item.id)}">${h(tr('Exact Replay'))}</button>
            <button type="button" data-lab="restore-saved" data-id="${h(item.id)}">${h(tr('Restore Config'))}</button>
            <button type="button" data-lab="edit-saved" data-id="${h(item.id)}">${h(tr('Rename'))}</button>
            <button type="button" data-lab="dup-saved" data-id="${h(item.id)}">${h(tr('Duplicate'))}</button>
            <button type="button" data-lab="archive-saved" data-id="${h(item.id)}">${h(tr(item.archived ? 'Delete' : 'Archive'))}</button>
            <button type="button" class="primary" data-lab="check-paper-eligibility" data-id="${h(item.id)}">${h(tr('Deploy to Paper'))}</button>
          </div>`,
        ];
      });

      const compareCard = L.compareResult
        ? panel('Side-by-Side Saved Comparison', table(
          ['Entry', 'Strategy', 'Net P&L ₹', 'Δ Net P&L ₹', 'Profit Factor', 'Win Rate %', 'Max DD %', 'Trades'],
          (L.compareResult.entries || []).map((entry, idx) => {
            const delta = L.compareResult.deltasFromBaseline?.[idx] || {};
            return [
              `<strong>${h(entry.name)}</strong>${idx === 0 ? ` ${badge('BASELINE', 'blue')}` : ''}`,
              `${h(entry.summary?.strategy)} · ${h(entry.summary?.timeframe)}`,
              money(entry.summary?.netPnlInr),
              `<span class="${sign(delta.netPnlDeltaInr)}">${idx === 0 ? '—' : money(delta.netPnlDeltaInr)}</span>`,
              entry.summary?.profitFactor == null ? 'N/D' : n(entry.summary.profitFactor),
              pct(entry.summary?.winRatePct),
              pct(entry.summary?.maxDrawdownPct),
              n(entry.summary?.totalTrades, 0),
            ];
          }),
        ), `Baseline: ${h(L.compareResult.baselineId)}`, '<button type="button" data-lab="clear-compare">Close compare</button>', true)
        : '';

      const renderPaperEligibilityPanel = () => {
        const pe = L.paperEligibility;
        if (!pe.openForSavedId) return '';
        const rep = pe.report;
        let body = '';
        if (pe.loading) {
          body = '<p class="small muted">Evaluating server-authoritative Paper eligibility…</p>';
        } else if (pe.error && !rep) {
          body = `<div class="callout error">${h(pe.error)}</div>`;
        } else if (rep) {
          const advisoryText = rep.replayAdvisory?.status === 'EXACT_MATCH'
            ? tr('EXACT MATCH')
            : rep.replayAdvisory?.status === 'DRIFT_DETECTED'
              ? tr('DRIFT DETECTED (advisory)')
              : tr('UNVERIFIED (advisory)');
          const advisoryTone = rep.replayAdvisory?.status === 'EXACT_MATCH'
            ? 'teal'
            : rep.replayAdvisory?.status === 'DRIFT_DETECTED'
              ? 'red'
              : 'amber';
          const statusBadge = `<span class="${rep.eligible ? 'eligibility-badge-pass' : 'eligibility-badge-blocked'}" data-testid="paper-eligibility-status">${h(tr(rep.eligible ? 'Eligible for Paper' : 'Paper Blocked'))}</span>`;
          const refusals = rep.refusalReasons?.length
            ? `<div class="callout error" data-testid="paper-refusal-reasons"><strong>${h(tr('Refusal reasons'))}:</strong><ul>${rep.refusalReasons.map(r => `<li>${h(r)}</li>`).join('')}</ul></div>`
            : '';
          const checkRows = (rep.checks || []).map(c => [
            `<span class="mono">${h(c.code)}</span>`,
            badge(c.status, c.status === 'PASS' ? 'teal' : c.status === 'FAIL' ? 'red' : 'amber'),
            h(c.message),
          ]);
          const disclosure = `<div class="disclosure-box" data-testid="paper-operator-disclosure">
            <strong>${h(tr('Paper Eligibility & Operator Disclosure'))}</strong>
            <ul>
              <li>${h(tr('Manual operator-stepped paper execution only (no autonomous background trading daemon).'))}</li>
              <li>${h(tr('Enforces M7 risk limits, 1x–20x CoinDCX leverage bounds, and active protective stops.'))}</li>
              <li>${h(tr('LIVE LOCKED: zero live order endpoints, historical 8h funding, or 1m mark triggers.'))}</li>
            </ul>
          </div>`;
          const deployForm = `<form id="paper-deploy-from-saved-form" class="form-grid" data-lab-form="deploy-saved-to-paper" data-id="${h(rep.savedBacktestId)}">
            ${field(tr('Paper session name'), 'name', `${rep.savedBacktestName} (Paper)`, 'text', 'maxlength="100" required')}
            ${field(tr('Paper leverage (1x–20x)'), 'leverage', pe.leverageOverride || String(rep.leverage ?? 1), 'number', 'id="paper-deploy-leverage" step="any" min="1" max="50" required')}
            <div class="form-actions full">
              <button type="button" data-lab="recheck-paper-eligibility" data-id="${h(rep.savedBacktestId)}">Recheck Eligibility</button>
              <button type="submit" class="primary" data-lab="confirm-deploy-paper" ${rep.eligible ? '' : 'disabled'}>${h(tr('Confirm Deploy to Paper'))}</button>
            </div>
          </form>`;
          body = `${pe.error ? `<div class="callout error">${h(pe.error)}</div>` : ''}
            <div class="badge-row">${statusBadge}${badge(`${tr('Replay freshness advisory')}: ${advisoryText}`, advisoryTone)}${badge('LIVE LOCKED', 'amber')}</div>
            ${metrics([
              ['Saved ID', rep.savedBacktestId],
              ['Report Hash', `${String(rep.reportHash || '').slice(0, 14)}…`],
              ['Strategy', `${rep.strategyTitle || rep.strategyId} (${rep.strategySourceProject || '—'})`],
              ['Revision / Params', `${rep.strategyRevision || '—'} / ${String(rep.paramsHash || '').slice(0, 10)}…`],
              ['Instrument', `${rep.coin} · ${rep.timeframe} · ${rep.leverage}x`],
              [tr('Replay freshness advisory'), rep.replayAdvisory?.summary || advisoryText],
            ])}
            ${refusals}
            ${disclosure}
            ${table([tr('Server eligibility checks'), 'Status', 'Detail'], checkRows, 'No checks recorded.')}
            ${deployForm}`;
        }
        return `<div class="paper-eligibility-panel" data-testid="paper-eligibility-panel">${panel(tr('Paper Eligibility & Operator Disclosure'), body, `Source: ${h(pe.openForSavedId)}`, `<button type="button" data-lab="close-paper-deploy">${h(tr('Close'))}</button>`, true)}</div>`;
      };

      return `${toolbar}${compareCard}${renderPaperEligibilityPanel()}${panel('Curated Saved Results (.local/saved-backtests.json)', table(['Cmp', 'Saved Backtest & Fingerprint', 'Summary', 'Status / Replay', 'Actions'], rows, 'No curated saved backtests yet. Run a backtest, inspect the preview, and use Name & Save.'), 'Sealed immutable report snapshots separate from auto-retained reports.', '', true)}`;
    }

    function renderLowerTabs(r) {
      const tabs = [
        ['overview', tr('Overview')],
        ['trades', `${tr('Trades')} (${r.trades?.length || 0})`],
        ['equity', tr('Equity / DD')],
        ['diagnostics', tr('Blocked & Diagnostics')],
        ['walkforward', `${tr('Walk-Forward')}${r.walkForward?.length ? ` (${r.walkForward.length})` : ''}`],
        ['fees', tr('Fees & Funding')],
        ['audit', tr('Audit / Evidence')],
        ['saved', `${tr('Saved Results')} (${savedBacktests().length})`],
      ];
      const bar = `<div class="lab-tabs" role="tablist">${tabs.map(([id, label]) => `<button type="button" role="tab" aria-selected="${L.activeTab === id}" class="lab-tab ${L.activeTab === id ? 'active' : ''}" data-lab="tab" data-tab="${h(id)}">${h(label)}</button>`).join('')}</div>`;
      const s = r.summary || {};
      let content = '';
      if (L.activeTab === 'overview') {
        content = `<div class="equal-columns">
          ${panel('Accounting Summary', metrics([
            ['Gross P&L', money(s.grossPnlInr)],
            ['Net P&L', money(s.netPnlInr)],
            ['Total Fees incl. GST', money(s.totalFeesInr)],
            ['GST on Fees', money(s.gstInr ?? 0)],
            ['Funding ₹', money(s.totalFundingInr ?? 0)],
            ['Avg Margin ROI', pct(s.avgMarginRoiPct)],
            ['Leverage · Mode', `${r.config.leverage ?? 1}x · ISOLATED`],
            ['Conversion', `${n(r.conversion?.inrPerUsdt, 4)} (${r.conversion?.source || '—'})`],
          ]), 'Explicit modeled economics.')}
          ${panel('Execution Assumptions', `<ul class="list">${(r.assumptions || []).map(a => `<li>${h(a)}</li>`).join('')}</ul>`)}
        </div>`;
      } else if (L.activeTab === 'trades') {
        content = panel('Modeled Trades', tradeTable(r.trades || []), `${r.trades?.length || 0} closed trades`, link('Full Event Ledger →', 'ledger'), true);
      } else if (L.activeTab === 'equity') {
        content = `<div class="equal-columns">
          ${panel('Equity Curve ₹', lineChart(r.equityCurve, 'equityInr', 'Equity INR'))}
          ${panel('Drawdown %', lineChart(r.equityCurve, 'drawdownPct', 'Drawdown %'))}
        </div>`;
      } else if (L.activeTab === 'diagnostics') {
        content = renderDiagnosticsTab(r);
      } else if (L.activeTab === 'walkforward') {
        content = renderWalkForwardTab(r);
      } else if (L.activeTab === 'fees') {
        content = `<div class="equal-columns">
          ${panel('Fees, GST & Perpetual Funding', metrics([
            ['Total Fees ₹', money(s.totalFeesInr)],
            ['GST Rate / Amount ₹', `${n(r.config.gstRatePct ?? 0, 1)}% · ${money(s.gstInr ?? 0)}`],
            ['Total Funding ₹', money(s.totalFundingInr ?? 0)],
            ['Funding Model', s.fundingLabel || U.fundingLabel(r.config)],
            ['Effective Fee Mode', r.config.feeMode || r.config.fillLiquidity || 'TAKER'],
            ['Slippage / Spread / Stop Slip (bps)', `${r.config.slippageBps ?? 0} / ${r.config.spreadBps ?? 0} / ${r.config.stopSlippageBps ?? 0}`],
          ]))}
          ${panel('Provider Capability Disclosures', table(['Capability', 'Code', 'Summary'], (r.unsupportedProviderCapabilities || []).map(u => [badge(u.capability, 'amber'), `<span class="mono">${h(u.code)}</span>`, h(u.summary)]), 'Historical funding and 1m mark triggers remain unavailable on public feeds.'), '', true)}
        </div>`;
      } else if (L.activeTab === 'audit') {
        const exportId = activeReportId();
        content = panel('Report Identity & Retained Runs', `<div class="toolbar">${exportLinks(exportId)}<button type="button" data-action="report-json">Inspect JSON</button>${link('Full Backtest Results', 'results')}${link('Event Ledger', 'ledger')}</div>
          ${metrics([['Run ID', r.runId], ['Saved Curated ID', r._savedBacktestId || 'Preview only (unsaved)'], ['Protection Mode', s.protectionMode || r.protectionMode || '—'], ['Signal Timing', r.config.signalExitTiming || 'BAR_CLOSE']])}
          ${C.reportPickerPanel ? C.reportPickerPanel() : ''}`);
      } else if (L.activeTab === 'saved') {
        content = renderSavedResultsWorkbench();
      }
      return `${bar}<div class="lab-tab-panel">${content}</div>`;
    }

    function renderRightWorkspace() {
      const r = S.report;
      const staleBanner = `<div id="stale-preview-banner" class="callout stale-banner" ${L.stalePreview && r ? '' : 'hidden'}>
        <div><strong>${h(tr('Stale preview'))}:</strong> Setup parameters changed after this run. The displayed metrics and chart do not reflect current form values.</div>
        <button type="button" class="primary" data-lab="rerun-backtest">${h(tr('Re-run with current inputs'))}</button>
      </div>`;

      if (!r) {
        return `${staleBanner}
          ${panel('Research Workspace Preview', empty('Ready to simulate', 'Choose any of the 46 strategies on the left, adjust protection and Advanced Settings if needed, then click Run historical backtest.'), 'Interactive Candlestick Chart, Diagnostics, Walk-Forward, and Curated Saved Results appear here.')}
          ${renderSavedResultsWorkbench()}`;
      }

      const s = r.summary || {};
      const returnPct = r.config?.capitalInr ? (Number(s.netPnlInr || 0) / Number(r.config.capitalInr)) * 100 : 0;
      const kpiRibbon = `<div class="kpis five">
        ${kpi('Net P&L ₹', money(s.netPnlInr), `Return ${pct(returnPct)}`, sign(s.netPnlInr))}
        ${kpi('Profit Factor', s.profitFactor == null ? 'N/D' : n(s.profitFactor), `${pct(s.winRatePct)} win rate · ${n(s.totalTrades, 0)} trades`)}
        ${kpi('Max Drawdown', pct(s.maxDrawdownPct), `${n(s.liquidationCount ?? 0, 0)} liquidations`, (s.liquidationCount || 0) > 0 ? 'negative' : 'amber-text')}
        ${kpi('Fees + GST ₹', money(s.totalFeesInr), `GST ₹${n(s.gstInr ?? 0)} · Fund ₹${n(s.totalFundingInr ?? 0)}`)}
        ${kpi('1m Protection', (s.protectionMode || r.protectionMode) === '1M' ? 'Active (1M)' : 'HTF Only', `${r.config?.leverage ?? 1}x · LIVE LOCKED`, (s.protectionMode || r.protectionMode) === '1M' ? 'positive' : 'amber-text', true)}
      </div>`;

      const saveBar = panel(tr('Name & Save Backtest'), `<form id="save-backtest-form" class="form-grid">
        ${field('Saved Result Name', 'name', `${r.config?.coin || S.coin} · ${kernelName(r.config?.strategy)} (${r.config?.timeframe})`, 'text', 'maxlength="120" required')}
        ${field('Tags (comma-separated)', 'tags', `${String(r.config?.coin || '').toLowerCase()}, ${r.config?.timeframe}`, 'text')}
        ${field('Research Notes', 'notes', '', 'text', 'maxlength="2000" placeholder="Optional regime or assumption note"')}
        <div class="form-actions full">
          <button type="submit" class="primary">${h(tr('Save Result'))}</button>
          <span class="small muted">Seals immutable report + fingerprint in .local/saved-backtests.json</span>
          ${link('Full Results Screen →', 'results')}
          ${link('Event Ledger →', 'ledger')}
        </div>
      </form>`);

      const chartPanel = panel(`${tr('Candlestick Chart')} · ${pairName(r.pair)} (${r.config?.timeframe})`,
        `<div id="research-chart-host">${L.chartError ? `<div class="callout error">${h(L.chartError)}</div>` : ''}</div>`,
        `Run ${r._savedBacktestId || r.runId} · Interactive Canvas (Zero CDN)`,
        `<div class="toolbar">${badge(r.config?.strategy || 'strategy', 'blue')}${badge('LIVE LOCKED', 'amber')}</div>`);

      return `${staleBanner}${kpiRibbon}${chartPanel}${saveBar}${renderLowerTabs(r)}`;
    }

    function renderBacktest() {
      const defaults = U.preferences(S.workspace);
      const c = {
        coin: S.coin,
        strategy: 'ema-trend',
        timeframe: S.timeframe,
        bars: 300,
        capitalInr: defaults.defaultEquityInr,
        maxOrderNotionalInr: defaults.defaultMaxOrderNotionalInr,
        ...U.protectionDefaults(S.workspace),
        ...U.advancedDefaults,
        takerFeeBps: 5,
        makerFeeBps: 2,
        slippageBps: 2,
        spreadBps: 1,
        stopSlippageBps: 5,
        ...(S.backtestDraft || {}),
      };
      const activeSelection = c.selection || c.strategy || 'ema-trend';
      const resolvedEntry = U.catalogById(S.workspace, c.strategy);
      const tfValid = isValidTimeframeForStrategy(resolvedEntry, c.timeframe);

      const leftForm = panel('Backtest configuration', `<form id="backtest-form">
        <div class="form-section" style="margin-top:0;padding-top:0;border-top:0">
          <div class="toolbar" style="justify-content:space-between">
            <h3>Futures starter presets</h3>
            <button type="button" data-lab="open-strategy-modal">${h(tr('Open Strategy Lab'))}</button>
          </div>
          <div class="chips">${U.starterPresets.map((p, i) => `<button type="button" data-action="starter-preset" data-index="${i}">${h(p.label)}</button>`).join('')}</div>
          <p class="small muted">Closed-candle transition signals · Hold on neutral · Breakeven at 1R · 18% GST</p>
        </div>
        <div class="form-section">
          <h3>${h(tr('Strategy'))} &amp; Universe</h3>
          <div class="form-grid two">
            ${field(tr('Search strategies'), 'strategyFilter', L.backtestSearch, 'search', 'placeholder="Filter 46 catalog templates…" data-lab-input="backtest-strat-filter"')}
            ${select('Category', 'strategyCategory', catalogCategories().map(cat => [cat, cat === 'ALL' ? tr('All categories') : tr(cat)]), L.backtestCategory, 'data-lab-change="backtest-strat-cat"')}
          </div>
          <div class="form-grid two" style="margin-top:12px">
            <label class="full">Saved strategy / kernel
              <select name="selection" data-preset-select>${renderCatalogSelectOptions(activeSelection, L.backtestSearch, L.backtestCategory)}</select>
            </label>
            ${select('Coin', 'coin', coinOptions, c.coin)}
            ${select('Timeframe', 'timeframe', timeOptions, c.timeframe)}
            ${!tfValid ? '<p class="small amber-text full">Selected timeframe is outside the strategy recommended timeframe list.</p>' : ''}
            ${backtestWindowFields(c)}
            ${field('Virtual capital ₹', 'capitalInr', c.capitalInr, 'number', 'min="1" required')}
            ${field('Max order notional ₹', 'maxOrderNotionalInr', c.maxOrderNotionalInr, 'number', 'min="1" required')}
            ${select('Leverage', 'leverage', Array.from({ length: 20 }, (_, i) => [i + 1, `${i + 1}x`]), c.leverage ?? 3, 'data-futures-input')}
          </div>
        </div>
        <div class="form-section">
          <h3>Kernel parameters</h3>
          <div class="form-grid" data-parameters>${renderSchemaParameters(c.strategy, c.parameters, true)}</div>
        </div>
        <div class="form-section">
          <h3>Stop loss &amp; take profit</h3>
          ${protectionFields(c, true)}
        </div>
        ${renderAdvancedDrawer(c)}
        <div class="form-actions">
          <button type="submit" class="primary">${h(tr('Run historical backtest'))} →</button>
          <p>Explicit funding model · PAPER · no promotion</p>
        </div>
      </form>`, 'Local 1m archive first; bounded CoinDCX reads for missing minutes', badge('LIVE LOCKED', 'amber'));

      return `<div class="research-lab">
        <aside class="lab-rail">${leftForm}</aside>
        <div class="lab-main">${renderRightWorkspace()}</div>
      </div>`;
    }

    function renderStrategies() {
      const cat = L.strategyCategory, orig = L.strategyOrigin, q = L.strategySearch.trim().toLowerCase();
      const tfMin = L.strategyTimeframe !== 'ALL' ? Number(U.resolution[L.strategyTimeframe] || 0) : 0;

      const filteredCatalog = catalogList().filter(entry => {
        if (cat !== 'ALL' && entry.category !== cat) return false;
        if (orig !== 'ALL' && entry.origin !== orig) return false;
        if (tfMin && Array.isArray(entry.supportedTimeframes) && !entry.supportedTimeframes.includes(tfMin)) return false;
        if (q && ![entry.id, entry.displayName, entry.category, entry.description, entry.entryRuleSummary].join(' ').toLowerCase().includes(q)) return false;
        return true;
      });

      const filteredSaved = savedStrategies().filter(p => {
        if (!L.strategyIncludeArchived && p.archived) return false;
        if (L.strategyCoin !== 'ALL' && p.coinAssignment && p.coinAssignment !== 'ALL' && p.coinAssignment !== L.strategyCoin) return false;
        if (L.strategyTimeframe !== 'ALL' && p.timeframe !== L.strategyTimeframe) return false;
        if (cat !== 'ALL') {
          const ce = U.catalogById(S.workspace, p.strategy);
          if (ce && ce.category !== cat) return false;
        }
        if (q && ![p.name, p.strategy, p.coinAssignment, p.timeframe].join(' ').toLowerCase().includes(q)) return false;
        return true;
      });

      const origins = ['ALL', ...new Set(catalogList().map(c => c.origin).filter(Boolean))];
      const filtersBar = `<div class="toolbar">
        <input class="search" type="search" value="${h(L.strategySearch)}" placeholder="Search 46 strategies & presets…" data-lab-input="strat-search">
        <select data-lab-change="strat-cat">${options(catalogCategories().map(x => [x, x === 'ALL' ? tr('All categories') : tr(x)]), L.strategyCategory)}</select>
        <select data-lab-change="strat-origin">${options(origins.map(x => [x, x === 'ALL' ? 'All origins' : x]), L.strategyOrigin)}</select>
        <select data-lab-change="strat-coin">${options(['ALL', ...coinOptions], L.strategyCoin)}</select>
        <select data-lab-change="strat-tf">${options(['ALL', ...timeOptions], L.strategyTimeframe)}</select>
        <label class="check-field"><input type="checkbox" ${L.strategyIncludeArchived ? 'checked' : ''} data-lab-change="strat-archived"> Show archived</label>
        ${link('Open Strategy Builder →', 'builder', true)}
      </div>`;

      const catalogCards = `<div class="strategy-grid">${filteredCatalog.map(k => `<article class="strategy-card">
        <div class="badge-row">${badge(tr(k.category || 'RESEARCH'), 'blue')}${badge(k.origin || 'CATALOG')}</div>
        <h2>${h(k.displayName || k.id)}</h2>
        <p>${h(k.entryRuleSummary || k.description)}</p>
        <small class="mono muted">${h(k.id)} · TF: ${(k.supportedTimeframes || []).join('/')}m</small>
        <div class="card-foot">
          <button type="button" data-action="configure-kernel" data-kernel="${h(k.id)}">Configure →</button>
          <button type="button" class="primary" data-lab="load-catalog-backtest" data-id="${h(k.id)}">${h(tr('Load into Backtest'))}</button>
        </div>
      </article>`).join('') || empty('No catalog templates match these filters')}</div>`;

      const revPanel = L.activeRevisions
        ? panel(`${tr('Revision History')} · ${L.activeRevisionsFor}`, table(
          ['Rev', 'ID', 'Coin', 'Timeframe', 'Parameters', 'Updated', 'Actions'],
          L.activeRevisions.map(rev => [
            badge(`v${rev.revision || 1}`, 'blue'),
            `<span class="mono">${h(rev.id)}</span>`,
            h(rev.coinAssignment || 'ALL'),
            h(rev.timeframe),
            `<span class="mono">${h(JSON.stringify(rev.parameters || {}))}</span>`,
            h(date(rev.updatedAtMs)),
            `<button type="button" data-action="backtest-preset" data-id="${h(rev.id)}">${h(tr('Load into Backtest'))}</button>`,
          ]),
        ), 'Immutable revision chain (latest revision first)', '<button type="button" data-lab="close-revisions">Close revisions</button>', true)
        : '';

      const savedTable = panel(`Saved Strategy Presets (${filteredSaved.length})`, table(
        ['Name & Revision', 'Template', 'Coin', 'TF', 'Protection', 'Updated', 'Actions'],
        filteredSaved.map(p => [
          `<strong>${h(p.name)}</strong> ${badge(`v${p.revision || 1}`, 'blue')}${p.archived ? ` ${badge('ARCHIVED', 'amber')}` : ''}`,
          `<span class="mono">${h(p.strategy)}</span>`,
          badge(p.coinAssignment || 'ALL'),
          h(p.timeframe),
          h(protectionLabel(p.slMode, p.slValue)) + ' / ' + h(protectionLabel(p.tpMode, p.tpValue)),
          h(date(p.updatedAtMs)),
          `<div class="toolbar">
            <button type="button" data-action="edit-preset" data-id="${h(p.id)}">Edit</button>
            <button type="button" data-action="backtest-preset" data-id="${h(p.id)}">${h(tr('Load into Backtest'))}</button>
            <button type="button" data-lab="view-revisions" data-id="${h(p.id)}">Revisions</button>
            <button type="button" data-lab="dup-strategy" data-id="${h(p.id)}">${h(tr('Duplicate'))}</button>
            <button type="button" data-lab="restore-defaults" data-id="${h(p.id)}">${h(tr('Restore Defaults'))}</button>
            <button type="button" data-lab="archive-strategy" data-id="${h(p.id)}" data-archived="${!p.archived}">${h(tr(p.archived ? 'Unarchive' : 'Archive'))}</button>
          </div>`,
        ]),
      ), 'Immutable revisions · creating/updating preserves historical snapshots.', link('New preset', 'builder', true), true);

      return `${filtersBar}${panel(`Authoritative Catalog (${filteredCatalog.length} / ${catalogList().length} strategies)`, catalogCards)}${revPanel}${savedTable}`;
    }

    function renderBuilder() {
      const draft = S.builder || { name: '', strategy: 'ema-trend', timeframe: S.timeframe, coinAssignment: 'ALL', parameters: {}, ...U.protectionDefaults(S.workspace) };
      const catalogSelect = renderCatalogSelectOptions(draft.strategy, '', 'ALL');
      const entry = U.catalogById(S.workspace, draft.strategy);
      const revTable = draft.id && L.activeRevisionsFor === draft.id && L.activeRevisions
        ? panel(tr('Revision History'), table(['Rev', 'Parameters', 'Updated'], L.activeRevisions.map(r => [`v${r.revision || 1}`, `<span class="mono">${h(JSON.stringify(r.parameters))}</span>`, h(date(r.updatedAtMs))])), '', '', true)
        : '';

      return `<div class="two-column">
        <div>${panel('Strategy configuration', `<form id="builder-form">
          <div class="form-grid two">
            ${select('Research coin', 'coin', coinOptions, S.coin, 'data-builder-coin')}
            ${select(tr('Coin Assignment'), 'coinAssignment', [['ALL', 'ALL Tracked Coins'], ...coinOptions.map(c => [c, c])], draft.coinAssignment || 'ALL')}
            ${field('Preset name', 'name', draft.name, 'text', 'maxlength="100" required placeholder="e.g. SOL BB squeeze · 15m"')}
            <label>Strategy kernel<select name="strategy" data-kernel-select>${catalogSelect}</select></label>
            ${select('Timeframe', 'timeframe', timeOptions, draft.timeframe)}
          </div>
          ${entry ? `<p class="small muted" style="margin-top:10px">${h(entry.entryRuleSummary || entry.description)} · Category: ${h(tr(entry.category))}</p>` : ''}
          <div class="form-section"><h3>Kernel parameters</h3><div class="form-grid" data-parameters>${renderSchemaParameters(draft.strategy, draft.parameters, true)}</div></div>
          <div class="form-section"><h3>Stop loss &amp; take profit</h3>${protectionFields(draft)}</div>
          ${C.futuresFields(draft, true)}
          <div class="form-actions">
            <button type="submit" class="primary">${draft.id ? 'Create New Revision' : 'Save strategy preset'}</button>
            ${draft.id ? `<button type="button" data-lab="restore-defaults" data-id="${h(draft.id)}">${h(tr('Restore Defaults'))}</button>` : ''}
            ${link('Strategy library', 'strategies')}
          </div>
        </form>`)}</div>
        <div>${panel('Configuration contract', `<ul class="list">
          <li><div><b>46-strategy authoritative catalog</b><small>CoinDCX + parity-verified Delta rules &amp; built-ins.</small></div>${badge('CATALOG', 'blue')}</li>
          <li><div><b>Immutable revisions</b><small>Editing an existing preset creates revision v(N+1) without mutating historical snapshots.</small></div>${badge('VERSIONED', 'teal')}</li>
          <li><div><b>Permission boundary</b><small>Saving a configuration never enables live trading.</small></div>${badge('LIVE LOCKED', 'amber')}</li>
        </ul>`)}${revTable}</div>
      </div>`;
    }

    function renderMatrix() {
      const defaults = U.preferences(S.workspace);
      const selectedStrat = L.modalStrategyId || 'ema-trend';
      const entry = U.catalogById(S.workspace, selectedStrat);
      const legacyGrid = ['ema-trend', 'multi-timeframe-trend'].includes(selectedStrat)
        ? `<div class="form-grid two" style="margin-top:14px"><label>Fast EMA grid<input name="fastPeriods" value="5, 9" required data-grid-input data-matrix-grid-key="fastPeriod"><small>Comma-separated integers · EMA / MTF kernels</small></label><label>Slow EMA grid<input name="slowPeriods" value="21, 30" required data-grid-input data-matrix-grid-key="slowPeriod"><small>At most 64 coin × parameter cells</small></label></div>`
        : '';
      const schemaGrid = `<div class="form-section"><h3>Schema Parameter Grid <span class="pill blue" data-matrix-cell-meter>Cells: 1 / 64</span></h3>${renderMatrixGridFields(selectedStrat)}</div>`;
      const baseForm = `<div class="form-grid">
        <label>Strategy / saved preset<select name="selection" data-preset-select data-matrix-strat>${renderCatalogSelectOptions(selectedStrat, '', 'ALL')}</select></label>
        ${select('Coin universe', 'universe', [...coinOptions, ['ALL', 'All tracked coins']], S.coin)}
        ${select('Timeframe', 'timeframe', timeOptions, S.timeframe)}
        ${field('Bars', 'bars', 300, 'number', 'min="100" max="1000" required')}
        ${field('Virtual capital ₹', 'capitalInr', defaults.defaultEquityInr, 'number', 'min="1" required')}
        ${field('Max order notional ₹', 'maxOrderNotionalInr', defaults.defaultMaxOrderNotionalInr, 'number', 'min="1" required')}
      </div>
      <div class="form-section"><h3>Kernel parameters (${h(entry?.displayName || selectedStrat)})</h3><div data-parameters class="form-grid">${renderSchemaParameters(selectedStrat, {}, false)}</div>${legacyGrid}</div>
      ${schemaGrid}
      <div class="form-section"><h3>Trade protection</h3>${protectionFields(U.protectionDefaults(S.workspace))}</div>
      ${C.futuresFields(U.protectionDefaults(S.workspace))}
      <div class="form-section"><h3>Execution costs</h3><div class="form-grid">${field('Taker fee bps', 'takerFeeBps', 5, 'number', 'min="0" max="100" step="any" required')}${field('Spread bps', 'spreadBps', 1, 'number', 'min="0" max="100" step="any" required')}${field('Stop slippage bps', 'stopSlippageBps', 5, 'number', 'min="0" max="100" step="any" required')}</div></div>`;

      return `${panel('Parameter grid search (Schema-Driven · Max 64 Cells)', `<form id="matrix-form">${baseForm}<div class="form-actions"><button type="submit" class="primary">Run research matrix</button><p>Predeclared parameterGrid · bounded ≤ 64 cells · no promotion</p></div></form>`, 'A single fetched dataset per coin is replayed for every parameter cell.')}<div id="matrix-result">${C.renderMatrixResult ? C.renderMatrixResult() : ''}</div>`;
    }

    function parseSchemaGridValue(raw, fieldType) {
      if (fieldType === 'integer') return Math.trunc(Number(raw));
      if (fieldType === 'number') return Number(raw);
      if (fieldType === 'boolean') return ['true', '1', 'on'].includes(String(raw).toLowerCase());
      return String(raw);
    }

    function buildResearchPayload(form) {
      const values = formValues(form);
      const base = backtestPayload(form);
      const { coin: _omitCoin, ...payload } = base;
      const coins = values.universe === 'ALL' ? [...coinOptions] : [values.universe];
      const entry = U.catalogById(S.workspace, payload.strategy);
      const gridInputs = form.querySelectorAll ? [...form.querySelectorAll('[data-matrix-grid-key]')] : [];

      if (['ema-trend', 'multi-timeframe-trend'].includes(payload.strategy) && values.fastPeriods !== undefined && values.slowPeriods !== undefined) {
        const parsePeriodList = text => {
          const parts = String(text).split(',').map(s => s.trim());
          if (parts.some(s => !/^\d+$/.test(s) || Number(s) < 2)) throw new Error('Parameter grids require comma-separated positive integer periods (minimum 2).');
          return [...new Set(parts.map(Number))];
        };
        const fastPeriods = parsePeriodList(values.fastPeriods);
        const slowPeriods = parsePeriodList(values.slowPeriods);
        if (coins.length * fastPeriods.length * slowPeriods.length > 64) {
          throw new Error('The matrix is bounded to 64 coin × parameter cells. Reduce the grid.');
        }
        return { ...payload, coins, fastPeriods, slowPeriods };
      }

      const parameterGrid = {};
      let cells = coins.length;
      for (const inp of gridInputs) {
        const key = inp.dataset.matrixGridKey;
        const rawList = String(inp.value || '').split(',').map(s => s.trim()).filter(Boolean);
        if (!rawList.length) continue;
        const def = entry?.parameters?.find(p => p.key === key);
        const parsed = [...new Set(rawList.map(v => parseSchemaGridValue(v, def?.type || 'number')))];
        parameterGrid[key] = parsed;
        cells *= parsed.length;
      }
      if (cells > 64) {
        throw new Error('The matrix is bounded to 64 coin × parameter cells. Reduce the grid.');
      }
      return Object.keys(parameterGrid).length ? { ...payload, coins, parameterGrid } : { ...payload, coins };
    }

    function buildBacktestPayload(form) {
      const v = formValues(form);
      const strategy = C.selectedKernel ? C.selectedKernel(v) : (v.selection || v.strategy || 'ema-trend');
      const adv = U.advancedConfig(v);
      const fut = U.futuresConfig({ ...U.strategyDefaults(strategy), ...v });
      const payload = {
        coin: v.coin || S.coin,
        strategy,
        timeframe: v.timeframe,
        bars: Number(v.bars || 300),
        capitalInr: Number(v.capitalInr),
        maxOrderNotionalInr: Number(v.maxOrderNotionalInr),
        parameters: U.parametersForStrategy(strategy, v.timeframe, v, S.workspace),
        ...fut,
        maxDailyLossPct: adv.maxDailyLossPct,
        signalExitTiming: adv.signalExitTiming,
        slBeforeLiquidation: adv.slBeforeLiquidation,
        stopLossMode: v.stopLossMode,
        stopLossValue: ['PERCENT', 'INR'].includes(v.stopLossMode) ? Number(v.stopLossValue) : 0,
        takeProfitMode: v.takeProfitMode,
        takeProfitValue: ['PERCENT', 'INR'].includes(v.takeProfitMode) ? Number(v.takeProfitValue) : 0,
        takerFeeBps: Number(v.takerFeeBps),
        spreadBps: Number(v.spreadBps),
        stopSlippageBps: Number(v.stopSlippageBps),
      };
      if (adv.feeMode) payload.feeMode = adv.feeMode;
      if (adv.warmupLookbackBars !== undefined) payload.warmupLookbackBars = adv.warmupLookbackBars;
      if (adv.walkForwardWindows !== undefined) payload.walkForwardWindows = adv.walkForwardWindows;
      for (const key of ['makerFeeBps', 'slippageBps']) if (v[key] !== undefined) payload[key] = Number(v[key]);
      if (v.fillLiquidity) payload.fillLiquidity = v.fillLiquidity;
      if (form.id === 'backtest-form' && v.lookbackMode) {
        payload.fromDate = v.fromDate;
        payload.toDate = v.toDate;
        if (v.lookbackMode === 'DAYS') payload.days = Number(v.days);
      }
      return payload;
    }

    function openStrategyLabModal(strategyId) {
      const dialog = $('#strategy-lab-dialog');
      const body = $('#strategy-lab-modal-body');
      if (!dialog || !body) return;
      const targetId = strategyId || S.backtestDraft?.strategy || 'ema-trend';
      const entry = U.catalogById(S.workspace, targetId);
      body.innerHTML = `<div class="badge-row">${badge(tr(entry?.category || 'RESEARCH'), 'blue')}${badge(entry?.origin || 'CATALOG')}${badge(targetId)}</div>
        <p class="small muted">${h(entry?.entryRuleSummary || entry?.description || '')}</p>
        <form id="modal-strategy-form" class="form-section">
          <div class="form-grid two">
            ${field('Preset Name (to save as revision)', 'name', `${entry?.displayName || targetId} Preset`, 'text', 'maxlength="100" required')}
            ${select(tr('Coin Assignment'), 'coinAssignment', [['ALL', 'ALL'], ...coinOptions.map(c => [c, c])], 'ALL')}
          </div>
          <div class="form-grid" data-parameters style="margin-top:14px">${renderSchemaParameters(targetId, S.backtestDraft?.parameters || {}, true)}</div>
          <div class="form-actions">
            <button type="button" data-lab="apply-modal-to-backtest" data-id="${h(targetId)}" class="primary">Apply to Backtest</button>
            <button type="submit">Save as Preset Revision</button>
          </div>
          <input type="hidden" name="strategy" value="${h(targetId)}">
        </form>`;
      dialog.showModal?.();
    }

    function mountChartIfReady() {
      const host = $('#research-chart-host');
      if (!host || !window.ResearchChart) return;
      if (L.chartInstance) {
        L.chartInstance.destroy();
        L.chartInstance = null;
      }
      if (!L.chartPayload) return;
      L.chartInstance = window.ResearchChart.mount(host, L.chartPayload, {
        timezone: S.workspace?.settings?.timezone || 'Asia/Calcutta',
        t: tr,
      });
    }

    async function hydrateChart(version, getRouteVersion) {
      const id = activeReportId();
      if (!['backtest', 'results'].includes(S.route) || !id) return;
      if (L.chartSourceId === id && L.chartPayload) {
        mountChartIfReady();
        return;
      }
      L.chartLoadingId = id;
      L.chartError = null;
      try {
        const data = await api(`/api/backtests/${encodeURIComponent(id)}/chart`);
        if (getRouteVersion() !== version) return;
        L.chartSourceId = id;
        L.chartPayload = data;
        mountChartIfReady();
      } catch (err) {
        if (getRouteVersion() !== version) return;
        L.chartError = errorText(err);
        // Local fallback directly from retained report candles when offline mock has no chart endpoint.
        if (Array.isArray(S.report?.candles)) {
          L.chartPayload = {
            sourceId: id,
            pair: S.report.pair,
            timeframe: S.report.config?.timeframe || '15m',
            strategy: S.report.config?.strategy || '',
            candles: S.report.candles,
            overlays: [],
            markers: [],
            tradeLines: [],
          };
          L.chartError = null;
          mountChartIfReady();
        }
      } finally {
        L.chartLoadingId = null;
      }
    }

    async function loadSavedBacktestsList() {
      const res = await api('/api/saved-backtests?includeArchived=true');
      L.savedEntriesCache = res.savedBacktests || [];
      if (S.workspace) S.workspace.savedBacktests = L.savedEntriesCache;
    }

    async function handleClick(el) {
      const actionName = el.dataset.lab;
      if (actionName === 'toggle-advanced') {
        L.advancedOpen = !L.advancedOpen;
        const drawer = $('#advanced-settings-drawer');
        if (drawer) drawer.hidden = !L.advancedOpen;
        el.setAttribute('aria-expanded', String(L.advancedOpen));
        return true;
      }
      if (actionName === 'tab') {
        L.activeTab = el.dataset.tab || 'overview';
        render();
        mountChartIfReady();
        return true;
      }
      if (actionName === 'rerun-backtest') {
        const form = $('#backtest-form');
        if (form) form.dispatchEvent?.({ type: 'submit', preventDefault() {} });
        return true;
      }
      if (actionName === 'open-strategy-modal') {
        openStrategyLabModal(L.modalStrategyId || S.backtestDraft?.strategy || 'ema-trend');
        return true;
      }
      if (actionName === 'apply-modal-to-backtest') {
        const form = $('#modal-strategy-form');
        const strategyId = el.dataset.id;
        if (form) {
          const vals = formValues(form);
          S.backtestDraft = {
            ...(S.backtestDraft || {}),
            strategy: strategyId,
            selection: strategyId,
            parameters: U.parametersForStrategy(strategyId, S.timeframe, vals, S.workspace),
          };
        }
        $('#strategy-lab-dialog')?.close?.();
        L.stalePreview = Boolean(S.report);
        render();
        mountChartIfReady();
        return true;
      }
      if (actionName === 'load-catalog-backtest') {
        const entry = U.catalogById(S.workspace, el.dataset.id);
        S.backtestDraft = {
          strategy: el.dataset.id,
          selection: el.dataset.id,
          timeframe: entry?.defaultTimeframe || S.timeframe,
          parameters: { ...(entry?.defaults || {}) },
        };
        L.modalStrategyId = el.dataset.id;
        location.hash = 'backtest';
        return true;
      }
      if (actionName === 'close-revisions') {
        L.activeRevisions = null;
        L.activeRevisionsFor = null;
        render();
        return true;
      }
      if (actionName === 'cancel-edit-saved') {
        L.editingSavedId = null;
        render();
        return true;
      }
      if (actionName === 'edit-saved') {
        L.editingSavedId = el.dataset.id;
        render();
        return true;
      }
      if (actionName === 'clear-compare') {
        L.compareResult = null;
        render();
        return true;
      }
      if (actionName === 'restore-saved') {
        const entry = await api(`/api/saved-backtests/${encodeURIComponent(el.dataset.id)}`);
        const cfg = entry.report?.config || {};
        S.backtestDraft = { ...cfg, selection: cfg.strategy };
        L.stalePreview = false;
        S.route = 'backtest';
        render();
        toast(`Restored configuration from ${entry.name}`);
        return true;
      }
      if (actionName === 'view-saved') {
        const entry = await api(`/api/saved-backtests/${encodeURIComponent(el.dataset.id)}`);
        S.report = { ...entry.report, _savedBacktestId: entry.id };
        L.stalePreview = false;
        L.chartPayload = null;
        L.chartSourceId = null;
        L.activeTab = 'overview';
        render();
        await hydrateChart(0, () => 0);
        return true;
      }
      if (actionName === 'replay-saved') {
        const res = await api(`/api/saved-backtests/${encodeURIComponent(el.dataset.id)}/replay`, {});
        L.replayResults.set(el.dataset.id, res);
        render();
        toast(`Replay ${res.status} (${(res.driftReasons || []).join(', ') || '0 drift reasons'})`);
        return true;
      }
      if (actionName === 'dup-saved') {
        await api(`/api/saved-backtests/${encodeURIComponent(el.dataset.id)}/duplicate`, {});
        await loadSavedBacktestsList();
        await refreshAfterMutation();
        render();
        toast('Duplicated curated saved backtest');
        return true;
      }
      if (actionName === 'archive-saved') {
        const current = savedBacktests().find(x => x.id === el.dataset.id);
        const query = current?.archived ? '' : '?archive=true';
        await api(`/api/saved-backtests/${encodeURIComponent(el.dataset.id)}${query}`, undefined, 'DELETE');
        L.compareIds.delete(el.dataset.id);
        await loadSavedBacktestsList();
        await refreshAfterMutation();
        render();
        toast(current?.archived ? 'Saved backtest deleted' : 'Saved backtest archived');
        return true;
      }
      if (actionName === 'compare-saved') {
        L.compareResult = await api('/api/saved-backtests/compare', { ids: [...L.compareIds] });
        render();
        return true;
      }
      if (actionName === 'view-revisions') {
        const res = await api(`/api/strategies/${encodeURIComponent(el.dataset.id)}/revisions`);
        L.activeRevisionsFor = el.dataset.id;
        L.activeRevisions = res.revisions || [];
        render();
        return true;
      }
      if (actionName === 'dup-strategy') {
        await api(`/api/strategies/${encodeURIComponent(el.dataset.id)}/duplicate`, {});
        await refreshAfterMutation();
        render();
        toast('Strategy duplicated as revision v1');
        return true;
      }
      if (actionName === 'restore-defaults') {
        const updated = await api(`/api/strategies/${encodeURIComponent(el.dataset.id)}/restore-defaults`, {});
        if (S.builder?.id === el.dataset.id) S.builder = updated;
        await refreshAfterMutation();
        render();
        toast(`Restored catalog defaults (v${updated.revision})`);
        return true;
      }
      if (actionName === 'archive-strategy') {
        const archived = el.dataset.archived !== 'false';
        await api(`/api/strategies/${encodeURIComponent(el.dataset.id)}/archive`, { archived });
        await refreshAfterMutation();
        render();
        toast(archived ? 'Strategy archived' : 'Strategy unarchived');
        return true;
      }
      if (actionName === 'check-paper-eligibility') {
        L.paperEligibility = {
          loading: true,
          openForSavedId: el.dataset.id,
          report: null,
          error: null,
          leverageOverride: '',
        };
        render();
        try {
          const rep = await api(`/api/saved-backtests/${encodeURIComponent(el.dataset.id)}/paper-eligibility`);
          L.paperEligibility = {
            loading: false,
            openForSavedId: el.dataset.id,
            report: rep,
            error: null,
            leverageOverride: String(rep.leverage ?? ''),
          };
        } catch (err) {
          L.paperEligibility = {
            loading: false,
            openForSavedId: el.dataset.id,
            report: null,
            error: errorText(err),
            leverageOverride: '',
          };
        }
        render();
        return true;
      }
      if (actionName === 'recheck-paper-eligibility') {
        const levEl = $('#paper-deploy-leverage');
        const lev = levEl?.value?.trim() || '';
        const qs = lev ? `?leverage=${encodeURIComponent(lev)}` : '';
        try {
          const rep = await api(`/api/saved-backtests/${encodeURIComponent(el.dataset.id)}/paper-eligibility${qs}`);
          L.paperEligibility = {
            loading: false,
            openForSavedId: el.dataset.id,
            report: rep,
            error: null,
            leverageOverride: lev || String(rep.leverage ?? ''),
          };
        } catch (err) {
          L.paperEligibility = {
            ...L.paperEligibility,
            loading: false,
            error: errorText(err),
            leverageOverride: lev,
          };
        }
        render();
        return true;
      }
      if (actionName === 'close-paper-deploy') {
        L.paperEligibility = {
          loading: false,
          openForSavedId: null,
          report: null,
          error: null,
          leverageOverride: '',
        };
        render();
        return true;
      }
      return false;
    }

    function handleChange(el) {
      if (el.form?.id === 'backtest-form' && S.report && !L.stalePreview && !el.dataset.labChange) {
        L.stalePreview = true;
        const banner = $('#stale-preview-banner');
        if (banner) banner.hidden = false;
      }
      if (el.dataset?.matrixStrat !== undefined || (el.form?.id === 'matrix-form' && el.name === 'selection')) {
        L.modalStrategyId = el.value;
        if (el.form?.id === 'matrix-form') render();
        return true;
      }
      if (el.form?.id === 'matrix-form') {
        const meter = el.form.querySelector?.('[data-matrix-cell-meter]');
        if (meter) meter.textContent = `Cells: ${countMatrixCells(el.form)} / 64`;
      }
      const key = el.dataset?.labChange;
      if (!key) return false;
      if (key === 'backtest-strat-cat') L.backtestCategory = el.value;
      else if (key === 'strat-cat') L.strategyCategory = el.value;
      else if (key === 'strat-origin') L.strategyOrigin = el.value;
      else if (key === 'strat-coin') L.strategyCoin = el.value;
      else if (key === 'strat-tf') L.strategyTimeframe = el.value;
      else if (key === 'strat-archived') L.strategyIncludeArchived = Boolean(el.checked);
      else if (key === 'saved-coin') L.savedCoin = el.value;
      else if (key === 'saved-sort') L.savedSortBy = el.value;
      else if (key === 'saved-archived') L.savedIncludeArchived = Boolean(el.checked);
      else if (key === 'compare-toggle') {
        const id = el.dataset.id;
        if (el.checked) L.compareIds.add(id);
        else L.compareIds.delete(id);
      }
      render();
      return true;
    }

    function handleInput(el) {
      if (el.form?.id === 'backtest-form' && S.report && !L.stalePreview && !el.dataset.labInput) {
        L.stalePreview = true;
        const banner = $('#stale-preview-banner');
        if (banner) banner.hidden = false;
      }
      if (el.form?.id === 'matrix-form' && el.dataset?.matrixGridKey) {
        const meter = el.form.querySelector?.('[data-matrix-cell-meter]');
        if (meter) meter.textContent = `Cells: ${countMatrixCells(el.form)} / 64`;
      }
      const key = el.dataset?.labInput;
      if (!key) return false;
      if (key === 'backtest-strat-filter') {
        L.backtestSearch = el.value;
        const sel = el.form?.elements?.namedItem('selection');
        if (sel) sel.innerHTML = renderCatalogSelectOptions(sel.value, L.backtestSearch, L.backtestCategory);
        return true;
      }
      if (key === 'strat-search') { L.strategySearch = el.value; render(); return true; }
      if (key === 'saved-query') { L.savedQuery = el.value; render(); return true; }
      return false;
    }

    function handleSubmit(event) {
      const form = event.target;
      const labForm = form?.id === 'save-backtest-form' ? 'save-backtest'
        : form?.id === 'modal-strategy-form' ? 'modal-strategy'
          : form?.dataset?.labForm;
      if (!labForm) return false;
      event.preventDefault();
      void C.perform(event.submitter, 'Saving workspace item', async () => {
        const v = formValues(form);
        if (labForm === 'save-backtest') {
          if (!S.report?.runId) throw new Error('Run a backtest before saving.');
          const tags = String(v.tags || '').split(',').map(s => s.trim()).filter(Boolean);
          const created = await api('/api/saved-backtests', {
            runId: S.report.runId,
            name: String(v.name || '').trim(),
            notes: String(v.notes || ''),
            tags,
          });
          await loadSavedBacktestsList();
          await refreshAfterMutation();
          L.activeTab = 'saved';
          render();
          mountChartIfReady();
          toast(`Saved backtest: ${created.name}`);
        } else if (labForm === 'edit-saved-meta') {
          const tags = String(v.tags || '').split(',').map(s => s.trim()).filter(Boolean);
          await api(`/api/saved-backtests/${encodeURIComponent(form.dataset.id)}`, {
            name: String(v.name || '').trim(),
            notes: String(v.notes || ''),
            tags,
          }, 'PATCH');
          L.editingSavedId = null;
          await loadSavedBacktestsList();
          await refreshAfterMutation();
          render();
          toast('Updated saved backtest metadata (reportHash unchanged)');
        } else if (labForm === 'modal-strategy') {
          const strat = v.strategy || 'ema-trend';
          const result = await api('/api/strategies', {
            name: String(v.name || '').trim(),
            strategy: strat,
            timeframe: S.timeframe,
            coinAssignment: v.coinAssignment || 'ALL',
            parameters: U.parametersForStrategy(strat, S.timeframe, v, S.workspace),
            ...U.futuresConfig(U.strategyDefaults(strat)),
            maxOrderNotionalInr: Number(U.preferences(S.workspace).defaultMaxOrderNotionalInr),
            slMode: 'PERCENT',
            slValue: 1,
            tpMode: 'PERCENT',
            tpValue: 2,
          });
          await refreshAfterMutation();
          $('#strategy-lab-dialog')?.close?.();
          S.backtestDraft = { ...(S.backtestDraft || {}), selection: result.id, strategy: result.strategy, parameters: result.parameters };
          render();
          toast(`Saved strategy preset ${result.name} (v${result.revision || 1})`);
        } else if (labForm === 'deploy-saved-to-paper') {
          const id = form.dataset.id;
          const levNum = v.leverage !== '' && v.leverage !== undefined ? Number(v.leverage) : undefined;
          try {
            const res = await api(`/api/saved-backtests/${encodeURIComponent(id)}/deploy-paper`, {
              ...(String(v.name || '').trim() ? { name: String(v.name).trim() } : {}),
              ...(levNum !== undefined && Number.isFinite(levNum) ? { leverage: levNum } : {}),
            });
            L.paperEligibility = {
              loading: false,
              openForSavedId: null,
              report: null,
              error: null,
              leverageOverride: '',
            };
            await refreshAfterMutation();
            if (typeof window !== 'undefined' && window.location) window.location.hash = 'paper';
            render();
            toast(`Deployed Paper session: ${res.session?.name || id}`);
          } catch (err) {
            const qs = levNum !== undefined && Number.isFinite(levNum) ? `?leverage=${encodeURIComponent(String(levNum))}` : '';
            try {
              const latestRep = await api(`/api/saved-backtests/${encodeURIComponent(id)}/paper-eligibility${qs}`);
              L.paperEligibility = {
                loading: false,
                openForSavedId: id,
                report: latestRep,
                error: errorText(err),
                leverageOverride: levNum !== undefined ? String(levNum) : '',
              };
              render();
            } catch (_ignore) {
              // Keep initial eligibility report visible alongside refusal message.
            }
            throw err;
          }
        }
      });
      return true;
    }

    function onBacktestComplete(report) {
      S.report = report;
      L.stalePreview = false;
      L.chartPayload = null;
      L.chartSourceId = null;
    }

    return {
      L,
      renderBacktest,
      renderStrategies,
      renderBuilder,
      renderMatrix,
      renderSchemaParameters,
      buildBacktestPayload,
      buildResearchPayload,
      openStrategyLabModal,
      handleClick,
      handleChange,
      handleInput,
      handleSubmit,
      hydrateChart,
      mountChartIfReady,
      loadSavedBacktestsList,
      onBacktestComplete,
      renderUnsupportedCapabilitiesBlock,
    };
  }

  return createStrategyLab;
});

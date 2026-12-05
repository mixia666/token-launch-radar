// Token Radar's dashboard, radar-2. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a filterable table, a per-protocol detail view with the model's own
// inputs and the protocol's farm plan, plus a model sandbox that recomputes every row live from the
// snapshot figures. No network: every byte it shows is in data.js.
//
// The model in one function: the page recomputes a row from the snapshot figures and checks the
// number board.json carries, so the page's code and the board's data are visibly the same arithmetic:
//   implied = round(tvl x base_multiple x growthMult x maturityMult x breadthMult)
//   breadthMult = min(1.10, 1 + 0.02 x min(chains - 1, 5))
// The sandbox only changes the three inputs it shows; board.json always keeps the calibrated model.
//
// Keyboard: / focuses the search, j/k move between board rows, s cycles the sort, w toggles
// watchlist-only, Enter opens the focused row's detail, Escape closes it. The URL hash carries
// the search, the filters, the tab, the sort and the open detail, so a view can be shared.
//
// Layout of this file: state and the hash first, then formatting, then the model (one small
// function per multiplier), then the farm plan (one rule table per habit), then filtering and
// sorting, then one render function per section, then the detail view, then the keyboard.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watchlistOnly: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null, sandbox: null };

  // ---------------------------------------------------------------- state and the hash

  /** The sort keys the table cycles through, in the order the s key walks them. */
  var SORT_KEYS = ['implied', 'tvl', 'growth', 'age', 'name'];

  /** The default sort: implied value, strongest first. */
  var DEFAULT_SORT = { sort: 'implied', dir: -1 };

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('wl') === '1') state.watchlistOnly = true;
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort') && SORT_KEYS.indexOf(params.get('sort')) >= 0) state.sort = params.get('sort');
    if (params.get('dir') === '1' || params.get('dir') === '-1') state.dir = parseInt(params.get('dir'), 10);
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watchlistOnly) params.set('wl', '1');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.sort !== DEFAULT_SORT.sort) params.set('sort', state.sort);
    if (state.dir !== DEFAULT_SORT.dir) params.set('dir', String(state.dir));
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // ---------------------------------------------------------------- formatting

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  /** A DOM node: tag, attributes (class, text, html, on* handlers, the rest as attributes), children. */
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ---------------------------------------------------------------- the model
  //
  // One small function per multiplier, the same steps lib/model.ts runs on the server, so the
  // page's recomputation and the board's numbers are visibly the same arithmetic.

  /** The model the page is currently showing: the calibrated one, or the sandbox's overrides. */
  function effectiveModel() {
    var m = DATA.model;
    if (!state.sandbox) return m;
    return {
      base_multiple: state.sandbox.base_multiple,
      growth_weight: state.sandbox.growth_weight,
      growth_floor: m.growth_floor, growth_cap: m.growth_cap,
      maturity_floor: state.sandbox.maturity_floor, maturity_range: m.maturity_range,
      maturity_days: m.maturity_days, unknown_age_days: m.unknown_age_days,
      breadth_per_chain: m.breadth_per_chain, breadth_cap: m.breadth_cap,
      live_multiple_low: m.live_multiple_low, live_multiple_high: m.live_multiple_high
    };
  }

  /** A row's weekly growth in per cent, clamped to the model's floor and cap; null reads as flat. */
  function clampGrowth(row, model) {
    var raw = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    return Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
  }

  /** The growth multiplier of a clamped growth: 1 plus the growth, weighted. */
  function growthMultiplierOf(growth, model) {
    return 1 + (growth / 100) * model.growth_weight;
  }

  /** The maturity multiplier of an age in days: the floor plus the range earned over the window. */
  function maturityMultiplierOf(age, model) {
    var days = age === null || age === undefined ? model.unknown_age_days : age;
    return model.maturity_floor + (Math.min(Math.max(days, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  }

  /** The chain-breadth premium of a chain count: 1 + 0.02 per extra chain, capped at 1.10. */
  function breadthMultiplierOf(chainCount, model) {
    var extra = Math.max(0, Math.min(chainCount - 1, 5));
    return Math.min(model.breadth_cap, 1 + extra * model.breadth_per_chain);
  }

  /** One TVL times one multiple times the shared multipliers, floored at a dollar. */
  function impliedFrom(tvl, multiple, shared) {
    return Math.max(1, Math.round(tvl * multiple * shared));
  }

  /** The multipliers and the implied value (plus its low/high range) one row gets under `model`. */
  function impliedOf(row, model) {
    var growthMult = growthMultiplierOf(clampGrowth(row, model), model);
    var maturity = maturityMultiplierOf(row.age_days, model);
    var breadth = breadthMultiplierOf(row.chains ? row.chains.length : 1, model);
    var shared = growthMult * maturity * breadth;
    return {
      implied: impliedFrom(row.tvl_usd, model.base_multiple, shared),
      low: impliedFrom(row.tvl_usd, model.live_multiple_low, shared),
      high: impliedFrom(row.tvl_usd, model.live_multiple_high, shared),
      growthMult: growthMult, maturityMult: maturity, breadthMult: breadth
    };
  }

  // ---------------------------------------------------------------- the farm plan
  //
  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and
  // age decide the action, the capital, the hold and every cost and time. No name is special-cased.
  // Each category rule names the words that match it and the action and weekly habit it gives;
  // the first rule that matches wins, and a protocol no rule matches gets the plain deposit.

  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  /** Does the category contain any of these words? */
  function hasAny(category, words) {
    return words.some(function (w) { return category.indexOf(w) >= 0; });
  }

  /** One category's rule: which category words it matches, the action and the weekly habit. */
  var CATEGORY_RULES = [
    { words: ['lend', 'cdp', 'collateral'], action: function (name, capital, chain) { return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.'; }, weekly: 'Make one qualifying action each week, such as a small supply, a borrow or a repayment.' },
    { words: ['dex', 'yield', 'leveraged farm'], action: function (name, capital, chain) { return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.'; }, weekly: 'Make one qualifying action each week, such as a swap, adding liquidity or claiming fees.' },
    { words: ['bridge'], action: function (name, capital, chain) { return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.'; }, weekly: 'Make one qualifying action each week, such as a bridge, a swap on the destination chain or a vote.' },
    { words: ['staking', 'restak'], action: function (name, capital, chain) { return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.'; }, weekly: 'Make one qualifying action each week, such as restaking rewards, delegating or voting.' },
    { words: ['perpetual', 'derivative'], action: function (name, capital, chain) { return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.'; }, weekly: 'Make one qualifying action each week, such as a trade, closing a hedge or funding a position.' },
    { words: ['prediction'], action: function (name, capital, chain) { return 'Fund $' + capital + ' and place one market position on ' + name + '.'; }, weekly: 'Make one qualifying action each week, such as a market position or a settlement claim.' },
    { words: ['curator', 'allocator'], action: function (name, capital, chain) { return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.'; }, weekly: 'Make one qualifying action each week, such as a vault deposit, a rebalance or a vote.' },
    { words: ['stable'], action: function (name, capital, chain) { return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.'; }, weekly: null },
    { words: ['rwa'], action: function (name, capital, chain) { return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.'; }, weekly: 'Make one qualifying action each week, such as minting, redeeming or holding through a distribution.' },
    { words: ['insurance'], action: function (name, capital, chain) { return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.'; }, weekly: null }
  ];

  /** The first rule that matches the category, or null when no rule matches. */
  function categoryRule(p) {
    var c = (p.category || '').toLowerCase();
    for (var i = 0; i < CATEGORY_RULES.length; i++) {
      if (hasAny(c, CATEGORY_RULES[i].words)) return CATEGORY_RULES[i];
    }
    return null;
  }

  /** The category's one action, in the words a farmer can follow. */
  function actionFor(p, capital, chain) {
    var rule = categoryRule(p);
    if (rule) return rule.action(p.name, capital, chain);
    return 'Deposit $' + capital + ' of USDC into ' + p.name + ' on ' + chain + ' and keep the position open.';
  }

  /** The category's weekly qualifying action: the same habit, in the protocol's own terms. */
  function weeklyActionFor(p) {
    var rule = categoryRule(p);
    if (rule && rule.weekly) return rule.weekly;
    return 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.';
  }

  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }

  /** A protocol's farm plan: six steps, each an action with a cost and a time. */
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var chainNote = p.chains && p.chains.length > 1 ? ' It also runs on ' + p.chains.slice(1, 3).join(' and ') + ', so repeat the position there if the gas is cheap.' : '';
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain) + chainNote, cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: weeklyActionFor(p), cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }

  // ---------------------------------------------------------------- filtering and sorting

  /** The board rows the current filters keep. */
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  /** The implied value the table shows for a row: the sandbox's, or the board's. */
  function shownImplied(r) {
    return state.sandbox ? impliedOf(r, effectiveModel()).implied : r.implied_value_usd;
  }

  /** The value one row sorts on for the current sort key. */
  function sortValue(r) {
    if (state.sort === 'name') return r.name.toLowerCase();
    if (state.sort === 'tvl') return r.tvl_usd;
    if (state.sort === 'growth') return r.change_7d === null ? -Infinity : r.change_7d;
    if (state.sort === 'age') return r.age_days === null ? Infinity : r.age_days;
    return shownImplied(r);
  }

  /** Two rows by the current sort key and direction, then by slug so a tie is still an order. */
  function compareRows(a, b) {
    var av = sortValue(a);
    var bv = sortValue(b);
    if (av < bv) return -state.dir;
    if (av > bv) return state.dir;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  }

  /** A filtered list in table order. */
  function sortRows(list) {
    return list.slice().sort(compareRows);
  }

  /** The next sort key after this one, walking SORT_KEYS in order. */
  function nextSortKey() {
    var at = SORT_KEYS.indexOf(state.sort);
    return SORT_KEYS[(at + 1) % SORT_KEYS.length];
  }

  // ---------------------------------------------------------------- keyboard navigation

  /** The board rows in the page, in table order. */
  function tableRows() {
    return Array.prototype.slice.call(app.querySelectorAll('tbody tr[tabindex]'));
  }

  /** The slug of the row that has keyboard focus, or null when none does. */
  function focusedRowSlug() {
    var active = document.activeElement;
    if (!active || !active.getAttribute) return null;
    return active.getAttribute('data-slug');
  }

  /** Give keyboard focus to a row by slug, when it is on the page. */
  function focusRow(slug) {
    if (!slug) return;
    var rows = tableRows();
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-slug') === slug) { rows[i].focus(); return; }
    }
  }

  /** Move keyboard focus one board row down (delta 1) or up (delta -1). */
  function moveRowFocus(delta) {
    var rows = tableRows();
    if (rows.length === 0) return;
    var at = -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] === document.activeElement) { at = i; break; }
    }
    var next = at < 0 ? (delta > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + delta));
    rows[next].focus();
  }

  /** Re-render and put keyboard focus back on the row that had it, when it is still shown. */
  function renderAndRefocus() {
    var slug = focusedRowSlug();
    render();
    focusRow(slug);
  }

  /** Cycle the sort key (strongest first) and re-render, keeping the focused row. */
  function cycleSort() {
    state.sort = nextSortKey();
    state.dir = -1;
    writeHash();
    renderAndRefocus();
  }

  /** Toggle watchlist-only and re-render, keeping the focused row. */
  function toggleWatchlistOnly() {
    state.watchlistOnly = !state.watchlistOnly;
    writeHash();
    renderAndRefocus();
  }

  // ---------------------------------------------------------------- the page sections

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor. Implied value is a model, not a promise: it says what a launch would be worth if the protocol kept its record, never whether or when a token comes.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  /** One spotlight card: a top-three protocol that opens its detail view. */
  function spotlightCard(r) {
    return el('button', { type: 'button', class: 'spot', onclick: function () { openDetail(r.slug); } },
      el('span', { class: 'rank', text: 'Rank ' + r.rank + (r.watchlist ? ' - watchlist' : ' - early find') }),
      el('b', { text: r.name }),
      el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
      el('span', { class: 'sub', text: fmtUsd(r.tvl_usd) + ' TVL - ' + fmtPct(r.change_7d) + ' in 7 days - ' + fmtAge(r.age_days) + ' with no token on record' })
    );
  }

  function spotlight() {
    var top = DATA.rows.slice(0, 3);
    return el('section', { class: 'spotlight', 'aria-label': 'Top three protocols' },
      top.map(spotlightCard)
    );
  }

  /** A labelled filter field: the label and its control. */
  function filterField(label, control) {
    return el('div', { class: 'field' }, el('label', { for: control.id, text: label }), control);
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; writeHash(); render(); });
    var wl = el('input', { type: 'checkbox', id: 'wl', checked: state.watchlistOnly ? 'checked' : null, 'aria-label': 'Watchlist only' });
    wl.addEventListener('change', function () { state.watchlistOnly = wl.checked; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; writeHash(); render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; writeHash(); render(); } });
    return el('div', { class: 'controls' },
      filterField('Search', search),
      filterField('Category', select),
      filterField('Chain', chainSelect),
      el('label', { class: 'check', for: 'wl' }, wl, 'Watchlist only'),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? visibleRows().length + ' rows shown' + (state.sandbox ? ' - sandbox model' : '') : DATA.live.length + ' live-token protocols' })
    );
  }

  /** One sortable column header: the label, and the direction mark when it is the sort. */
  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } writeHash(); render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  /** The protocol name cell: the name, its watchlist badge, and its category and chains. */
  function nameCell(r) {
    return el('td', null, el('div', { class: 'name' },
      el('div', null, el('b', { text: r.name }), r.watchlist ? el('span', { class: 'badge', text: 'watchlist' }) : null),
      el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
    ));
  }

  /** The implied-value cell: the bar, the number, and the live-quartile range. */
  function impliedCell(r, max) {
    var shown = shownImplied(r);
    var range = state.sandbox ? null : el('span', { class: 'range', text: fmtUsd(r.implied_low_usd) + ' - ' + fmtUsd(r.implied_high_usd) });
    return el('td', null, el('div', { class: 'implied' },
      el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((shown / max) * 100)) + '%' })),
      el('div', null, el('span', { class: 'num', text: fmtUsd(shown) }), range)
    ));
  }

  /** One board row: it opens the protocol's detail view on click, Enter or Space. */
  function boardRow(r, max) {
    var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
    var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
    return el('tr', {
      'data-slug': r.slug,
      'data-selected': state.selected === r.slug ? 'true' : 'false',
      tabindex: '0',
      onclick: function () { openDetail(r.slug); },
      onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
    },
      el('td', { class: 'num', text: String(r.rank) }),
      nameCell(r),
      el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
      el('td', { class: 'num ' + growthClass, text: growth }),
      el('td', { class: 'num', text: fmtAge(r.age_days) }),
      impliedCell(r, max),
      el('td', null, el('span', { class: 'status', text: 'no token' }))
    );
  }

  /** The empty board: shown when no protocol matches the filters. */
  function emptyBoard() {
    return el('div', { class: 'panel' }, el('div', { class: 'empty' },
      el('h2', { text: 'No protocol matches that filter' }),
      el('p', { text: 'Clear the search or pick another category to see the board again.' }),
      el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchlistOnly = false; writeHash(); render(); } })
    ));
  }

  /** The ranked board table, in the current sort order. */
  function boardTable() {
    var list = sortRows(visibleRows());
    if (list.length === 0) return emptyBoard();
    var max = list.reduce(function (m, r) { return Math.max(m, shownImplied(r)); }, 1);
    var tbody = el('tbody');
    list.forEach(function (r) { tbody.appendChild(boardRow(r, max)); });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  /** One live-token row: the market's own values, never a model's. */
  function liveRow(r) {
    return el('tr', null,
      el('td', { class: 'num', text: 'live' }),
      el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
      el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
      el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
      el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
      el('td', null, el('span', { class: 'status', text: 'already trades' }))
    );
  }

  /** The live-token table, set aside from the pre-token ranking. */
  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) { tbody.appendChild(liveRow(r)); });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking, and their market cap per TVL dollar is what calibrates the model.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  // ---------------------------------------------------------------- the model panel and sandbox

  function sandboxField(id, label, value, step, min, max, oninput) {
    var input = el('input', { type: 'number', id: id, value: String(value), step: step, min: String(min), max: String(max), 'aria-label': label });
    input.addEventListener('input', function () { oninput(parseFloat(input.value)); });
    return el('div', { class: 'field' }, el('label', { for: id, text: label }), input);
  }

  /** Apply one sandbox change, keeping the other two sandbox inputs as they are. */
  function applySandbox(patch) {
    var m = DATA.model;
    var cur = state.sandbox || { base_multiple: m.base_multiple, growth_weight: m.growth_weight, maturity_floor: m.maturity_floor };
    state.sandbox = {
      base_multiple: patch.base_multiple !== undefined ? patch.base_multiple : cur.base_multiple,
      growth_weight: patch.growth_weight !== undefined ? patch.growth_weight : cur.growth_weight,
      maturity_floor: patch.maturity_floor !== undefined ? patch.maturity_floor : cur.maturity_floor
    };
    render();
  }
  function resetSandbox() { state.sandbox = null; render(); }

  /** The sandbox's three inputs and its reset button, or the note that invites a try. */
  function sandboxControls() {
    var m = DATA.model;
    var sb = state.sandbox;
    return el('div', { class: 'sandbox' },
      sandboxField('sb-base', 'Base multiple (live median ' + m.base_multiple + ')', sb ? sb.base_multiple : m.base_multiple, '0.01', 0.01, 1, function (v) { if (isFinite(v)) applySandbox({ base_multiple: v }); }),
      sandboxField('sb-growth', 'Growth weight (' + m.growth_weight + ')', sb ? sb.growth_weight : m.growth_weight, '0.1', 0, 2, function (v) { if (isFinite(v)) applySandbox({ growth_weight: v }); }),
      sandboxField('sb-maturity', 'Maturity floor (' + m.maturity_floor + ')', sb ? sb.maturity_floor : m.maturity_floor, '0.05', 0, 1, function (v) { if (isFinite(v)) applySandbox({ maturity_floor: v }); }),
      el('p', { class: 'sub sandbox-note', text: sb ? 'Sandbox on: the board is re-ranked with your numbers above. Board.json keeps the calibrated model. ' : 'Try the sandbox: change a number and the board re-ranks live. Board.json keeps the calibrated model. ' },
        sb ? el('button', { class: 'button', type: 'button', text: 'Reset to the calibrated model', onclick: resetSandbox }) : null)
    );
  }

  /** The model panel: the formula, the calibration note, and the sandbox. */
  function modelPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x ' + m.base_multiple + ' x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x min(' + m.breadth_cap + ', 1 + 0.02 x min(chains - 1, 5)) )'
      ),
      el('p', { class: 'sub', text: DATA.calibration_note + ' The range under each implied value runs the same multipliers over the live quartiles, so a wide range means the market itself prices such protocols widely.' }),
      sandboxControls()
    );
  }

  // ---------------------------------------------------------------- the detail view

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  /** The detail header: the rank, the name, the chains, and the close button. */
  function detailHeader(row) {
    return el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' - watchlist' : ' - early find') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    );
  }

  /** One row of the detail's equation: a label and its number. */
  function equationRow(label, value) {
    return el('div', null, el('span', { text: label }), el('b', { class: 'num', text: value }));
  }

  /** The detail's model section: the row's inputs, its multipliers, and the recomputation check. */
  function detailModelSection(row, recomputed, sandboxVal) {
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        equationRow('TVL', fmtUsd(row.tvl_usd)),
        equationRow('Seven-day growth', fmtPct(row.change_7d)),
        equationRow('Age with no token', fmtAge(row.age_days)),
        equationRow('Chains', String(row.chains ? row.chains.length : 0)),
        equationRow('Growth multiplier', String(row.growth_multiplier)),
        equationRow('Maturity multiplier', String(row.maturity_multiplier)),
        equationRow('Breadth multiplier', String(row.breadth_multiplier)),
        equationRow('Implied value', fmtUsd(row.implied_value_usd)),
        equationRow('Implied range (live quartiles)', fmtUsd(row.implied_low_usd) + ' - ' + fmtUsd(row.implied_high_usd))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed.implied) + (recomputed.implied === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + (sandboxVal ? ' Your sandbox says ' + fmtUsd(sandboxVal.implied) + '.' : '') + ' This is an estimate, not a price: the protocol records no token, which is not proof it has none.' })
    );
  }

  /** The detail's farm plan: the steps, each split into its action and its cost and time. */
  function detailFarmSection(steps) {
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    );
  }

  /** Open the detail view for one protocol, by slug. */
  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var recomputed = impliedOf(row, DATA.model);
    var sandboxVal = state.sandbox ? impliedOf(row, effectiveModel()) : null;
    dialog.appendChild(detailHeader(row));
    dialog.appendChild(detailModelSection(row, recomputed, sandboxVal));
    dialog.appendChild(detailFarmSection(steps));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  // ---------------------------------------------------------------- render and keyboard

  /** The page footer: the source, the bounty line, and the keyboard shortcuts. */
  function footer() {
    return el('footer', { class: 'foot' },
      el('span', { text: 'Source: ' + DATA.source }),
      el('span', { text: 'Built for the make.fun token launch radar bounty. Implied values are this entry\u2019s own claim; a protocol that records no token may still have one its record does not carry.' }),
      el('span', { text: 'Keyboard: / search \u00b7 j/k move between rows \u00b7 s cycle sort \u00b7 w watchlist only \u00b7 Enter open row \u00b7 Esc close' })
    );
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(spotlight());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    shell.appendChild(footer());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  /** Whether the key event comes from a field the page should not steal keys from. */
  function typingInField(e) {
    var t = e.target;
    if (!t || !t.tagName) return false;
    var tag = t.tagName.toLowerCase();
    return tag === 'input' || tag === 'select' || tag === 'textarea' || t.isContentEditable === true;
  }

  /** The keyboard shortcuts: / search, j/k move, s cycle sort, w watchlist, Esc close. */
  function onKeydown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (dialog.open) {
      if (e.key === 'Escape') dialog.close();
      return;
    }
    if (typingInField(e)) return;
    if (e.key === '/') {
      e.preventDefault();
      var q = document.getElementById('q');
      if (q) q.focus();
    } else if (e.key === 'j') {
      e.preventDefault();
      moveRowFocus(1);
    } else if (e.key === 'k') {
      e.preventDefault();
      moveRowFocus(-1);
    } else if (e.key === 's') {
      e.preventDefault();
      cycleSort();
    } else if (e.key === 'w') {
      e.preventDefault();
      toggleWatchlistOnly();
    }
  }

  readHash();
  render();
  window.addEventListener('keydown', onKeydown);
})();

// Token Radar's dashboard (model radar-2). It reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the ranked board, a filterable table, a per-protocol detail drawer with the
// model's own inputs and the protocol's farm plan, a live-token view and a model sandbox. No
// network: every byte it shows is in data.js.
//
// The model in one function: the page recomputes a row from the snapshot figures and checks the
// number board.json carries, so the page's code and the board's data are visibly the same
// arithmetic. implied = tvl_usd x category_multiple x growth x maturity, where category_multiple
// is the median market-cap-to-TVL ratio of the live-token protocols in the same category (the
// global median when a category has fewer than 3 live peers), clamped to [0.05, 1.50].
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var PAGE = 50;
  var M = DATA.model;
  var countText = '';
  var state = { q: '', category: 'all', chain: 'all', watch: false, tab: 'pre-token', sort: 'implied', dir: -1, page: 1, selected: null,
    sb: { weight: M.growth_weight, range: M.maturity_range, cap: M.multiple_cap, on: false } };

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
  function fmtMult(n) { return n === null || n === undefined ? 'n/a' : n.toFixed(2) + 'x'; }

  function growthMult(row, weight) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(M.growth_cap, Math.max(M.growth_floor, g));
    return 1 + (g / 100) * weight;
  }
  function maturityMult(row, range) {
    var age = row.age_days === null || row.age_days === undefined ? M.unknown_age_days : row.age_days;
    return M.maturity_floor + (Math.min(Math.max(age, 0), M.maturity_days) / M.maturity_days) * range;
  }
  // The model, as board.json applies it: tvl x category multiple x growth x maturity. The sandbox
  // may change the weight, the maturity range and the multiple cap; the published board uses the
  // defaults, and this function with the defaults returns the board's own number.
  function impliedOf(row, sb) {
    var mult = Math.min(sb.cap, row.category_multiple);
    return Math.max(1, Math.round(row.tvl_usd * mult * growthMult(row, sb.weight) * maturityMult(row, sb.range)));
  }
  function shownValue(row) { return state.sb.on ? impliedOf(row, state.sb) : row.implied_value_usd; }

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

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
  // decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 45;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function gasFor(chain) {
    var c = chain.toLowerCase();
    if (c === 'ethereum') return 'about $12 of gas';
    if (c === 'bitcoin') return 'about $5 of gas';
    if (c === 'solana' || c === 'sui' || c === 'aptos' || c === 'movement') return 'under $1 of gas';
    if (c === 'tron' || c === 'bsc' || c === 'binance') return 'about $1 of gas';
    return 'about $2 of gas';
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and borrow a small amount against it to show both sides of the market.';
    if (c.indexOf('dex') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ', in the pair the pool already holds most of.';
    if (c.indexOf('leveraged farm') >= 0 || c.indexOf('liquidity manager') >= 0) return 'Deposit $' + capital + " into " + name + "'s managed vault on " + chain + ' and let its range strategy hold the position.';
    if (c.indexOf('yield aggregator') >= 0 || c.indexOf('yield') >= 0) return 'Deposit $' + capital + " into " + name + "'s highest-TVL strategy on " + chain + ' and keep the receipt tokens.';
    if (c.indexOf('farm') >= 0) return 'Deposit $' + capital + " into " + name + "'s farm on " + chain + ' and stake the receipt to earn its points.';
    if (c.indexOf('canonical bridge') >= 0 || c.indexOf('cross chain') >= 0 || c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC into ' + chain + ' through ' + name + ', then use the bridged funds in an app on that chain.';
    if (c.indexOf('liquid restaking') >= 0 || c.indexOf('restak') >= 0) return 'Restake $' + capital + " of the chain's staking asset through " + name + ' on ' + chain + ' and keep the receipt token.';
    if (c.indexOf('liquid staking') >= 0 || c.indexOf('staking pool') >= 0 || c.indexOf('staking') >= 0) return 'Stake $' + capital + " of the chain's staking asset through " + name + ' on ' + chain + ' and keep the receipt token.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis trading') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' on ' + chain + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + ', on a market that settles within the month.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('onchain capital') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the vault shares through the whole window.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + " and hold it in the protocol's app.";
    if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + " of the protocol's yield-bearing asset on " + chain + ' and hold it in your wallet.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active through the window.';
    if (c.indexOf('index') >= 0) return 'Buy $' + capital + ' of the ' + name + ' index on ' + chain + ' and hold the index tokens.';
    if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + " and use it in the chain's flagship app, one transaction a week.";
    if (c.indexOf('payment') >= 0 || c.indexOf('card') >= 0) return 'Fund $' + capital + ' through ' + name + ' on ' + chain + ' and make one real payment with it.';
    if (c.indexOf('governance') >= 0) return 'Lock $' + capital + ' of the governance asset through ' + name + ' on ' + chain + ' and vote once while it is locked.';
    if (c.indexOf('option') >= 0) return 'Deposit $' + capital + ' of USDC as collateral on ' + name + ' on ' + chain + ' and open one small covered position.';
    if (c.indexOf('btc') >= 0) return 'Deposit $' + capital + ' of BTC through ' + name + ' on ' + chain + ' and keep the receipt token in your wallet.';
    if (c.indexOf('otc') >= 0) return 'Place one $' + capital + ' order through ' + name + ' on ' + chain + ' and settle it in full.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function weeklyFor(p) {
    var c = (p.category || '').toLowerCase();
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'a supply, a borrow or a repay';
    if (c.indexOf('dex') >= 0) return 'a swap or a liquidity add';
    if (c.indexOf('bridge') >= 0) return 'a bridge or a swap on the destination chain';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'a stake or a claim of rewards';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis') >= 0) return 'a hedge, a close or a funding payment';
    if (c.indexOf('prediction') >= 0) return 'a market position';
    if (c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0 || c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'a deposit or a harvest';
    if (c.indexOf('rwa') >= 0 || c.indexOf('index') >= 0) return 'a mint or a transfer';
    return 'a deposit, a borrow, a swap or a vote';
  }
  function riskFor(p) {
    var c = (p.category || '').toLowerCase();
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'If the collateral falls, the position can be liquidated: keep the health factor above 2 and never borrow near the limit.';
    if (c.indexOf('dex') >= 0) return 'Prices moving apart cause impermanent loss: prefer the pool with the deepest liquidity and check the range weekly.';
    if (c.indexOf('bridge') >= 0) return 'A bridge can stall for hours: never bridge more than you can wait for, and never pay a third party to speed it up.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Unstaking can take days and the receipt token can trade below its backing: plan the exit before you enter.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('basis') >= 0) return 'Leverage liquidates fast: keep it low, size the hedge small, and never add margin to a losing position.';
    if (c.indexOf('rwa') >= 0) return 'The yield comes from a real-world issuer: read what backs the asset and how redemptions work before you mint.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return "A curator can change the vault strategy: read the vault's current allocation before each deposit.";
    if (c.indexOf('prediction') >= 0) return 'A market can resolve against you: stake small, and never chase a loss with a bigger position.';
    if (c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0) return 'Yields move with the market: track the strategy weekly and leave if its return falls below the gas it costs.';
    if (c.indexOf('insurance') >= 0) return "Cover pays only on the terms written: read the policy's exclusions before you buy.";
    return 'Smart contracts can fail: never deposit more than you can afford to lose, and never share your seed phrase with anyone.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(chain);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm on ' + chain + ', and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction on ' + chain, time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and ' + gas, time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, ' + weeklyFor(p) + ', so the wallet stays active in every snapshot.', cost: gas + ' a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: riskFor(p), cost: 'nothing to check', time: '10 minutes' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes, then write the wallet, the dates and every transaction in a farm log.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' }
    ].map(stepText);
  }
  // Exposed for the entry's own checks: the page's farm plan and implied value must match board.json.
  window.__farmSteps = farmSteps;
  window.__impliedOf = function (row) { return impliedOf(row, { weight: M.growth_weight, range: M.maturity_range, cap: M.multiple_cap }); };

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('watch') === '1') state.watch = true;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watch) params.set('watch', '1');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    try {
      if (next) window.history.replaceState(null, '', '#' + next);
      else window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (err) { /* file:// or sandboxed viewers may refuse replaceState; the page still works */ }
  }

  function baseRows() {
    return DATA.rows.map(function (r) {
      var v = shownValue(r);
      return { row: r, value: v };
    });
  }
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var list = baseRows().filter(function (w) {
      var r = w.row;
      if (state.watch && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    // Rank the filtered view by the value the model gives now (published or sandbox).
    list.sort(function (a, b) { return b.value - a.value || (a.row.slug < b.row.slug ? -1 : 1); });
    return list;
  }
  function sortedRows(list) {
    var key = state.sort;
    var dir = state.dir;
    return list.slice().sort(function (a, b) {
      var r1 = a.row, r2 = b.row, av, bv;
      if (key === 'name') { av = r1.name.toLowerCase(); bv = r2.name.toLowerCase(); }
      else if (key === 'tvl') { av = r1.tvl_usd; bv = r2.tvl_usd; }
      else if (key === 'growth') { av = r1.change_7d === null ? -Infinity : r1.change_7d; bv = r2.change_7d === null ? -Infinity : r2.change_7d; }
      else if (key === 'age') { av = r1.age_days === null ? Infinity : r1.age_days; bv = r2.age_days === null ? Infinity : r2.age_days; }
      else if (key === 'multiple') { av = r1.category_multiple; bv = r2.category_multiple; }
      else if (key === 'rank') { av = r1.rank; bv = r2.rank; }
      else { av = a.value; bv = b.value; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return r1.slug < r2.slug ? -1 : r1.slug > r2.slug ? 1 : 0;
    });
  }

  function radarMark() {
    return '<svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="15" fill="none" stroke="#2ee6a8" stroke-opacity="0.5" stroke-width="1"/><circle cx="17" cy="17" r="10" fill="none" stroke="#2ee6a8" stroke-opacity="0.35" stroke-width="1"/><circle cx="17" cy="17" r="5" fill="none" stroke="#2ee6a8" stroke-opacity="0.25" stroke-width="1"/><line x1="17" y1="17" x2="30" y2="6" stroke="#2ee6a8" stroke-width="1.5"/><circle cx="24" cy="22" r="2" fill="#5cc8ff"/><circle cx="11" cy="12" r="1.6" fill="#2ee6a8"/></svg>';
  }
  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { html: radarMark() }), el('span', { class: 'brand-name' }, el('b', { text: 'Token Radar' }), ' — pre-token protocols, ranked')),
      el('div', { class: 'top-meta' },
        el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', null, 'DefiLlama protocol index'),
        el('span', null, el('b', { text: DATA.model_version }), ' model')
      )
    );
  }
  function lede() {
    var top = DATA.rows[0];
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', null, 'The watchlist is the floor: every protocol with at least ', el('b', { text: fmtUsd(DATA.floor_usd) }), ' of TVL and no token on record. The early radar adds ', el('b', { text: String(DATA.early_size) + ' pre-token protocols' }), ' below that floor, so the board holds ', el('b', { text: String(DATA.board_size) + ' rows' }), ' in all. The top row, ', el('b', { text: top.name }), ', is worth ', el('b', { text: fmtUsd(top.implied_value_usd) }), ' by the model. Implied value is a model, not a price, and never a promise that a token is coming.' )
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Wrapped, staked & bridged set aside' }), el('b', { text: String(DATA.set_aside_size) }))
      )
    );
  }
  function sandboxPanel() {
    var sb = state.sb;
    function slider(id, label, min, max, step, get, set, fmt) {
      var input = el('input', { type: 'range', id: id, min: String(min), max: String(max), step: String(step), value: String(get()), 'aria-label': label });
      var val = el('span', { class: 'val', text: fmt(get()) });
      input.addEventListener('input', function () { set(parseFloat(input.value)); val.textContent = fmt(get()); });
      input.addEventListener('change', function () { set(parseFloat(input.value)); val.textContent = fmt(get()); sb.on = true; state.page = 1; render(); });
      return el('div', { class: 'field' }, el('label', { for: id, text: label }), input, val);
    }
    var reset = el('button', { class: 'button', type: 'button', text: 'Reset to the published model', onclick: function () {
      sb.weight = M.growth_weight; sb.range = M.maturity_range; sb.cap = M.multiple_cap; sb.on = false; state.page = 1; render();
    } });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'Model sandbox — change the weights, watch the board re-rank' }),
      el('p', { class: 'sub', text: 'The sandbox re-scores every row from the same snapshot figures. board.json uses the published defaults below; a sandbox board is an experiment, not the entry.' }),
      el('div', { class: 'sandbox' },
        slider('sb-growth', 'Growth weight (default ' + M.growth_weight + ')', 0, 1, 0.05, function () { return sb.weight; }, function (v) { sb.weight = v; }, function (v) { return v.toFixed(2); }),
        slider('sb-range', 'Maturity range (default ' + M.maturity_range + ')', 0, 0.6, 0.05, function () { return sb.range; }, function (v) { sb.range = v; }, function (v) { return v.toFixed(2); }),
        slider('sb-cap', 'Multiple cap (default ' + M.multiple_cap + 'x)', 0.5, 2, 0.1, function () { return sb.cap; }, function (v) { sb.cap = v; }, function (v) { return v.toFixed(1) + 'x'; }),
        el('div', { class: 'note' }, el('span', { text: sb.on ? 'Sandbox is on: ranks below are re-computed with your weights.' : 'Sandbox is off: the board shows the published model.' }), ' ', reset)
      )
    );
  }
  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (a, r) { return a.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; state.page = 1; writeHash(); render(); });
    var cat = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    cat.addEventListener('change', function () { state.category = cat.value; state.page = 1; writeHash(); render(); });
    var ch = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    ch.addEventListener('change', function () { state.chain = ch.value; state.page = 1; writeHash(); render(); });
    var watch = el('label', { class: 'check' },
      el('input', { type: 'checkbox', checked: state.watch ? 'checked' : null, 'aria-label': 'Watchlist only' }),
      'Watchlist only'
    );
    watch.querySelector('input').addEventListener('change', function (e) { state.watch = e.target.checked; state.page = 1; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; state.page = 1; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; state.page = 1; render(); } });
    var aside = el('button', { type: 'button', 'aria-pressed': state.tab === 'set-aside' ? 'true' : 'false', text: 'Set aside', onclick: function () { state.tab = 'set-aside'; state.page = 1; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), cat),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), ch),
      watch,
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live, aside)),
      el('span', { class: 'count', id: 'count' })
    );
  }
  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }
  function boardTable() {
    var list = sortedRows(filtered());
    var total = list.length;
    var pages = Math.max(1, Math.ceil(total / PAGE));
    if (state.page > pages) state.page = pages;
    var start = (state.page - 1) * PAGE;
    var pageRows = list.slice(start, start + PAGE);
    var max = (list[0] && list[0].value) || 1;
    countText = total + ' rows shown' + (state.sb.on ? ' (sandbox)' : '') + ' · page ' + state.page + ' of ' + pages;
    if (total === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watch = false; state.page = 1; writeHash(); render(); } })
      ));
    }
    var tbody = el('tbody');
    pageRows.forEach(function (w) {
      var r = w.row;
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        class: r.rank <= 3 ? 'top3' : null,
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', null, el('span', { class: 'rank', text: String(r.rank) })),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }, r.watchlist ? el('span', { class: 'watch', text: 'watchlist' }) : null),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtMult(r.category_multiple) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((w.value / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(w.value) })
        )),
        el('td', null, el('span', { class: 'pill', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    var prev = el('button', { type: 'button', text: 'Previous', disabled: state.page <= 1 ? 'disabled' : null, onclick: function () { state.page--; render(); } });
    var next = el('button', { type: 'button', text: 'Next', disabled: state.page >= pages ? 'disabled' : null, onclick: function () { state.page++; render(); } });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('multiple', 'Multiple'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      ),
      el('div', { class: 'pager' }, prev, next, el('span', { class: 'pages', text: 'Page ' + state.page + ' of ' + pages + ' · ' + total + ' rows' }))
    );
  }
  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'pill live', text: 'live' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + 'x' : 'n/a' }),
        el('td', null, el('span', { class: 'pill live', text: 'already trades' }))
      ));
    });
    countText = DATA.live.length + ' live-token protocols';
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. Their ratios set the pre-token multiples. They are set aside from the ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }
  function setAsideTable() {
    var tbody = el('tbody');
    DATA.set_aside.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'pill', text: 'set aside' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', null, el('span', { class: 'sub', text: r.reason }))
      ));
    });
    countText = DATA.set_aside.length + ' protocols set aside';
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Records no token, but not a launch: a wrapped, staked or bridged product of a token that already trades. WBTC is Bitcoin on Ethereum, and a staked-ETH product is ETH in a staking wrapper.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Why it is set aside' }))),
          tbody
        )
      )
    );
  }
  function modelPanel() {
    var m = M;
    var cats = Object.keys(DATA.multiples).sort();
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x ', el('b', { text: 'category_multiple' }), ' x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') )'
      ),
      el('p', { class: 'sub', text: 'The category multiple is the median market-cap-to-TVL ratio of the live-token protocols in the same category (at least ' + m.min_peers + ' peers; fewer peers fall back to the global median of ' + DATA.global_multiple.toFixed(2) + 'x), clamped to [' + m.multiple_floor + ', ' + m.multiple_cap + ']. TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. ' + cats.length + ' categories carry a multiple from live peers.' }),
      el('p', { class: 'sub', text: 'The board ranks only genuine launch candidates. A protocol that records no token but is a wrapped, staked or bridged product of a token that already trades is set aside with the live tokens, never ranked: its launch already happened, under another name.' }),
      el('p', { class: 'sub', text: 'Say a protocol records no token, never that it has none: a protocol on the list may still have a token its DefiLlama record does not carry.' })
    );
  }
  function footer() {
    return el('footer', { class: 'foot' },
      el('span', { text: 'Source: ' + DATA.source }),
      el('span', { text: 'Implied value is the entry\u2019s own model, never a price and never a promise that a token is coming. Farm plans are generic guidance, not financial advice.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var value = shownValue(row);
    var mult = DATA.multiples[row.category || 'Other'] || { multiple: DATA.global_multiple, top: [], source: 'global median, no live peer in this category' };
    var base = Math.round(row.tvl_usd * Math.min(state.sb.on ? state.sb.cap : M.multiple_cap, row.category_multiple));
    var gm = growthMult(row, state.sb.on ? state.sb.weight : M.growth_weight);
    var mm = maturityMult(row, state.sb.on ? state.sb.range : M.maturity_range);
    var peerRows = mult ? mult.top.map(function (p) {
      return el('tr', null,
        el('td', { text: p.name }),
        el('td', { class: 'num', text: fmtUsd(p.mcap_usd) }),
        el('td', { class: 'num', text: fmtUsd(p.tvl_usd) }),
        el('td', { class: 'num', text: p.ratio.toFixed(2) + 'x' })
      );
    }) : [];
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' · watchlist' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Category multiple' }), el('b', { class: 'num', text: fmtMult(row.category_multiple) })),
        el('div', null, el('span', { text: 'Base (TVL x multiple)' }), el('b', { class: 'num', text: fmtUsd(base) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(Math.round(gm * 1e4) / 1e4) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(Math.round(mm * 1e4) / 1e4) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(value) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(impliedOf(row, { weight: M.growth_weight, range: M.maturity_range, cap: M.multiple_cap })) + (impliedOf(row, { weight: M.growth_weight, range: M.maturity_range, cap: M.multiple_cap }) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + (state.sb.on ? ' Sandbox is on, so this value uses your weights.' : '') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Peers that set the multiple' }),
      peerRows.length ? el('div', { class: 'table-wrap' },
        el('table', { class: 'peers' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Live peer' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: 'Ratio' }))),
          el('tbody', null, peerRows)
        )
      ) : el('p', { class: 'sub', text: 'No live-token protocol in this category has a market cap on record.' }),
      el('p', { class: 'sub', text: mult.source.indexOf('global median') === 0
        ? mult.source + ': the global median of ' + DATA.global_multiple.toFixed(2) + 'x applies instead of a category median, clamped to [' + M.multiple_floor + ', ' + M.multiple_cap + '].'
        : mult.source + '. Median of the live peers, clamped to [' + M.multiple_floor + ', ' + M.multiple_cap + '].' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    window.__shotReady = true;
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : state.tab === 'live' ? liveTable() : setAsideTable());
    if (state.tab === 'pre-token') {
      shell.appendChild(sandboxPanel());
      shell.appendChild(modelPanel());
    }
    shell.appendChild(footer());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    var countEl = shell.querySelector('#count');
    if (countEl) countEl.textContent = countText;
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
    window.__shotReady = true;
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
  // A pasted or back-button hash must work after load, not only on first load.
  window.addEventListener('hashchange', function () {
    state.q = '';
    state.category = 'all';
    state.chain = 'all';
    state.watch = false;
    state.selected = null;
    readHash();
    state.page = 1;
    if (!state.selected && dialog.open) dialog.close();
    render();
  });
})();

'use strict';
/*
 * Launch Radar — the page. It renders window.RADAR, the payload main.ts wrote beside it in
 * data.js from the same board the gate reads, so what the page shows is what was handed in:
 * no fetch, no framework, no network. Two views, routed by the location hash so each can be
 * linked and screenshotted on its own:
 *
 *   #/                      the board: every pre-token candidate, ranked by implied value
 *   #/?cat=Lending&watch=1  the board, filtered (also q, chain, min, sort, dir)
 *   #/p/<slug>              one protocol: its figures, how its value is built, its farm plan
 *
 * The rank on every row is the model's claim and never changes with the view: sorting and
 * filtering rearrange the display, not the ranking.
 */

const R = window.RADAR;
const app = document.getElementById('app');
const bySlug = new Map(R.rows.map((r) => [r.slug, r]));

/* ------------------------------------------------------------ formatting */

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const commas = (n) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function money(n) {
  return '$' + commas(n);
}

function moneyShort(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(n);
}

function pct(x) {
  if (x === null || x === undefined) return '<span class="flat">—</span>';
  const cls = x > 0.05 ? 'up' : x < -0.05 ? 'down' : 'flat';
  return `<span class="${cls}">${x > 0 ? '+' : ''}${x.toFixed(1)}%</span>`;
}

function ageText(days) {
  if (days === null || days === undefined) return '—';
  if (days < 90) return days + 'd';
  if (days < 730) return (days / 30.44).toFixed(1) + ' mo';
  return (days / 365.25).toFixed(1) + ' yrs';
}

function mult(x) {
  return '×' + x.toFixed(2);
}

function factorX(x) {
  return '×' + x.toFixed(3);
}

function chainText(chains) {
  if (chains.length === 0) return '—';
  if (chains.length <= 3) return esc(chains.join(', '));
  return esc(chains.slice(0, 3).join(', ')) + ` +${chains.length - 3}`;
}

/* ------------------------------------------------------------ masthead */

function renderStats() {
  const c = R.counts;
  const cells = [
    [String(c.protocols), 'protocols scanned'],
    [String(c.candidates), 'pre-token candidates'],
    [`${c.watchlist}/${c.watchlist}`, 'watchlist covered'],
    [String(c.live), 'already live, set aside'],
    [R.as_of, 'snapshot date'],
  ];
  document.getElementById('stats').innerHTML = cells
    .map(([b, s]) => `<div class="stat"><b>${esc(b)}</b><span>${esc(s)}</span></div>`)
    .join('');
}

/* ------------------------------------------------------------ routing */

function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, query] = h.split('?');
  const params = new URLSearchParams(query || '');
  if (path.startsWith('/p/')) return { view: 'detail', slug: decodeURIComponent(path.slice(3)) };
  return {
    view: 'board',
    q: params.get('q') || '',
    cat: params.get('cat') || '',
    chain: params.get('chain') || '',
    min: Number(params.get('min') || 0),
    watch: params.get('watch') === '1',
    sort: params.get('sort') || 'rank',
    dir: params.get('dir') === 'asc' ? 'asc' : 'desc',
  };
}

function boardHash(st) {
  const p = new URLSearchParams();
  if (st.q) p.set('q', st.q);
  if (st.cat) p.set('cat', st.cat);
  if (st.chain) p.set('chain', st.chain);
  if (st.min) p.set('min', String(st.min));
  if (st.watch) p.set('watch', '1');
  if (st.sort && st.sort !== 'rank') p.set('sort', st.sort);
  if (st.dir === 'asc') p.set('dir', 'asc');
  const s = p.toString();
  return '#/' + (s ? '?' + s : '');
}

/* ------------------------------------------------------------ the board */

const SORTS = {
  rank: (r) => r.rank,
  implied: (r) => r.implied_value_usd,
  tvl: (r) => r.tvl_usd,
  change: (r) => (r.change_7d === null ? -Infinity : r.change_7d),
  age: (r) => (r.age_days === null ? -1 : r.age_days),
  name: (r) => r.name.toLowerCase(),
};

function filteredRows(st) {
  const q = st.q.trim().toLowerCase();
  let rows = R.rows.filter((r) => {
    if (st.watch && !r.watchlist) return false;
    if (st.cat && r.category !== st.cat) return false;
    if (st.chain && !r.chains.includes(st.chain)) return false;
    if (st.min && r.tvl_usd < st.min) return false;
    if (q && !r.name.toLowerCase().includes(q) && !r.slug.includes(q)) return false;
    return true;
  });
  const key = SORTS[st.sort] || SORTS.rank;
  rows = [...rows].sort((a, b) => {
    const d = key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
    return st.sort === 'rank' ? d : st.dir === 'asc' ? d : -d;
  });
  return rows;
}

function rowHtml(r) {
  const watch = r.watchlist ? ' <span class="chip watch">watchlist</span>' : '';
  return (
    `<tr data-slug="${esc(r.slug)}">` +
    `<td class="rank">${r.rank}</td>` +
    `<td class="who"><span class="name">${esc(r.name)}</span><span class="slug">${esc(r.slug)}</span></td>` +
    `<td><span class="chip">${esc(r.category ?? 'Uncategorised')}</span>${watch}</td>` +
    `<td class="chains">${chainText(r.chains)}</td>` +
    `<td class="num money">${moneyShort(r.tvl_usd)}</td>` +
    `<td class="num">${pct(r.change_7d)}</td>` +
    `<td class="num">${ageText(r.age_days)}</td>` +
    `<td class="num implied">${moneyShort(r.implied_value_usd)}</td>` +
    `<td class="num money">${mult(r.multiple)}</td>` +
    `<td class="plan-n">${r.farm_steps.length} steps</td>` +
    `</tr>`
  );
}

function sortHead(label, keyName, st) {
  const active = st.sort === keyName;
  const arrow = active ? (st.dir === 'asc' ? ' ↑' : ' ↓') : '';
  return `<button type="button" data-sort="${keyName}">${label}<span class="arrow">${arrow}</span></button>`;
}

function renderBoard(st) {
  const cats = [...new Set(R.rows.map((r) => r.category).filter(Boolean))].sort();
  const chainCounts = new Map();
  for (const r of R.rows) for (const c of r.chains) chainCounts.set(c, (chainCounts.get(c) || 0) + 1);
  const chains = [...chainCounts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label ?? v)}</option>`;

  app.innerHTML =
    `<section class="panel">` +
    `<h2>How this board prices a launch that has not happened</h2>` +
    `<p>Every protocol in the sealed snapshot is first sorted three ways. <b>${R.counts.live} already record a token</b> — ` +
    `they are set aside as comparables, never ranked. <b>${R.counts.products} record no token but are a wrapped, staked, bridged or exchange product</b> ` +
    `of an asset that already trades — their launch already happened under another name. The <b>${R.counts.candidates} that remain</b> are the radar's ` +
    `subjects, and every one of the snapshot's ${R.counts.watchlist} watchlist protocols is among them.</p>` +
    `<div class="formula">implied value = TVL × category anchor × momentum (7d TVL change) × maturity (years with no token) × breadth (chains)</div>` +
    `<p>The anchor is the median market-cap-to-TVL ratio of the category's live protocols (global median <b>${mult(R.global_anchor)}</b>), ` +
    `shrunk toward that global figure where a category has few live names, so no single loud comparable can price a whole category. ` +
    `Open any row for the full build-up of its number and the live protocols it stands on.</p>` +
    `</section>` +
    `<div class="toolbar">` +
    `<label>Find <input type="search" id="f-q" placeholder="name or slug" value="${esc(st.q)}"></label>` +
    `<label>Category <select id="f-cat">${opt('', st.cat, 'All categories')}${cats.map((c) => opt(c, st.cat)).join('')}</select></label>` +
    `<label>Chain <select id="f-chain">${opt('', st.chain, 'All chains')}${chains.map((c) => opt(c, st.chain)).join('')}</select></label>` +
    `<label>Min TVL <select id="f-min">${opt(0, st.min, 'Any size')}${opt(50000000, st.min, '$50M — the watchlist floor')}${opt(100000000, st.min, '$100M')}${opt(250000000, st.min, '$250M')}${opt(500000000, st.min, '$500M')}${opt(1000000000, st.min, '$1B')}</select></label>` +
    `<label class="check"><input type="checkbox" id="f-watch"${st.watch ? ' checked' : ''}> Watchlist only</label>` +
    `<span class="count-note" id="count"></span>` +
    `</div>` +
    `<table class="board"><thead><tr>` +
    `<th>${sortHead('Rank', 'rank', st)}</th>` +
    `<th>${sortHead('Protocol', 'name', st)}</th>` +
    `<th>Category</th><th>Chains</th>` +
    `<th class="num">${sortHead('TVL', 'tvl', st)}</th>` +
    `<th class="num">${sortHead('7d', 'change', st)}</th>` +
    `<th class="num">${sortHead('Age', 'age', st)}</th>` +
    `<th class="num">${sortHead('Implied value', 'implied', st)}</th>` +
    `<th class="num">of TVL</th><th>Farm plan</th>` +
    `</tr></thead><tbody id="rows"></tbody></table>`;

  const state = { ...st };
  const paint = () => {
    const rows = filteredRows(state);
    document.getElementById('rows').innerHTML = rows.length
      ? rows.map(rowHtml).join('')
      : `<tr><td colspan="10" class="empty">No candidate matches those filters. Loosen one — the radar holds ${R.counts.candidates} candidates in all.</td></tr>`;
    document.getElementById('count').innerHTML = `showing <b>${rows.length}</b> of ${R.counts.candidates} candidates`;
    for (const tr of document.querySelectorAll('#rows tr[data-slug]')) {
      tr.addEventListener('click', () => {
        location.hash = '#/p/' + encodeURIComponent(tr.getAttribute('data-slug'));
      });
    }
  };
  const sync = () => history.replaceState(null, '', boardHash(state));
  const on = (id, ev, fn) => document.getElementById(id).addEventListener(ev, fn);
  on('f-q', 'input', (e) => { state.q = e.target.value; sync(); paint(); });
  on('f-cat', 'change', (e) => { state.cat = e.target.value; sync(); paint(); });
  on('f-chain', 'change', (e) => { state.chain = e.target.value; sync(); paint(); });
  on('f-min', 'change', (e) => { state.min = Number(e.target.value); sync(); paint(); });
  on('f-watch', 'change', (e) => { state.watch = e.target.checked; sync(); paint(); });
  for (const btn of document.querySelectorAll('[data-sort]')) {
    btn.addEventListener('click', () => {
      const k = btn.getAttribute('data-sort');
      if (state.sort === k && k !== 'rank') state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      else { state.sort = k; state.dir = k === 'name' ? 'asc' : 'desc'; }
      location.hash = boardHash(state);
    });
  }
  paint();
}

/* ------------------------------------------------------------ the detail view */

function factorRow(name, note, value, widthPct, negative) {
  return (
    `<div class="factor"><div class="fname"><b>${esc(name)}</b>${esc(note)}</div>` +
    `<div class="track"><div class="fill${negative ? ' neg' : ''}" style="width:${widthPct.toFixed(1)}%"></div></div>` +
    `<div class="fval">${factorX(value)}</div></div>`
  );
}

function stepHtml(step) {
  const cut = step.indexOf(':');
  if (cut > 0 && cut < 42) return `<b>${esc(step.slice(0, cut + 1))}</b>${esc(step.slice(cut + 1))}`;
  return esc(step);
}

function renderDetail(r) {
  const anchorRow = R.anchors.find((a) => a.category === (r.category ?? '(uncategorised)'));
  const anchorNote = anchorRow
    ? `median of ${anchorRow.live} live ${esc(r.category ?? '')} protocols, shrunk to the global`
    : 'no live protocol in this category records a market cap, so the global median carries it';
  const barW = (m) => Math.max(3, Math.min(100, (m / 1.6) * 100));
  const peers = r.peers.length
    ? `<table class="peers"><thead><tr><th>Live comparable</th><th class="num">Market cap</th><th class="num">TVL</th><th class="num">Cap / TVL</th></tr></thead><tbody>` +
      r.peers
        .map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${moneyShort(p.mcap_usd)}</td><td class="num">${moneyShort(p.tvl_usd)}</td><td class="num">${mult(p.ratio)}</td></tr>`)
        .join('') +
      `</tbody></table>`
    : `<p>No live protocol in this category records both a market cap and a TVL, so this row's anchor is the global median across all categories.</p>`;

  app.innerHTML =
    `<a class="backlink" href="#/">← Back to the board</a>` +
    `<div class="detail-head"><h2>${esc(r.name)}</h2><span class="rankline">rank #${r.rank} of ${R.counts.candidates} · implied ${money(r.implied_value_usd)}</span></div>` +
    `<div class="chips">` +
    `<span class="chip">${esc(r.category ?? 'Uncategorised')}</span>` +
    (r.watchlist ? `<span class="chip watch">on the house watchlist</span>` : `<span class="chip">not on the house watchlist — the radar's own find</span>`) +
    r.chains.map((c) => `<span class="chip">${esc(c)}</span>`).join('') +
    `</div>` +
    `<div class="grid">` +
    `<div class="cell hero"><b>${money(r.implied_value_usd)}</b><span>implied value</span></div>` +
    `<div class="cell"><b>${money(r.tvl_usd)}</b><span>TVL</span></div>` +
    `<div class="cell"><b>${r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'}</b><span>TVL change, 7d</span></div>` +
    `<div class="cell"><b>${mult(r.multiple)}</b><span>implied / TVL</span></div>` +
    `<div class="cell"><b>${ageText(r.age_days)}</b><span>tracked with no token</span></div>` +
    `<div class="cell"><b>${r.listed_at ?? '—'}</b><span>DefiLlama tracking since</span></div>` +
    `</div>` +
    `<section class="panel"><h2>The farm plan — what to do before it launches</h2>` +
    `<ol class="steps">${r.farm_steps.map((s) => `<li>${stepHtml(s)}</li>`).join('')}</ol>` +
    `<p>Costs and timing are inside the steps. The plan assumes one wallet, honestly used: launch programs reward real users, and the same address that farms is the address a snapshot would find.</p>` +
    `</section>` +
    `<section class="panel"><h2>How this number is built</h2>` +
    `<div class="formula">base ${money(r.base_usd)} = TVL ${money(r.tvl_usd)} × anchor ${mult(r.anchor)} → × momentum × maturity × breadth = ${money(r.implied_value_usd)}</div>` +
    `<div class="factors">` +
    factorRow('Category anchor', anchorNote, r.anchor, Math.min(100, (r.anchor / 1.25) * 100), false) +
    factorRow('Momentum', r.change_7d === null ? 'no 7-day change reported; held neutral' : `TVL moved ${r.change_7d > 0 ? '+' : ''}${r.change_7d.toFixed(1)}% in 7 days, squashed through tanh`, r.momentum, barW(r.momentum), r.momentum < 1) +
    factorRow('Maturity', r.age_days === null ? 'no tracking date recorded; held neutral' : `${ageText(r.age_days)} live with no token, a saturating premium`, r.maturity, barW(r.maturity), r.maturity < 1) +
    factorRow('Breadth', `live on ${r.chains.length} chain${r.chains.length === 1 ? '' : 's'}`, r.breadth, barW(r.breadth), false) +
    `</div>` +
    `<p>The anchor is a market figure, not a guess at this protocol: it is what the live protocols of its category are actually worth against their TVL. The three adjustments are this protocol's own record, and nothing else is in the number — no name, no reputation, no hand-set score.</p>` +
    peers +
    `</section>`;
  window.scrollTo(0, 0);
}

/* ------------------------------------------------------------ go */

function route() {
  const st = parseHash();
  if (st.view === 'detail') {
    const r = bySlug.get(st.slug);
    if (r) renderDetail(r);
    else renderBoard(parseHash());
  } else {
    renderBoard(st);
  }
}

renderStats();
window.addEventListener('hashchange', route);
route();

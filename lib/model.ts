// The token launch radar's model: which protocols are still waiting on a token, and what that
// token would be worth if it were issued against the record the snapshot holds.
//
// Everything here is derived from the sealed snapshot's own figures: no protocol is named in
// code, no ranking is written by hand. The model runs in three passes.
//
//   1. Classify. A protocol that records a token (a gecko_id or a symbol) is LIVE: its token
//      already trades, so it cannot launch one; it becomes a comparable instead. A protocol
//      that records no token but is a wrapped, staked, bridged or exchange product of an asset
//      that already trades is a PRODUCT: its launch already happened, under another name. The
//      rest are CANDIDATES, the radar's subjects. The house's watchlist is the floor of the
//      candidate set, never its ceiling: every watchlist protocol is a candidate here, and so
//      is every candidate below the watchlist's TVL floor.
//
//   2. Anchor. For each category, the live protocols that record a market cap give a ratio of
//      market cap to TVL. The category's anchor is its median ratio, shrunk toward the global
//      median by the count behind it (six phantom observations), then held inside a sane band,
//      so a category with two loud observations cannot shout down the other 400 protocols.
//
//   3. Score. A candidate's implied value is its TVL times its category's anchor, adjusted by
//      three factors that each follow from the snapshot: momentum (its 7-day TVL change,
//      squashed through tanh so one wild week cannot dominate), maturity (how long it has run
//      with no token, a saturating premium for a proven product), and breadth (how many chains
//      it is live on, a small premium for a wider launch surface). Age is measured against the
//      snapshot's own as_of date, never the wall clock, so two runs write the same bytes.

/** One protocol of the snapshot, exactly the ten fields the file carries. */
export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot: the house's fetch of DefiLlama's protocol list, frozen. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

/** One row of the board handed to the gate: the gate's fields, plus the figures behind them. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  tvl_usd: number;
  change_7d: number | null;
  watchlist: boolean;
}

/** A live protocol shown in a detail view as the ground a candidate's anchor stands on. */
export interface Peer {
  name: string;
  mcap_usd: number;
  tvl_usd: number;
  ratio: number;
}

/** One candidate with everything the dashboard shows about it. */
export interface RadarRow extends BoardRow {
  chains: string[];
  listed_at: string | null;
  age_days: number | null;
  anchor: number;
  base_usd: number;
  momentum: number;
  maturity: number;
  breadth: number;
  multiple: number;
  peers: Peer[];
}

/** The whole payload the dashboard renders, written beside the page as data.js. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  counts: { protocols: number; candidates: number; watchlist: number; live: number; products: number };
  global_anchor: number;
  anchors: { category: string; live: number; median: number; anchor: number }[];
  rows: RadarRow[];
}

/** Parse the snapshot's text, refusing anything that is not the file the house sealed. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: not the sealed DefiLlama snapshot (no as_of, protocols or watchlist)');
  }
  return raw;
}

// ------------------------------------------------------------------ classification

/** Categories that are products of an asset that already trades, not launches of their own. */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names a product may begin with (the house's list, from the watchlist's rule). */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** A name ending in a version marker: a space, then V2, v2, 2.0 and the like. */
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word wrapped, staked or staking anywhere in the name. */
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

/** True when the protocol records a token: both fields null is the snapshot's "no token" record. */
export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** True when a tokenless protocol is a wrapped, staked, bridged or exchange product of a traded asset. */
export function isProduct(p: Protocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (PRODUCT_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x));
}

export type Class = 'live' | 'product' | 'candidate';

/** The pass-1 verdict for one protocol. */
export function classify(p: Protocol): Class {
  if (recordsToken(p)) return 'live';
  return isProduct(p) ? 'product' : 'candidate';
}

// ------------------------------------------------------------------ the value model

/** The anchor band: no category's live record may price a launch below 2% or above 125% of TVL. */
const ANCHOR_MIN = 0.02;
const ANCHOR_MAX = 1.25;
/** Phantom observations of the global median mixed into every category anchor. */
const SHRINKAGE = 6;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** Whole days from a YYYY-MM-DD date to the snapshot's as_of date; null when either is missing. */
function ageInDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

/** The model's three adjustments for one candidate, each a multiplier near 1. */
function factors(p: Protocol, asOf: string): { momentum: number; maturity: number; breadth: number; age: number | null } {
  // Momentum: a rising TVL is demand arriving before the token does; tanh keeps one wild
  // week (a bridge inflow, a mercenary spike) from pricing the launch on its own.
  const momentum = p.change_7d === null ? 1 : 1 + 0.55 * Math.tanh(p.change_7d / 22);
  // Maturity: a product that has run for years with no token has proven it can hold value;
  // the premium saturates, because the fifth year proves less than the first.
  const age = ageInDays(p.listed_at, asOf);
  const maturity = age === null ? 1 : 0.84 + 0.34 * (1 - Math.exp(-age / 500));
  // Breadth: a launch lands on every chain the protocol already runs on.
  const breadth = 1 + 0.05 * Math.log(Math.max(1, p.chains.length));
  return { momentum, maturity, breadth, age };
}

// ------------------------------------------------------------------ farm plans

/** How dear a chain is to use, in the plain terms a plan can promise. */
function gasNote(chain: string): string {
  if (chain === 'Ethereum') return 'Ethereum mainnet gas runs $5-$40 a transaction at busy times, so batch your actions and skip dust-sized positions';
  if (chain === 'Solana') return 'Solana fees are a fraction of a cent, so small test positions cost almost nothing';
  if (['Arbitrum', 'Base', 'Optimism', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast', 'Mode', 'Taiko'].includes(chain)) return `${chain} gas is a few cents a transaction, so weekly activity is cheap to keep up`;
  if (['BNB Chain', 'Polygon', 'Avalanche', 'Gnosis', 'Celo', 'Fantom', 'Moonbeam'].includes(chain)) return `${chain} gas is well under a dollar a transaction`;
  return `${chain} fees are modest; check the fee shown before you sign`;
}

/** The position size a plan can honestly suggest, set by the protocol's own depth. */
function sizeNote(tvl: number): string {
  if (tvl >= 500_000_000) return 'positions of $500-$5,000 are small against its depth';
  if (tvl >= 50_000_000) return 'positions of $100-$1,000 fit its liquidity without moving it';
  return 'keep test positions small, $25-$250, until you know the product';
}

/** The farming family a category belongs to; the plan's core steps follow from it. */
function familyOf(category: string | null): string {
  switch (category) {
    case 'Dexs':
    case 'Liquidity Manager':
      return 'dex';
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Markets':
    case 'CDP Manager':
      return 'lending';
    case 'CDP':
    case 'Dual-Token Stablecoin':
    case 'Stablecoin Wrapper':
      return 'cdp';
    case 'Derivatives':
    case 'Interest Rate Derivatives':
      return 'derivatives';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
    case 'Basis Trading':
      return 'yield';
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return 'allocator';
    case 'RWA':
      return 'rwa';
    case 'Restaking':
    case 'Staking Pool':
    case 'Anchor BTC':
    case 'Decentralized BTC':
      return 'restaking';
    case 'Chain':
      return 'chain';
    default:
      return 'generic';
  }
}

/** The two middle steps of a plan: the family's core action, done properly, then kept up. */
function coreSteps(family: string, p: Protocol, chain: string): [string, string] {
  const n = p.name;
  switch (family) {
    case 'dex':
      return [
        `Route your regular swaps on ${chain} through ${n} instead of a larger venue: a few swaps a week, in sizes you would trade anyway, so your volume and history build where a launch snapshot would look.`,
        `Provide liquidity to one of ${n}'s main pairs on ${chain} and leave it in place; concentrated ranges earn more but need weekly rebalancing, while a wide range can sit for a month untouched.`,
      ];
    case 'lending':
      return [
        `Supply a core asset (ETH or a major stablecoin) to ${n} on ${chain} and keep it supplied; lenders who were already there are the users a points or launch program can identify without guessing.`,
        `Borrow a small amount against your supply, hold it a few days, then repay in full: one clean borrow-and-repay cycle shows real use of both sides of the market, and keep your health factor comfortably above liquidation.`,
      ];
    case 'cdp':
      return [
        `Deposit collateral into ${n} on ${chain} and mint its stablecoin against it, keeping your collateral ratio well above the liquidation line; a minted balance held over time is the usage a launch rewards.`,
        `Put the minted stablecoin to work inside ${n}'s own ecosystem (its stability pool, savings rate or partner pools if it offers them) rather than selling it at once, and top up collateral whenever markets fall.`,
      ];
    case 'derivatives':
      return [
        `Open small perpetual positions on ${n} on ${chain} in markets you actually follow; trade two or three times a week in modest size rather than one large trade, because consistent volume is what venue programs count.`,
        `Keep some open interest or a resting margin balance in place between trades, and try more than one market on the venue: breadth of use reads as a real trader, not a one-off visit.`,
      ];
    case 'yield':
      return [
        `Deposit into one of ${n}'s core vaults on ${chain} and hold the vault shares; yield vaults reward time in the vault, so a position opened early and left alone beats one churned for a better APY.`,
        `Claim and re-deposit rewards on a weekly rhythm instead of selling them: compounding inside ${n} grows both your balance and your recorded activity at no extra gas beyond the claim.`,
      ];
    case 'allocator':
      return [
        `Allocate stablecoins or ETH into one of ${n}'s curated vaults on ${chain}; curator vaults track who supplied capital and for how long, which is exactly the record a launch allocation is built from.`,
        `Spread a second, smaller allocation across another of ${n}'s vaults or strategies, and rebalance no more than monthly: steady capital that stays is the signal, not capital that chases the highest APY.`,
      ];
    case 'rwa':
      return [
        `Complete ${n}'s onboarding if it asks for it (some real-world-asset products are permissioned or region-limited), then deposit stablecoins on ${chain} starting with its smallest accepted amount.`,
        `Hold the position through a full yield cycle instead of redeeming early: RWA products pay on schedules, and a holder who stays a whole cycle is the user a token launch would want to keep.`,
      ];
    case 'restaking':
      return [
        `Stake or restake the base asset through ${n} on ${chain} and hold the receipt position; restaking programs measure both the amount and how long it stayed securing the network.`,
        `If ${n} lets you choose operators, validators or strategies, make an active choice rather than the default, and revisit it monthly: engaged stakers are distinguishable from parked capital.`,
      ];
    case 'chain':
      return [
        `Bridge a working balance onto ${n} and use the chain itself weekly: transfers, swaps and one or two native apps, because a chain's own launch (or its ecosystem grants) counts active addresses and transactions.`,
        `Hold a small balance of the chain's gas asset and keep your address active across several months rather than one busy week; tenure is the cheapest signal to give and the hardest to fake later.`,
      ];
    default:
      return [
        `Use ${n}'s core product on ${chain} the way it is meant to be used, in modest size, two or three times a month: regular, real usage is the record every launch program knows how to reward.`,
        `Hold a balance or position inside ${n} between visits instead of withdrawing fully each time; continuity of funds is what separates a user from a passer-by when a snapshot is taken.`,
      ];
  }
}

/**
 * A concrete plan for farming one protocol before its launch: setup with real costs, the
 * family's core actions, and how to be holding a position when a snapshot is taken. Every
 * step is built from the protocol's own snapshot record: its name, its first chain, its size.
 */
export function farmSteps(p: Protocol): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const family = familyOf(p.category);
  const [core1, core2] = coreSteps(family, p, chain);
  return [
    `Set up on ${chain}: connect a wallet you control and fund it with the chain's gas asset plus the asset ${p.name} works in; ${gasNote(chain)}, and ${sizeNote(p.tvl_usd)}.`,
    core1,
    core2,
    `Stay for the snapshot: keep the position open and touch ${p.name} at least weekly for 6-10 weeks. Launches are usually measured over a window, and an address active in week one and week eight is worth more than a burst in either.`,
    `Track the launch itself: follow ${p.name}'s official announcements and governance forum monthly, and if a points program, waitlist or testnet appears, join it with the same wallet you have been using on ${chain} all along.`,
  ];
}

// ------------------------------------------------------------------ the build

/**
 * Category anchors from the live set: median mcap/TVL per category, shrunk to the global
 * median. The blending happens on the log scale, because ratios are multiplicative: on the
 * plain scale one loud comparable (a category whose single live name trades at 3x its TVL)
 * would price a whole category of candidates, while on the log scale it moves the anchor by
 * its share of the evidence and no more.
 */
function buildAnchors(live: Protocol[]): { global: number; byCategory: Map<string, { live: number; median: number; anchor: number }> } {
  const ratiosOf = (list: Protocol[]): number[] =>
    list.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0).map((p) => p.mcap_usd! / p.tvl_usd);
  const global = median(ratiosOf(live));
  const logGlobal = Math.log(global);
  const groups = new Map<string, Protocol[]>();
  for (const p of live) {
    const key = p.category ?? '(uncategorised)';
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }
  const byCategory = new Map<string, { live: number; median: number; anchor: number }>();
  for (const [key, list] of groups) {
    const ratios = ratiosOf(list);
    if (ratios.length === 0) continue;
    const med = median(ratios);
    const blended = (ratios.length * Math.log(med) + SHRINKAGE * logGlobal) / (ratios.length + SHRINKAGE);
    const anchor = clamp(Math.exp(blended), ANCHOR_MIN, ANCHOR_MAX);
    byCategory.set(key, { live: ratios.length, median: med, anchor });
  }
  return { global, byCategory };
}

/** The live peers a detail view shows for one candidate: its category's largest tokenised protocols. */
function peersFor(p: Protocol, live: Protocol[]): Peer[] {
  return live
    .filter((q) => q.category === p.category && q.mcap_usd !== null && q.mcap_usd > 0 && q.tvl_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 4)
    .map((q) => ({ name: q.name, mcap_usd: q.mcap_usd!, tvl_usd: q.tvl_usd, ratio: q.mcap_usd! / q.tvl_usd }));
}

/** Build the ranked board and the dashboard's payload from the snapshot. Deterministic. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; data: RadarData } {
  const watch = new Set(snapshot.watchlist);
  const live: Protocol[] = [];
  const candidates: Protocol[] = [];
  let products = 0;
  for (const p of snapshot.protocols) {
    const cls = classify(p);
    if (cls === 'live') live.push(p);
    else if (cls === 'product') products++;
    else candidates.push(p);
  }

  const { global, byCategory } = buildAnchors(live);
  const anchorFor = (p: Protocol): number => byCategory.get(p.category ?? '(uncategorised)')?.anchor ?? clamp(global, ANCHOR_MIN, ANCHOR_MAX);

  const scored = candidates.map((p) => {
    const anchor = anchorFor(p);
    const base = p.tvl_usd * anchor;
    const f = factors(p, snapshot.as_of);
    const implied = Math.max(1, Math.round(base * f.momentum * f.maturity * f.breadth));
    return { p, anchor, base, f, implied };
  });
  // Rank is the model's claim: implied value descending; ties broken by TVL, then slug, so the
  // order is total and two runs of the program write the same bytes.
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));

  const rows: RadarRow[] = scored.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.implied,
    farm_steps: farmSteps(s.p),
    category: s.p.category,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    watchlist: watch.has(s.p.slug),
    chains: s.p.chains,
    listed_at: s.p.listed_at,
    age_days: s.f.age,
    anchor: s.anchor,
    base_usd: Math.round(s.base),
    momentum: s.f.momentum,
    maturity: s.f.maturity,
    breadth: s.f.breadth,
    multiple: s.implied / s.p.tvl_usd,
    peers: peersFor(s.p, live),
  }));

  const board: BoardRow[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
    category: r.category,
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    watchlist: r.watchlist,
  }));

  const data: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    counts: {
      protocols: snapshot.protocols.length,
      candidates: candidates.length,
      watchlist: snapshot.watchlist.length,
      live: live.length,
      products,
    },
    global_anchor: global,
    anchors: [...byCategory.entries()]
      .map(([category, a]) => ({ category, live: a.live, median: a.median, anchor: a.anchor }))
      .sort((a, b) => b.live - a.live || (a.category < b.category ? -1 : 1)),
    rows,
  };
  return { board, data };
}

/** The gate's board rules, checked before anything is written: a refusal here fails the run. */
export function validateBoard(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  let allSame = true;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!slugs.has(row.slug)) return `row ${i + 1}: slug ${row.slug} is not one of the snapshot's protocols`;
    if (seen.has(row.slug)) return `row ${i + 1}: slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank is ${row.rank}, not its place`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 100_000_000_000_000) {
      return `row ${i + 1}: implied_value_usd ${row.implied_value_usd} is not a positive whole number within the cap`;
    }
    if (row.implied_value_usd > previous) return `row ${i + 1}: implied value rises as rank ascends`;
    if (row.implied_value_usd !== board[0]!.implied_value_usd) allSame = false;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${i + 1}: ${row.farm_steps.length} farm steps, outside 3-12`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${i + 1}: a farm step of ${len} characters, outside 20-600`;
    }
  }
  if (allSame && board.length > 1) return 'every implied value is the same: a board that ranks nothing by value';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

/** The dashboard's data as the script the page loads: one global, no network, no imports. */
export function dataScript(data: RadarData): string {
  return `window.RADAR = ${JSON.stringify(data)};\n`;
}

// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// every rankable pre-token protocol below the watchlist floor: the early rows the radar exists to
// find. A protocol is pre-token when its index entry records no token (no market cap, no
// CoinGecko id, no symbol); the snapshot's live-token protocols are kept apart and shown as the
// market's own values, never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures. Every constant below is calibrated
// on this snapshot, not picked by hand and not tied to any protocol name:
//
//   base multiple  = 0.17, the median market-cap / TVL ratio of the snapshot's 144 live-token
//                      protocols (median 0.169, quartiles 0.032 / 1.001). A protocol's TVL times
//                      that multiple is what the market already pays, on median, for a token.
//   growth         = clamp(change_7d, -60, 120) per cent
//   growthMult     = 1 + (growth / 100) x 0.5
//   maturity       = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   breadth        = 1 + 0.02 x min(chains - 1, 5), at most 1.10: a protocol live on more chains
//                      reaches more users, so it earns a small bounded premium for each extra
//                      chain it names, capped so breadth never outruns TVL.
//   implied        = max(1, round(tvl_usd x 0.17 x growthMult x maturity x breadth))
//
// The same snapshot figures also give an implied-value range per row: TVL x the live quartiles
// (0.032 / 1.001) x the same multipliers, so the dashboard can show how wide the market's own
// pricing is instead of hiding behind one number. No protocol name is ever special-cased: the
// same function scores every row.
//
// Layout of this file: the snapshot and board shapes first, then the model's pure arithmetic
// (one small function per multiplier, so each can be read and checked alone), then board
// assembly (watchlist floor, early radar, scoring, ranking), then the farm plans the board
// carries, then the live-token set, the dashboard payload, the snapshot parser and the gate.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_cap: number;
  /** Live-token mcap/TVL quartiles this snapshot calibrates from: low / median / high. */
  live_multiple_low: number;
  live_multiple_high: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.17,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  breadth_per_chain: 0.02,
  breadth_cap: 1.1,
  live_multiple_low: 0.032,
  live_multiple_high: 1.001,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 200;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    implied_low_usd: number;
    implied_high_usd: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  watchlist: boolean;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  live_calibration: { live_count: number; multiple_median: number; multiple_low: number; multiple_high: number };
  calibration_note: string;
  rows: RadarRow[];
  live: LiveRow[];
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

// ---------------------------------------------------------------- the model's arithmetic
//
// One small function per multiplier. Each takes only what it needs and nothing else, so the
// dashboard's sandbox can reuse the same steps and a reader can check each one alone.

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The week's growth in per cent, clamped to the model's floor and cap; null reads as flat. */
export function clampGrowth(change7d: number | null, model: ModelConstants): number {
  const raw = finite(change7d, 0);
  return Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
}

/** The growth multiplier: 1 plus the clamped growth, weighted. */
export function growthMultiplier(growthPct: number, model: ModelConstants): number {
  return 1 + (growthPct / 100) * model.growth_weight;
}

/** The maturity multiplier: the floor plus the range earned over the model's day window. */
export function maturityMultiplier(age: number | null, model: ModelConstants): number {
  const ageForModel = age ?? model.unknown_age_days;
  const capped = Math.min(Math.max(ageForModel, 0), model.maturity_days);
  return model.maturity_floor + (capped / model.maturity_days) * model.maturity_range;
}

/** The chain-breadth premium: 1 + 0.02 per extra chain, capped at 1.10. */
export function breadthMultiplier(chains: string[], model: ModelConstants): number {
  const extra = Math.max(0, Math.min(chains.length - 1, 5));
  return Math.min(model.breadth_cap, 1 + extra * model.breadth_per_chain);
}

/** One TVL times one multiple times the shared multipliers, floored at a dollar. */
function impliedFrom(tvlUsd: number, multiple: number, shared: number): number {
  return Math.max(1, Math.round(tvlUsd * multiple * shared));
}

/** The multipliers and the implied value (plus its low/high range) one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
): { implied: number; low: number; high: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = clampGrowth(protocol.change_7d, model);
  const growthMult = growthMultiplier(growthPct, model);
  const maturityMult = maturityMultiplier(age, model);
  const breadthMult = breadthMultiplier(protocol.chains, model);
  const shared = growthMult * maturityMult * breadthMult;
  return {
    implied: impliedFrom(protocol.tvl_usd, model.base_multiple, shared),
    low: impliedFrom(protocol.tvl_usd, model.live_multiple_low, shared),
    high: impliedFrom(protocol.tvl_usd, model.live_multiple_high, shared),
    growthPct,
    growthMult,
    maturityMult,
    breadthMult,
    age,
  };
}

/** One quantile of a sorted list: the element at floor(length x q), last when q reaches 1. */
function quantileAt(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] as number;
}

/** The live-token mcap/TVL quartiles of a snapshot: what the market already pays per TVL dollar. */
export function liveCalibration(snapshot: Snapshot): { live_count: number; multiple_median: number; multiple_low: number; multiple_high: number } {
  const ratios = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .map((p) => (p.mcap_usd as number) / p.tvl_usd)
    .sort((a, b) => a - b);
  if (ratios.length === 0) {
    return { live_count: 0, multiple_median: MODEL.base_multiple, multiple_low: MODEL.live_multiple_low, multiple_high: MODEL.live_multiple_high };
  }
  return {
    live_count: ratios.length,
    multiple_median: quantileAt(ratios, 0.5),
    multiple_low: quantileAt(ratios, 0.25),
    multiple_high: quantileAt(ratios, 0.75),
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** Two protocols by implied value, strongest first, then by slug so a tie is still an order. */
function byImpliedDesc(a: { implied: number; slug: string }, b: { implied: number; slug: string }): number {
  return b.implied - a.implied || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
}

/** Two protocols by TVL, largest first, then by slug so a tie is still an order. */
function byTvlDesc(a: SnapshotProtocol, b: SnapshotProtocol): number {
  return b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
}

// ---------------------------------------------------------------- board assembly
//
// The board is built in three passes: the watchlist floor, the early radar below it, then
// scoring and ranking. A pass never drops a row an earlier pass chose.

/** The watchlist floor: every slug the snapshot still carries, in watchlist order. */
function pickWatchlistRows(snapshot: Snapshot, index: Map<string, SnapshotProtocol>): Map<string, SnapshotProtocol> {
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  return chosen;
}

/** The early radar: rankable pre-token protocols below the watchlist floor, by TVL, capped. */
function pickEarlyRows(snapshot: Snapshot, chosen: Map<string, SnapshotProtocol>): SnapshotProtocol[] {
  // Never a replacement for a watchlist row: a chosen protocol stays chosen.
  return snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort(byTvlDesc)
    .slice(0, EARLY_ROWS);
}

/** One chosen protocol, scored, with the slug beside it for the tie-break. */
interface ScoredProtocol {
  p: SnapshotProtocol;
  slug: string;
  implied: number;
  low: number;
  high: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  age: number | null;
}

/** Score every chosen protocol and order them, strongest implied value first. */
function scoreAndRank(chosen: Map<string, SnapshotProtocol>, snapshot: Snapshot, model: ModelConstants): ScoredProtocol[] {
  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model);
    return { p, slug: p.slug, ...v };
  });
  scored.sort(byImpliedDesc);
  return scored;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A scored protocol as one board row, ranked, with its farm plan attached. */
function boardRowOf(s: ScoredProtocol, rank: number, model: ModelConstants): BoardRow {
  return {
    rank,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      implied_low_usd: s.low,
      implied_high_usd: s.high,
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = pickWatchlistRows(snapshot, index);
  for (const p of pickEarlyRows(snapshot, chosen)) chosen.set(p.slug, p);
  const scored = scoreAndRank(chosen, snapshot, model);
  return scored.map((s, i) => boardRowOf(s, i + 1, model));
}

// ---------------------------------------------------------------- the farm plans
//
// A farm plan is derived from the protocol's own record (category, chains, TVL, age), never from
// a hand-written list of names. Each category rule names the words that match it and the action
// and weekly habit it gives; the first rule that matches wins, and a protocol no rule matches
// gets the plain deposit. The dashboard's page carries the same table, so the plan it shows is
// the plan board.json carries.

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** One category's rule: which category words it matches, and the action it gives. */
interface CategoryActionRule {
  /** True when this rule covers the category (already lower-cased). */
  matches: (category: string) => boolean;
  /** The position-opening action, in the words a farmer can follow. */
  action: (name: string, capital: number, chain: string) => string;
}

/** One category's rule for the weekly habit: which category words it matches, and the habit. */
interface CategoryWeeklyRule {
  matches: (category: string) => boolean;
  weekly: string;
}

/** Does the category contain any of these words? */
function hasAny(category: string, words: string[]): boolean {
  return words.some((w) => category.includes(w));
}

const ACTION_RULES: CategoryActionRule[] = [
  { matches: (c) => hasAny(c, ['lend', 'cdp', 'collateral']), action: (name, capital, chain) => `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.` },
  { matches: (c) => hasAny(c, ['dex', 'yield', 'leveraged farm']), action: (name, capital, chain) => `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.` },
  { matches: (c) => hasAny(c, ['bridge']), action: (name, capital, chain) => `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.` },
  { matches: (c) => hasAny(c, ['staking', 'restak']), action: (name, capital, chain) => `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.` },
  { matches: (c) => hasAny(c, ['perpetual', 'derivative']), action: (name, capital, chain) => `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.` },
  { matches: (c) => hasAny(c, ['prediction']), action: (name, capital, chain) => `Fund $${capital} and place one market position on ${name}.` },
  { matches: (c) => hasAny(c, ['curator', 'allocator']), action: (name, capital, chain) => `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.` },
  { matches: (c) => hasAny(c, ['stable']), action: (name, capital, chain) => `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.` },
  { matches: (c) => hasAny(c, ['rwa']), action: (name, capital, chain) => `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.` },
  { matches: (c) => hasAny(c, ['insurance']), action: (name, capital, chain) => `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.` },
];

const WEEKLY_RULES: CategoryWeeklyRule[] = [
  { matches: (c) => hasAny(c, ['lend', 'cdp', 'collateral']), weekly: 'Make one qualifying action each week, such as a small supply, a borrow or a repayment.' },
  { matches: (c) => hasAny(c, ['dex', 'yield', 'leveraged farm']), weekly: 'Make one qualifying action each week, such as a swap, adding liquidity or claiming fees.' },
  { matches: (c) => hasAny(c, ['bridge']), weekly: 'Make one qualifying action each week, such as a bridge, a swap on the destination chain or a vote.' },
  { matches: (c) => hasAny(c, ['staking', 'restak']), weekly: 'Make one qualifying action each week, such as restaking rewards, delegating or voting.' },
  { matches: (c) => hasAny(c, ['perpetual', 'derivative']), weekly: 'Make one qualifying action each week, such as a trade, closing a hedge or funding a position.' },
  { matches: (c) => hasAny(c, ['prediction']), weekly: 'Make one qualifying action each week, such as a market position or a settlement claim.' },
  { matches: (c) => hasAny(c, ['curator', 'allocator']), weekly: 'Make one qualifying action each week, such as a vault deposit, a rebalance or a vote.' },
  { matches: (c) => hasAny(c, ['rwa']), weekly: 'Make one qualifying action each week, such as minting, redeeming or holding through a distribution.' },
];

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  for (const rule of ACTION_RULES) {
    if (rule.matches(c)) return rule.action(p.name, capital, chain);
  }
  return `Deposit $${capital} of USDC into ${p.name} on ${chain} and keep the position open.`;
}

/** The category's weekly qualifying action: the same habit, in the protocol's own terms. */
function weeklyActionFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  for (const rule of WEEKLY_RULES) {
    if (rule.matches(c)) return rule.weekly;
  }
  return 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.';
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const chainNote = p.chains.length > 1 ? ` It also runs on ${p.chains.slice(1, 3).join(' and ')}, so repeat the position there if the gas is cheap.` : '';
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `${action}${chainNote}`,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyActionFor(p),
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

// ---------------------------------------------------------------- the live set, the dashboard payload, the parser, the gate

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    implied_low_usd: row.model.implied_low_usd,
    implied_high_usd: row.model.implied_high_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    watchlist: watchlist.has(row.slug),
  };
}

/** The calibration sentence the dashboard prints under the model panel. */
function calibrationNote(cal: { live_count: number; multiple_median: number; multiple_low: number; multiple_high: number }): string {
  return `Calibrated on this snapshot's ${cal.live_count} live-token protocols: their market cap runs ${cal.multiple_low.toFixed(3)}x to ${cal.multiple_high.toFixed(3)}x TVL (quartiles), median ${cal.multiple_median.toFixed(3)}x, which is the model's base multiple.`;
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const watchSet = new Set(snapshot.watchlist);
  const cal = liveCalibration(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    live_calibration: cal,
    calibration_note: calibrationNote(cal),
    rows: board.map((r) => radarRow(r, watchSet)),
    live,
  };
  return { board, radar };
}

/** A finite number field of a protocol record, else null. */
function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A string field of a protocol record, else null. */
function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** One protocol record out of a parsed JSON value, refused unless it carries a slug, a name and a TVL. */
function parseProtocol(v: unknown, i: number): SnapshotProtocol {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
  const p = v as Record<string, unknown>;
  if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
    throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
  }
  return {
    slug: p.slug,
    name: p.name,
    category: optionalString(p.category),
    chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: p.tvl_usd,
    change_7d: optionalNumber(p.change_7d),
    mcap_usd: optionalNumber(p.mcap_usd),
    listed_at: optionalString(p.listed_at),
    gecko_id: optionalString(p.gecko_id),
    symbol: optionalString(p.symbol),
  };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols: o.protocols.map((v, i) => parseProtocol(v, i)),
    watchlist: o.watchlist as string[],
  };
}

/** The watchlist slugs the board does not cover, if any. */
function missingWatchlist(board: BoardRow[], snapshot: Snapshot): string[] {
  const slugs = new Set(board.map((r) => r.slug));
  return snapshot.watchlist.filter((s) => !slugs.has(s));
}

/** The first rank that is not its own position, or null when the ranks run 1..n. */
function rankBreak(board: BoardRow[]): number | null {
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return i + 1;
  return null;
}

/** The first row that outranks the row before it on implied value, or null when the order holds. */
function orderBreak(board: BoardRow[]): number | null {
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return i + 1;
  }
  return null;
}

/** The first row whose farm plan the gate refuses, or null when every plan passes. */
function farmPlanIssue(board: BoardRow[]): string | null {
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const missing = missingWatchlist(board, snapshot);
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const brokenRank = rankBreak(board);
  if (brokenRank !== null) return `rank ${brokenRank} is ${board.map((r) => r.rank).sort((a, b) => a - b)[brokenRank - 1]}`;
  const brokenOrder = orderBreak(board);
  if (brokenOrder !== null) return `row ${brokenOrder} outranks row ${brokenOrder - 1} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  return farmPlanIssue(board);
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

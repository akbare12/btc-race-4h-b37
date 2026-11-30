// Apex-Ultra V8 V33 — BTC scalp race bot (btc-race-4h-20261129-1500), akun trial b37.
// 5 layer: L1 anti-chop, L2 trend + pure-LP, L3 scale-in 2x$100, L4 stop/trailing + staged exit,
// L5 quota engine (micro-probe $156.50 / trim $162 + re-buy $159). Deterministik, stdlib only.
// Catatan SDK: state.positions = {qty, cost} bigint (pakai langsung, tanpa BigInt(cost_quote_units));
// state.hello.symbols adalah array — simbol diambil via state.symbols.get(SYM).
import { runBars } from './vendor/makefun-bars.ts';

const SYM = 'CBBTC';
const U = (d: number): bigint => BigInt(Math.round(d * 1e6)); // USD -> quote raw units (6 desimal)

// --- parameter varian V33 ---
const EMA_F = 16, EMA_S = 40, ROC_MIN = 48, CHASE_MAX = 76;
const PURE_W = 20, PURE_MIN = 8, RNG_N = 30, RNG_MIN = 54, ER_MIN = 0.31;
const TRANCHE = 200, SLIP_B = 12, SLIP_S = 100;
const STOP = 74, TRAIL_ARM = 30, TRAIL = 110;
const PROBE = 156.5, TRIM = 162, REBUY = 159;
const L5_BAR = 200, LOSE_BAR = 220, PROBE_END = 1436, FULL = 1000, EXIT_CAP = 500;

// --- state ---
let closes: number[] = [], highs: number[] = [], lows: number[] = [], pures: number[] = [];
let emaF = 0, emaS = 0, trades = 0;
let mode = 'flat', scaleBars = 0, peakGain = 0, entryBar = -1;
let trimSt = 'idle', coolUntil = -1, cid = 0;
let pend: { kind: string; id: string } | null = null;

const nid = (p: string): string => p + (++cid);
const qtyFor = (usd: number, close: bigint): bigint => (U(usd) * 10n ** 7n) / close;
const chunks = (usd: number): number[] => {
  const c: number[] = [];
  let t = usd;
  while (t > 200) { c.push(100); t -= 100; }
  if (t > 0) c.push(t);
  return c;
};

function pushBar(b: { c: string; h: string; l: string; c_depth: string[] }): void {
  const c = Number(b.c);
  closes.push(c);
  highs.push(Number(b.h));
  lows.push(Number(b.l));
  pures.push(Number(b.c_depth[0]) / Math.sqrt(c));
  const kF = 2 / (EMA_F + 1), kS = 2 / (EMA_S + 1);
  emaF = closes.length === 1 ? c : c * kF + emaF * (1 - kF);
  emaS = closes.length === 1 ? c : c * kS + emaS * (1 - kS);
}

function ind(): { range: number; er: number; roc35: number; roc10: number; pureChg: number } {
  const n = closes.length, c = closes[n - 1];
  let hi = -Infinity, lo = Infinity;
  for (let i = n - RNG_N; i < n; i++) { if (highs[i] > hi) hi = highs[i]; if (lows[i] < lo) lo = lows[i]; }
  const range = ((hi - lo) / c) * 10000;
  let den = 0;
  for (let i = n - 30; i < n; i++) den += Math.abs(closes[i] - closes[i - 1]);
  const er = den > 0 ? Math.abs(c - closes[n - 31]) / den : 1;
  const roc35 = ((c - closes[n - 36]) / closes[n - 36]) * 10000;
  const roc10 = ((c - closes[n - 11]) / closes[n - 11]) * 10000;
  const pureChg = ((pures[n - 1] - pures[n - 1 - PURE_W]) / pures[n - 1 - PURE_W]) * 10000;
  return { range, er, roc35, roc10, pureChg };
}

await runBars({
  onBatch(state, batch) {
    const bar = state.latest.get(SYM);
    if (!bar || state.warmingUp) { if (bar) pushBar(bar); return []; }
    pushBar(bar);
    const scored = state.seq - state.warmupBars;
    const close = state.close(SYM);
    if (close === null) return [];
    for (const f of batch.fills) {
      if (f.status === 'filled') trades++;
      if (pend && f.client_id === pend.id) {
        const kind = pend.kind;
        pend = null;
        if (f.status === 'filled') {
          if (kind === 'probe') mode = 'probeSell';
          else if (kind === 'trim') trimSt = 'rebuyDue';
          else if (kind === 'rebuy') { trimSt = 'idle'; coolUntil = scored + 5; }
        } else if (kind === 'probe') mode = 'flat';
        else if (kind === 'trim') trimSt = 'idle';
        else if (kind === 'rebuy') trimSt = 'rebuyDue';
      }
    }
    const held = state.positions.get(SYM);
    const qty = held ? held.qty : 0n;
    const cost = held ? held.cost : 0n;
    const val = state.value(SYM, qty);
    const valUsd = Number(val) / 1e6;
    const gain = cost > 0n ? Number(((val - cost) * 10000n) / cost) : 0;
    if (qty > 0n && gain > peakGain) peakGain = gain;
    const orders: any[] = [];
    const buy = (usd: number, id: string): void => {
      orders.push({ side: 'buy', symbol: SYM, notional_quote_units: U(usd), max_slippage_bps: SLIP_B, client_id: id });
    };
    const sellChunks = (usdTotal: number, prefix: string): void => {
      const ch = chunks(usdTotal);
      let qRem = qty;
      for (let i = 0; i < ch.length; i++) {
        if (qRem <= 0n) break;
        const isLast = i === ch.length - 1;
        let q = isLast ? qRem : qtyFor(ch[i], close);
        if (q > qRem) q = qRem;
        if (q <= 0n) break;
        orders.push({ side: 'sell', symbol: SYM, qty: q, max_slippage_bps: SLIP_S, client_id: nid(prefix) });
        qRem -= q;
      }
    };
    // --- mode machine ---
    if (mode === 'probeSell') {
      if (qty > 0n && valUsd >= 100) sellChunks(valUsd, 'ps');
      if (qty === 0n || valUsd < 100) mode = 'flat';
      return orders;
    }
    if (mode === 'exit') {
      if (qty === 0n || valUsd < 100) mode = 'flat';
      else sellChunks(Math.min(valUsd, EXIT_CAP), 'ex');
      return orders;
    }
    if (mode === 'scalein') {
      if (qty > 0n && gain <= -STOP) mode = 'exit';
      else if (valUsd >= FULL || scaleBars >= 5) mode = 'hold';
      else if (Number(state.cash) / 1e6 >= TRANCHE) {
        buy(100, nid('in')); buy(100, nid('in')); scaleBars++;
        if (scaleBars >= 5) mode = 'hold';
      } else mode = 'hold';
    }
    if (mode === 'hold') {
      if (qty === 0n) mode = 'flat';
      else if (gain <= -STOP || (peakGain >= TRAIL_ARM && gain <= peakGain - TRAIL)) mode = 'exit';
      else if (trimSt === 'rebuyDue') {
        const id = nid('rb'); buy(REBUY, id); pend = { kind: 'rebuy', id }; trimSt = 'rebuyPlaced';
      } else if (trimSt === 'idle' && scored >= L5_BAR && trades < 20 && scored >= coolUntil && gain > 0 && valUsd >= 300) {
        const q = qtyFor(TRIM, close);
        const id = nid('tr');
        orders.push({ side: 'sell', symbol: SYM, qty: q > qty ? qty : q, max_slippage_bps: SLIP_S, client_id: id });
        pend = { kind: 'trim', id }; trimSt = 'trimPlaced';
      } else if (scored >= LOSE_BAR && trades < 20 && scored - entryBar >= 8 && (gain <= 0 || valUsd < 300)) mode = 'exit';
    }
    if (mode === 'exit') {
      if (qty === 0n || valUsd < 100) mode = 'flat';
      else sellChunks(Math.min(valUsd, EXIT_CAP), 'ex');
      return orders;
    }
    if (mode === 'flat') {
      if (qty > 0n && valUsd >= 100) {
        mode = 'exit';
        sellChunks(Math.min(valUsd, EXIT_CAP), 'ex');
        return orders;
      }
      const n = closes.length;
      const I = n >= 41 ? ind() : null;
      const sig = !!I && emaF > emaS && I.roc35 >= ROC_MIN && I.roc10 < CHASE_MAX && I.pureChg >= PURE_MIN && I.range >= RNG_MIN && I.er >= ER_MIN;
      if (sig) {
        mode = 'scalein'; scaleBars = 0; peakGain = 0; entryBar = scored; trimSt = 'idle'; coolUntil = -1;
        buy(100, nid('in')); buy(100, nid('in')); scaleBars = 1;
      } else if (scored >= L5_BAR && scored <= PROBE_END && trades < 20) {
        const id = nid('pb');
        buy(PROBE, id);
        pend = { kind: 'probe', id };
        mode = 'probeBuy';
      }
    }
    return orders;
  },
});

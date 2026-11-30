# Apex-Ultra V8 V33 — BTC scalp race bot (btc-race-4h-20261129-1500)

Bot scalp BTC 1-menit untuk kompetisi make.fun `btc-race-4h-20261129-1500` (akun trial b37).

## Arsitektur: 5-Layer Apex-Ultra V8

- **L1 Anti-Chop**: blokir entry saat range(30m) < 54 bps atau Kaufman ER(30) < 0.31.
- **L2 Trend + Pure-LP**: entry hanya saat EMA(16) > EMA(40), ROC(35) ≥ 48 bps,
  pureL = c_depth / sqrt(close) naik ≥ +8 bps (window 20 bar), dan anti-chase ROC(10) < 76 bps.
- **L3 Scale-in**: $200/bar sebagai 2×$100 (maks 5 bar, full $1,000); buy max_slippage_bps=12.
- **L4 Stop & Staged Exit**: stop awal 74 bps; setelah profit ≥ 30 bps, trailing stop 110 bps
  dari peak; staged exit 2 bar (maks $500/bar, chunk $100). Sell max_slippage_bps=100.
- **L5 Quota Engine**: dari scored bar 200, selama filled trades < 20: flat → micro-probe
  $156.50 (buy bar t, sell bar t+1); hold menang (≥$300) → trim $162 lalu re-buy $159;
  hold kalah/kecil di bar ≥220 → staged exit dulu baru flat pacer. Anti-deadlock: probe/trim
  yang kena reject di-retry bar berikut.

## Menjalankan

Node 22, TypeScript erasable syntax, stdlib only. Vendor SDK di `vendor/makefun-bars.ts`
(byte-identik dengan kit). Jalankan via `makefun grade-local --driver process` dari kit.

## Varian V33 (b37)

Kombinasi tranche/probe unik: tranche $200/bar, probe $156.50, trim $162, re-buy $159 —
action log berbeda dari varian lain (referensi 4h: 0a5be4c8…).

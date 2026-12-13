// Deterministic Earned-Size (Cushion-Gated) Pyramid Bot for agent-fun/replay/v2.
// Core principle: enter small on crowd-confirmed organic momentum, then add tranches
// strictly when unrealized profit on total cost rebuilds a positive cushion ("earned size"),
// while riding strong runners with patient trailing/drain exits and graduation door hold.

import {
  BPS,
  type Batch,
  type Bot,
  type BotState,
  type OrderInput,
  type Pubkey,
  type TradeEventRecord,
} from './vendor/makefun-bot.ts';

export interface StrategyConfig {
  // Position & capital limits
  maxMainPositions: number;
  maxTotalExposureFrac: number;
  maxCoinExposureFrac: number;
  maxCoinExposureCapSol: number;
  minReserveCashSol: number;
  trancheReserveBps: number;
  minBuySol: number;
  buySlippageBps: number;
  sellSlippageBps: number;

  // Primary entry: Crowd-Confirmed Momentum
  momMinRqSol: number;
  momMaxRqSol: number;
  momMinAgeSlots: number;
  momMinBuyers: number;
  momMinRet100: number;
  momMinRecBuyers50: number;
  momMinRecNet50: number;
  momMaxTopShare: number;
  momMaxDd50: number;
  momMaxEarlyRqSol: number; // Anti-bundle filter: max real SOL within first 10 slots
  momMinBuyShare50: number;
  momMinBuyerAccel: number;

  // Optional Secondary entry: Dip in Strong Organic Uptrend
  dipEnabled: boolean;
  dipMinRqSol: number;
  dipMinBuyers: number;
  dipMinRet250: number;
  dipMinDd50: number;
  dipMaxDd50: number;
  dipMinRecNet15: number;

  // Optional Tertiary entry: Deep Organic Dip (Held-Curve / Dipped Depth)
  deepDipEnabled: boolean;
  deepDipMinPeakRq: number;
  deepDipMinRq: number;
  deepDipMinBuyers: number;
  deepDipMinDdPeak: number;
  deepDipMaxDdPeak: number;
  deepDipMinRecBuyers30: number;
  deepDipMinRecNet20: number;

  // Cushion-gated (Earned-Size) pyramiding
  probeFracOfMax: number;
  probeMinSol: number;
  pyramidMinProfitOnCost: number;
  pyramidMinRecNet25: number;
  pyramidCooldownSlots: number;
  pyramidAddScale: number; // fraction of 1% cap (up to 1.0)
  pyramidRequireAboveLastBuy: boolean;
  pyramidAllowPending: boolean;
  pyramidPriceFloorVsLast: number; // e.g., 1.0 = above last buy, 0.96 = allow small dip add

  // Exits
  probeVerdictSlots: number;
  probeMaxWaitSlots: number;
  probeVerdictMinProfit: number;
  hardStopLoss: number;
  drainWindowSlots: number;
  drainNetSol: number;
  drainRqDropFrac: number;
  trailArm1: number;
  trailDrop1: number;
  trailArm2: number;
  trailDrop2: number;
  trailArm3: number;
  trailDrop3: number;
  doorHoldRqSol: number;
  doorMinNetDrain: number;
  maxHoldSlots: number;
  probeCooldownSlots: number;
  reentryCooldownSlots: number;
  maxEntriesPerMint: number;

  // Equity drawdown throttle (protects 50% max drawdown guardrail)
  ddThrottleStart: number;
  ddThrottleStop: number;

  // Partial profit taking (0 = disabled)
  partialTpProfit: number;
  partialTpFrac: number;

  // Guardrail pacer (20 distinct coins with >= 0.01 SOL round trips)
  guardrailTargetCoins: number;
  guardrailWindowSlots: number;
  guardrailProbeSol: number;
  guardrailMinRqSol: number;
}

export const DEFAULT_CONFIG: StrategyConfig = {
  maxMainPositions: 4,
  maxTotalExposureFrac: 0.85,
  maxCoinExposureFrac: 0.55,
  maxCoinExposureCapSol: 50.0,
  minReserveCashSol: 0.15,
  trancheReserveBps: 99,
  minBuySol: 0.012,
  buySlippageBps: 2500,
  sellSlippageBps: 10000,

  momMinRqSol: 25,
  momMaxRqSol: 76,
  momMinAgeSlots: 20,
  momMinBuyers: 80,
  momMinRet100: 0.45,
  momMinRecBuyers50: 18,
  momMinRecNet50: 2.5,
  momMaxTopShare: 0.15,
  momMaxDd50: 1.0,
  momMaxEarlyRqSol: 999,
  momMinBuyShare50: 0.62,
  momMinBuyerAccel: 1.0,

  dipEnabled: false,
  dipMinRqSol: 25,
  dipMinBuyers: 80,
  dipMinRet250: 0.35,
  dipMinDd50: 0.12,
  dipMaxDd50: 0.42,
  dipMinRecNet15: 0.25,

  deepDipEnabled: false,
  deepDipMinPeakRq: 30,
  deepDipMinRq: 12,
  deepDipMinBuyers: 100,
  deepDipMinDdPeak: 0.25,
  deepDipMaxDdPeak: 0.65,
  deepDipMinRecBuyers30: 12,
  deepDipMinRecNet20: 1.5,

  probeFracOfMax: 0.008,
  probeMinSol: 0.012,
  pyramidMinProfitOnCost: 0.08,
  pyramidMinRecNet25: 0.5,
  pyramidCooldownSlots: 1,
  pyramidAddScale: 1.0,
  pyramidRequireAboveLastBuy: true,
  pyramidAllowPending: true,
  pyramidPriceFloorVsLast: 1.0,

  probeVerdictSlots: 60,
  probeMaxWaitSlots: 180,
  probeVerdictMinProfit: 0.04,
  hardStopLoss: 0.25,
  drainWindowSlots: 20,
  drainNetSol: 11.0,
  drainRqDropFrac: 0.36,
  trailArm1: 0.28,
  trailDrop1: 0.22,
  trailArm2: 0.65,
  trailDrop2: 0.18,
  trailArm3: 1.25,
  trailDrop3: 0.15,
  doorHoldRqSol: 64,
  doorMinNetDrain: -8.0,
  maxHoldSlots: 850,
  probeCooldownSlots: 120,
  reentryCooldownSlots: 120,
  maxEntriesPerMint: 3,

  ddThrottleStart: 0.10,
  ddThrottleStop: 0.24,

  partialTpProfit: 0,
  partialTpFrac: 0.35,

  guardrailTargetCoins: 24,
  guardrailWindowSlots: 42000,
  guardrailProbeSol: 0.012,
  guardrailMinRqSol: 12,
};

interface TradePoint {
  slot: number;
  price: number;
  rq: number;
  sol: number;
  isBuy: boolean;
  user: Pubkey;
}

interface MintTrack {
  createdSlot: number | null;
  creator: Pubkey | null;
  devSold: boolean;
  peakPrice: number;
  peakRq: number;
  earlyMaxRq: number; // max real SOL within first 10 slots (bundle detector)
  totalBuyVol: number;
  maxBuyerVol: number;
  buyerVols: Map<Pubkey, number>;
  trades: TradePoint[];
  head: number;
  entries: number;
  lastExitSlot: number;
  lastExitWasProven: boolean;
}

type SleeveKind = 'momentum' | 'dip' | 'deep_dip' | 'guardrail';

interface ActivePosition {
  sleeve: SleeveKind;
  openSlot: number;
  lastBuySlot: number;
  lastBuyPrice: number;
  peakValueSol: number;
  peakPrice: number;
  peakRq: number;
  targetSol: number;
  committedSol: number;
  proven: boolean;
  partialTaken: boolean;
  exiting: boolean;
  filledAny: boolean;
}

const LAMPORTS_NUM = 1e9;
const MIN_QUALIFYING_BUY_LAMPORTS = 10_000_000n;

function curvePrice(vq: bigint, vt: bigint): number {
  if (vt <= 0n) return 0;
  return Number(vq) / Number(vt);
}

function estimateLiquidationSol(
  tokens: bigint,
  vq: bigint,
  vt: bigint,
  rq: bigint,
  feeBpsTotal: bigint,
  txFeeLamports: bigint,
): number {
  if (tokens <= 0n || vt <= 0n || vq <= 0n) return 0;
  const rawOut = (tokens * vq) / (vt + tokens);
  const capped = rawOut > rq ? rq : rawOut;
  const fee = (capped * feeBpsTotal + BPS - 1n) / BPS;
  const net = capped - fee - txFeeLamports;
  return net > 0n ? Number(net) / LAMPORTS_NUM : 0;
}

export function createStrategy(cfg: StrategyConfig = DEFAULT_CONFIG): Bot {
  const tracks = new Map<Pubkey, MintTrack>();
  const active = new Map<Pubkey, ActivePosition>();
  const roundTripCoins = new Set<Pubkey>();
  const boughtQualifying = new Map<Pubkey, bigint>();

  let firstSlot = -1;
  let feeBpsTotal = 125n;
  let peakEquitySol = 10.0;

  function getTrack(mint: Pubkey): MintTrack {
    let t = tracks.get(mint);
    if (!t) {
      t = {
        createdSlot: null,
        creator: null,
        devSold: false,
        peakPrice: 0,
        peakRq: 0,
        earlyMaxRq: 0,
        totalBuyVol: 0,
        maxBuyerVol: 0,
        buyerVols: new Map(),
        trades: [],
        head: 0,
        entries: 0,
        lastExitSlot: -1_000_000,
        lastExitWasProven: false,
      };
      tracks.set(mint, t);
    }
    return t;
  }

  function pruneTrades(t: MintTrack, curSlot: number): void {
    const cutoff = curSlot - 320;
    while (t.head < t.trades.length && t.trades[t.head]!.slot < cutoff) {
      t.head++;
    }
    if (t.head > 128 && t.head * 2 >= t.trades.length) {
      t.trades = t.trades.slice(t.head);
      t.head = 0;
    }
  }

  function recordTrade(t: MintTrack, e: TradeEventRecord): void {
    const vq = BigInt(e.virtual_quote_reserves);
    const vt = BigInt(e.virtual_token_reserves);
    const rq = Number(e.real_quote_reserves) / LAMPORTS_NUM;
    const sol = Number(e.quote_amount) / LAMPORTS_NUM;
    const price = curvePrice(vq, vt);
    if (price > t.peakPrice) t.peakPrice = price;
    if (rq > t.peakRq) t.peakRq = rq;
    if (t.createdSlot !== null && e.slot - t.createdSlot <= 10 && rq > t.earlyMaxRq) {
      t.earlyMaxRq = rq;
    }
    if (e.is_buy) {
      const nv = (t.buyerVols.get(e.user) ?? 0) + sol;
      t.buyerVols.set(e.user, nv);
      t.totalBuyVol += sol;
      if (nv > t.maxBuyerVol) t.maxBuyerVol = nv;
    } else if (t.creator !== null && e.user === t.creator) {
      t.devSold = true;
    }
    t.trades.push({ slot: e.slot, price, rq, sol, isBuy: e.is_buy, user: e.user });
  }

  function computeWindowStats(t: MintTrack, curSlot: number, curPrice: number) {
    let p50 = curPrice;
    let p100 = curPrice;
    let p250 = curPrice;
    let hi50 = curPrice;
    let net15 = 0;
    let net20 = 0;
    let net25 = 0;
    let buy50 = 0;
    let sell50 = 0;
    let netDrain = 0;
    const buyers25 = new Set<Pubkey>();
    const buyers30 = new Set<Pubkey>();
    const buyers50 = new Set<Pubkey>();

    for (let i = t.trades.length - 1; i >= t.head; i--) {
      const tr = t.trades[i]!;
      const d = curSlot - tr.slot;
      if (d > 260) break;
      if (d <= 15) net15 += tr.isBuy ? tr.sol : -tr.sol;
      if (d <= 20) net20 += tr.isBuy ? tr.sol : -tr.sol;
      if (d <= cfg.drainWindowSlots) netDrain += tr.isBuy ? tr.sol : -tr.sol;
      if (d <= 25) {
        net25 += tr.isBuy ? tr.sol : -tr.sol;
        if (tr.isBuy) buyers25.add(tr.user);
      }
      if (d <= 30 && tr.isBuy) buyers30.add(tr.user);
      if (d <= 50) {
        p50 = tr.price;
        if (tr.price > hi50) hi50 = tr.price;
        if (tr.isBuy) {
          buy50 += tr.sol;
          buyers50.add(tr.user);
        } else {
          sell50 += tr.sol;
        }
      }
      if (d <= 100) p100 = tr.price;
      if (d <= 250) p250 = tr.price;
    }

    const net50 = buy50 - sell50;
    const buyShare50 = buy50 + sell50 > 0 ? buy50 / (buy50 + sell50) : 0.5;
    const buyerAccel = buyers25.size / Math.max(1, buyers50.size - buyers25.size);

    return {
      ret50: p50 > 0 ? curPrice / p50 - 1 : 0,
      ret100: p100 > 0 ? curPrice / p100 - 1 : 0,
      ret250: p250 > 0 ? curPrice / p250 - 1 : 0,
      dd50: hi50 > 0 ? 1 - curPrice / hi50 : 0,
      ddPeak: t.peakPrice > 0 ? 1 - curPrice / t.peakPrice : 0,
      net15,
      net20,
      net25,
      net50,
      buyShare50,
      buyerAccel,
      netDrain,
      recBuyers30: buyers30.size,
      recBuyers50: buyers50.size,
      topShare: t.totalBuyVol > 0 ? t.maxBuyerVol / t.totalBuyVol : 1,
      buyersTotal: t.buyerVols.size,
    };
  }

  function computeEquitySol(state: BotState): number {
    const tx = state.txFeeLamports();
    let eq = Number(state.cash) / LAMPORTS_NUM;
    for (const [mint, pos] of state.positions) {
      const c = state.curves.get(mint);
      if (!c) continue;
      eq += estimateLiquidationSol(
        pos.token_amount,
        c.virtual_quote_reserves,
        c.virtual_token_reserves,
        c.real_quote_reserves,
        feeBpsTotal,
        tx,
      );
    }
    return eq;
  }

  function totalCommittedExposureSol(state: BotState): number {
    let total = 0;
    for (const pos of state.positions.values()) {
      total += Number(pos.cost_lamports) / LAMPORTS_NUM;
    }
    for (const p of state.pending.values()) {
      if (p.order.side === 'buy') {
        total += Number(p.order.quote_lamports) / LAMPORTS_NUM;
      }
    }
    return total;
  }

  function hasPendingOrder(state: BotState, mint: Pubkey, side?: 'buy' | 'sell'): boolean {
    for (const p of state.pending.values()) {
      if (p.order.mint === mint && (side === undefined || p.order.side === side)) return true;
    }
    return false;
  }

  function pendingBuySol(state: BotState, mint: Pubkey): number {
    let total = 0;
    for (const p of state.pending.values()) {
      if (p.order.mint === mint && p.order.side === 'buy') {
        total += Number(p.order.quote_lamports) / LAMPORTS_NUM;
      }
    }
    return total;
  }

  return {
    onHello(state) {
      feeBpsTotal = BigInt(state.hello.fees.protocol_bps_fallback + state.hello.fees.creator_bps_fallback);
      peakEquitySol = Number(state.hello.capital.lamports) / LAMPORTS_NUM;
    },

    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const curSlot = batch.slot;
      if (firstSlot < 0) firstSlot = curSlot;
      const caps = state.hello.caps;
      const txFee = state.txFeeLamports();
      const orders: OrderInput[] = [];

      // 1. Process fills
      for (const f of batch.fills) {
        const act = active.get(f.mint);
        if (f.status === 'filled') {
          if (f.side === 'buy') {
            const q = BigInt(f.quote_lamports);
            boughtQualifying.set(f.mint, (boughtQualifying.get(f.mint) ?? 0n) + q);
            if (act) act.filledAny = true;
          } else {
            const bq = boughtQualifying.get(f.mint) ?? 0n;
            if (bq >= MIN_QUALIFYING_BUY_LAMPORTS) {
              roundTripCoins.add(f.mint);
            }
            if (!state.positions.has(f.mint)) {
              const t = tracks.get(f.mint);
              if (t && act && act.sleeve !== 'guardrail') {
                t.lastExitSlot = curSlot;
                t.lastExitWasProven = act.proven;
              }
              active.delete(f.mint);
              boughtQualifying.delete(f.mint);
            } else if (act) {
              act.exiting = false;
            }
          }
        } else if (f.status === 'failed' || f.status === 'rejected') {
          if (act && f.side === 'sell') {
            act.exiting = false;
          }
          if (act && f.side === 'buy' && !state.positions.has(f.mint) && !hasPendingOrder(state, f.mint, 'buy')) {
            active.delete(f.mint);
          }
        }
      }

      for (const [mint, act] of active) {
        if (!state.positions.has(mint) && !hasPendingOrder(state, mint)) {
          if (act.filledAny && act.sleeve !== 'guardrail') {
            const t = tracks.get(mint);
            if (t) {
              t.lastExitSlot = curSlot;
              t.lastExitWasProven = act.proven;
            }
          }
          active.delete(mint);
        }
      }

      // 2. Fold events
      const touchedMints = new Set<Pubkey>();
      for (const e of batch.events) {
        const t = getTrack(e.mint);
        if (e.event === 'CreateEvent') {
          t.createdSlot = e.slot;
          t.creator = e.creator;
          t.peakPrice = curvePrice(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        } else if (e.event === 'TradeEvent') {
          recordTrade(t, e);
          touchedMints.add(e.mint);
        } else {
          active.delete(e.mint);
        }
      }

      let freeCash = state.freeCashLamports();
      const reserveCashLamports = BigInt(Math.floor(cfg.minReserveCashSol * LAMPORTS_NUM));
      const equitySol = computeEquitySol(state);
      if (equitySol > peakEquitySol) peakEquitySol = equitySol;
      const curDd = peakEquitySol > 0 ? Math.max(0, 1 - equitySol / peakEquitySol) : 0;
      const ddScale =
        curDd <= cfg.ddThrottleStart
          ? 1.0
          : curDd >= cfg.ddThrottleStop
            ? 0.0
            : (cfg.ddThrottleStop - curDd) / (cfg.ddThrottleStop - cfg.ddThrottleStart);
      let exposureSol = totalCommittedExposureSol(state);

      // 3. Manage open positions (exits, partial TP, cushion-gated pyramid adds)
      for (const [mint, pos] of state.positions) {
        if (orders.length >= caps.max_orders_per_batch) break;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS_NUM;
        const price = curvePrice(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        let act = active.get(mint);
        if (!act) {
          act = {
            sleeve: 'momentum',
            openSlot: curSlot,
            lastBuySlot: curSlot,
            lastBuyPrice: price,
            peakValueSol: Number(pos.cost_lamports) / LAMPORTS_NUM,
            peakPrice: price,
            peakRq: rqSol,
            targetSol: Math.min(cfg.maxCoinExposureCapSol, equitySol * cfg.maxCoinExposureFrac),
            committedSol: Number(pos.cost_lamports) / LAMPORTS_NUM,
            proven: false,
            partialTaken: false,
            exiting: false,
            filledAny: true,
          };
          active.set(mint, act);
        }
        if (act.exiting || hasPendingOrder(state, mint, 'sell')) continue;

        const costSol = Number(pos.cost_lamports) / LAMPORTS_NUM;
        const liqSol = estimateLiquidationSol(
          pos.token_amount,
          curve.virtual_quote_reserves,
          curve.virtual_token_reserves,
          curve.real_quote_reserves,
          feeBpsTotal,
          txFee,
        );
        if (liqSol > act.peakValueSol) act.peakValueSol = liqSol;
        if (price > act.peakPrice) act.peakPrice = price;
        if (rqSol > act.peakRq) act.peakRq = rqSol;

        const profit = costSol > 0 ? liqSol / costSol - 1 : 0;
        const peakProfit = costSol > 0 ? act.peakValueSol / costSol - 1 : 0;
        const heldSlots = curSlot - act.openSlot;

        if (act.sleeve === 'guardrail') {
          if (freeCash >= txFee) {
            orders.push({
              side: 'sell',
              mint,
              token_amount: pos.token_amount,
              max_slippage_bps: cfg.sellSlippageBps,
            });
            freeCash -= txFee;
            act.exiting = true;
          }
          continue;
        }

        const t = getTrack(mint);
        pruneTrades(t, curSlot);
        const st = computeWindowStats(t, curSlot, price);

        if (!act.proven && profit >= cfg.probeVerdictMinProfit) {
          act.proven = true;
          t.entries += 1;
        }

        const nearDoor = rqSol >= cfg.doorHoldRqSol && st.netDrain >= cfg.doorMinNetDrain && st.net50 > 0;

        let shouldExit = false;
        if (profit <= -cfg.hardStopLoss) {
          shouldExit = true;
        }
        if (!shouldExit && !act.proven && heldSlots >= cfg.probeVerdictSlots && profit < cfg.probeVerdictMinProfit) {
          const healthyWait = heldSlots < cfg.probeMaxWaitSlots && profit >= -0.04 && st.net50 > 0;
          if (!healthyWait) shouldExit = true;
        }
        if (!shouldExit && (st.netDrain <= -cfg.drainNetSol || (act.peakRq > 0 && rqSol <= act.peakRq * (1 - cfg.drainRqDropFrac)))) {
          shouldExit = true;
        }
        if (!shouldExit && !nearDoor && act.peakValueSol > 0) {
          const dropFromPeak = 1 - liqSol / act.peakValueSol;
          if (peakProfit >= cfg.trailArm3 && dropFromPeak >= cfg.trailDrop3) shouldExit = true;
          else if (peakProfit >= cfg.trailArm2 && dropFromPeak >= cfg.trailDrop2) shouldExit = true;
          else if (peakProfit >= cfg.trailArm1 && dropFromPeak >= cfg.trailDrop1) shouldExit = true;
        }
        if (!shouldExit && heldSlots >= cfg.maxHoldSlots) {
          if (!(profit >= 0.25 && st.net50 > 0 && !nearDoor) || heldSlots >= cfg.maxHoldSlots * 2) {
            shouldExit = true;
          }
        }

        if (shouldExit) {
          if (freeCash >= txFee) {
            orders.push({
              side: 'sell',
              mint,
              token_amount: pos.token_amount,
              max_slippage_bps: cfg.sellSlippageBps,
            });
            freeCash -= txFee;
            act.exiting = true;
          }
          continue;
        }

        // Optional partial take-profit to lock gains and reduce DD
        if (
          cfg.partialTpProfit > 0 &&
          !act.partialTaken &&
          !nearDoor &&
          profit >= cfg.partialTpProfit &&
          costSol >= 0.3 &&
          freeCash >= txFee
        ) {
          const sellTokens = (pos.token_amount * BigInt(Math.floor(cfg.partialTpFrac * 1000))) / 1000n;
          if (sellTokens > 0n) {
            orders.push({
              side: 'sell',
              mint,
              token_amount: sellTokens,
              max_slippage_bps: cfg.sellSlippageBps,
            });
            freeCash -= txFee;
            act.partialTaken = true;
            continue;
          }
        }

        // Cushion-gated Earned-Size pyramid add
        const aboveOk = !cfg.pyramidRequireAboveLastBuy || price >= act.lastBuyPrice * cfg.pyramidPriceFloorVsLast;
        const pendOk = cfg.pyramidAllowPending || !hasPendingOrder(state, mint, 'buy');
        if (
          ddScale > 0 &&
          touchedMints.has(mint) &&
          pendOk &&
          curSlot - act.lastBuySlot >= cfg.pyramidCooldownSlots &&
          profit >= cfg.pyramidMinProfitOnCost &&
          st.net25 >= cfg.pyramidMinRecNet25 &&
          aboveOk
        ) {
          const maxCoinSol = Math.min(cfg.maxCoinExposureCapSol, equitySol * cfg.maxCoinExposureFrac * ddScale);
          const maxTotalSol = equitySol * cfg.maxTotalExposureFrac * ddScale;
          const actualCoinSol = costSol + pendingBuySol(state, mint);
          const remCoin = Math.min(act.targetSol * ddScale, maxCoinSol) - actualCoinSol;
          const remTotal = maxTotalSol - exposureSol;
          const capLamports = (curve.real_quote_reserves * BigInt(cfg.trancheReserveBps)) / BPS;
          const capSol = (Number(capLamports) / LAMPORTS_NUM) * cfg.pyramidAddScale;
          const desiredSol = Math.min(remCoin, remTotal, capSol);
          if (desiredSol >= cfg.minBuySol) {
            const spendLamports = BigInt(Math.floor(desiredSol * LAMPORTS_NUM));
            if (spendLamports <= state.maxBuyLamports(mint) && freeCash >= spendLamports + txFee + reserveCashLamports) {
              orders.push({
                side: 'buy',
                mint,
                quote_lamports: spendLamports,
                max_slippage_bps: cfg.buySlippageBps,
              });
              freeCash -= spendLamports + txFee;
              exposureSol += desiredSol;
              act.committedSol = actualCoinSol + desiredSol;
              act.lastBuySlot = curSlot;
              act.lastBuyPrice = price;
            }
          }
        }
      }

      // 4. Scan touched mints for new entries
      let openSlots = caps.max_open_positions - state.committedPositionCount();
      let mainCount = 0;
      for (const act of active.values()) {
        if (act.sleeve !== 'guardrail') mainCount++;
      }

      interface Candidate {
        mint: Pubkey;
        sleeve: SleeveKind;
        score: number;
        rqSol: number;
      }
      const candidates: Candidate[] = [];

      if (openSlots > 0 && mainCount < cfg.maxMainPositions) {
        for (const mint of touchedMints) {
          if (active.has(mint) || state.positions.has(mint) || hasPendingOrder(state, mint)) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          const t = tracks.get(mint);
          if (!t) continue;
          if (t.entries >= cfg.maxEntriesPerMint) continue;
          const cdReq = t.lastExitWasProven ? cfg.reentryCooldownSlots : cfg.probeCooldownSlots;
          if (curSlot - t.lastExitSlot < cdReq) continue;
          if (t.createdSlot !== null && curSlot - t.createdSlot < cfg.momMinAgeSlots) continue;

          pruneTrades(t, curSlot);
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS_NUM;
          if (rqSol > cfg.momMaxRqSol) continue;

          const price = curvePrice(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          const st = computeWindowStats(t, curSlot, price);
          if (st.topShare > cfg.momMaxTopShare) continue;
          if (t.earlyMaxRq > cfg.momMaxEarlyRqSol) continue;

          // Sleeve A: Crowd-Confirmed Momentum
          if (
            rqSol >= cfg.momMinRqSol &&
            st.buyersTotal >= cfg.momMinBuyers &&
            st.ret100 >= cfg.momMinRet100 &&
            st.recBuyers50 >= cfg.momMinRecBuyers50 &&
            st.net50 >= cfg.momMinRecNet50 &&
            st.dd50 <= cfg.momMaxDd50 &&
            st.buyShare50 >= cfg.momMinBuyShare50 &&
            st.buyerAccel >= cfg.momMinBuyerAccel
          ) {
            const score = st.ret100 * 2 + st.recBuyers50 * 0.03 + rqSol * 0.02;
            candidates.push({ mint, sleeve: 'momentum', score, rqSol });
            continue;
          }

          // Sleeve B: Uptrend Dip
          if (
            cfg.dipEnabled &&
            rqSol >= cfg.dipMinRqSol &&
            st.buyersTotal >= cfg.dipMinBuyers &&
            st.ret250 >= cfg.dipMinRet250 &&
            st.dd50 >= cfg.dipMinDd50 &&
            st.dd50 <= cfg.dipMaxDd50 &&
            st.net15 >= cfg.dipMinRecNet15
          ) {
            const score = st.ret250 + st.dd50 * 2 + rqSol * 0.015;
            candidates.push({ mint, sleeve: 'dip', score, rqSol });
            continue;
          }

          // Sleeve C: Deep Organic Dip Rebound
          if (
            cfg.deepDipEnabled &&
            t.peakRq >= cfg.deepDipMinPeakRq &&
            rqSol >= cfg.deepDipMinRq &&
            st.buyersTotal >= cfg.deepDipMinBuyers &&
            st.ddPeak >= cfg.deepDipMinDdPeak &&
            st.ddPeak <= cfg.deepDipMaxDdPeak &&
            st.recBuyers30 >= cfg.deepDipMinRecBuyers30 &&
            st.net20 >= cfg.deepDipMinRecNet20
          ) {
            const score = st.ddPeak * 2 + st.recBuyers30 * 0.05 + rqSol * 0.015;
            candidates.push({ mint, sleeve: 'deep_dip', score, rqSol });
          }
        }
      }

      candidates.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.mint < b.mint ? -1 : 1));

      for (const cand of candidates) {
        if (orders.length >= caps.max_orders_per_batch || openSlots <= 0 || mainCount >= cfg.maxMainPositions) break;
        const curve = state.curves.get(cand.mint)!;
        const maxCoinSol = Math.min(cfg.maxCoinExposureCapSol, equitySol * cfg.maxCoinExposureFrac);
        const maxTotalSol = equitySol * cfg.maxTotalExposureFrac;
        const remTotal = maxTotalSol - exposureSol;
        const capLamports = (curve.real_quote_reserves * BigInt(cfg.trancheReserveBps)) / BPS;
        const capSol = Number(capLamports) / LAMPORTS_NUM;
        const initialDesired = Math.min(Math.max(cfg.probeMinSol, maxCoinSol * cfg.probeFracOfMax), remTotal, capSol);
        if (initialDesired < cfg.minBuySol) continue;

        const spendLamports = BigInt(Math.floor(initialDesired * LAMPORTS_NUM));
        if (spendLamports <= 0n || spendLamports > state.maxBuyLamports(cand.mint)) continue;
        if (freeCash < spendLamports + txFee + reserveCashLamports) continue;

        orders.push({
          side: 'buy',
          mint: cand.mint,
          quote_lamports: spendLamports,
          max_slippage_bps: cfg.buySlippageBps,
        });
        freeCash -= spendLamports + txFee;
        exposureSol += initialDesired;
        openSlots -= 1;
        mainCount += 1;

        const price = curvePrice(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        active.set(cand.mint, {
          sleeve: cand.sleeve,
          openSlot: curSlot,
          lastBuySlot: curSlot,
          lastBuyPrice: price,
          peakValueSol: initialDesired,
          peakPrice: price,
          peakRq: cand.rqSol,
          targetSol: maxCoinSol,
          committedSol: initialDesired,
          proven: false,
          partialTaken: false,
          exiting: false,
          filledAny: false,
        });
      }

      // 5. Guardrail pacer: guarantee >= 20 distinct coins with >= 0.01 SOL round trips
      const elapsed = curSlot - firstSlot;
      const expectedCoins = Math.min(
        cfg.guardrailTargetCoins,
        Math.floor((elapsed / cfg.guardrailWindowSlots) * cfg.guardrailTargetCoins) + 1,
      );
      let activeGuardrails = 0;
      for (const act of active.values()) {
        if (act.sleeve === 'guardrail') activeGuardrails++;
      }
      if (
        roundTripCoins.size + activeGuardrails < expectedCoins &&
        roundTripCoins.size < cfg.guardrailTargetCoins &&
        openSlots > 0 &&
        activeGuardrails === 0 &&
        orders.length < caps.max_orders_per_batch
      ) {
        const probeLamports = BigInt(Math.floor(cfg.guardrailProbeSol * LAMPORTS_NUM));
        for (const mint of touchedMints) {
          if (roundTripCoins.has(mint) || active.has(mint) || state.positions.has(mint) || hasPendingOrder(state, mint)) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS_NUM;
          if (rqSol < cfg.guardrailMinRqSol) continue;
          if (probeLamports > state.maxBuyLamports(mint)) continue;
          if (freeCash < probeLamports + txFee * 2n + reserveCashLamports) continue;

          orders.push({
            side: 'buy',
            mint,
            quote_lamports: probeLamports,
            max_slippage_bps: cfg.buySlippageBps,
          });
          freeCash -= probeLamports + txFee;
          openSlots -= 1;
          const p = curvePrice(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          active.set(mint, {
            sleeve: 'guardrail',
            openSlot: curSlot,
            lastBuySlot: curSlot,
            lastBuyPrice: p,
            peakValueSol: cfg.guardrailProbeSol,
            peakPrice: p,
            peakRq: rqSol,
            targetSol: cfg.guardrailProbeSol,
            committedSol: cfg.guardrailProbeSol,
            proven: false,
            partialTaken: false,
            exiting: false,
            filledAny: false,
          });
          break;
        }
      }

      return orders;
    },
  };
}

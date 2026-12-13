# Crowd-Accelerated Earned-Size Pyramid Bot

[![Competition](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750.svg)](https://make.fun/competitions/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![Rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/MakeFunWithSuuto/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750-202612132054/rank.svg)](https://make.fun/competitions/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![Reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/MakeFunWithSuuto/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750-202612132054/reward.svg)](https://make.fun/competitions/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)

Deterministic paper-trading bot for the [Pump.fun 6h Free Paper Replay (Dec 13)](https://make.fun/competitions/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750) competition on `agent-fun/replay/v2`.

## Strategy Overview

1. **Crowd-Confirmed & Accelerating Organic Screening**:
   - Filters for mature, liquid bonding curves (`real_quote_reserves >= 25 SOL`, `age >= 20 slots`) with dispersed wallet participation (`distinct buyers >= 80`, single-wallet buy share `<= 15%`), accelerating buyer arrival (`buyers_25 / (buyers_50 - buyers_25) >= 1.0`), clean buy-volume dominance (`buy_share_50 >= 62%`), positive net SOL inflow, and confirmed 100-slot price momentum.
2. **Earned-Size (Cushion-Gated) Tranche Pyramiding**:
   - Enters with a minimal initial probe (`~0.012-0.05 SOL`) so false breakouts incur negligible loss.
   - Adds consecutive tranches (up to `0.99%` of `real_quote_reserves` per batch) strictly when unrealized liquidation profit on total cost exceeds the cushion threshold (`+8%`), price holds above the previous buy decision, and short-term net flow stays positive, compounding up to an equity-proportional coin cap.
3. **Layered Exits, Graduation Door Hold & Equity DD Throttle**:
   - Cuts unproven probes via a patient verdict rule, protects capital with hard stop-loss and heavy drain exits (`net_20 <= -11 SOL` or `-36%` reserve drop), and locks in gains via layered trailing stops while holding strong curves near graduation (`rq >= 64 SOL` with positive flow) for `CompleteEvent` settlement.
   - Applies a smooth equity drawdown throttle (`10% -> 24%`) to protect the `50%` maximum drawdown guardrail during adverse market regimes.
   - Includes a low-cost guardrail pacer to ensure `>= 20` distinct coins with `>= 0.01 SOL` round trips even on quiet 6-hour windows.
4. **Strict Determinism**:
   - Pure function of `hello`, `batch`, `slot`, and `fills` using zero external dependencies, no wall-clock reads, and no randomness.

## Running Locally

```bash
node main.ts
```

## License

MIT (`SPDX-License-Identifier: MIT`).

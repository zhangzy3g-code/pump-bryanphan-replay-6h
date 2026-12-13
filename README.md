# Pump.fun 6h Free Paper Replay bot

Entry for the make.fun bounty
[u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750):
a deterministic paper-trading bot on the `pumpfun-replay` template, ranked by
net PnL over a frozen 6-hour window of pump.fun chain data. Paper money only;
nothing is traded for real.

![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750.svg)
![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/zhangzy3g-code/pump-bryanphan-replay-6h/rank.svg)
![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/zhangzy3g-code/pump-bryanphan-replay-6h/reward.svg)

## Strategy

Small-stake rotation sniper, one 0.02 SOL ticket per coin and never an add:

- Entry only within 15 slots of creation, with no non-creator buyer in the
  create slot (bundled launch), creator buy at most 2.5 SOL, and price runup
  at most 3x from the create reserves.
- Exit on +15% take profit, -12% stop loss, creator sell, or 15 slots held.
- Rotation is what meets the guardrail of 20 coins with a >=0.01 SOL round
  trip under the 5-open-positions cap; if buys are short late in the window,
  the bundled filter relaxes to at most 3 create-slot buyers.

Run by the grader as `node main.ts` against the vendored SDK shim in
`vendor/makefun-bot.ts`. MIT licensed.

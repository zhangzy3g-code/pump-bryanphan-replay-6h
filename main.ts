// Pump.fun paper replay bot: small-stake rotation sniper.
//
// Design (from offline reproduction on the dev window): the guardrail needs at
// least 20 coins with a >=0.01 SOL round trip, and with at most 5 open
// positions a buy-and-hold book can never reach it, so positions must rotate.
// Pyramiding into a rising curve was a net loss in every paired window, so
// this bot never adds: one 0.02 SOL ticket per coin, fast exits, many coins.
//
// Entry filters target clean launches: buy only within 15 slots of creation,
// only when no non-creator wallet bought in the create slot (bundled launch),
// the creator's own buy is at most 2.5 SOL, and price has run up at most 3x
// from the create reserves. The per-order size cap (1% of real reserve) means
// a full 0.02 SOL ticket needs about 2 SOL of real reserve, which itself is a
// demand signal. Exits: +15% take profit, -12% stop loss, creator sells, or
// 15 slots held, whichever comes first. If late in the window fewer than 20
// buys have happened, the bundled filter relaxes to at most 3 create-slot
// buyers so the round-trip guardrail still gets met.

import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const STAKE = LAMPORTS_PER_SOL / 50n; // 0.02 SOL
const MAX_AGE_SLOTS = 15;
const MAX_CREATOR_BUY = (LAMPORTS_PER_SOL * 5n) / 2n; // 2.5 SOL
const MAX_RUNUP = 3;
const TAKE_PROFIT = 1.15;
const STOP_LOSS = 0.88;
const MAX_HOLD_SLOTS = 15;
const INSURANCE_SLOT = 36_000;
const GUARDRAIL_COINS = 20;

interface Launch {
  creator: string;
  createdSlot: number;
  startPrice: number;
  createSlotBuyers: Set<string>;
  creatorBought: bigint;
  creatorSold: boolean;
}

const launches = new Map<string, Launch>();
const boughtAt = new Map<string, number>();
const exiting = new Set<string>();
let buyCount = 0;

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return Number(virtualQuote) / Number(virtualToken);
}

await runBot({
  onBatch(state, batch) {
    const orders: OrderInput[] = [];
    const caps = state.hello.caps;

    for (const fill of batch.fills) {
      if (fill.side === 'sell') exiting.delete(fill.mint);
    }

    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        launches.set(e.mint, {
          creator: e.creator,
          createdSlot: e.slot,
          startPrice: priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)),
          createSlotBuyers: new Set(),
          creatorBought: 0n,
          creatorSold: false,
        });
      } else if (e.event === 'TradeEvent') {
        const launch = launches.get(e.mint);
        if (!launch) continue;
        if (e.is_buy && e.slot === launch.createdSlot && e.user !== launch.creator) {
          launch.createSlotBuyers.add(e.user);
        }
        if (e.is_buy && e.user === launch.creator) {
          launch.creatorBought += BigInt(e.quote_amount);
        }
        if (!e.is_buy && e.user === launch.creator) {
          launch.creatorSold = true;
        }
      }
    }

    // Exits first: freeing a slot matters more than opening a new ticket.
    for (const [mint, holding] of state.positions) {
      if (exiting.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const launch = launches.get(mint);
      const now = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      const entry = holding.token_amount > 0n
        ? Number(holding.cost_lamports) / Number(holding.token_amount)
        : 0;
      const ratio = entry > 0 ? now / entry : 1;
      const heldFor = batch.slot - (boughtAt.get(mint) ?? batch.slot);
      const shouldExit =
        ratio >= TAKE_PROFIT ||
        ratio <= STOP_LOSS ||
        heldFor >= MAX_HOLD_SLOTS ||
        (launch?.creatorSold ?? false);
      if (!shouldExit) continue;
      if (orders.length >= caps.max_orders_per_batch) break;
      orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: 10_000,
      });
      exiting.add(mint);
    }

    // Entries: one ticket per coin, never a rebuy.
    let slots = caps.max_open_positions - state.committedPositionCount();
    let free = state.freeCashLamports();
    const tx = state.txFeeLamports();
    const bundledLimit =
      batch.slot >= INSURANCE_SLOT && buyCount < GUARDRAIL_COINS ? 3 : 0;

    for (const e of batch.events) {
      if (slots <= 0 || orders.length >= caps.max_orders_per_batch) break;
      if (e.event !== 'TradeEvent' || !e.is_buy) continue;
      const mint = e.mint;
      if (boughtAt.has(mint) || state.positions.has(mint)) continue;
      const launch = launches.get(mint);
      if (!launch || launch.creatorSold) continue;
      if (batch.slot - launch.createdSlot > MAX_AGE_SLOTS) continue;
      if (launch.createSlotBuyers.size > bundledLimit) continue;
      if (launch.creatorBought > MAX_CREATOR_BUY) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const now = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (launch.startPrice > 0 && now > launch.startPrice * MAX_RUNUP) continue;
      if (state.maxBuyLamports(mint) < STAKE) continue;
      if (free < STAKE + tx) continue;
      orders.push({
        side: 'buy',
        mint,
        quote_lamports: STAKE,
        max_slippage_bps: 10_000,
      });
      boughtAt.set(mint, batch.slot);
      buyCount += 1;
      free -= STAKE + tx;
      slots -= 1;
    }

    // Bound memory on long windows: drop launch records that can no longer
    // be entered and are not held. Held coins keep theirs for the
    // creator-sell exit.
    if (launches.size > 4096) {
      for (const [mint, launch] of launches) {
        if (batch.slot - launch.createdSlot <= 1000) continue;
        if (state.positions.has(mint)) continue;
        launches.delete(mint);
      }
    }

    return orders;
  },
});

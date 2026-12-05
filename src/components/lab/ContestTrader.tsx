import { useMemo, useState } from 'react';
import { dayLabel, todayMarket } from '@lib/lab/closes';
import {
  contestWindow,
  resolveOrders,
  STARTING_CASH,
  type StoredOrder,
} from '@lib/lab/contest';
import type { FactorSeries } from '@lib/lab/factors';
import { simulate, type Order } from '@lib/lab/portfolio';
import { BENCHMARK_SYMBOL, UNIVERSE } from '@lib/lab/universe';
import type { PriceTable } from '@lib/lab/closes';
import TradingDesk, { type OrderResult } from './TradingDesk';

// A student's entry in a class contest. The order log lives on the server:
// each order is posted to /api/lab/contests/order, which checks it and
// stores it; it fills at the first close after it was placed. Until then it
// is listed as pending.

interface Props {
  contestId: string;
  startsOn: string;
  endsOn: string;
  shortsAllowed: boolean;
  ended: boolean;
  table: PriceTable & { factors: FactorSeries | null };
  orders: StoredOrder[];
}

const BENCHMARK = { id: BENCHMARK_SYMBOL, name: 'S&P 500 (SPY)' };
const SIDE_LABEL = {
  buy: 'Buy',
  sell: 'Sell',
  short: 'Sell short',
  cover: 'Buy to cover',
};

export default function ContestTrader({
  contestId,
  startsOn,
  endsOn,
  shortsAllowed,
  ended,
  table,
  orders: initial,
}: Props) {
  const [orders, setOrders] = useState(initial);
  const market = useMemo(() => todayMarket(table), [table]);
  const contest = { startsOn, endsOn, shortsAllowed, closedAt: null };
  const window = contestWindow(contest, market.periods);
  // Before the first contest close, show the cash on the latest close.
  const last = market.periods.length - 1;
  const start = window?.start ?? last;
  const end = window?.end ?? last;
  const { filled, pending } = resolveOrders(
    orders,
    market.periods,
    window ? start : last + 1,
  );
  const unfilled = simulate(market, STARTING_CASH, start, end, filled).unfilled;
  const assets = UNIVERSE.filter((l) =>
    market.prices[l.symbol]?.some((p) => p !== null),
  ).map((l) => ({ id: l.symbol, name: `${l.symbol} · ${l.name}` }));
  const name = (id: string) => assets.find((a) => a.id === id)?.name ?? id;

  if (
    market.periods.length === 0 ||
    !assets.some((a) => a.id === BENCHMARK.id)
  ) {
    return (
      <p className="max-w-measure rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        Prices are not available right now. Try again later.
      </p>
    );
  }

  async function place(order: Order): Promise<OrderResult> {
    const amount = 'dollars' in order ? order.dollars : order.fraction;
    try {
      const res = await fetch('/api/lab/contests/order', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contestId,
          asset: order.asset,
          side: order.side,
          amount,
        }),
      });
      const body = (await res.json()) as {
        orders?: StoredOrder[];
        notBefore?: string;
        error?: string;
      };
      if (!res.ok || !body.orders) {
        return { error: body.error ?? 'The order could not be saved.' };
      }
      setOrders(body.orders);
      return {
        notice: `Order placed. It fills at the first close on or after ${dayLabel(body.notBefore!)}.`,
      };
    } catch {
      return { error: 'The order could not be sent. Check your connection.' };
    }
  }

  const describe = (
    o: { side: keyof typeof SIDE_LABEL; asset: string } & (
      | { dollars: number }
      | { fraction: number }
    ),
  ) =>
    `${SIDE_LABEL[o.side]} ${
      'dollars' in o
        ? o.dollars.toLocaleString('en-US', {
            style: 'currency',
            currency: 'USD',
          })
        : `${Math.round(o.fraction * 100)}%`
    } of ${name(o.asset)}`;

  return (
    <div className="space-y-6">
      {pending.length > 0 && (
        <section
          aria-labelledby="contest-pending"
          className="rounded-lg border border-slate-200 bg-white p-4"
        >
          <h2 id="contest-pending" className="text-lg font-semibold">
            Pending orders
          </h2>
          <ul className="mt-2 space-y-1 text-sm">
            {pending.map((o) => (
              <li key={o.placedAt}>
                {describe(o)}: fills at the first close on or after{' '}
                {dayLabel(o.notBefore)}.
              </li>
            ))}
          </ul>
        </section>
      )}
      {unfilled.length > 0 && (
        <section
          aria-labelledby="contest-unfilled"
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900"
        >
          <h2
            id="contest-unfilled"
            className="text-lg font-semibold text-amber-900"
          >
            Orders that did not fill
          </h2>
          <p className="mt-1 max-w-measure text-sm">
            By the close they were due, these broke a rule (not enough cash, the
            margin limit, or nothing to sell), so they were skipped.
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {unfilled.map((o, i) => (
              <li key={i}>
                {describe(o)}, due {dayLabel(o.at)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <TradingDesk
        assets={assets}
        market={market}
        benchmark={BENCHMARK}
        start={start}
        end={end}
        startCash={STARTING_CASH}
        orders={filled}
        onOrder={place}
        periodsPerYear={252}
        minReturns={10}
        periodName="trading day"
        periodLabel={dayLabel}
        factors={table.factors}
        factorNote="Daily factors from the Ken French Data Library, about two months behind; days without them are left out."
        shortsOn={shortsAllowed}
        onShortsChange={() => {}}
        shortsLocked
        fillNote={
          window
            ? 'Orders fill at the first close after you place them.'
            : `The contest starts on ${dayLabel(startsOn)}; orders placed now fill at that day's close.`
        }
        readOnly={ended ? 'This contest has ended. No more orders.' : null}
      />
    </div>
  );
}

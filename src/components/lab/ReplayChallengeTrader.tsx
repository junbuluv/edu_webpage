import { useState } from 'react';
import {
  resolveOrders,
  STARTING_CASH,
  type StoredOrder,
} from '@lib/lab/contest';
import type { FactorSeries } from '@lib/lab/factors';
import type { Market, Order } from '@lib/lab/portfolio';
import { BENCHMARK_ID } from '@lib/lab/replay';
import { challengeLabel } from '@lib/lab/replay-contest';
import TradingDesk, { type OrderResult } from './TradingDesk';

// A student's desk in a history replay challenge. The server holds the
// clock: this island only ever has the months revealed so far, sends each
// order and each "next month" to /api/lab/contests/replay, and shows the
// real dates once the last month is reached.

interface State {
  progress: number;
  orders: StoredOrder[];
  market: Market;
  factors: FactorSeries;
  reveal: { from: string; to: string } | null;
}

interface Props {
  contestId: string;
  months: number;
  shortsAllowed: boolean;
  open: boolean;
  assets: { id: string; name: string }[];
  initial: State;
}

const BENCHMARK = { id: BENCHMARK_ID, name: 'US stock market' };

export default function ReplayChallengeTrader({
  contestId,
  months,
  shortsAllowed,
  open,
  assets,
  initial,
}: Props) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finished = state.progress >= months;

  async function send(body: Record<string, unknown>): Promise<string | null> {
    try {
      const res = await fetch('/api/lab/contests/replay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contestId, ...body }),
      });
      const answer = (await res.json()) as Partial<State> & { error?: string };
      if (!res.ok || answer.progress === undefined) {
        return answer.error ?? 'That did not work. Try again.';
      }
      setState(answer as State);
      return null;
    } catch {
      return 'The request could not be sent. Check your connection.';
    }
  }

  async function move(step: number) {
    setBusy(true);
    setError(await send({ action: 'advance', months: step }));
    setBusy(false);
  }

  async function place(order: Order): Promise<OrderResult> {
    const amount = 'dollars' in order ? order.dollars : order.fraction;
    const problem = await send({
      action: 'order',
      asset: order.asset,
      side: order.side,
      amount,
    });
    return problem ? { error: problem } : {};
  }

  const end = state.progress;
  const { filled } = resolveOrders(state.orders, state.market.periods, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <p className="mr-auto text-sm">
          <strong className="text-heading">
            {challengeLabel(state.market.periods[end])}
          </strong>{' '}
          of {months}. The dates stay hidden until the last month.
        </p>
        <button
          type="button"
          disabled={busy || finished || !open}
          onClick={() => move(1)}
          className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-50"
        >
          Next month
        </button>
        <button
          type="button"
          disabled={busy || finished || !open}
          onClick={() => move(12)}
          className="rounded border border-accent bg-white px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent/5 disabled:opacity-50"
        >
          Next year
        </button>
      </div>
      <div aria-live="polite">
        {error && <p className="text-sm font-medium text-red-700">{error}</p>}
        {state.reveal && (
          <p className="max-w-measure rounded border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            You finished. You traded{' '}
            <strong>
              {state.reveal.from} to {state.reveal.to}
            </strong>
            . The board now shows everyone who has finished.
          </p>
        )}
      </div>
      <TradingDesk
        assets={assets}
        market={state.market}
        benchmark={BENCHMARK}
        start={0}
        end={end}
        startCash={STARTING_CASH}
        orders={filled}
        onOrder={place}
        periodsPerYear={12}
        minReturns={12}
        periodName="month"
        periodLabel={challengeLabel}
        factors={state.factors}
        factorNote="Monthly factors from the Ken French Data Library, for the same hidden months."
        shortsOn={shortsAllowed}
        onShortsChange={() => {}}
        shortsLocked
        fillNote="Orders fill at this month's price; then move on to see the next month."
        readOnly={
          finished
            ? 'You reached the last month. No more orders.'
            : open
              ? null
              : 'The challenge is not open for play now.'
        }
      />
    </div>
  );
}

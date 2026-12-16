import { useEffect, useRef } from 'react';
import type { MouseEvent } from 'react';
import { NON_CALL, NOTES, REFI_COST, RESET_COST } from '@lib/clo/deal';
import type { DealRun, EquityAction } from '@lib/clo/simulate';
import { pluralize } from '@lib/text/plural';
import { money, percent } from './format';
import { ConfirmButton, note, outline, primary } from './ui';

// The equity's three decisions in the investor game of the Finance Lab's
// CLO game: call the deal, refinance its notes, or reset it. Shows the note
// market against what the deal's notes pay, and what each decision would
// bring at the end of the quarter shown.

/** "AAA", "AAA and AA", "AAA, AA and A". */
function listed(names: string[]): string {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const PAST: Record<EquityAction['kind'], string> = {
  call: 'called the deal',
  refinance: 'refinanced',
  reset: 'reset the deal',
};

/**
 * The decisions, one kind at a time, in the order first made: "refinanced
 * in quarters 9 and 14 and reset the deal in quarter 20".
 */
export function decisionsText(actions: EquityAction[]): string {
  const kinds = [...new Set(actions.map((a) => a.kind))];
  return listed(
    kinds.map((kind) => {
      const quarters = actions
        .filter((a) => a.kind === kind)
        .map((a) => String(a.quarter));
      return `${PAST[kind]} in ${pluralize(quarters.length, 'quarter')} ${listed(quarters)}`;
    }),
  );
}

const card = 'flex flex-col rounded-lg border border-slate-200 bg-white p-4';

/** One labeled figure with a line of detail, sized for a narrow card. */
function Figure({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <dl className="mt-3">
      <dt className="text-xs font-medium text-ink-muted">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
      <dd className="text-pretty text-xs text-ink-muted">{detail}</dd>
    </dl>
  );
}
const refusalText = 'mt-3 max-w-measure text-pretty text-sm text-ink-muted';

export default function EquityDecisions({
  run,
  actions,
  onDecide,
}: {
  /** The held deal, run to the quarter shown. */
  run: DealRun;
  /** The decisions made so far. */
  actions: EquityAction[];
  onDecide: (kind: EquityAction['kind'], e?: MouseEvent) => void;
}) {
  const record = run.quarters[run.quarter];
  const decided = record.action;
  const status = useRef<HTMLParagraphElement>(null);
  const shown = useRef(decided);
  // After a refinancing or a reset the button pressed is gone: put focus on
  // the line that says what happened. Never on load.
  useEffect(() => {
    if (decided && decided !== shown.current) status.current?.focus();
    shown.current = decided;
  }, [decided]);

  const { options } = run;
  if (!options) return null;
  const { call, refinance, reset } = options;
  const resetAt = actions.find((a) => a.kind === 'reset');
  /** The classes this quarter's refinancing repriced. */
  const repriced = NOTES.map((_, i) => i).filter(
    (i) => run.spreads[i] !== record.spreads[i],
  );
  const owedNow = record.balances.reduce((s, b) => s + b, 0);
  const next = run.quarter + 1;
  const th = 'px-3 py-2 font-semibold';
  const td = 'whitespace-nowrap px-3 py-2 text-right';
  const classes = refinance.classes.map((i) => NOTES[i].name);

  return (
    <section aria-labelledby="clo-decisions">
      <h3 id="clo-decisions" className="text-lg font-semibold">
        Your decisions as the equity
      </h3>
      <p className={`mt-1 ${note}`}>
        The holders of most of the equity decide whether to call, refinance or
        reset the deal, and here that is you. You decide at the end of a
        quarter, once its cash has been paid, and at most once a quarter. None
        of the three is allowed in the non-call period: the first {NON_CALL}{' '}
        quarters after launch, and after a reset.
        {actions.length > 0 && ` So far you ${decisionsText(actions)}.`}
      </p>
      {(decided === 'refinance' || decided === 'reset') && (
        <p
          ref={status}
          tabIndex={-1}
          className="mt-3 max-w-measure text-pretty rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          {decided === 'refinance'
            ? `You refinanced ${listed(repriced.map((i) => NOTES[i].name))} in quarter ${run.quarter}. From quarter ${next} ${repriced.length === 1 ? 'it pays' : 'they pay'} today's spreads, and the cost of ${money(REFI_COST * repriced.reduce((s, i) => s + record.balances[i], 0), 2)} is paid then.`
            : `You reset the deal in quarter ${run.quarter}. From quarter ${next} every class pays today's spread and the cost of ${money(RESET_COST * owedNow, 2)} is paid; the deal reinvests until quarter ${run.reinvestEnd} and ends in quarter ${run.end}.`}
        </p>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[30rem] border-collapse text-sm lg:w-auto">
          <caption className="pb-2 text-left text-sm font-semibold text-heading">
            The notes at the end of quarter {run.quarter}: what each class is
            owed, what it pays over SOFR from next quarter, and what the market
            asks today
          </caption>
          <thead>
            <tr className="border-b border-slate-300 bg-slate-50">
              <th scope="col" className={`${th} text-left`}>
                Class
              </th>
              <th scope="col" className={`${th} text-right`}>
                Owed
              </th>
              <th scope="col" className={`${th} text-right`}>
                Your deal pays
              </th>
              <th scope="col" className={`${th} text-right`}>
                Market today
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {NOTES.map((n, i) => {
              const repaid = record.balances[i] <= 0;
              return (
                <tr key={n.name} className="border-b border-slate-200">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {n.name}
                  </th>
                  <td className={td}>
                    {repaid ? 'Repaid' : money(record.balances[i], 1)}
                  </td>
                  <td className={td}>
                    {repaid ? '' : percent(run.spreads[i], 2)}
                  </td>
                  <td className={td}>
                    {repaid ? '' : percent(record.market[i], 2)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className={card}>
          <h4 className="font-semibold">Call the deal</h4>
          <p className={`mt-1 ${note}`}>
            Sell every loan at today's price, repay the notes in full and end
            the deal now.
          </p>
          <Figure
            label={'The equity would get'}
            value={money(call.toEquity)}
            detail={`Loans and cash ${money(call.proceeds)}, less ${money(call.owed)} owed to the notes${call.incentiveFee > 0 ? ' and the incentive fee' : ''}`}
          />
          {call.refusal ? (
            <p className={refusalText}>{call.refusal}</p>
          ) : (
            <div className="mt-3">
              <ConfirmButton
                key={run.quarter}
                label="Call the deal"
                question="Sell every loan and end the deal?"
                yes="Yes, call it"
                no="Keep the deal"
                onConfirm={() => onDecide('call')}
                className={outline}
              />
            </div>
          )}
        </div>

        <div className={card}>
          <h4 className="font-semibold">Refinance the notes</h4>
          <p className={`mt-1 ${note}`}>
            Replace each class the market would now lend to for less with new
            notes at today's spread
            {classes.length > 0 ? `: ${listed(classes)}.` : '.'}
          </p>
          {classes.length > 0 && (
            <Figure
              label={'Interest saved a year'}
              value={money(refinance.saving, 2)}
              detail={`Costs ${money(refinance.cost, 2)} once, ${percent(REFI_COST, 2)} of the notes refinanced, paid from next quarter's interest`}
            />
          )}
          {refinance.refusal ? (
            <p className={refusalText}>{refinance.refusal}</p>
          ) : (
            <button
              type="button"
              onClick={(e) => onDecide('refinance', e)}
              className={`${primary} mt-3 self-start`}
            >
              Refinance {classes.length}{' '}
              {pluralize(classes.length, 'class', 'classes')}
            </button>
          )}
        </div>

        <div className={card}>
          <h4 className="font-semibold">Reset the deal</h4>
          {resetAt ? (
            <p className={`mt-1 ${note}`}>
              You reset the deal in quarter {resetAt.quarter}. It reinvests
              until quarter {run.reinvestEnd} and ends in quarter {run.end}. A
              deal is reset only once.
            </p>
          ) : (
            <>
              <p className={`mt-1 ${note}`}>
                Reprice every class at today's market, reinvest again until
                quarter {reset.reinvestEnd}, and end the deal in quarter{' '}
                {reset.end} instead of {run.end}. Allowed once.
              </p>
              {owedNow > 0 && (
                <Figure
                  label={
                    reset.saving >= 0
                      ? 'Interest saved a year'
                      : 'Extra interest a year'
                  }
                  value={money(Math.abs(reset.saving), 2)}
                  detail={`Costs ${money(reset.cost, 2)} once, ${percent(RESET_COST, 1)} of all the notes, paid from next quarter's interest`}
                />
              )}
            </>
          )}
          {resetAt ? null : reset.refusal ? (
            <p className={refusalText}>{reset.refusal}</p>
          ) : (
            <div className="mt-3">
              <ConfirmButton
                key={run.quarter}
                label="Reset the deal"
                question={`Reset the deal and run it to quarter ${reset.end}?`}
                yes="Yes, reset it"
                no="Keep the deal as it is"
                onConfirm={() => onDecide('reset')}
                className={outline}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

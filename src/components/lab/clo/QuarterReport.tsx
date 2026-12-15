import { NOTES, type TestResult } from '@lib/clo/deal';
import type { QuarterRecord } from '@lib/clo/simulate';

// One quarter of a CLO deal in the Finance Lab's CLO game: where the
// interest collected from the loans went, in the order it was paid, and
// each class's overcollateralization test against its minimum. From quarter
// 17 a third table shows where the repaid principal went. A quarter's
// amounts are small, so these tables show them to two decimals. Both CLO
// games use it, and its number formats.

/** A number to `digits` decimals, never "-0.0". */
function fixed(x: number, digits: number): string {
  const text = x.toFixed(digits);
  return Number(text) === 0 ? (0).toFixed(digits) : text;
}

/** An amount held in $ millions, as "$12.3 million". */
export function money(millions: number, digits = 1): string {
  const text = fixed(millions, digits);
  return text.startsWith('-')
    ? `-$${text.slice(1)} million`
    : `$${text} million`;
}

/** A decimal rate as a percent: 0.0415 reads "4.15%" at two digits. */
export function percent(rate: number, digits = 1): string {
  return `${fixed(rate * 100, digits)}%`;
}

/** "AAA", "AAA and AA", "AAA, AA and A". */
function listed(names: string[]): string {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * A test's ratio as a percent. A class whose notes are all repaid has no
 * ratio. A failed ratio is cut, not rounded, so it never reads as its
 * minimum.
 */
function ratioText(test: TestResult): string {
  if (!Number.isFinite(test.ratio)) return 'Repaid';
  const shown = test.pass
    ? test.ratio * 100
    : Math.floor(test.ratio * 1000) / 10;
  return `${fixed(shown, 1)}%`;
}

const table = 'w-full border-collapse text-sm';
const caption = 'pb-2 text-left text-sm font-semibold text-heading';
const head = 'border-b border-slate-300 bg-slate-50';
const th = 'px-3 py-2 font-semibold';
const label = 'px-3 py-2 text-left font-normal';
const amount = 'whitespace-nowrap px-3 py-2 text-right';

function AmountRows({ rows }: { rows: [name: string, paid: number][] }) {
  return rows.map(([name, paid]) => (
    <tr key={name} className="border-b border-slate-200">
      <th scope="row" className={label}>
        {name}
      </th>
      <td className={amount}>{money(paid, 2)}</td>
    </tr>
  ));
}

export default function QuarterReport({ record }: { record: QuarterRecord }) {
  // The launch pays nothing and measures no test.
  if (record.quarter === 0) return null;
  const { quarter, payments, principal, tests } = record;

  const deferredOn = NOTES.filter((_, i) => payments.deferred[i] > 0).map(
    (note) => note.name,
  );
  const deferred = payments.deferred.reduce((sum, x) => sum + x, 0);
  const failed = tests.filter((test) => !test.pass).map((test) => test.name);
  // Cash a failed test diverts repays the most senior notes left: the AAA
  // notes, unless the last of them was repaid this quarter.
  const repaid =
    record.balances[0] > 0
      ? 'AAA principal'
      : 'note principal, most senior first';
  const principalPaid =
    principal.toNotes + principal.toEquity + principal.incentiveFee;

  return (
    <div className="space-y-6">
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="overflow-x-auto">
          <table className={table}>
            <caption className={caption}>
              Where quarter {quarter}'s interest went, in the order paid
            </caption>
            <thead>
              <tr className={head}>
                <th scope="col" className={`${th} text-left`}>
                  Payment
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Amount
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              <tr className="border-b border-slate-300">
                <th scope="row" className="px-3 py-2 text-left font-semibold">
                  Interest collected from the loans
                </th>
                <td className={`${amount} font-semibold`}>
                  {money(payments.interest, 2)}
                </td>
              </tr>
              <AmountRows
                rows={[
                  ['Senior fee, to the manager', payments.seniorFee],
                  ...NOTES.map((note, i): [string, number] => [
                    `${note.name} interest`,
                    payments.noteInterest[i],
                  ]),
                ]}
              />
              {deferred > 0 && (
                <tr className="border-b border-slate-200 text-ink-muted">
                  <th scope="row" className={label}>
                    Deferred interest on {listed(deferredOn)}: not paid, added
                    to what the notes are owed
                  </th>
                  <td className={amount}>{money(deferred, 2)}</td>
                </tr>
              )}
              <AmountRows
                rows={[
                  [`Paid to ${repaid} (a test failed)`, payments.diverted],
                  ['Subordinated fee, to the manager', payments.subFee],
                  ['Incentive fee, to the manager', payments.incentiveFee],
                ]}
              />
              <tr className="border-b border-slate-300">
                <th scope="row" className="px-3 py-2 text-left font-semibold">
                  Equity
                </th>
                <td className={`${amount} font-semibold`}>
                  {money(payments.toEquity, 2)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div>
          <div className="overflow-x-auto">
            <table className={table}>
              <caption className={caption}>
                Overcollateralization tests in quarter {quarter}
              </caption>
              <thead>
                <tr className={head}>
                  <th scope="col" className={`${th} text-left`}>
                    Class
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Ratio
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Minimum
                  </th>
                  <th scope="col" className={`${th} text-left`}>
                    Result
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {tests.map((test) => (
                  <tr key={test.name} className="border-b border-slate-200">
                    <th scope="row" className={label}>
                      {test.name}
                    </th>
                    <td className={amount}>{ratioText(test)}</td>
                    <td className={amount}>{percent(test.min)}</td>
                    <td
                      className={`px-3 py-2 font-medium ${test.pass ? 'text-emerald-800' : 'text-red-700'}`}
                    >
                      {test.pass ? 'Pass' : 'Failed'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 max-w-measure text-pretty text-sm text-ink-muted">
            A ratio is the loan pool divided by that class of notes and every
            class above it.
          </p>
          {failed.length > 0 && (
            <p className="mt-2 max-w-measure text-pretty text-sm text-red-700">
              The {listed(failed)} {failed.length === 1 ? 'test' : 'tests'}{' '}
              failed
              {payments.diverted > 0
                ? `, so ${money(payments.diverted, 2)} of interest was paid to ${repaid} instead of flowing further down.`
                : ', but no interest was left to repay the notes.'}
            </p>
          )}
        </div>
      </div>

      {principalPaid > 0 && (
        <div className="overflow-x-auto lg:max-w-[calc(50%-0.75rem)]">
          <table className={table}>
            <caption className={caption}>
              Where quarter {quarter}'s principal went: loans repaid, recovered
              or sold
            </caption>
            <thead>
              <tr className={head}>
                <th scope="col" className={`${th} text-left`}>
                  Payment
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Amount
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              <AmountRows
                rows={[
                  ['Repaid to the notes, most senior first', principal.toNotes],
                  ['Incentive fee, to the manager', principal.incentiveFee],
                  ['Equity', principal.toEquity],
                ]}
              />
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

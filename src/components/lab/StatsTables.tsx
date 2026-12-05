import type { HoldingStats, ModelFit } from '@lib/lab/factors';

// The Lab's two statistics tables: one row per holding (its own return,
// volatility, Sharpe ratio and factor alphas over the time it has been
// held), and the portfolio's three factor-model regressions.

const pct = (x: number | null) =>
  x === null ? '—' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
const num = (x: number | null, digits = 2) =>
  x === null ? '—' : x.toFixed(digits);

function alphaCell(fit: ModelFit | undefined) {
  if (!fit || fit.alpha === null) return '—';
  return (
    <>
      {pct(fit.alpha)}{' '}
      <span className="text-xs text-ink-muted">(t {num(fit.tAlpha, 1)})</span>
    </>
  );
}

const th = 'px-3 py-2 text-right font-semibold';
const td = 'whitespace-nowrap px-3 py-2 text-right';

export interface HoldingRow {
  id: string;
  name: string;
  short: boolean;
  since: string;
  stats: HoldingStats;
}

export function HoldingStatsTable({
  rows,
  periodName,
}: {
  rows: HoldingRow[];
  periodName: string;
}) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[52rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-300 bg-slate-50">
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Holding
            </th>
            <th scope="col" className={th}>
              Held since
            </th>
            <th scope="col" className={th}>
              Return
            </th>
            <th scope="col" className={th}>
              Volatility per year
            </th>
            <th scope="col" className={th}>
              Sharpe ratio
            </th>
            <th scope="col" className={th}>
              Alpha, 1-factor
            </th>
            <th scope="col" className={th}>
              Alpha, 3-factor
            </th>
            <th scope="col" className={th}>
              Alpha, 5-factor
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map(({ id, name, short, since, stats }) => (
            <tr key={id} className="border-b border-slate-200">
              <th scope="row" className="px-3 py-2 text-left font-normal">
                {name}
                {short && (
                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                    short
                  </span>
                )}
              </th>
              <td className={td}>
                {since}{' '}
                <span className="text-xs text-ink-muted">
                  ({stats.periods} {periodName}
                  {stats.periods === 1 ? '' : 's'})
                </span>
              </td>
              <td className={td}>{pct(stats.totalReturn)}</td>
              <td className={td}>
                {stats.volatility === null
                  ? '—'
                  : `${(stats.volatility * 100).toFixed(1)}%`}
              </td>
              <td className={td}>{num(stats.sharpe)}</td>
              {(['capm', 'ff3', 'ff5'] as const).map((id) => (
                <td key={id} className={td}>
                  {alphaCell(stats.fits.find((f) => f.id === id))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const LOADINGS = [
  'Market',
  'Size (SMB)',
  'Value (HML)',
  'Profitability (RMW)',
  'Investment (CMA)',
];

export function FactorTable({ fits }: { fits: ModelFit[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[52rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-300 bg-slate-50">
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Model
            </th>
            <th scope="col" className={th}>
              Alpha per year
            </th>
            {LOADINGS.map((l) => (
              <th key={l} scope="col" className={th}>
                {l}
              </th>
            ))}
            <th scope="col" className={th}>
              R-squared
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {fits.map((fit) => (
            <tr key={fit.id} className="border-b border-slate-200">
              <th scope="row" className="px-3 py-2 text-left font-normal">
                {fit.name}{' '}
                <span className="text-xs text-ink-muted">
                  ({fit.n} periods)
                </span>
              </th>
              <td className={td}>{alphaCell(fit)}</td>
              {LOADINGS.map((l) => (
                <td key={l} className={td}>
                  {num(fit.loadings?.find((x) => x.label === l)?.value ?? null)}
                </td>
              ))}
              <td className={td}>{num(fit.r2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Builds src/lib/lab/replay.json for the Lab's "Trade through history" page:
// monthly returns, July 1926 through the latest month in the files, of the
// US stock market, the 10 industry portfolios, and the four corner
// size/value portfolios, plus the one-month T-bill rate and the Fama-French
// 3-factor (from 1926) and 5-factor (from July 1963) factor returns.
//
// WHERE: terminal, repo root. Download and unzip these four files from Ken
// French's data library. Never commit the raw files; the repo is public. The
// project owner cleared (2026-11-25) committing monthly series derived from
// the library, with its credit, link and copyright line:
//   https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/
//     F-F_Research_Data_Factors_CSV.zip
//     10_Industry_Portfolios_CSV.zip
//     6_Portfolios_2x3_CSV.zip
//     F-F_Research_Data_5_Factors_2x3_CSV.zip
// then pass the CSV paths in that order, and the download date:
//   node scripts/lab/replay-data.ts F-F_Research_Data_Factors.csv \
//     10_Industry_Portfolios.csv 6_Portfolios_2x3.csv \
//     F-F_Research_Data_5_Factors_2x3.csv 2026-12-05
//
// Portfolio returns are value-weighted. The market is Mkt-RF + RF. Returns
// are in percent per month, rounded to 2 decimals.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(
  new URL('../../src/lib/lab/replay.json', import.meta.url),
);

const [factorsPath, industriesPath, sizeValuePath, fivePath, retrieved] =
  process.argv.slice(2);
assert.ok(
  factorsPath && industriesPath && sizeValuePath && fivePath,
  'pass four CSVs',
);
assert.match(retrieved ?? '', /^\d{4}-\d{2}-\d{2}$/, 'pass the download date');

type Section = { header: string[]; months: string[]; rows: number[][] };

// The monthly block that starts after `title` (or at the first header line
// when title is null): a header line starting with a comma, then YYYYMM rows
// until the first line that is not one.
function monthly(path: string, title: string | null): Section {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const at = title ? lines.findIndex((l) => l.trim() === title) : -1;
  assert.ok(title === null || at >= 0, `${path}: no "${title}"`);
  const h = lines.findIndex((l, i) => i > at && l.startsWith(','));
  const header = lines[h]
    .split(',')
    .slice(1)
    .map((s) => s.trim());
  const months: string[] = [];
  const rows: number[][] = [];
  for (const line of lines.slice(h + 1)) {
    const m = line.match(/^\s*(\d{4})(\d{2}),(.+)$/);
    if (!m) break;
    const values = m[3].split(',').map((x) => Number(x.trim()));
    assert.equal(values.length, header.length, line);
    // -99.99 and -999 mark missing data in these files.
    assert.ok(
      values.every((v) => Number.isFinite(v) && v > -99),
      line,
    );
    months.push(`${m[1]}-${m[2]}`);
    rows.push(values);
  }
  return { header, months, rows };
}

function copyrightOf(path: string): string {
  const line = readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .find((l) => /^Copyright/.test(l));
  assert.ok(line, `${path}: no copyright line`);
  return line.trim();
}

const factors = monthly(factorsPath, null);
const industries = monthly(
  industriesPath,
  'Average Value Weighted Returns -- Monthly',
);
const sizeValue = monthly(
  sizeValuePath,
  'Average Value Weighted Returns -- Monthly',
);
const five = monthly(fivePath, null);
assert.deepEqual(factors.header, ['Mkt-RF', 'SMB', 'HML', 'RF']);
assert.deepEqual(five.header, ['Mkt-RF', 'SMB', 'HML', 'RMW', 'CMA', 'RF']);
// The 5-factor file starts later and must end in the same month.
const fiveAt = factors.months.indexOf(five.months[0]);
assert.ok(fiveAt > 0, 'the 5-factor file starts outside the 3-factor one');
assert.deepEqual(five.months, factors.months.slice(fiveAt));
for (const s of [industries, sizeValue]) {
  assert.deepEqual(s.months, factors.months, 'files cover different months');
}
factors.months.forEach((m, i) => {
  if (i === 0) return;
  const [y, mo] = factors.months[i - 1].split('-').map(Number);
  const next =
    mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  assert.equal(m, next, 'gap in months');
});

const round2 = (x: number) => Math.round(x * 100) / 100;
const column = (s: Section, name: string) => {
  const i = s.header.indexOf(name);
  assert.ok(i >= 0, `no column ${name}`);
  return s.rows.map((r) => round2(r[i]));
};

const INDUSTRIES: [string, string, string][] = [
  ['NoDur', 'nondurables', 'Consumer nondurables (food, tobacco, apparel)'],
  ['Durbl', 'durables', 'Consumer durables (cars, furniture, appliances)'],
  ['Manuf', 'manufacturing', 'Manufacturing (machinery, chemicals, paper)'],
  ['Enrgy', 'energy', 'Energy (oil, gas, coal)'],
  ['HiTec', 'tech', 'Technology (computers, software, electronics)'],
  ['Telcm', 'telecom', 'Telecom (telephone and television)'],
  ['Shops', 'shops', 'Retail and wholesale'],
  ['Hlth', 'health', 'Healthcare (drugs, medical equipment)'],
  ['Utils', 'utilities', 'Utilities'],
  ['Other', 'other', 'Other (finance, construction, transport, mining)'],
];
const CORNERS: [string, string, string][] = [
  [
    'SMALL LoBM',
    'small-growth',
    'Small growth stocks (small, low book-to-market)',
  ],
  [
    'SMALL HiBM',
    'small-value',
    'Small value stocks (small, high book-to-market)',
  ],
  ['BIG LoBM', 'big-growth', 'Large growth stocks (big, low book-to-market)'],
  ['BIG HiBM', 'big-value', 'Large value stocks (big, high book-to-market)'],
];

const mktRf = factors.rows.map((r) => r[0]);
const rf = factors.rows.map((r) => r[3]);
const copyright = copyrightOf(factorsPath);
for (const p of [industriesPath, sizeValuePath, fivePath]) {
  assert.equal(copyrightOf(p), copyright, 'copyright lines differ');
}

const data = {
  source: 'Ken French Data Library, Tuck School of Business at Dartmouth',
  sourceUrl:
    'https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/data_library.html',
  copyright,
  datasets: [
    'Fama/French 3 Factors (market = Mkt-RF + RF; RF = one-month T-bill)',
    '10 Industry Portfolios, value-weighted',
    '6 Portfolios Formed on Size and Book-to-Market (2 x 3), value-weighted',
    'Fama/French 5 Factors (2x3)',
  ],
  retrieved,
  units: 'percent per month',
  start: factors.months[0],
  rf: rf.map(round2),
  factors: {
    ff3: {
      start: factors.months[0],
      mktRf: column(factors, 'Mkt-RF'),
      smb: column(factors, 'SMB'),
      hml: column(factors, 'HML'),
    },
    ff5: {
      start: five.months[0],
      mktRf: column(five, 'Mkt-RF'),
      smb: column(five, 'SMB'),
      hml: column(five, 'HML'),
      rmw: column(five, 'RMW'),
      cma: column(five, 'CMA'),
    },
  },
  assets: [
    {
      id: 'market',
      name: 'US stock market (all NYSE, AMEX and NASDAQ firms)',
      returns: mktRf.map((x, i) => round2(x + rf[i])),
    },
    ...INDUSTRIES.map(([col, id, name]) => ({
      id,
      name,
      returns: column(industries, col),
    })),
    ...CORNERS.map(([col, id, name]) => ({
      id,
      name,
      returns: column(sizeValue, col),
    })),
  ],
};

writeFileSync(OUT, JSON.stringify(data) + '\n');
console.log(
  `${factors.months.length} months, ${data.start} to ${factors.months.at(-1)}, ${data.assets.length} assets -> ${OUT}`,
);

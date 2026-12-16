// How the two CLO games in the Finance Lab write amounts and rates, so the
// manager's page, the investor's page and the quarterly report agree.

/** A number to `digits` decimals, never "-0.0". */
export function fixed(x: number, digits: number): string {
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

/** A projected return cut to one decimal, so 11.96% never reads as 12.0%. */
export function cutPercent(rate: number): string {
  return percent(Math.floor(rate * 1000) / 1000);
}

/** An equity's return a year; one that was never paid reads "-100%". */
export function returnText(rate: number): string {
  return rate === -1 ? percent(rate, 0) : percent(rate);
}

# CLO Investing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Finance Lab game at `/lab/clo` where a student plays a CLO manager (build a loan pool, set fees, trade for four years) or a CLO equity investor (pick one of five ready-made CLOs and hold its equity), all in the browser.

**Architecture:** Pure, alias-free, seeded game logic in `src/lib/clo/` (economy, loans, payments, simulation, ready-made managers, save parsing), unit-tested with `node --test`. Two React islands replay the whole game from a seed plus the player's decisions on every change, and save that small record in `localStorage`. Three Astro pages host them.

**Tech Stack:** Astro 5, React 19 islands, Tailwind theme tokens, Recharts in `ChartFrame`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-15-clo-investing-design.md`

## Global Constraints

- Branch `feat/lab-clo-investing` from `origin/main`; one PR at the end, titled `feat: CLO Investing, a two-role game in the Finance Lab`.
- No new dependencies. No database, no server route, no sign-in.
- Pure modules import siblings with a `.ts` extension (`import { mulberry32 } from '../cases/random.ts';`) and never use `@lib` aliases. Components import them as `@lib/clo/<module>`.
- All money in **$ millions**. Rates are decimals per year (`0.04` = 4%). Quarters are integers: 0 = launch, 1..16 = reinvestment period, 17..32 = the rest of the deal; the deal ends after quarter 32.
- Pool $500M; notes AAA 310, AA 60, A 30, BBB 30, BB 25; equity 45 (the lesson's `ILLUSTRATIVE_TRANCHES` x 5). SOFR 0.04 fixed. Note spreads AAA 0.013, AA 0.018, A 0.023, BBB 0.033, BB 0.065.
- Senior fee 0.0010 to 0.0050 (default 0.0015); subordinated fee 0.0010 to 0.0100 (default 0.0035); the upper ends are above what real deals charge on purpose, so the launch test, not the slider, stops the manager; incentive fee fixed: 20% of equity cash after the equity's return since launch reaches 12% a year. No incentive slider.
- Launch hurdle: projected equity return >= 0.12. Manager keeps $25M of the $45M equity; outside buyers $20M.
- Pool: exactly 50 lots of $10M par; at most 7 lots per industry (15% of $500M); bought at menu prices, total cost <= $500M.
- CCC par above 7.5% of $500M ($37.5M) counts at market price in the tests, taken from the lowest-priced CCC loans first.
- Recovery 0.65 normal, 0.45 recession (illustrative), received two quarters after default.
- Copy: companies and managers are fictional; default odds are "derived from Moody's long-run averages"; every other number is labeled illustrative. No em-dashes in page copy (project tone). Text blocks `max-w-measure`, nothing under 12px (`text-xs` is the floor), theme tokens only, every control labeled (`useId` + `aria-labelledby` or a wrapping `<label>`), charts inside `ChartFrame` with `description` and `summary`.

## Review Focus

- A tampered or old saved game in `localStorage` must start a fresh game, never crash (Task 5 tests).
- A forbidden trade (not enough cash, industry over 7 lots, loan defaulted, already held, not on the menu, after quarter 16) must be refused with a plain sentence (Task 3 tests).
- An equity that never receives cash must show a return of -100%, not `NaN` or a blank (Task 2 `irr` test, Task 3 result test).
- Reloading or clicking "Next quarter" twice quickly must give the same game: the run is a pure function of the save, and advancing clamps at 16 and 32 (Task 3 determinism test, Task 6 clamp).
- A pool that cannot launch (fewer than 50 lots, over budget, projected return under 12%) must keep the Launch button disabled and say why (Task 3 tests, Task 6 UI).

---

### Task 1: Economy, loans and prices

**Files:**

- Create: `src/lib/clo/economy.ts`, `src/lib/clo/loans.ts`
- Test: `src/lib/clo/economy.test.ts`, `src/lib/clo/loans.test.ts`
- Add (commit only): `docs/superpowers/specs/2026-12-15-clo-investing-design.md`, `docs/superpowers/plans/2026-12-15-clo-investing.md`

**Interfaces:**

- Consumes: `mulberry32(seed): () => number` from `src/lib/cases/random.ts`.
- Produces (`economy.ts`):
  - `type Rating = 'BB' | 'B' | 'CCC'`; `type Status = Rating | 'D'` (D = defaulted)
  - `type EconomyState = 'normal' | 'recession'`
  - `const QUARTERS = 32`, `const REINVEST_QUARTERS = 16`
  - `const INDUSTRIES: readonly string[]` (12: Software, Healthcare services, Business services, Chemicals, Media, Telecom, Retail, Food and beverage, Building products, Leisure, Auto parts, Packaging)
  - `const RECOVERY: Record<EconomyState, number>` = `{ normal: 0.65, recession: 0.45 }`
  - `const MARKET_SPREAD: Record<EconomyState, Record<Rating, number>>` = normal `{ BB: 0.0275, B: 0.04, CCC: 0.07 }`, recession `{ BB: 0.045, B: 0.065, CCC: 0.12 }`
  - `const PREPAY: Record<EconomyState, number>` = `{ normal: 0.03, recession: 0.01 }` (chance per quarter a loan repays early at par)
  - `interface EconomyPath { states: EconomyState[]; hit: number[][] }`: index = quarter, `states[0] = 'normal'`, `hit[q]` = industry indexes hit in quarter q (empty when normal)
  - `drawEconomy(seed: number, quarters = QUARTERS): EconomyPath`: start normal; each quarter normal->recession with probability 0.025 and recession->normal with probability 1/6; at the start of each recession draw 3 distinct industries, hit for that whole recession.
  - `stepRating(rating: Rating, state: EconomyState, hit: boolean, u: number): Status`: one quarter's move from a uniform `u`.
  - `hashSeed(seed: number, key: string): number`: 32-bit hash of both, for per-loan generators.
- Produces (`loans.ts`):
  - `interface Loan { id: string; name: string; industry: number; rating: Rating; spread: number; issued: number; maturity: number }` (`rating` at issue; `maturity` = quarter it repays at par)
  - `interface LoanFate { status: Status[]; defaulted: number | null; prepaid: number | null }`: `status[q]` for q from `issued` to `QUARTERS`; after a default, prepayment or maturity the loan's later entries repeat its last status and the engine ignores them.
  - `universe(seed: number): Loan[]`: 90 loans issued at quarter 0 (25 BB, 55 B, 10 CCC; ids `L000`..`L089`, remaining maturity 12..28 quarters) plus 8 per quarter for quarters 1..16 (2 BB, 5 B, 1 CCC; ids continue; maturity `issued + 20..28`). Industries uniform. Spread = `MARKET_SPREAD.normal[rating]` plus a jitter in [-0.0025, +0.0075], rounded to 0.0005.
  - `fateOf(seed: number, loan: Loan, economy: EconomyPath): LoanFate`: uses `mulberry32(hashSeed(seed, loan.id))`, so a loan's fate is the same whoever holds it.
  - `priceOf(loan: Loan, status: Status, state: EconomyState, quarter: number): number` (per 100 par)
  - Names (inside `universe`, not exported): an invented prefix plus the industry noun (for example "Brindlewood Packaging"); prefixes are made-up words, unique within a game.

- [ ] **Step 1: Create the branch and add the spec and plan**

```bash
git fetch origin && git switch -c feat/lab-clo-investing origin/main
git add -- docs/superpowers/specs/2026-12-15-clo-investing-design.md docs/superpowers/plans/2026-12-15-clo-investing.md
git commit -m "docs: CLO Investing design and plan" -- docs/superpowers/specs/2026-12-15-clo-investing-design.md docs/superpowers/plans/2026-12-15-clo-investing.md
```

- [ ] **Step 2: Write the failing tests**

`economy.test.ts`:

- `drawEconomy is deterministic and starts normal`: same seed twice gives deep-equal paths; `states.length === 33`; `states[0] === 'normal'`; `hit[q].length === 3` exactly when `states[q] === 'recession'`, else 0.
- `recessions come about once a decade`: over seeds 1..20000 with 32 quarters, the share of paths with any recession quarter is between 0.45 and 0.65, and the mean recession length is between 5 and 7 quarters.
- `ten-year default rates match Moody's`: for each start rating, 20,000 paths (path i uses `drawEconomy(i, 40)`, a uniform stream from `mulberry32(i + 7919)`, and industry `i % 12`, hit when that industry is in `hit[q]`), stepping `stepRating` for 40 quarters with D absorbing: cumulative default share is within 0.02 of BB 0.14, B 0.27, CCC 0.52.
- `recessions raise default odds`: for every rating, the default probability implied by `stepRating` over a fine grid of `u` is at least 2.5x higher in recession than normal, and higher again when `hit` is true.

`loans.test.ts`:

- `universe has the stated mix`: 90 + 16x8 = 218 loans; quarter-0 counts 25/55/10; ids unique; names unique; every spread within [-0.0025, +0.0075] of its rating's normal market spread.
- `fates do not depend on the pool`: `fateOf` twice for the same loan gives deep-equal results.
- `prices`: a B loan at spread 0.04, status B, normal, 12 quarters left: 100. Same loan status CCC: `100 - (0.07 - 0.04) * 100 * 3 = 91`. Status CCC in recession: below 91. Status D: 65 normal, 45 recession. A loan with spread above market prices at 100, never above. Never below 30.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test src/lib/clo/economy.test.ts src/lib/clo/loans.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 4: Implement `economy.ts` and `loans.ts`**

`stepRating`: a quarterly table `TRANSITIONS: Record<EconomyState, Record<Rating, { up: number; down: number; default: number }>>`. Start from normal BB `{ up: 0, down: 0.02, default: 0.0025 }`, B `{ up: 0.01, down: 0.015, default: 0.006 }`, CCC `{ up: 0.03, down: 0, default: 0.03 }`; recession multiplies `down` by 2, `default` by 3 and `up` by 0.5; `hit` multiplies `default` by 2 (`HIT_MULTIPLIER = 2`). Tune the normal-state numbers until the Moody's test passes, and put a comment above the table: "Calibrated so ten-year default rates match Moody's long-run averages (Ba 14%, B 27%, Caa-C 52%), as shown in the Credit Risk and Spreads lesson." `u` order: default first, then down, then up, else unchanged.

`priceOf`: `100 - (MARKET_SPREAD[state][status] - loan.spread) * 100 * min(yearsLeft, 3)` with `yearsLeft = (loan.maturity - quarter) / 4`, clamped to [30, 100]; a defaulted loan is `RECOVERY[state] * 100`. Comment: loans can be repaid at par at any time, so they do not trade above 100.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test src/lib/clo/economy.test.ts src/lib/clo/loans.test.ts`
Expected: PASS (all).

- [ ] **Step 6: Commit**

```bash
git add src/lib/clo/economy.ts src/lib/clo/loans.ts src/lib/clo/economy.test.ts src/lib/clo/loans.test.ts
git commit -m "feat: CLO game economy, loans and prices"
```

### Task 2: The order of payments, tests, incentive fee and return

**Files:**

- Create: `src/lib/clo/deal.ts`
- Test: `src/lib/clo/deal.test.ts`

**Interfaces:**

- Consumes: nothing from Task 1 except types if needed.
- Produces:
  - `const POOL = 500`, `const SOFR = 0.04`, `const EQUITY = 45`, `const MANAGER_STAKE = 25`, `const LOT = 10`, `const CCC_LIMIT = 0.075`
  - `const NOTES: readonly { name: 'AAA' | 'AA' | 'A' | 'BBB' | 'BB'; size: number; spread: number; ocMin: number }[]` with `ocMin` AAA 1.45, AA 1.25, A 1.16, BBB 1.08, BB 1.05 (illustrative; at a $470M pool only BB fails, matching the lesson's example)
  - `const FEES = { senior: { min: 0.001, max: 0.005, default: 0.0015 }, sub: { min: 0.001, max: 0.01, default: 0.0035 } }`, `const INCENTIVE = { share: 0.2, hurdle: 0.12 }`
  - `interface Collateral { performingPar: number; ccc: { par: number; price: number }[]; defaultedRecovery: number; principalCash: number }` (`performingPar` includes CCC par)
  - `ocNumerator(c: Collateral): number`
  - `interface TestResult { name: string; ratio: number; min: number; pass: boolean }`
  - `interface QuarterPayments { interest: number; seniorFee: number; noteInterest: number[]; deferred: number[]; diverted: number; subFee: number; incentiveFee: number; toEquity: number }`
  - `payInterest(a: { interest: number; feeBase: number; balances: number[]; numerator: number; seniorFee: number; subFee: number; hurdle: number }): { payments: QuarterPayments; balances: number[]; hurdle: number; tests: TestResult[] }`
  - `payPrincipal(amount: number, balances: number[], hurdle: number): { balances: number[]; toEquity: number; incentiveFee: number; hurdle: number }` (AAA first; once all notes are repaid the rest goes to the equity through the hurdle)
  - `splitToEquity(amount: number, hurdle: number): { toEquity: number; incentiveFee: number; hurdle: number }`
  - `growHurdle(hurdle: number): number`: `hurdle * 1.12 ** 0.25` (call once at the start of each quarter; the hurdle starts at 45)
  - `irr(flows: number[], periodsPerYear = 4): number`: annual rate; -1 when no positive flow follows the outlay.

`payInterest` order: senior fee (`feeBase * seniorFee / 4`); then for each class in order: interest `balance * (SOFR + spread) / 4` (any shortfall is added to that class's balance and recorded in `deferred`), then its test `numerator / sum(balances of this class and above)`; on a fail, divert what is left, up to the cure amount `sumAbove - numerator / ocMin`, to principal through `payPrincipal`'s note order (AAA first). Then the subordinated fee, then `splitToEquity`.

- [ ] **Step 1: Write the failing tests**

- `the lesson's equity income`: `payInterest({ interest: 500 * 0.075 / 4, feeBase: 500, balances: [310, 60, 30, 30, 25], numerator: 500, seniorFee: 0.0015, subFee: 0.0035, hurdle: 45 })`: `toEquity` is 8.385 / 4 = 2.09625 (within 1e-9), `incentiveFee` 0, all tests pass, and seniorFee + noteInterest + diverted + subFee + incentiveFee + toEquity equals the interest.
- `the lesson's failed BB test`: same with `numerator: 470`: AAA, AA, A and BBB pass; BB ratio 470 / 455; `diverted` = 9.375 - 0.1875 - 6.65375 = 2.53375; AAA balance 310 - 2.53375; `subFee` 0; `toEquity` 0.
- `interest shortfall is deferred`: interest 6, numerator 500, same balances and fees: AAA, AA and A paid in full; BBB paid 0.3625 with 0.185 deferred; BB 0.65625 deferred; each deferred class's balance grows by exactly its `deferred`; subordinated fee and equity get 0.
- `CCC above 7.5% counts at market`: performing 500 with CCC lots of 10 at prices 70, 80, 90, 95, 99 (par 50, limit 37.5): the excess 12.5 is taken from the 70 lot (10 par) and 2.5 of the 80 lot: numerator = 500 - 12.5 + 10 _ 0.7 + 2.5 _ 0.8 = 496.5. With CCC par of exactly 37.5, numerator = 500.
- `hurdle split`: `splitToEquity(10, 45)` gives `{ toEquity: 10, incentiveFee: 0, hurdle: 35 }`; `splitToEquity(40, 35)` gives `{ toEquity: 39, incentiveFee: 1, hurdle: 0 }`; `growHurdle(45)` equals `45 * 1.12 ** 0.25`.
- `principal pays AAA first, then equity`: `payPrincipal(320, [310, 60, 30, 30, 25], 45)` leaves `[0, 50, 30, 30, 25]`; `payPrincipal(500, [310, 60, 30, 30, 25], 45)` repays all notes and sends 45 to equity with no incentive fee.
- `irr`: `[-100, 0, 0, 0, 112]` gives 0.12 within 1e-6; `[-45, 0, 0, 0]` gives -1; `[-45, 50]` gives `(50/45) ** 4 - 1`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/lib/clo/deal.test.ts` (expected: FAIL, module not found).

- [ ] **Step 3: Implement `deal.ts`**

`irr`: bisection on the quarterly rate in [-0.99, 1], then annualize; return -1 when the flows after the first are all zero or negative.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/lib/clo/deal.test.ts src/lib/clo/waterfall.test.ts` (expected: PASS).

- [ ] **Step 5: Commit**

```bash
git add src/lib/clo/deal.ts src/lib/clo/deal.test.ts
git commit -m "feat: CLO order of payments, coverage tests and incentive fee"
```

### Task 3: Running a whole deal

**Files:**

- Create: `src/lib/clo/simulate.ts`
- Test: `src/lib/clo/simulate.test.ts`

**Interfaces:**

- Consumes: everything Tasks 1 and 2 produce.
- Produces:
  - `interface Trade { quarter: number; side: 'buy' | 'sell'; loanId: string }` (a buy is one $10M lot at the current price; a sell is the whole position)
  - `interface Holding { loan: Loan; status: Status; price: number; par: number }`
  - `type ManagerRule = (run: DealRun) => Trade[]` (used by Task 4; called once per reinvestment quarter after the quarter's events)
  - `interface DealInput { seed: number; loanIds: string[]; seniorFee: number; subFee: number; trades: Trade[]; rule?: ManagerRule }`
  - `interface QuarterRecord { quarter: number; state: EconomyState; events: { loanId: string; kind: 'upgrade' | 'downgrade' | 'default' | 'prepaid' | 'matured' | 'recovered' }[]; payments: QuarterPayments; principal: { toNotes: number; toEquity: number; incentiveFee: number }; tests: TestResult[]; balances: number[]; poolPar: number; cash: number; autoBought: string[] }`
  - `interface DealResult { equityIrr: number; equityCash: number[]; fees: { senior: number; sub: number; incentive: number }; stakeGain: number; managerScore: number; failedQuarters: number[] }` (`equityCash[q]` = cash to all equity in quarter q, `payments.toEquity + principal.toEquity`; fees include both incentive amounts; `stakeGain = (25/45) * sum(equityCash) - 25`; `managerScore = fees total + stakeGain`)
  - `interface DealRun { quarter: number; state: EconomyState; quarters: QuarterRecord[]; holdings: Holding[]; menu: Holding[]; cash: number; done: boolean; result: DealResult | null }`
  - `runDeal(input: DealInput, upTo: number): DealRun` (`upTo` clamped to 0..32; `done` and `result` only at 32)
  - `tradeError(run: DealRun, trade: Trade): string | null`
  - `poolError(seed: number, loanIds: string[]): string | null`
  - `fillTypical(seed: number, loanIds: string[]): string[]` (adds loans to reach 50 aiming at 10 BB, 37 B, 3 CCC, highest spread per price first, respecting 7 per industry and the $500M budget)
  - `projectEquityReturn(seed: number, loanIds: string[], seniorFee: number, subFee: number): number`
  - `const LAUNCH_HURDLE = 0.12`

Each quarter q from 1 to `upTo`, in this order: `growHurdle`; the economy state; each held loan's fate (status change, default, early repayment, maturity) and recoveries arriving from defaults two quarters back; interest on performing loans through `payInterest` (fee base = performing par); if q <= 16: the player's trades for quarter q (or the rule's), each checked by `tradeError` and skipped if refused, then automatic reinvestment of leftover cash with `fillTypical`'s preferences, recorded in `autoBought`; if q > 16: principal collected goes through `payPrincipal`; at q = 32: every remaining loan is sold at its price and the proceeds go through `payPrincipal`. Quarter 0 buys the starting pool at menu prices; leftover money is principal cash. The menu at quarter q is every loan issued by q, not held, not defaulted, not repaid, priced at q.

`projectEquityReturn`: the base case: no recession, no rating changes, no trades; each quarter each loan's par falls by a quarter of its rating's long-run annual default rate (derived from the Moody's ten-year figures: `1 - (1 - tenYear) ** 0.1`), recovered at 0.65 at once; during quarters 1..16 recovered cash is reinvested at par at the pool's average spread; from quarter 17 the pool repays in 16 equal parts; quarter 32 sells the rest at par. It uses `payInterest` and `payPrincipal` and returns `irr` of the equity's flows.

`tradeError` sentences (exact):

- `"Trading stops after quarter 16, when the reinvestment period ends."`
- `"That loan is not offered this quarter."`
- `"You already hold that loan."`
- `"You do not hold that loan."`
- `"Not enough cash: this lot costs $X million and you have $Y million."` (one decimal)
- `"That would put more than 15% of the pool in one industry."`

`poolError` sentences (exact):

- `"Pick 1 more loan: a pool holds 50."` for one loan, `"Pick N more loans: a pool holds 50."` otherwise
- `"Too many loans in <industry>: at most 7 (15% of the pool)."`
- `"The pool costs $X million; the deal raises $500 million."`

- [ ] **Step 1: Write the failing tests**

- `the same input gives the same game`: `runDeal` twice with seed 42, a `fillTypical(42, [])` pool, default fees, no trades, `upTo` 32: deep-equal.
- `payments always add up`: for seeds 1..50 with typical pools, every quarter's payments sum to its interest collected (within 1e-9), counting deferrals.
- `a downturn diverts cash from the equity`: across seeds 1..300 at least one run has a quarter with `diverted > 0`, and in every such quarter either `toEquity` is 0 or the tests all pass after the diversion (the cure completed).
- `the result adds up`: at 32, `managerScore` equals fees total plus `stakeGain`, and `stakeGain` equals `(25/45) * sum(equityCash) - 25`; an equity that receives nothing has `equityIrr` -1.
- `launch test`: `projectEquityReturn` of `fillTypical(s, [])` at default fees is >= 0.12 for seeds 1..20; it falls strictly as `subFee` rises from 0.001 to 0.005 in 0.001 steps.
- `pool checks`: 49 loans gives `"Pick 1 more loan: a pool holds 50."`; 8 in one industry gives the industry sentence; a typical pool gives null; `fillTypical` keeps CCC par at or under 37.5.
- `trade checks`: at quarter 17 any buy is refused with the reinvestment sentence; buying a held loan, selling a loan not held, buying a defaulted loan, buying with too little cash, and an 8th lot in an industry each give their sentence.
- `doing nothing is the same run without trades`: a run with trades and the same input with `trades: []` share every `state` and every event for loans held in both.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/lib/clo/simulate.test.ts` (expected: FAIL, module not found).

- [ ] **Step 3: Implement `simulate.ts`**

- [ ] **Step 4: Run all CLO tests**

Run: `node --test 'src/lib/clo/*.test.ts'` (expected: PASS).

- [ ] **Step 5: Commit**

```bash
git add src/lib/clo/simulate.ts src/lib/clo/simulate.test.ts
git commit -m "feat: run a CLO deal quarter by quarter with trades and a launch test"
```

### Task 4: Five ready-made CLOs

**Files:**

- Create: `src/lib/clo/managers.ts`
- Test: `src/lib/clo/managers.test.ts`

**Interfaces:**

- Consumes: `fillTypical`, `poolError`, `projectEquityReturn`, `runDeal`, `ManagerRule`, `universe` (Tasks 1 and 3).
- Produces: `interface ReadyMade { id: string; manager: string; style: string; input: Omit<DealInput, 'seed'> }` and `readyMade(seed: number): ReadyMade[]` (five, in this order):
  1. `cautious`: mostly BB loans (as many BB as the menu allows, then B), fees 0.0010 / 0.0025, sells a loan the quarter it falls to CCC.
  2. `typical`: `fillTypical`, default fees, no rule.
  3. `bargain`: the cheapest loans per lot (CCC up to the 37.5 limit), default fees, no rule.
  4. `fee-heavy`: a typical pool, fees 0.0020 / 0.0045, no rule.
  5. `quick-seller`: a typical pool, default fees, sells any loan the quarter it is downgraded.
     Manager names are invented (for example "Larchmont Credit Partners"); `style` is one plain sentence.

- [ ] **Step 1: Write the failing tests**

- `five deals that all launch`: for seeds 1..20, each of the five has `poolError` null and `projectEquityReturn` >= 0.12.
- `they differ`: for seed 7, the five pools are not all equal, and `fee-heavy`'s projected return is the lowest of the five typical-pool deals at equal pools.
- `one economy`: running all five to 32 with the same seed gives the same `state` in every quarter.

- [ ] **Step 2: Run to verify they fail**, then **Step 3: implement**, then **Step 4: run** `node --test 'src/lib/clo/*.test.ts'` (expected: PASS). If a ready-made deal misses 0.12 on some seed, adjust its pool rule within its style, not the hurdle.

- [ ] **Step 5: Commit**

```bash
git add src/lib/clo/managers.ts src/lib/clo/managers.test.ts
git commit -m "feat: five ready-made CLOs for the investor game"
```

### Task 5: Saved games

**Files:**

- Create: `src/lib/clo/save.ts`
- Test: `src/lib/clo/save.test.ts`

**Interfaces:**

- Consumes: `universe`, `FEES`, `Trade`.
- Produces:
  - `const MANAGER_KEY = 'edu_web:lab_clo_manager'`, `const INVESTOR_KEY = 'edu_web:lab_clo_investor'`
  - `interface ManagerSave { v: 1; seed: number; loanIds: string[]; seniorFee: number; subFee: number; launched: boolean; quarter: number; trades: Trade[] }`
  - `interface InvestorSave { v: 1; seed: number; pick: number | null; quarter: number }`
  - `parseManagerSave(raw: unknown): ManagerSave | null`, `parseInvestorSave(raw: unknown): InvestorSave | null`
  - `newSeed(): number` (`crypto.getRandomValues` on one `Uint32Array` element)

- [ ] **Step 1: Write the failing tests**

- `a valid manager save round-trips` (seed 42, a typical pool, default fees, launched, quarter 5, two trades at quarters 2 and 5).
- `manager saves that are rejected`: wrong `v`; seed not a non-negative 32-bit integer; a loan id not in `universe(seed)`; duplicate loan ids; more than 50 loans; a fee outside `FEES`; `quarter` outside 0..32 or not an integer; `launched` false with `quarter` > 0; a trade after `quarter` or after 16; more than 2,000 trades; a non-object.
- `investor saves`: a valid one round-trips; `pick` outside 0..4; `quarter` > 0 with `pick` null; junk gives null.

- [ ] **Step 2: Run to verify they fail**, **Step 3: implement**, **Step 4: run** `node --test src/lib/clo/save.test.ts` (expected: PASS).

- [ ] **Step 5: Commit**

```bash
git add src/lib/clo/save.ts src/lib/clo/save.test.ts
git commit -m "feat: parse saved CLO games defensively"
```

### Task 6: The manager game

**Files:**

- Create: `src/components/lab/clo/QuarterReport.tsx`, `src/components/lab/clo/ManagerGame.tsx`, `src/pages/lab/clo/manager.astro`

**Interfaces:**

- Consumes: Tasks 1 to 5 through `@lib/clo/*`.
- Produces: `QuarterReport` with props `{ record: QuarterRecord }` (used by Task 7): a payments table (rows: Interest collected, Senior fee, AAA..BB interest, Deferred interest if any, Paid to AAA principal (test failed), Subordinated fee, Incentive fee, Equity) and a tests table (class, ratio, minimum, Pass/Fail), both with `<caption>`s, money as `$X.X million`.

The island follows `ReplayTrader.tsx`'s pattern: load and parse the save in `useEffect`, `persist()` writes it and shows the same amber "not saving" note on failure, and the whole run is `useMemo(() => runDeal(...), [save])`.

Three phases:

1. **Build** (`launched` false): a menu table of quarter-0 loans (name, industry, rating, spread as "SOFR + X.XX%", price) with filters by rating and industry (labeled `<select>`s) and an Add/Remove button per row; a summary line (N of 50 loans, cost $X million of $500 million, CCC share, the largest industry count); buttons "Fill the rest" and "Clear"; two labeled range sliders for the senior and subordinated fees showing their value in percent; the projected equity return; a Launch button, disabled with the `poolError` sentence or "Equity buyers expect at least 12% a year; this deal projects X.X%." shown beside it. The incentive fee is described in one sentence, not set.
2. **Run** (quarters 1..16): "Quarter q of 16", the economy as Normal or Recession, this quarter's events, `QuarterReport`, a holdings table (status, price, a Sell button), the buy menu (Buy one $10 million lot), cash, a note that idle cash is reinvested in a typical mix at the end of the quarter, and buttons "Next quarter" and "Next year" (advance by 1 or 4, clamped at 16). A refused trade shows its `tradeError` sentence. After 16: one button, "Run the rest of the deal", which sets `quarter` to 32.
3. **Results** (quarter 32): fees by type, the stake's gain or loss, the score, the equity investors' return, the quarters a test failed, and the same numbers for "doing nothing" (`runDeal` with `trades: []`), plus "New game" (asks for confirmation, then `newSeed()`).

Page `manager.astro`: copies `replay.astro`'s layout (breadcrumb "Finance Lab · CLO Investing", h1 "Play the CLO manager", a short `max-w-measure` intro: your job, your pay, the launch test, that companies are fictional) with `<ManagerGame client:load />` and an "About the numbers" section (default odds derived from Moody's long-run averages as in the Credit Risk lesson; spreads, recoveries, test minimums and fees illustrative; structure from the CLO lesson).

- [ ] **Step 1: Build the components and page**
- [ ] **Step 2: Run** `npm run typecheck` and `node --test src/lib/a11y/*.test.ts src/lib/theme/*.test.ts` (expected: PASS, no new findings)
- [ ] **Step 3: Check in the browser**: `npm run dev`, open `/lab/clo/manager`: fill the pool, raise the subordinated fee to 1.00% and see the Launch button disable with the 12% sentence, launch at defaults, sell and buy a loan, refuse an over-cash buy, reload (same quarter, same holdings), click "Next quarter" twice quickly (advances two quarters, never past 16), run to the end, see results.
- [ ] **Step 4: Commit**

```bash
git add src/components/lab/clo/QuarterReport.tsx src/components/lab/clo/ManagerGame.tsx src/pages/lab/clo/manager.astro
git commit -m "feat: the CLO manager game"
```

### Task 7: The investor game

**Files:**

- Create: `src/components/lab/clo/InvestorGame.tsx`, `src/pages/lab/clo/investor.astro`

**Interfaces:**

- Consumes: `readyMade`, `runDeal`, `projectEquityReturn`, `QuarterReport`, `parseInvestorSave`, `INVESTOR_KEY`, `newSeed`.

Three phases:

1. **Choose**: five cards (manager name, style sentence, fees, share of loans by rating, average spread, number of industries, projected return) each with "Buy this equity".
2. **Hold**: the chosen deal only: "Quarter q of 32", economy, cash paid to the equity this quarter and so far, defaults this quarter, `QuarterReport`; buttons "Next quarter", "Next year", "Skip to the end".
3. **Results**: a table of the five (manager, return, total cash to equity), the pick marked "Your pick", and a Recharts line chart of cumulative cash to each equity by quarter inside `ChartFrame` (`description`: "Cumulative cash paid to the equity of each of the five CLOs, by quarter."; `summary`: the five returns in words, with the pick named). Series colors `var(--chart-1)`..`var(--chart-4)` and `var(--chart-ink)` for the fifth; the pick drawn thicker. "New game" as in Task 6.

Page `investor.astro`: same layout, h1 "Play the equity investor", a short intro (you buy the equity at launch and hold it for the deal's eight years; what each card shows; names are fictional) and the same "About the numbers" section.

- [ ] **Step 1: Build the island and page**
- [ ] **Step 2: Run** `npm run typecheck` and `node --test src/lib/a11y/*.test.ts src/lib/theme/*.test.ts` (expected: PASS)
- [ ] **Step 3: Check in the browser**: pick a CLO, step, skip to the end, see five returns and the chart, reload mid-game (same pick and quarter).
- [ ] **Step 4: Commit**

```bash
git add src/components/lab/clo/InvestorGame.tsx src/pages/lab/clo/investor.astro
git commit -m "feat: the CLO equity investor game"
```

### Task 8: The intro page, links, docs and full verification

**Files:**

- Create: `src/pages/lab/clo/index.astro`
- Modify: `src/pages/lab/index.astro` (a fourth entry in `tools`), `src/content/lessons/fin-3610/clos-and-leveraged-loans.mdx` ("Where to go from here"), `scripts/design-detect-urls.mjs`, `CLAUDE.md`

- [ ] **Step 1: Intro page** `/lab/clo`: h1 "CLO Investing"; two or three `max-w-measure` sentences on what a CLO is and that the game runs a random economy, harsher than the lesson's example because default odds follow Moody's averages; two cards:
  - "Play the CLO manager": "You pick 50 loans, set your fees and trade through four years. Your goal: the most money from fees plus your $25 million share of the equity. First you must launch: equity buyers need to expect at least 12% a year." Link `/lab/clo/manager`.
  - "Play the equity investor": "You compare five CLOs and buy one's equity at launch. Your goal: the highest return over the deal's eight years. Then see how the other four did in the same economy." Link `/lab/clo/investor`.
    A line linking the CLO lesson, and "Companies and managers in this game are fictional."
- [ ] **Step 2: Lab index**: add `{ href: '/lab/clo', title: 'CLO Investing', blurb: 'Run a CLO as its manager or buy its equity as an investor, through a random economy with recessions. Built on the CLO lesson.' }`. The page title and description now cover more than paper trading: change the `<title>` to "Finance Lab" and the description to name the CLO game too; keep the h1 text as is.
- [ ] **Step 3: Lesson link**: in "Where to go from here", add before the existing paragraph: "To try both sides of a CLO, play [CLO Investing](/lab/clo) in the Finance Lab: run a deal as its manager or buy its equity as an investor."
- [ ] **Step 4: URLs**: add `'/lab/clo'`, `'/lab/clo/manager'`, `'/lab/clo/investor'` after `'/lab/today'` in `scripts/design-detect-urls.mjs`.
- [ ] **Step 5: CLAUDE.md**: in the Finance Lab bullet, add two sentences on CLO Investing (pages, pure modules in `src/lib/clo/`, `localStorage` keys `edu_web:lab_clo_*`, default odds derived from Moody's); in "Verifying" step 3, change `clo/waterfall.ts` to `clo/{waterfall,economy,loans,deal,simulate,managers,save}.ts` and update the test count to the new total from Step 6.
- [ ] **Step 6: Full verification**

```bash
npm run format
npm run typecheck
node --test 'src/lib/**/*.test.ts'
PUBLIC_SUPABASE_URL=https://placeholder.supabase.co PUBLIC_SUPABASE_ANON_KEY=placeholder PUBLIC_SITE_URL=http://localhost:4321 npm run build
node scripts/check-copyright.mjs
```

Expected: typecheck clean; all tests pass (note the count for CLAUDE.md); build completes; copyright gate clean. Then, with `npm run dev` running and no Supabase env, `npx impeccable@4.9.1 detect $(node scripts/design-detect-urls.mjs)`: no new findings on the three CLO pages.

- [ ] **Step 7: Commit and open the PR**

```bash
git add src/pages/lab/clo/index.astro src/pages/lab/index.astro src/content/lessons/fin-3610/clos-and-leveraged-loans.mdx scripts/design-detect-urls.mjs CLAUDE.md
git commit -m "feat: CLO Investing intro page and links"
git push -u origin feat/lab-clo-investing
gh pr create --title "feat: CLO Investing, a two-role game in the Finance Lab" --body-file <a body covering what, why, checks, and the PR template's checklist>
```

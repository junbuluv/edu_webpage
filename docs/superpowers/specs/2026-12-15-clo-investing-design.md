# CLO Investing: a two-role game in the Finance Lab

Date: 2026-12-15. Status: draft for the owner's approval, after one round
of builder questions.

## Why

FIN 3610 has a lesson on CLOs (`src/content/lessons/fin-3610/clos-and-leveraged-loans.mdx`)
that explains the order of payments, the coverage tests and what the equity
earns. This game lets a student play the two sides of a CLO and feel the
tension the lesson describes: the manager is paid fees before the equity sees
any cash, and the equity takes the first loss, so a manager can do well while
the equity does badly.

A CLO (collateralized loan obligation) is a company that owns about 200
leveraged loans and funds them with notes rated AAA down to BB plus an unrated
equity tranche. The manager picks and trades the loans; the equity investors
receive whatever cash is left after fees and note interest.

## Who it is for

FIN 3610 students first, and anyone visiting the Finance Lab: no sign-in.

## Decisions made with the owner

1. **Solo play only.** Each role is its own game. The investor chooses among
   CLOs the site provides; a student's manager game never reaches an investor.
   A class round where investors pick classmates' CLOs may come later and is
   out of scope.
2. **The manager trades quarter by quarter** during the reinvestment period:
   loans get downgraded, prices move, some loans default, and the manager can
   sell loans at their market price and buy replacements.
3. **A random economy drives everything.** Each game draws its own path:
   mostly normal times, sometimes a recession when defaults, downgrades and
   price drops arrive together. Default odds by rating follow Moody's
   long-run averages, and B loans pay SOFR + 3.5% as in the CLO lesson
   (changed 2026-12-16 from about SOFR + 4%, which gave a typical equity a
   median near 19% a year against the lesson's 9.9% average; now about 13%,
   with a mean near 8%). Games therefore run harsher
   than the CLO lesson's 2%-a-year example, and the intro says so. No
   historical paths.
4. **The manager's score is fees earned, with two checks on greed.**
   - The deal launches only if equity buyers expect about a 12% return at the
     chosen loans and fees. Fees set too high mean nobody buys the equity.
   - The manager keeps a first-loss stake: equity worth 5% of the whole
     deal, $25 million of the $45 million equity, one of the ways European
     risk-retention rules allow. High fees and bad loans cost the manager
     real money, though fees are still paid first. The score is all fees
     received plus the stake's gain or loss, measured as cash received minus
     the $25 million paid.
5. **The investor buys one CLO's equity at launch and holds it to the end.**
   The decision is all in the choice. The score is the equity's return over
   the deal's life, shown next to the CLOs the student passed on.
6. **An intro page** briefly states each role and its objective before the
   student picks one.
7. **Everything runs in the browser** (approach A below).

## Goals

- A student who plays the manager sees how fee levels, loan choices and
  trades during a downturn change both the manager's fees and the equity's
  return.
- A student who plays the investor learns to read a CLO's fees and loan pool
  before buying, and sees that the same economy treats differently built
  CLOs very differently.
- Every quarter's cash can be traced: where the interest went, which test
  passed or failed, and why cash moved from the equity to the AAA notes.
- The numbers agree with the lesson: the same note sizes, note spreads, fee
  levels and test logic, so a student can move between them.

## Non-goals

- Class rounds, leaderboards, saving to an account, instructor views.
- Real loans, real companies or real managers. All are fictional.
- Interest-rate risk. SOFR stays at 4% for the whole game (the lesson
  explains that floating rates on both sides leave the deal with little rate
  risk).
- Students designing the notes. The note structure is fixed.
- Selling the equity before the end, refinancing, resets, early calls.
- An interest coverage test (the lesson says it works like the
  overcollateralization test; one kind of test is enough here).

## Anti-goals (a failure even if it works)

- A manager can win by raising fees with no consequence.
- The math is hidden: a student cannot see why the equity got less this
  quarter.
- Anything fictional looks real: company names, manager names or loan data
  that could be read as actual market data.
- Building the pool takes dozens of tedious clicks.

## Constraints from this repo

- Game logic is pure and alias-free under `src/lib/lab/clo/` (or next to the
  existing `src/lib/clo/waterfall.ts`, reusing `poolLoss`, `allocateLosses`
  and `ILLUSTRATIVE_TRANCHES`), unit-tested with `node --test`.
- Randomness comes from the existing seeded generator
  (`mulberry32` in `src/lib/cases/random.ts`), so a saved seed plus the
  student's decisions replays the same game exactly.
- Saved games live in `localStorage` under `edu_web:lab_clo_*`, parsed
  defensively the way `src/lib/lab/storage.ts` does: bad data means a fresh
  start.
- UI follows the repo's rules: theme tokens only (convention 21), every
  control labeled (convention 24), every chart inside `ChartFrame` with a
  description and a summary, text no smaller than 12px and blocks no wider
  than `max-w-measure` (the required `design-detect` job checks both).
- No new dependencies. Charts use Recharts.
- Sources must be on `.claude/skills/copyright-check/accepted-sources.md`:
  Moody's Annual Default Study. The default odds are derived from the
  Moody's ten-year default rates already shown in
  `src/content/lessons/fin-3610/credit-risk-and-spreads.mdx` (about 14% for
  Ba, 27% for B, 52% for Caa-C) and labeled "derived from Moody's long-run
  averages". Cordell, Roberts and Schwert (2021), an academic paper, is cited
  the way the CLO lesson cites it (it is not on the list and need not be,
  since no data is copied). Every other number, including the 65% recovery,
  is labeled illustrative, as the lesson does.

## The deal both roles share

- **Pool:** $500 million of loans, the lesson's example.
- **Notes,** the lesson's mix and spreads over SOFR (4%):

  | Class  | Share of pool | Spread |
  | ------ | ------------- | ------ |
  | AAA    | 62%           | 1.3%   |
  | AA     | 12%           | 1.8%   |
  | A      | 6%            | 2.3%   |
  | BBB    | 6%            | 3.3%   |
  | BB     | 5%            | 6.5%   |
  | Equity | 9%            | none   |

- **Life:** a 4-year reinvestment period played quarter by quarter (16
  quarters, with a "next year" shortcut), then the rest of the deal runs
  automatically: loans repay, repaid principal retires the notes from AAA
  down, and at the end of year 8 the remaining loans are sold at market price
  and the proceeds pass through the same order of payments.
- **Each quarter's order of payments** (the lesson's list): senior fee, then
  note interest AAA to BB, then the subordinated fee, then the incentive fee,
  then the equity. A failed overcollateralization test sends cash that would
  have gone below that class to repay AAA principal until the test passes.
- **Overcollateralization tests** for each note class, as the lesson defines
  them: loan pool divided by that class and every class above it, against an
  illustrative minimum. Defaulted loans count at their expected recovery
  until resolved. My call, not in the lesson: CCC loans above 7.5% of the
  pool count at market price, as in real deals. That rule is why real
  managers sell downgraded loans, so it makes the manager's trades matter.
  The intro or a tooltip explains it in two sentences.
- **Fees.** The manager sets two, each a percent of the pool a year, paid
  quarterly:
  - senior fee, 0.10% to 0.50%, default 0.15%;
  - subordinated fee, 0.10% to 1.00%, default 0.35%.
    The defaults add to the lesson's 0.5% a year. The upper ends are above
    what real deals charge on purpose, so the launch test, not the slider,
    is what stops the manager. The incentive fee is fixed,
    as in real deals: 20% of all cash paid to the equity after the equity's
    return since launch (its internal rate of return, the discount rate at
    which the cash received equals the price paid) has reached 12% a year. My
    call: a slider for it would never be restrained by the launch test, since
    it pays only above 12%, so the highest setting would always win. Fixed,
    it pays the manager only when the equity does well, which is itself a
    point to teach.

## The economy, loans and prices

- **Economy:** each quarter is "normal" or "recession". Recessions start
  about once a decade and last 4 to 8 quarters (Markov switching; the builder
  picks the transition odds to match those figures). The player sees the
  current state, never the future.
- **Loans:** fictional companies with made-up but plain names (no real
  brands), each with an industry (about 12), a rating (BB, B or CCC), a
  spread over SOFR near the CLO lesson's for its rating (B 3.5%, BB 2.25%,
  CCC 6% in normal times, illustrative), a price and
  a maturity.
- **Rating changes and defaults:** a quarterly transition table by rating,
  calibrated so that, averaged over normal times and recessions, ten-year
  default rates match the Moody's figures above. With these odds a typical
  pool of B-rated loans defaults about 3% a year. In a recession, downgrade
  and default odds rise; the builder sets the multiplier so that a deal which
  meets one recession usually fails at least one coverage test for several
  quarters, as most CLOs did in 2008-09 (the lesson: equity payments fell to
  zero in the majority of CLOs). Defaults recover 65% in normal times
  (illustrative) and less in a recession, paid two quarters later.
- **Industries matter.** My call: each recession hits two or three industries,
  drawn at random, harder than the rest, so the 15% industry limit and the
  industry count on the investor's cards change outcomes.
- **Prices:** a loan's market price falls when its rating drops below the
  rating its spread was set for, and when market spreads widen in a
  recession; a defaulted loan trades at its expected recovery. The builder
  chooses the formula (spread gap times remaining duration is enough) and
  labels market spreads as illustrative.

## The manager's game

1. **Build the pool.** Loans come in fixed $10 million lots, 2% of the pool,
   so a pool is exactly 50 loans and the lesson's 2%-per-company limit holds
   by construction. The menu lists about 90 loans with filters by rating and
   industry. "Fill the rest" picks a typical mix so a student can start from
   a full pool and swap loans in and out. No industry may exceed 15%.
2. **Set the fees** with two labeled sliders, senior and subordinated; the
   incentive fee is fixed.
3. **Launch test.** The page shows the equity's projected annual return under
   a base case in which equity buyers assume normal times last: every loan
   defaults at its rating's normal-times rate, with no recession, no
   downgrade and no trading, and the incentive fee included (changed
   2026-12-16 from each rating's long-run average rate, so a typical pool
   still launches at the lower spreads). At 12% or more the
   deal launches; below, the page says why and the student adjusts loans or
   fees. The manager keeps $25 million of the equity and outside buyers take
   the other $20 million.
4. **Each quarter** shows the economy, downgrades and defaults, the order of
   payments as a table (who got how much, and what a failed test redirected),
   each test against its minimum, and cash from repayments and sales waiting
   to be reinvested. The manager may sell any loan at its market price and
   buy loans from a menu that refreshes each quarter at current prices. The
   15% industry limit still applies. My call: cash the manager leaves
   uninvested at the end of a quarter (from repayments, recoveries or sales)
   is reinvested automatically in a typical mix, the same rule as "Fill the
   rest", and the page says so. Otherwise idle cash would drag down every
   passive player for a dull reason.
5. **The end** shows the manager's fees by type, the gain or loss on the
   $25 million stake, the equity investors' return, the quarters any test
   failed, and a line comparing the result with "doing nothing": the same
   economy replayed with the manager's starting pool, no trades, and only the
   automatic reinvestment.

## The investor's game

1. **Choose.** Five ready-made CLOs, each a full deal with fictional manager
   names and a one-line style, for example: a cautious manager with mostly BB
   loans and low fees; a typical deal; a manager who buys cheap CCC loans; a
   typical pool with high fees; a manager who sells loans at the first
   downgrade. Each card shows the fees, the share of loans by rating, the
   average spread, the number of industries and the base-case projected
   return. The ready-made managers trade by simple fixed rules.
2. **Hold.** The student steps through quarters (or skips to the end)
   watching the cash paid to their equity, the tests and the defaults.
3. **Results.** One economy hits all five CLOs. The student sees each
   equity's return and a chart of cumulative cash paid to each, with their
   pick highlighted.

## Pages

- `/lab/clo`: the intro. Two short cards, one per role, each with the role,
  the objective in one sentence and a "Play" link.
- `/lab/clo/manager` and `/lab/clo/investor`: the two games. "New game" draws
  a new seed.
- A new card on `/lab`, and a link from the CLO lesson's "Where to go from
  here".

## Approaches considered

- **A. Everything in the browser (chosen).** Pure tested logic plus React
  islands, saved in `localStorage`. Fits the history replay page, works for
  guests, needs no database or privacy change.
- **B. Server-held clock,** like the replay challenges. That exists to stop
  peeking ahead in ranked class contests; in solo play it only adds sign-in
  and database work.
- **C. A fixed set of pre-drawn economies** stored as data. Games would
  repeat and nothing is saved, since drawing an economy is cheap.

## Calls made in this design, for the owner to check

- The note structure is fixed to the lesson's mix.
- SOFR stays at 4%.
- The incentive fee is fixed at 20% above a 12% return since launch, with no
  slider; the subordinated fee default is 0.35% so the two set fees add to
  the lesson's 0.5%.
- The fee sliders reach 0.50% (senior) and 1.00% (subordinated), above what
  real deals charge on purpose, so the launch test, not the slider, is what
  stops the manager.
- Default odds are derived from the Moody's ten-year rates in the Credit Risk
  lesson; recovery stays at the CLO lesson's illustrative 65%.
- Uninvested cash is reinvested automatically each quarter.
- Each recession hits two or three industries harder.
- CCC loans above 7.5% of the pool count at market price in the tests.
- Loans come in $10 million lots, 50 to a pool.
- No interest coverage test.

## Left to the builder

- Calibration within the stated targets: transition tables, recession odds,
  recovery in a recession, market spreads, the price formula, test minimums,
  the base-case return model, the ready-made managers' rules.
- Fictional names for companies, industries and managers.
- The exact layout of each page, within the repo's design rules.
- Whether to step the amortization period in years on screen or show it only
  as a summary.
- Tests: at minimum, payments always add up to the cash collected; a failed
  test moves cash from the equity to AAA principal; the same seed and
  decisions give the same game; the launch test's projected return falls as
  fees rise; the CCC rule changes the test only above 7.5%.

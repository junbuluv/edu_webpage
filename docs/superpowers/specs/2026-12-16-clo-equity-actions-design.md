# The equity's decisions in the CLO investor game: call, refinance, reset

Date: 2026-12-16. Extends `2026-12-15-clo-investing-design.md`, whose
decision 5 ("the investor buys one CLO's equity at launch and holds it to the
end") this replaces.

## Why

In real CLOs the holders of most of the equity decide, once the non-call
period ends, whether to call the deal (sell the loans and repay the notes),
refinance notes at lower spreads, or reset the deal (reprice every class and
extend its life). These decisions are much of what CLO equity is worth. The
owner asked for them in the investor game so a student weighs them quarter by
quarter.

## Decided with the owner

- **Reset:** a real reset that makes the deal longer, not one that keeps the
  eight-year end.
- **Refinancing gains:** each game draws a random market for CLO note
  spreads, tighter in calm years and wider in recessions.
- **Judging the decisions:** the results add a line for "your CLO if you had
  done nothing"; the other four CLOs never decide anything.
- **Scope:** only the investor game. The student acts as the majority equity
  holder. The manager game, its launch test and every existing game stay as
  they were.

## Rules (each number is one constant; all illustrative)

- **Non-call period:** none of the three decisions in the 8 quarters after
  launch (`NON_CALL`), nor in the 8 after a reset.
- **Timing:** a decision is made at the end of a quarter, after that
  quarter's payments, and at most once a quarter.
- **Call:** every loan is sold at its market price, defaulted ones at their
  expected recovery. With the cash, the proceeds repay the notes in full. The
  rest goes to the equity, less the incentive fee. The deal ends that
  quarter. It is refused when the proceeds would not repay the notes.
- **Refinance:** each class whose market spread is below the deal's is
  repriced to the market from the next quarter. It costs 0.25% of the notes
  refinanced (`REFI_COST`). It is refused while any coverage test fails or
  when no class would get cheaper.
- **Reset:**
  - Every class is repriced to today's market, wider or narrower, and keeps
    its balance.
  - Reinvestment runs to 16 quarters after the reset and the deal ends 32
    quarters after it.
  - It costs 0.5% of all the notes (`RESET_COST`).
  - It is allowed once, and refused while a test fails.
  - The longest deal is 63 quarters (`LONGEST`).
- **Costs:** paid from the next quarter's interest, right after the senior
  fee. The equity bears them.
- **Note market:**
  - A multiple of the launch spreads, 1 at launch.
  - Each quarter it keeps part of its level and moves toward 0.85 in normal
    times or 1.5 in a recession, plus a small random step.
  - Measured over 1,000 games, half of all calm quarters sit 8% to 18% under
    launch, and half of all recession quarters 31% to 51% over.

## What students meet, as measured on the typical deal over 300 games

| Strategy                                            | Median equity return a year |
| --------------------------------------------------- | --------------------------- |
| No decisions                                        | 12.6%                       |
| Refinancing whenever a year's saving beats the cost | 14.0%                       |
| Calling at the first chance (quarter 9)             | 11.7%                       |
| Calling just after reinvestment ends                | 13.5%                       |
| Resetting at quarter 16                             | 15.1%                       |

No single decision always wins.

## How it is built

- `economy.ts`: `LONGEST` and `noteMarket` (its own random stream).
- `loans.ts`: loans keep coming to market through quarter 47, named from a
  second batch of invented words.
- `deal.ts`: `payInterest` takes the note spreads and costs; the new
  constants.
- `simulate.ts`: `runDeal` takes `actions` and returns `options`, `spreads`,
  `reinvestEnd` and `end`; `endOf`.
- `save.ts`: investor saves become version 2 with `actions`; version 1 saves
  load with none.
- `EquityDecisions.tsx` and `InvestorGame.tsx` hold the interface.
- Every game a student could play before plays the same: for seeds 1 to 200
  the five ready-made deals and a traded typical pool gave identical results
  before and after, with identical names for every loan issued by quarter 16.

## Left for later

- The CLO lesson does not yet explain calls, refinancing or resets.
- In real resets the notes are often resized back to full leverage; here
  each class keeps its balance.

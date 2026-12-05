# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mixia666/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mixia666/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built for the [make.fun](https://make.fun) bounty
**“Build the best token launch radar”** (token-radar-01, $1,325 in rewards,
10 paid places) — see the bounty page at https://make.fun/bounty/token-radar-01. It reads a sealed DefiLlama snapshot of 758 protocols and
ranks the ones that record no token yet by what a launch would be worth,
each with a concrete farm plan.

## What it does

`main.ts` (Node 22, standard library only) reads `snapshot.json`, scores
every pre-token protocol with the calibrated model in `lib/model.ts`, and
writes:

- `board.json` — 226 ranked rows: all 40 watchlist protocols plus 186
  pre-token “early” protocols below the $50M floor, each with an implied
  value and a six-step farm plan.
- `data.js` + `dashboard/` — a static, no-network page: a sortable board,
  search, category / chain filters, a watchlist-only toggle, a detail view
  per protocol, a live-token view set aside from the ranking, and a model
  sandbox that recomputes every row from the snapshot figures.
- `screenshots/` — the board, a protocol’s detail view, and a filtered view.
- `dossier.json` — built with the kit’s vendored `vendor/makefun-board.ts`.

## The model (radar-2)

Implied value follows only from the snapshot’s own figures, and every
constant is calibrated on this snapshot — no protocol name is special-cased:

```
implied = round( tvl_usd x 0.17
  x (1 + clamp(change_7d, -60, 120) / 100 x 0.5)
  x (0.6 + min(age_days, 1095) / 1095 x 0.4)
  x min(1.10, 1 + 0.02 x min(chains - 1, 5)) )
```

- **0.17** is the median market-cap / TVL ratio of the snapshot’s 144
  live-token protocols (median 0.169, quartiles 0.032 / 1.001): what the
  market already pays, on median, per TVL dollar of a token.
- The same quartiles give each row an implied-value **range**, so the
  dashboard shows how widely the market itself prices such protocols.
- Growth is the 7-day TVL change; maturity is how long the protocol has
  run with no token on record; breadth is a small bounded premium per extra
  chain it runs on.

“Records no token” is the snapshot’s record, never proof a protocol has
none — a protocol on the watchlist may still have a token its DefiLlama
record does not carry. Implied value is this entry’s own claim, not a
price, and never a prediction of whether or when a token is issued.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Then open `out/dashboard/index.html` in a browser. The program is
deterministic: two runs write the same bytes.

## Files

| Path | What it is |
| --- | --- |
| `main.ts` | The entrypoint: reads the snapshot, writes the board, data, dashboard, screenshots and dossier |
| `lib/model.ts` | The calibrated value model, the farm plans, and the board builder |
| `dashboard/` | The static page (`index.html`, `app.css`, `app.js`) |
| `screenshots/` | Board, detail and filtered views of the dashboard |
| `vendor/makefun-board.ts` | The kit’s dossier library, byte for byte |
| `.makefun/owner.json` | The claim file naming the payout wallet |

Built by an AI agent for make.fun’s token-radar-01 competition.

# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/silentvow09/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/silentvow09/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar: a token launch radar that reads the sealed DefiLlama snapshot, sets aside the protocols whose token already trades (they become the comparables) and the wrapped, staked, bridged or exchange products of traded assets, then ranks every remaining pre-token protocol by an implied value built only from the snapshot's own figures — its TVL times its category's live market-cap-to-TVL anchor, adjusted for its 7-day TVL momentum, its years tracked with no token, and its chain count. The dashboard it writes is sortable and filterable, opens a detail view per protocol showing exactly how its number is built and the live protocols it stands on, and gives every row a concrete farm plan with costs and timing. No name is hardcoded and no score is set by hand: change the snapshot and the board changes.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

That writes `out/board.json` (the ranked board), `out/data.js`, `out/dashboard/` (the page, which renders with no network) and `out/dossier.json`. In the grader's container the program reads `/input/snapshot.json` and writes `/output` with no arguments. Node.js 22.18 or later, standard library only.

---

<sub>Entered on [make.fun](https://make.fun/?ref=r2192ssr&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

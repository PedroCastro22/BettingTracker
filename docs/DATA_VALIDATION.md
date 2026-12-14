# Football data validation

## Phase 1 findings
See [proof-of-concept report](../scripts/football-data-poc/README.md) for implementation, request budgets and detailed comparisons. PitchAPI free access tested for 2026/27 and 2025/26 La Liga: 380 fixtures each; 161 and 380 completed respectively at snapshot time, all required metrics present for 541 completed fixtures. Older tested seasons required upgrade. Upcoming times were unconfirmed. No reliable updated-since cursor established.

Against Football-Data, current-season 304 team observations: goals 100%, shots 301/304 (99.01%), SoT 302/304 (99.34%); prior season 760 observations: shots 740/760 (97.37%), SoT 753/760 (99.08%). Current xG MAE 0.061 per team. Last-five retrospective recommendation agreement 134/140 (95.71%) against CSV, not Opta; not prospective performance.

## Direct Opta validation
Reference: https://optaplayerstats.statsperform.com/en_GB/soccer
23 fixtures checked through original prototype observations and project owner's manual checks. Match means both teams' shots and SoT agree; diff means at least one differs. xG excluded from this settlement check.

| Fixture (2026) | Result |
|---|---|
| Barcelona – Atlético Madrid | Match |
| Real Sociedad – Real Madrid | Match |
| Sevilla – Málaga | Match |
| 6 Dec Atlético Madrid – Real Betis | Match |
| Real Betis – Málaga | Diff (owner reports one shot and one SoT difference) |
| 16 Sep Barcelona – Racing | Match |
| 29 Aug Levante – Betis | Match |
| 22 Aug Valencia – Celta | Match |
| 24 Aug Osasuna – Levante | Match |
| 3 Sep Sociedad – Celta | Match |
| 22 Nov Racing – Sociedad | Match |
| 12 Sep Real Madrid – Rayo | Match |
| 20 Sep Valencia – Sociedad | Diff |
| 16 Sep Deportivo – Sevilla | Match |
| 11 Sep Sevilla – Valencia | Match |
| 4 Dec Alavés – Espanyol | Diff |
| 29 Aug Sevilla – Atlético | Diff |
| 10 Oct Real Madrid – Villarreal | Match |
| 11 Oct Betis – Osasuna | Match |
| 5 Dec Racing – Deportivo | Match |
| 15 Aug Alavés – Getafe | Match |
| 17 Aug Deportivo – Elche | Match |
| 22 Aug Athletic – Sevilla | Match |

19/23 exact (82.61%). All four deliberately selected CSV/PitchAPI disputed fixtures differed from Opta; remaining 19/19 matched. Selection was not random; neither rate estimates population accuracy. Exact Opta values for three disputed fixtures were not supplied; do not infer them from CSV. Original worksheet is in ignored cache and is not required to reproduce this summary.

## Implications
Proceed with PitchAPI for local development. Upstream Opta identity and correction latency unverified. One-count discrepancies can flip settlement; retain raw data and manual corrections, flag borderline results. Optional CSV comparison is not authoritative and is subject to download limits. xG differences may affect goal recommendations even though exact xG agreement is not required. No claim of guaranteed bookmaker settlement equivalence.

# Football data proof of concept

## Phase 1B · PitchAPI validation, 14 December 2026

**Recommendation.** Use PitchAPI for prototype fixture and statistics ingestion. Keep the primary-provider decision open for production predictions and settlement. The free key covered both seasons and has ample quota for the proposed refresh pattern. Shot discrepancies changed one replayed settlement, future kickoff confirmation is unavailable in the payload, and the observed xG differs from Opta enough to change recommendations. The current Opta sample covers three completed fixtures, with a 23-fixture manual worksheet ready for wider validation.

| Authenticated import | Fixtures | Completed | Complete metrics, both teams | Request count | Elapsed |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2026/27 with individual matchday checks | 380 | 161 | 161 | 543 | 108.6 s |
| 2025/26 with the catalogue cached | 380 | 380 | 380 | 381 | 76.2 s |
| 2024/25 access check | HTTP 403 `PLAN_UPGRADE_REQUIRED` | | | 1 | 0.2 s |

Both imports yielded 380 unique fixture IDs and 20 unique team IDs, with zero duplicate pairings, missing required values or invalid statistics. The 2026/27 detail endpoint confirmed ten fixtures for every matchday from 1 to 38, with no list/detail discrepancies. The 2025/26 evaluation used the season listing and box scores. Each season listing returned all 380 fixtures in one unpaginated response. The import made 925 actual requests across all three rows. A separate filter check made four additional requests and reused two cached match responses. No Football-Data download was triggered. [PitchAPI OpenAPI specification](https://pitchapi.dev/openapi.json) · [League endpoint](https://pitchapi.dev/docs/leagues) · [Match endpoints](https://pitchapi.dev/docs/matches)

### Schedule quality

- The current OpenFootball snapshot had the same 380 pairings, 90 kickoff clocks and 69 final scores. PitchAPI had 380 reported timestamps and 161 final scores. All overlapping final scores and matchdays agreed. There were 54 differences in fixture date, including 11 upcoming pairings, and two mismatches where both sources supplied a played kickoff timestamp. Of the 93 status differences, PitchAPI supplied a final result for 90 OpenFootball `unknown` fixtures and two OpenFootball `scheduled` fixtures. For one other fixture the two sources differed between `scheduled` and `unknown`. Snapshot age contributes to this gap.
- PitchAPI kept the round-23 designations when Barcelona–Atlético and Real Sociedad–Real Madrid moved from 7 February to 2 December. It also placed Rayo–Athletic on 9 December at 20:00 Madrid time, which La Liga confirms. Football-Data attributed that 0–5 result to 10 October. All 152 current overlapping final scores agreed. One other timestamp differed against Football-Data. PitchAPI showed 21:05 for Atlético–Málaga, while the match page lists 21:00. In 2025/26 PitchAPI showed 16:20 for Barcelona–Athletic and the match page lists 16:15. Both clock differences may reflect late starts, but the payload gives no reason. The retrospective replay uses the independently checked times where these sources disagree. [Round 23 announcement](https://www.laliga.com/es-US/noticias/horarios-de-los-partidos-adelantados-de-la-jornada-23-de-laliga-ea-sports) · [Rayo–Athletic](https://www.laliga.com/partido/temporada-2026-2027-laliga-ea-sports-rayo-vallecano-athletic-club-8) · [Atlético–Málaga](https://www.laliga.com/partido/temporada-2026-2027-laliga-ea-sports-atletico-de-madrid-malaga-cf-1) · [Barcelona–Athletic](https://www.laliga.com/partido/temporada-2025-2026-laliga-ea-sports-fc-barcelona-athletic-club-13)
- PitchAPI provides more complete timing and result information and captured the checked December reschedules. All 219 upcoming times are stored as unconfirmed. For example, PitchAPI gives Elche–Racing a timestamp in round 38, while La Liga shows the date without an official time. There were zero active postponements or cancellations in the API snapshot. Detection was verified through the changed dates and round numbers, with no before-and-after PitchAPI snapshot to test how quickly a live reschedule appears. [Official round 38 schedule](https://www.laliga.com/laliga-easports/resultados/2026-27/jornada-38) · [PitchAPI changelog](https://pitchapi.dev/docs/changelog)

### Match statistics and Opta

The comparison joins season, competition and the ordered home/away club identities. The Football-Data snapshot was saved on 11 December. There were 152 shared completed matches and nine PitchAPI-only completed matches in 2026/27. There were 380 shared matches in 2025/26. Exact agreement uses team-level observations across both sides. The JSON includes home and away results individually, unmatched fixtures, all discrepancies and missing-value denominators. Football-Data supplies a secondary comparison.

| Season and metric | Exact agreement | Mean absolute difference | Maximum absolute difference |
| --- | ---: | ---: | ---: |
| 2026/27 goals | 304/304, 100% | 0 | 0 |
| 2026/27 total shots | 301/304, 99.01% | 0.010 | 1 |
| 2026/27 shots on target | 302/304, 99.34% | 0.007 | 1 |
| 2026/27 xG | 138/304, 45.39% | 0.061 | 0.73 |
| 2025/26 goals | 760/760, 100% | 0 | 0 |
| 2025/26 total shots | 740/760, 97.37% | 0.026 | 1 |
| 2025/26 shots on target | 753/760, 99.08% | 0.009 | 1 |
| 2025/26 xG | CSV xG unavailable | — | — |

For current xG, 52.96% agreed within 0.01, 66.45% within 0.05 and 77.63% within 0.10. There were 98 fixtures with a numeric discrepancy, four of them on a shots or shots-on-target metric. Historical figures differ numerically in 22 fixtures, and historical Football-Data lacks xG for all 760 team observations.

**Opta.** Reusing the three direct manual observations from Phase 1, PitchAPI exactly matched Opta for goals, total shots and shots on target for all six team observations. Three xG values were within 0.01 and three differed by over 0.10. The mean absolute xG difference was 0.109, with a maximum of 0.357 for Barcelona against Atlético (2.200 versus 2.557). The manual worksheet includes 23 fixtures across all 20 teams, with high and low scoring and shot-count samples and all four current shot-stat disagreements. Three are checked and 20 are pending. The public hub is used through match pages, with no automated Opta extraction attempted under the site terms. [Opta hub](https://optaplayerstats.statsperform.com/en_GB/soccer) · [Website terms](https://www.statsperform.com/terms-and-conditions/) · [Manual worksheet](../../.cache/football-data-poc/reports/opta-validation-2026-27.md)

PitchAPI sends full-match box-score totals for `total_shots`, `ShotsOnTarget` and `expected_goals`. Final score supplies goals, including own goals credited to the benefiting club. The vendor documents shot and xG definitions and says that it can derive shot maps from its possession feed when upstream shot maps are absent. The upstream provider's identity and equivalence to Opta’s last-line block classifications and xG model remain unverified. The shot-map `is_on_target` flag can include blocked attempts and was excluded from the box-score mapping. [PitchAPI metrics](https://pitchapi.dev/docs/metrics) · [PitchAPI shot docs](https://pitchapi.dev/docs/shots) · [PitchAPI xG](https://pitchapi.dev/xg-api) · [Opta definitions](https://www.statsperform.com/opta-event-definitions/)

### Team averages and prediction replay

The reports contain attacking and defending averages for all 20 clubs for the season and their last 3, 5 and 10 shared completed fixtures. Window order uses the played schedule. Each metric uses the same available club-match observations on both sides of the comparison. In 2026/27, goals agreed throughout. Season shot and on-target averages differed by up to 0.067 per match. The largest xG gap was for Racing Santander's defending, with PitchAPI lower by 0.095 per match across the season, 0.377 in the last three, 0.212 in the last five and 0.152 in the last ten. The 16-match Barcelona and Real Madrid samples previously checked against The Analyst matched for goals and both shot counts. PitchAPI xG was lower by 0.123 attacking and 0.063 defending for Barcelona, and lower by 0.043 attacking and higher by 0.035 defending for Real Madrid, using the displayed precision of the recorded Opta averages. [The Analyst La Liga stats](https://theanalyst.com/competition/la-liga/stats)

The app generates predictions through **Last 5 Matches**, using the imported season profile for goals and the component’s latest-five shot averages with season fallback. The replay also runs the underlying **season-profile calculation**, which supplies the app's goal and scoreline logic and has its own shot projections. **Legacy Model** is a storage label for saved predictions. The repo has no generator for recreating those records or user-created model labels. The proof of concept invokes the app's existing math, including the recent-form calculations declared in the component. It supplies per-match goals minus per-match xG for `goalsVsXg`.

The 140 replays use identical, complete prior matches from the two snapshots. Twelve matched fixtures lacked enough eligible history. The cutoff uses the independently verified kickoff for the three schedule discrepancies and the earlier reported kickoff otherwise. History requires an earlier Madrid date and at least three hours between the prior fixture’s latest reported kickoff and the target kickoff. This conservative rule is used because neither provider supplies reliable final-whistle timestamps. Unresolved date conflicts are excluded. Using today’s version of each historical result may incorporate post-match corrections. All predictions in these reports are retrospective. The 2025/26 Football-Data snapshot could not support a comparable xG-driven replay.

| App calculation | All 3 lines identical | Goals line changed | Shots line changed | On-target line changed | Scoreline changed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Last 5 Matches | 134/140 (95.71%) | 2 (1.43%) | 4 (2.86%) | 0 | 8 (5.71%) |
| Season-profile calculation | 130/140 (92.86%) | 2 (1.43%) | 8 (5.71%) | 0 | 8 (5.71%) |

The mean absolute differences for Last 5 Matches were 0.020 in projected total xG, 0.064 predicted goals, 0.029 total shots and 0.000 shots on target. For the season-profile calculation these were 0.020, 0.064, 0.019 and 0.002. Swapping xG alone changed two goals recommendations. Getafe–Rayo moved from Over 1.5 to Under 2.5 as projected xG fell from 2.50 to 2.47. The largest relevant team-average xG change there was 0.0475. Atlético–Villarreal moved from Under 2.5 to Over 1.5. The Last 5 Matches shots line for Atlético–Real Madrid moved from Under 33.5 to Under 34.5.

With each prediction held fixed, the Betis–Málaga under-10.5 shots-on-target recommendation was a win using PitchAPI actuals (10) and a loss using Football-Data actuals (11). The flip occurred for both models, whichever provider supplied the inputs. The combined result also flipped in the season-profile calculation when goals were held fixed. No total-shot settlement changed in the 140 replays.

### Free-tier access and incremental refresh

- Authenticated checks verified both free seasons, `403 PLAN_UPGRADE_REQUIRED` for 2024/25 and 2021/22, and the quota limit header of 15,000. The La Liga catalogue lists 2021/22 through 2026/27. PitchAPI advertises Pro at €4.99/month plus VAT for the older archive and Data at €9.99/month plus VAT for bulk incremental exports. The 600/minute sustained and 60/minute live snapshot limits are documented. The import was paced at approximately 300/minute. It read remaining quota and reset headers without intentionally exhausting capacity. [Plans and limits](https://pitchapi.dev/pricing) · [API overview](https://pitchapi.dev/docs)
- Verified `status=played` returned 161 and `status=upcoming` returned 219. A date query for 2 December returned the same IDs for the two moved fixtures found in the season list. Individual match detail and statistics can be re-read by ID. The free endpoints inspected expose neither a statistics revision cursor nor an updated-since filter. Poll the season schedule, diff by provider ID, and selectively re-read recently completed box scores to catch corrections. Detection latency for schedule moves and corrections remains unmeasured. The vendor documents daily fixture refresh, Pro webhooks and Data incremental exports. [Schedule endpoint](https://pitchapi.dev/docs/schedule) · [Changelog](https://pitchapi.dev/docs/changelog)

| Workflow | Estimated authenticated requests |
| --- | ---: |
| Cold 2026/27 import as of the snapshot | 163 for catalogue, season and 161 box scores, or 543 with every matchday detail |
| 2025/26 import | 381 with cached catalogue, 382 cold, plus up to 380 optional matchday lookups |
| Normal ten-match round | 11 for the season poll and ten box scores, up to 21 with ten detail reads, plus any correction rechecks |
| Opening with no newly finished match | 0 with a fresh local schedule, or 1 to check an expired schedule |

### Run Phase 1B

Run from the repository root with Node 22.14 or later and the app's existing dependencies installed. `PITCHAPI_KEY` can be set in the process environment or the ignored root `.env.local`. The `PITCHAPI_API_KEY` spelling also works. The CLI uses a fixed HTTPS API origin and keeps credentials out of generated files and error messages. `--offline` uses cache files without credentials. Live PitchAPI success responses are cached under `.cache/football-data-poc/pitchapi/`. `--refresh` explicitly re-fetches them. HTTP 401 and 429 stop further uncached requests in that run, with quota and retry headers recorded when returned. `--compare` always reads the existing public-source cache. `--before` limits the main averages, and the replay calculates its own fixture-specific cutoffs.

```powershell
node --experimental-strip-types scripts/football-data-poc/index.ts --provider pitchapi --season 2026-27 --compare --report .cache/football-data-poc/reports/pitchapi-2026-27.json --opta-worksheet .cache/football-data-poc/reports/opta-validation-2026-27.md
node --experimental-strip-types scripts/football-data-poc/index.ts --provider pitchapi --season 2025-26 --skip-rounds --compare --report .cache/football-data-poc/reports/pitchapi-2025-26.json
node --experimental-strip-types scripts/football-data-poc/index.ts --provider csv --offline
node --experimental-strip-types --test scripts/football-data-poc/provider.test.ts scripts/football-data-poc/pitchapi.test.ts
npm.cmd run build
```

The [current-season JSON](../../.cache/football-data-poc/reports/pitchapi-2026-27.json) and [historical JSON](../../.cache/football-data-poc/reports/pitchapi-2025-26.json) include fixture data and individual statistics, schedule and metric discrepancies, team averages, per-fixture replay inputs and outcomes, and the Opta review. The [authenticated import log](../../.cache/football-data-poc/pitchapi-import.json) and [filter and archive checks](../../.cache/football-data-poc/pitchapi-refresh-checks.json) record actual network counts separately from offline report generation. The raw downloads and reports stay in the ignored cache. Nine regression tests, standalone strict TypeScript checks and the app production build passed. The generated frontend bundle was checked for the configured key.

## Phase 1 · Public-source comparison baseline

Field checks and downloads on **11 December 2026**.

## Result and recommendation

The standalone TypeScript script retrieved all **380 La Liga 2026/27 pairings** across 38 rounds and 20 clubs. It reconciled **152 completed matches** and **228 upcoming fixtures**. All 152 results supplied goals, total shots, shots on target and xG for both teams. Goals and both shot counts matched the Opta Player Statistics Hub for three inspected matches and matched The Analyst's season totals for Barcelona and Real Madrid. The CSV xG differed from Opta in one match beyond ordinary two-decimal rounding and differed from The Analyst in both teams' season profiles.

Use the two public files for a private retrieval and aggregation prototype. For automated use with the existing Opta-calibrated model or bookmaker settlement, the recommended provider is **Stats Perform's licensed Opta feed**, contingent on its availability and cost. Ask for La Liga fixtures and changes by stable ID, regulation-time team totals, Opta xG, historical coverage by season, correction timing, retention rights and request limits. The free CSV's documentation does not identify the Opta lineage or definition of each column, and the observed xG differences rule out treating it as interchangeable. If a licence is impractical, the official hub supplies manual spot checks and the bulk files supply a repeatable private research baseline. A free PitchAPI key would be the next structured alternative to evaluate for stable IDs and kickoff updates, with the same comparison before model use. [Stats Perform pricing and licensing](https://www.statsperform.com/faqs/stats-perform-faqs-pricing-licensing/) · [Football-Data.co.uk field notes](https://football-data.co.uk/notes.txt) · [PitchAPI league docs](https://pitchapi.dev/docs/leagues)

## Repository inspection

- BettingTracker is a React, TypeScript and Vite frontend. The `Match` type holds an app-generated ID, date, competition and team names, expected scores and optional over/under lines. Actual scores, team shot counts and their combined totals are optional. There is no field for actual xG. Saves go to browser localStorage by season and model, and team profiles are stored separately by competition. [Match and profile types](../../src/types.ts) · [Storage](../../src/storage.ts) · [Match form](../../src/components/MatchForm.tsx)
- The prediction engine consumes the home and away teams' attacking and defending profiles. It uses average xG and goals versus xG for goal projections, plus average total shots and shots on target for volume projections. The existing JSON importer and local profile storage are potential integration points for a later phase. The current season-update helper adjusts shot averages when tracked results are edited and relies on seeded match counts. This proof of concept derives fresh averages per metric from fixture records. [Prediction engine](../../src/utils/predictions.ts) · [Profile import](../../src/components/RecentFormTab.tsx) · [Season updates](../../src/utils/seasonStats.ts)

## Sources and access checks

| Source | What was verified | Access, history and limitations |
| --- | --- | --- |
| Stats Perform licensed API | Official API documentation describes structured JSON/XML, stable IDs and authenticated data products. A credential-free request to the documented soccer match-momentum route returned **401**. No licensed fixtures, match-stat or xG response was available for this test. | Genuine Opta. Authentication depends on delivery method and includes provisioned API keys. Quotes are tailored and a single competition can be licensed. Free access, La Liga historical entitlement, exact product coverage and applicable quotas were unverified. [Delivery and authentication](https://www.statsperform.com/faqs/stats-perform-faqs-apis-data-delivery/) · [Licensed feed example](https://developers.statsperform.com/feed-ma27-match-momentum) |
| Opta Player Statistics Hub and The Analyst | Read the public match summaries, detail totals and team season views in Chrome. The unofficial guide describes `tournamentcalendar`, `match`, `matchstats` and `matchexpectedgoals` on `api.performfeeds.com/soccerdata`. Each bare path returned **403** without a credential. | The display data is genuine Opta. The hub links to Stats Perform's website terms, which restrict copying and distribution. Public viewing and frontend credentials provide no demonstrated permission for an independent feed. Keyed calls, historical detail and request quotas on the website feeds are unverified. [Hub about page](https://optaplayerstats.statsperform.com/en_GB/about) · [Website terms](https://www.statsperform.com/terms-and-conditions/) · [Unofficial endpoint notes](https://github.com/withqwerty/football-docs/blob/main/docs/opta/api-access.md) |
| OpenFootball | Public JSON returned **200** for [2026/27](https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/es.1.json) and [2025/26](https://raw.githubusercontent.com/openfootball/football.json/master/2025-26/es.1.json), with 380 rows each. | Published as public domain, free and keyless, with community-maintained fixtures and results for multiple leagues and seasons. No provider fixture or club IDs, shot data, xG, explicit exceptional match statuses or update SLA for these files. No dataset-specific quota is published. [Project and data format](https://github.com/openfootball/football.json) |
| Football-Data.co.uk | Public CSV returned **200** for [2026/27](https://football-data.co.uk/mmz4281/2627/SP1.csv) and [2025/26](https://football-data.co.uk/mmz4281/2526/SP1.csv). The current snapshot had 152 rows with all four metrics. The historical file had 380 results with shot counts and no xG columns. | Free and keyless for private personal betting or academic research, with a maximum of two automated downloads per week. The Spanish results archive starts in 1993/94. Statistical coverage varies by season. The notes name multiple upstream sources without assigning La Liga columns or specifying the xG model or shot classifications. [Fair-use policy](https://football-data.co.uk/contact.php) · [Archive](https://football-data.co.uk/spainm.php) · [Field notes](https://football-data.co.uk/notes.txt) |
| football-data.org | The La Liga v4 season match request returned **403** without a key. The documented match schema includes provider IDs and match statuses. | The free plan lists La Liga fixtures, delayed results and 10 calls/minute with an account and `X-Auth-Token`. The provider requires attribution. A paid shot-stat add-on is listed, but no Opta xG or shot-definition guarantee was identified. The authenticated fixture list and free historical range were unverified. [Pricing](https://www.football-data.org/pricing) · [Coverage](https://www.football-data.org/coverage) · [Match schema](https://docs.football-data.org/general/v4/match.html) · [Account terms](https://www.football-data.org/client/register) |
| PitchAPI | The documented date endpoint returned **401** without a key. The provider documents stable IDs, full-season La Liga fixtures and per-match shots and xG. | Advertises an email-issued free key, 15,000 requests/day and 600/min for the current and previous season. The paid archive starts in 2021, with Pro at €4.99/month plus VAT. Its terms permit API use and make no ownership claim over third-party competition data. No evidence of Opta provenance or settlement equivalence was found. Coverage and the payload are unverified with a key. [La Liga coverage](https://pitchapi.dev/leagues/laliga-spain) · [Pricing](https://pitchapi.dev/pricing) · [Terms](https://pitchapi.dev/terms) |
| OpenLigaDB and Hudl StatsBomb Open Data | OpenLigaDB returned **200** with zero fixtures for both candidate La Liga codes tested in 2026. StatsBomb's published catalogue lists selected historical La Liga data through 2020/21. | OpenLigaDB is a free keyless community results API with ODbL conditions and fair-use limits. StatsBomb is a free research download with published usage requirements and its own shot event definitions and xG model. Neither demonstrated 2026/27 La Liga coverage and verified Opta xG. [OpenLigaDB terms](https://www.openligadb.de/en/terms-of-use) · [StatsBomb open data](https://github.com/hudl/open-data) · [Competition catalogue](https://github.com/hudl/open-data/blob/master/data/competitions.json) |

## Match and season validation

The Opta comparisons used the full-time score, the team filter and the `Total` row in **Match Summary** for shots and shots on target, then **Match Details** for xG. Each pair is home / away.

| Match | CSV and Opta score | CSV and Opta shots | CSV and Opta on target | CSV xG | Opta xG |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Barcelona vs Atlético, 2 Dec](https://optaplayerstats.statsperform.com/en_GB/soccer/primera-divisi%C3%B3n-2026-2027/830epggffy1nfkfyrtpqdwhlg/match/view/8zwgt0aershxs6kffs1s8ox78/match-details) | 2 / 1 | 13 / 10 | 7 / 5 | 2.56 / 0.57 | 2.557 / 0.571 |
| [Real Sociedad vs Real Madrid, 2 Dec](https://optaplayerstats.statsperform.com/en_GB/soccer/primera-divisi%C3%B3n-2026-2027/830epggffy1nfkfyrtpqdwhlg/match/view/90jgc1ikn6gfk99ko3nxktb84/match-details) | 0 / 4 | 8 / 16 | 3 / 9 | 0.25 / 1.61 | 0.249 / 1.609 |
| [Sevilla vs Málaga, 7 Dec](https://optaplayerstats.statsperform.com/en_GB/soccer/primera-divisi%C3%B3n-2026-2027/830epggffy1nfkfyrtpqdwhlg/match/sevilla-vs-m%C3%A1laga/8avxktdkibtrz3ff239krynf8/match-details) | 6 / 1 | 17 / 9 | 9 / 1 | 2.34 / 0.38 | 2.347 / 0.375 |

Opta total attempts include on-target, off-target and blocked shots. Last-line blocks count on target and are excluded from the separate blocked category. Woodwork that stays out counts off target. For instance, the Opta table showed four blocked shots in Real Sociedad's eight total attempts. Málaga's goal in the Sevilla match was an own goal, so it appears in the score but the Opta player goals sum for Málaga is zero. Sevilla's home xG would conventionally round to 2.35 from the displayed Opta value, while the CSV gives 2.34. The cause is unverified. The script preserves the CSV values as published and uses the team score for goals. It does not derive xG or shots on target from other fields. [Opta event definitions](https://www.statsperform.com/opta-event-definitions/) · [Sevilla–Málaga official matchup](https://iaas-public-front-pro.laliga.com/en-US/match/temporada-2026-2027-laliga-ea-sports-sevilla-fc-malaga-cf-15)

For the season comparison, The Analyst was set to La Liga **Teams**, **Overall**, with totals displayed in **Attacking** and **Defending**. The 16 completed results per club matched the CSV by date, home and away clubs, and score. The table divides each source's totals by 16 and uses the same metric order on both sides. [The Analyst's team statistics](https://theanalyst.com/competition/la-liga/stats) · [Barcelona fixtures](https://theanalyst.com/football/team/scm-178/barcelona/fixtures) · [Real Madrid fixtures](https://theanalyst.com/football/team/scm-186/real-madrid/fixtures)

| Club and side | Goals per match, CSV / Opta | Shots per match, CSV / Opta | On target per match, CSV / Opta | xG per match, CSV / Opta | Season xG difference, CSV minus Opta |
| --- | ---: | ---: | ---: | ---: | ---: |
| Barcelona attacking | 3.875 / 3.875 | 20.500 / 20.500 | 7.938 / 7.938 | 3.206 / 3.259 | −0.85 |
| Barcelona defending | 1.125 / 1.125 | 7.250 / 7.250 | 3.563 / 3.563 | 1.040 / 1.041 | −0.02 |
| Real Madrid attacking | 2.438 / 2.438 | 17.625 / 17.625 | 7.125 / 7.125 | 2.353 / 2.369 | −0.27 |
| Real Madrid defending | 0.875 / 0.875 | 11.813 / 11.813 | 3.938 / 3.938 | 0.958 / 0.963 | −0.09 |

For example, Barcelona's last five completed league matches averaged **3.20 goals, 21.20 shots, 7.60 on target and 2.804 xG for**. It conceded **1.20 goals, 7.60 shots, 4.20 on target and 1.002 xG** per match in the same window. Missing fields are excluded only from that metric's denominator. The recent window is selected by match date first, so an older match never replaces a recent match with a missing metric.

## Schedule coverage and request budget

- OpenFootball supplied 69 current-season scores before reconciliation, five in a plain two-number array. The two current files agreed where both had a full-time score. They reported different dates or times on **37** overlapping pairings with results. Barcelona–Atlético and Real Sociedad–Real Madrid were played on 2 December even though the fixture file still carried their February round-23 dates. The script retains the original schedule and reports the result-source date/time alongside it. All 228 remaining fixtures had a schedule date and no exact kickoff time in the snapshot. The schedule should be treated as provisional. Sample kickoff clocks were checked against public match pages before interpreting the CSV clock as Europe/London and the OpenFootball clock as Europe/Madrid. [La Liga calendar announcement](https://www.laliga.com/es-CA/noticias/ya-se-conoce-el-calendario-al-completo-de-laliga-ea-sports-2026-27) · [Official Barcelona–Atlético match page](https://www.laliga.com/en-US/match/temporada-2026-2027-laliga-ea-sports-fc-barcelona-atletico-de-madrid-23)
- The paired feed uses two structured season files. Competition and season codes come from the JSON path. Club IDs are maintained in a local alias table. Fixture IDs combine that competition, season and ordered club pair, which is unique in the La Liga double round-robin and survives rescheduling. The `providerId` fields are null because neither file supplies official fixture or team IDs. A new league needs configuration and aliases. The 2025/26 and 2026/27 club sets were tested. Older seasons may need new aliases and have different data coverage.
- The CSV's full-time fields refer to league matches, where regulation includes both halves and stoppage time, with no extra time or shootout. Neither file labels postponements, cancellations, abandonments, awarded results or in-progress states. A past fixture with no dependable score stays `unknown` and is excluded from averages. Upcoming entries are provisional `scheduled`. Duplicate result rows suppress match stats, score conflicts suppress the result, and missing metrics are `null`. A future provider with explicit status and periods should preserve those fields and exclude administrative results from the sample.
- Cold import costs **two GETs** per competition-season. A cached rerun costs **zero**. Refreshes use one request per expired source, up to **two GETs**, and re-read the full files so they can reflect corrections. The fixture file is cached for one day and the CSV for four days, with a workspace-wide two-per-rolling-week CSV cap. The initial discovery download was repeated when saving the current file alongside the historical test file. Those three requests were recorded in the ignored workspace cache, and subsequent checks reused the CSV. Requests time out after 15 seconds. Failed refreshes can reuse cached data with a diagnostic and never trigger an immediate automatic retry.
- A licensed API budget depends on the product. With one season-list request and one team-stat call per completed fixture, expect **153 GETs** for 152 matches through the comparison date and **381** for a full season. If xG requires a second call, budget **305** and **761** respectively, before any season discovery or pagination. A normal incremental update would cost one fixture request plus one or two calls per new or corrected result, around **11–21** for a ten-match round. These are estimates for the API pattern, pending contract and authenticated payload checks.

## Run it

From the repository root with Node.js 22.14 or newer. The script has no extra runtime dependencies or credentials.

```powershell
node --experimental-strip-types scripts/football-data-poc/index.ts --competition es.1 --season 2026-27 --recent 5

node --experimental-strip-types scripts/football-data-poc/index.ts --offline --before 2026-12-11 --match es.1:2026-27:barcelona:atletico --match es.1:2026-27:real-sociedad:real-madrid --match es.1:2026-27:sevilla:malaga

node --experimental-strip-types scripts/football-data-poc/index.ts --season 2025-26 --recent 3

node --experimental-strip-types --test scripts/football-data-poc/provider.test.ts
```

The JSON output includes the entire schedule, selected match stats, season and recent averages, per-metric sample sizes and source observations. Without `--match`, it shows the three most recent completed fixtures in the match-stat section. `--before` excludes the specified date and later from the averages. The cache is ignored under `.cache/football-data-poc/`. For offline runs, the two source files must already be cached. If only the schedule is available, the command reports the missing result source and emits the schedule and known scores.

Verified the live fixture download through the CLI, normalization of both seasons using the downloaded snapshots, all 380 unique home/away pairings and ten pairings per round. Standalone strict TypeScript checking, both Node regression tests and the existing `npm.cmd run build` passed.

## Files

| File | Purpose |
| --- | --- |
| [index.ts](index.ts) | CLI options, validation, coverage and JSON output |
| [types.ts](types.ts), [provider.ts](provider.ts) | Provider contract, source configuration and reconciliation |
| [sources.ts](sources.ts), [csv.ts](csv.ts) | Bounded downloads, cache and CSV parsing |
| [averages.ts](averages.ts) | Season and recent attacking and defending averages |
| [provider.test.ts](provider.test.ts) | Regression checks for the CSV and match reconciliation |
| [package.json](package.json) | Local ES module setting |
| [README.md](README.md) | Investigation results and run instructions |

All tracked changes are inside `scripts/football-data-poc/`.

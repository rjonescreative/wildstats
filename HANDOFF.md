# WildStats — Hand-off Notes

Context for a new session on **Wild Hockey Hub** (https://wildhockey.win), a Minnesota Wild fan site. `CLAUDE.md` has the hard rules; this file is the "how things actually work" companion. Read both before starting.

## Working agreements (from the owner)

- **Never commit or push without explicit permission** — each commit needs its own OK. When asked to commit, include *all* modified/staged files (`git add -u`), never `.claude/worktrees/`.
- Work on `main` only. No branches, no worktrees.
- **API changes must land in both** `server.js` (local Express) and `functions/api/...` (Cloudflare Pages Functions), with matching response shapes.
- **Gold (`--wild-gold` / `#EAAA00`) is for links only.** Clickable triggers may use it; badges, headings, borders must not.
- **Always check mobile** (375px and 320px phones, plus 768/1024 breakpoints). No horizontal scroll.
- **Missing data rule:** if a stat value is missing, exclude it unless it can be calculated exactly (e.g. empty-net assists are 0 when total assists are 0). Never silently treat unknown as 0.
- The owner prefers being asked before running things that touch production data, and has objected to running JS in the live site's browser tab. Verify production with `curl`, page text, or screenshots instead.
- After a push, confirm the Cloudflare deploy finished and the new code is actually served (see "Deploy & verify").

## Stack & layout

- Frontend: vanilla JS ES modules + one `styles.css` (CSS variables in `:root`). No build step.
- Local dev: `node server.js` on port 3000 (`.claude/launch.json` → preview name `wildstats`). Restarting it is allowed.
- Production: Cloudflare Pages (`pages_build_output_dir = "."`), Functions in `functions/`, R2 bucket bound as `env.H2H_DATA` (bucket `wildstats-data`).
- Data source: NHL APIs — `api-web.nhle.com/v1` (schedules, boxscores, club-stats, player landing/game-log) and `api.nhle.com/stats/rest/en` (summary/realtime reports; filter by `franchiseId=37` for Wild-only numbers).

Key files:

| File | What it does |
|---|---|
| `js/router.js` | SPA routing, page titles/descriptions (`getPageTitle`, `getMetaDescription`), client meta/canonical updates, analytics page views |
| `js/seasonConfig.js` | **Season helpers shared by browser, server.js, and Functions**: `getCurrentSeason` (rolls over in October), `getSeasonGames` (82 through 2025-26, 84 from 2026-27), `getPreviousSeason`, `getPlayoffYear`, `getPastSeasons`, `seasonFromLabel`, and the **`PLAYOFF_MODE`** flag |
| `js/teamRecordsMeta.js` | Team-records URL slugs, path parse/build, titles/descriptions — shared by router and `functions/[[route]].js` |
| `functions/_middleware.js` | Runs on every request: 301s `www.wildhockey.win` and `wildstats.pages.dev` to `https://wildhockey.win` (preview `<hash>.wildstats.pages.dev` URLs are untouched) |
| `functions/[[route]].js` | Catch-all for SPA routes: injects page title/description/canonical/OG tags, BreadcrumbList JSON-LD, and pre-rendered page content for SEO (jersey numbers, head-to-head hub + team pages, team records lists, points progression standings) so data-driven pages don't all reach Google as the same "Loading…" shell. HTML builders live in `js/searchPrerender.js`; the view script replaces it on load |
| `js/teamRecordsData.js` | Team Records ranking selection (`recordEntries`), shared by the Team Records view and the route function's pre-render |
| `js/nextGame.js` | Home page search data (no visible UI): "Are the Minnesota Wild playing tonight? Yes/No – …" meta/OG/Twitter description and next-game `SportsEvent` JSON-LD, built in `functions/[[route]].js` from the schedule (Central time, 5-min edge cache, static description if the NHL fails). `router.js` keeps that description on the dashboard instead of overwriting it. Local Express doesn't inject it |
| `js/api.js` | Client fetch helpers with in-memory cache (`state.js`) |
| `js/views/*.js` | One module per view (`init(subView)`); stats sub-views live under `stats.js` |
| `sitemap.xml` | ~400 URLs incl. generated team-records combos and past-season schedules |

## Routes

- `/` dashboard · `/schedule` (current) · `/schedule/past[/YYYY-YY]` (past seasons, defaults to last season; `/schedule/past` canonicalizes to the season URL)
- `/standings/{wildcard|division|conference|league|points-progression|playoffs}` (playoffs is always shown: projected "If the season ended today" matchups until the NHL publishes series; points-progression is the all-teams chart, drawn by `renderPointsProgressionPage` in `season.js`; its Points Percentage and Playoff Line modes live at `/standings/points-progression/points-percentage` and `/standings/points-progression/playoff-line`, pushed in place by `updatePointsChartURL` in `router.js`)
- `/stats` (players) · `/stats/season` · `/stats/head-to-head[/team-slug]` (defaults to next opponent) · `/stats/milestones` · `/stats/numbers` (jersey numbers)
- `/media/games` — Game-by-Game: every game played this season, newest first; opening one loads `/api/media/game/:gameId` (`js/gameVideos.js`). Highlights/recaps come from the game's `gameid-` tag; interviews only carry `teamid-` tags, so each team's feed (no date filter, newest first) is searched by offset for game day through 2pm ET the next day, then matched by time and title (postgame interviews posted the next morning stay with their game). One clip per play. Edge-cached a day once settled (middleware `FRESH_CAPS`, 8s deadline).
- Video player (`js/videoModal.js`): Brightcove's in-page player script (`players.brightcove.net/…/EXtG1xJ7H_default/index.min.js`), not an iframe, so the page sees `ended`. Then an end screen inside the player (shows in full screen) offers Previous / Up next from the page's visible video cards in page order (`js/videoQueue.js`, passed by `openVideo(video, queue)`) plus Replay; the control bar stays usable. A picked video loads into the same player (`player.catalog`), keeping full screen, and the router swaps the URL with `replaceState` so closing still returns to the page. Falls back to the iframe (no end screen) if the script fails or the video is on another Brightcove account. iPhone Safari's native video full screen can't show page content, so there the end screen appears after leaving full screen.
- `/media/video/{nhl-slug}` — shareable video link (slug ends in the Brightcove ID, from `js/videoLinks.js`). Opening a video card pushes this URL over the current page without re-rendering it; closing goes back. A fresh load shows `/media` with the video autoplaying (muted unless the browser allows sound). `functions/[[route]].js` looks the slug up on forge-dapi and writes the video title, 1280×720 thumbnail, `og:video`/`twitter:player` (Brightcove player page) and VideoObject JSON-LD for link previews. Not in the sitemap.
- `/stats/team-records/[playoffs|combined/]{all-time|season}/{stat}/{pos}` — stat slugs include `goals`, `power-play-goals`, `short-handed-points`, `empty-net-assists`, `even-strength-goals`, `games-played`, `wins`, `shootout`, `penalty-minutes`. Regular season has no type segment. Old `pp-goals` style slugs still resolve.

When adding a page: add the route in `router.js`, a title/description in `getPageTitle`/`getMetaDescription`, server meta in `functions/[[route]].js` (PAGE_META or `resolveMeta`, and `isSpaRoute`), and a sitemap entry. Otherwise Google sees the homepage's title and a canonical pointing to `/`.

## Data pipelines (GitHub Actions → R2)

| Workflow | Script | R2 key | Schedule (UTC) |
|---|---|---|---|
| Update H2H Data | `scripts/update-h2h-data.js` | `h2h/MIN-{OPP}.json` | 06:00 daily |
| Update Milestones Data | `scripts/update-milestones.js` | `milestones/franchise-leaders.json` | 06:30 daily |
| Update Sweater Numbers | `scripts/update-sweater-numbers.js` | `numbers/sweater-numbers.json` | 06:45 daily |
| Warm team schedules cache | (curl only) | `schedules/all-teams-{season}.json` | every 55 min |

Other R2 keys: `wild/season-breakdown-{season}-v5.json` (written on demand by the season-breakdown endpoint), `wild/special-teams-{season}-v2.json` (play-by-play PP/PK splits per game, written on demand by `/api/wild/special-teams`).

### Special teams (`/api/wild/special-teams`)

- Totals, ranks and per-game PP/PK come from the NHL stats API (`team/powerplay`, `team/penaltykill`, `team/summary`) on every request.
- Period and score-state splits are derived from play-by-play in `js/specialTeams.js` (shared by server.js and the Function). A game's splits are only returned when they match the official opportunity and goal counts exactly; the page notes how many games the splits cover. The derivation matched all 14 games of 2026-27 so far (as of Oct 28, 2026) and 78 of 82 games in 2025-26.
- The R2 object also stores `lastGood` (the last full response). If the stats API fails, errors, or returns fewer games than before, the endpoint serves `lastGood` with `stale: true` and a 5-minute cache; if only the league summary fails, ranks/averages come from `lastGood`. R2 is only rewritten when the response changes.
- Rules: same-time penalties offset, a double minor counts as two opportunities, penalties after the final faceoff don't count, and a PP goal is credited to the latest opportunity. Each opportunity is stored as `[period called, score state, [periods of its PP goals]]`: the table counts opportunities in the period the penalty was called and goals in the period they were scored (a carried-over power play can add a goal to the next period).

Run manually: `gh workflow run update-milestones.yml` (add `-f seed=true` for a full rebuild where supported). Check with `gh run list --workflow=... --limit 3`. GitHub sometimes delays scheduled runs by hours or fails to assign a runner (job "cancelled" with no steps = GitHub outage, not our code — check githubstatus.com).

### Milestones payload (`/api/milestones/leaders`)

- `skaters.careerLeaders.{all|forwards|defense}.{stat}` and `skaters.singleSeasonRecords...`, `goalies.careerLeaders.{stat}` / `goalies.singleSeasonRecords`.
- `playoffs` and `combined` have the same shape (regular-season + playoffs for combined).
- Stats include situational `ev/pp/sh/en` × `Goals/Assists/Points` (from the stats API, Wild-only), plus `shootoutGoals`, `penaltyMinutes`, `gamesPlayed`, `wins`, `shutouts`.
- **Split-season correction:** `club-stats` returns full-season totals for traded players. The script corrects candidates to Wild-only using player landing pages (`correctSplitSeasonRecords` / `correctSplitSeasonCareerTotals`, cached per run). Combined = corrected regular season + playoffs.
- Also stores raw `seasonData`, `playoffSeasonData`, `shootoutData` for incremental runs; `--rebuild` reprocesses without fetching.

### Sweater numbers (`/api/numbers/sweater`)

- Built from every Wild box score (regular + playoffs). A game counts only if the player's **official game log** credits it — box scores list dressed players (incl. backup goalies) and some 0:00 lines are credited, some not. Fallback when a log lags: real ice time.
- `numbers[num][playerId] = { regular, playoffs, firstSeason, lastSeason, seasons: { [season]: { regular, playoffs } } }`. The page groups consecutive seasons into stints (2004-05 lockout counts as consecutive) and falls back to one range if per-season counts don't add up.
- Validated against official GP: all 344 players match. Full seed takes ~22 min on Actions.

## NHL API outages and rate limits

The NHL API rate-limits busy callers with HTTP 429 — Cloudflare's shared egress IPs especially (confirmed Nov 14, 2026: production routes returned 429/500 while the same URLs worked from a home connection). It also has short 5xx blips. Three layers handle this:

1. **`js/upstream.js` → `upstreamFetch(url, init)`**, a drop-in `fetch()` used for every upstream call in `server.js`, the Functions and shared modules. It caches successful responses for `init.ttl` seconds (default 60; edge cache in Workers, in-memory map in Node), so visitors and routes sharing a URL (club-stats, player landing pages, play-by-play) cost one NHL request per ttl. It retries 429/5xx/network errors twice with backoff (honours `Retry-After`, max 2s wait), 5s timeout per attempt. When the caller passes `init.signal` (e.g. `[[route]].js` page renders with a 2.5s budget) it doesn't retry. `mapLimit(items, n, fn)` caps fan-outs (career totals fetch ~30 landing pages 6 at a time).
2. **`functions/api/_middleware.js`** (every `/api` GET): a 200 JSON response is saved in the edge cache with the route's max-age. While a copy is younger than that max-age (capped at 5 min; longer per path prefix via `FRESH_CAPS`: 1 hour for career totals, the Wild schedule and the Wild's team-schedule, 30 min for news) it's served **without running the route** — this is what keeps traffic from multiplying NHL requests. On a 5xx/429/thrown error the last good copy is served as 200 with `X-Data-Stale: true`, `X-Data-Updated`, `max-age=60`. Other 4xx (e.g. no H2H data yet) pass through.
3. **R2 global copy**: the edge cache is per data center, so the middleware also writes each URL's last good response to R2 under `api-last-good/<path>?<query>` (at most every 15 min per data center, throttled by an `__r2Written` edge-cache marker rather than the local copy's age, since a busy data center's local copy is never 15 min old; only for URLs whose query params are the site's own `offset`/`limit`/`type` with short values, so made-up query strings can't fill the bucket) and serves it when the local data center has no copy, or when the local copy is over 15 min old and R2's is newer (a quiet data center's copy can be hours old on a game night while busy ones keep R2's current; IAD/ORD are often rate-limited by the NHL for hours and live on R2's copy, which is what the freshness monitor catches when R2 also goes stale). With no copy anywhere, the original error is returned.
4. **Deadline + failing URLs** (middleware and `server.js` alike): a route that hasn't answered within 2s (8s for the career-totals fan-out, `SLOW_ROUTE_DEADLINES`) while a last good copy exists gets the copy served in its place; the route keeps running in the background (`waitUntil` / a shadowed `res` in Express) and refreshes the copy if it succeeds. A failed route marks its URL failing for 60s (edge cache key `?__failing=1`, or a Map locally); while marked, the copy is served at once without running the route. A healthy route costs no R2 reads — R2 is only checked once a fallback is needed. With no copy, the route is still awaited (worst case ~16s for a hung NHL API).
5. **Game-triggered datasets** (`js/gameTriggered.js` engine + `js/gameTriggeredData.js` configs, shared by both servers): standings, league leaders, Wild stats and career totals only change when games finish, so each route's last build is stored — R2 `game-triggered/<name>.json` on Cloudflare (one copy for every data center), memory locally so dev never writes production's copies — with the ids of the finished games its trigger saw. Triggers: **league** = finished regular-season games in the NHL score feed for today + the previous day (`score/now`, `score/{prevDate}`); **Wild** = finished games in the Wild schedule. Both are cached 5 min. A request rebuilds only when a game id appears that the stored build hadn't seen, or the build isn't settled and its recheck interval has passed; a build settles once it ran `settleMs` after the latest game's start **and** was complete (Wild stats' faceoff/shootout reports, career totals' empty-net stats are optional parts). Per dataset (settle / recheck): standings 4h / 1h, league leaders 6h / 2h, Wild stats 6h / 2h, career totals 10h / 4h, team stats 6h / 2h, game flow 3h / 5 min. **Team stats** (`js/teamStats.js`, `/api/league/team-stats`, Season page → card row under Goals For: blocks, penalties drawn/taken, hits, faceoff %, shot attempt %, takeaways, with NHL ranks) comes from the stats API's league-wide `penalties`, `realtime` and `summary` team reports, keyed by teamId (Wild = 30); penalty minutes drawn have no league report, so they're summed for the Wild only from its opponents' per-game penalty rows (no rank). Wild stats also merges per-player blocked shots from the skater `realtime` report (`js/blockedShots.js`, optional like faceoffs). **Game flow** (`js/gameFlow.js`, `/api/league/game-flow`, Season page → Situational Records: first goal and time leading/trailing, with NHL ranks) is the one incremental dataset: builds receive the previous build's data (`getGameTriggered` passes it to `build`) and fetch only days that aren't done from the daily scores feed (`score/{date}`, one request per day for the whole league; at most 30 days per build, so the first season backfill takes two builds). Shootouts are excluded, so a 0-0 shootout game counts as "no goals" for both teams (the NHL's scoring-first report credits the shootout winner). Midnight rollover or days without games never trigger. A rebuild records `attemptAt` first; for 15 min no other rebuild of that dataset starts anywhere (stored build served, or a fast 500 → middleware copy when nothing is stored). Builds use no per-call cache and no per-call retries (league leaders, career totals' landing pages stop at the first failure), so a rate-limited attempt costs a few requests, not dozens. The points-progression pages' crawlable standings read `game-triggered/standings.json` before calling the NHL.
6. **Wild schedule by game window** (`js/wildSchedule.js`): every caller of the Wild's `club-schedule-season` URL (schedule route, team-schedule for MIN, season breakdown, the Wild game trigger, the home page's next-game description) goes through `fetchWildSchedule()`, which uses `upstreamFetch`'s `ttlFor` to set the cache time from the schedule itself: 4 min from 30 min before a game's start until it's final, otherwise until the next window opens (max 1 hour). The schedule route's `max-age` uses the same rule, so the middleware and browsers follow it. They must all agree, since they share one cache entry and the last writer sets its ttl. News feeds are cached 30 min, matching the news route's `max-age`.

`server.js` mirrors 1 and the stale fallback (in-memory `app.use('/api', …)`), not the fresh-copy serving or R2 copy.

Rules:
- Routes must fail (throw → 500) on a bad NHL response, never return it as a 200, or the error would be saved as last good. Pass-through routes check `response.ok`; league leaders fails if any category is missing; career totals fails if any player's landing page fails (instead of saving zeros).
- `all-team-schedules` keeps a team's previous games from R2 when that team's request fails; it never saves a rate-limited team as an empty schedule.
- Routes with their own R2 fallback (special teams, season breakdown) set `X-Data-Stale` when serving old data, so the middleware doesn't save it.
- `js/api.js` logs a `[Wild Hockey Hub] NHL API unavailable — … not real time` console warning for stale responses and keeps them in the client cache for 1 minute instead of 5.
- Testing: production URLs with a cache-busting query (`?r=…`) are separate cache keys, so they bypass layers 2–3 and show the raw route result.

## Playoff mode

`PLAYOFF_MODE` in `js/seasonConfig.js` (currently `false`). When `true` it shows: magic-number columns (dashboard + standings), opponent playoff-position colors on the schedule and Record vs Playoff Teams on `/stats/season`.

## Gotchas that cost time

- **Cloudflare Workers freeze the clock at the Unix epoch during module init.** Never compute dates (season labels etc.) at module top level in `functions/` — do it inside the request handler. (A top-level `getSeasonLabel()` once rendered "1969-70" titles.)
- **NHL API rate-limits this machine's IPv4** (HTTP 429). `server.js` sets `setDefaultResultOrder('ipv4first')`, so the local server hits it while standalone Node scripts often don't. To test UI locally, point fetches at production read-only APIs from the browser console (e.g. override `window.fetch` to rewrite `/api/...` to `https://wildhockey.win/api/...`). Some endpoints (e.g. `team-schedule`) don't send CORS headers, so that trick won't work for them.
- **Testing pipelines without touching production:** copy the script with `writeToR2(payload)` replaced by a local file write, run with `node -r dotenv/config scripts/.dryrun-x.mjs`, then delete the copy. Serve the output via a temp JSON in the project root to preview pages, and delete it before committing.
- **Edge propagation:** after a successful Pages deploy, Cloudflare edges can serve old JS/CSS for a minute or two. Poll with a cache-busting query until the new code shows consistently. `styles.css` is browser-cached up to 4h — users may need a hard refresh.
- **Wrangler isn't installed.** Test Functions by importing them in Node with a tiny `HTMLRewriter` stub and a fake `env.H2H_DATA`/`env.ASSETS` (see git history around the SEO commits for examples).
- Local server stops occasionally; restart with the preview tool (`wildstats`).
- The browser pane caches ES modules — `fetch(url, {cache: 'reload'})` the changed files before reloading.

## Deploy & verify (after an approved push)

```bash
SHA=$(git rev-parse --short HEAD)
gh api repos/rjonescreative/wildstats/commits/$SHA/check-runs --jq '.check_runs[] | select(.name=="Cloudflare Pages") | "\(.status) \(.conclusion)"'
curl -s "https://wildhockey.win/js/views/<file>.js?v=$RANDOM" | grep -c "<something new>"
```

Commit messages end with the `Co-Authored-By` line from the current session's attribution instructions.

## Design conventions

- Dark UI. **Headings:** each page has one `<h1 id="page-heading" class="sr-only">`, set by the router from the page title (`js/pageHeading.js`; `functions/[[route]].js` writes the same text into the served HTML). Sections are `<h2 class="section-title">` (uppercase, gray, rule underneath); headings inside a section are `<h3 class="subsection-title">`. Don't skip levels or add per-page heading styles. Cards: `rgba(20,20,20,0.75)` background, `--border-subtle`, 8–10px radius.
- Team records selectors: desktop sidebar (>1024px); ≤1024px collapse to gold "LABEL / value ▾" triggers that open a left slide-out menu (5 across ≥700px, 3 ≥480px, 2 below).
- Jersey numbers: `images/jersey-back.png` (100×100) with an SVG number — Saira Condensed 800, 45px, `y="60"`, fill `--jersey-wheat` `#F8F1DF`, stroke `--jersey-red` `#BA161C`.
- Former teams (PHX, ATL, ARI) have no local logo; schedule rows fall back to the NHL's era logo (`team.darkLogo`).
- Retired numbers live in `RETIRED_NUMBERS` in `js/views/numbers.js` (currently #9 Koivu).

## Known open items

- `/standings` and `/standings/wildcard` serve the same content under the same title (consider canonicalizing `/standings` → `/standings/wildcard`).
- `ubuntu-latest` moves to Ubuntu 26 on Oct 19, 2026 (workflows only use Node/curl; should be fine).

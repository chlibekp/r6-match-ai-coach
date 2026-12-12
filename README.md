# R6 Match AI Coach

Upload Rainbow Six Siege match replays (`.rec` files or a whole `Match-…` folder), pick a player, and get:

- **A 3D replay on a real floor plan.** Each floor's plan (outline, walls, doorways) is rebuilt from the map objects stored in the replay. Every operator's path is rebuilt from the replay's movement packets. You can switch between 3D and a top-down 2D plan, pick a floor, or let the view follow the floor you're on. Kills, trades and the estimated objective are shown on a timeline.
- **Coaching stops.** Playback pauses at the moments that decided the player's rounds. The coach explains what went wrong, or what went right, and what to do differently.
- **A skill rating.** The overall score is built from six skills: aim & gunfights, movement, game sense, teamplay & trading, survival and clutch. Each skill shows the metrics behind it. The report also includes a practice plan.
- **An AI coach on Cloudflare Workers AI.** It rewrites every coaching stop for the specific situation and writes the match verdict. When the AI is unavailable, the built-in analysis is shown instead.
- **Shareable reports.** Reports are stored gzip-compressed in R2 and served at `/r/<id>`.

Everything runs on Cloudflare and is deployed with [SST](https://sst.dev).

```
 Browser (Vite + React + three.js)              Cloudflare
 ┌────────────────────────────────────┐        ┌──────────────────────────────────┐
 │ .rec ─► Web Worker pool            │        │ Web  (StaticSiteV2)              │
 │         zstd → kill feed, clock,   │        │                                  │
 │         movement → RoundData       │  JSON  │ Api  (Worker)                    │
 │ analysis engine → moments, skills ─┼───────►│  POST /api/coach ─► Workers AI   │
 │ 3D replay + coaching stops         │ ~2 KB  │  POST /api/reports ─► R2         │
 │ scorecard                          │◄───────┤  GET  /api/reports/:id           │
 └────────────────────────────────────┘        │  RateLimit on /api/coach         │
                                               └──────────────────────────────────┘
```

Replays are parsed **in the browser**. A replay is 10–15 MB per round and decompresses to more than 100 MB, so it never leaves the user's machine. The coach API only receives a compact stats-and-moments summary of about 2 KB.

## Repository layout

| Path | What |
| --- | --- |
| `packages/core` | `.rec` parser (TypeScript port of r6-dissect plus movement extraction), analysis engine, coach prompt/schema. Shared by the web app and the Worker. |
| `packages/api` | Cloudflare Worker: AI coaching agent (Workers AI), report storage (R2), rate limiting. |
| `packages/web` | Vite + React 19 + Tailwind v4 + react-three-fiber front end. |
| `sst.config.ts` | Infrastructure: `Ai`, `Bucket`, `RateLimit`, `Worker`, `StaticSiteV2`. |
| `scripts/fetch-samples.sh` | Downloads public sample replays from the r6-dissect repository for tests. |

## Getting started

Requirements: Node 22+, a Cloudflare account.

```sh
npm install
```

### Deploy

Create a Cloudflare API token with permission to edit Workers, Workers AI, R2 and Workers Rate Limiting. Then run:

```sh
export CLOUDFLARE_API_TOKEN=...
export CLOUDFLARE_DEFAULT_ACCOUNT_ID=...

npx sst deploy --stage production    # or: npm run deploy
```

The command prints the `web` and `api` URLs. To use a different Workers AI model, set `COACH_MODEL` before deploying. The default is `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.

### Development

```sh
npx sst dev            # personal stage: deploys the Worker/AI/R2, runs Vite with VITE_API_URL set
```

You can also work on the UI alone:

```sh
npm run dev -w @r6coach/web    # http://localhost:5173. /api is proxied to localhost:8787.
```

Without a reachable API, the app still works end to end. Parsing, the 3D replay, coaching stops and the scorecard all run in the browser, and the coach badge shows "AI offline, showing built-in analysis".

### Tests

```sh
./scripts/fetch-samples.sh     # sample replays → ./samples (git-ignored)
npm test                       # parser vs. r6-dissect reference output, analysis, API
npm run typecheck
```

The demo match (`packages/web/public/demo.json.gz`) is generated from a sample replay with player names replaced by callsigns:

```sh
DEMO_FOCUS=<username> npm run demo -w @r6coach/web -- ../../samples/Y8S2_attacker_recorder_site_test.rec
```

## How it works

### Parsing `.rec` files

A replay is a `dissect` header followed by a sequence of zstd frames. The header holds key/value pairs such as map, game mode, players, operators and teams. The frames decompress into one stream with a replication section followed by an event section. The parser:

1. Reads the header and walks the zstd frame and block headers to find each frame's length, then decompresses frame by frame.
2. Scans the event section for the patterns that r6-dissect uses. These cover player and operator records, attack operator swaps, spawns, the round timer, the kill feed and defuser events. It then derives the round result.
3. Scans the replication section for pawn movement packets. Each packet holds a world-space position (`f32 x, y, z`) and a yaw-only quaternion keyed by entity id.

### Rebuilding movement

The movement packets carry no player name and no game time, so both are inferred:

- **Time.** The attackers' spawn burst marks the start of the action phase. Each victim's last pawn update is matched to their kill-feed timestamp. These anchors give a piecewise-linear map from stream offset to round time.
- **Identity.** Within each team, victims are matched to pawns in order of death. Survivors are assigned by choosing the permutation that best fits killer-to-victim distances at every kill.
- Tracks are resampled at 4 Hz. Positions are in metres, with heading from the quaternion.

This is a heuristic. When it can't build tracks for a round, the round is marked `trackQuality: "none"`. The kill-feed analysis still works for that round, but the 3D view has no paths.

### Floor plans

A replay begins with one creation packet for each replicated map object: destructible wall panels, doors, windows, hatches and props. There are about 1,800 per map, identical in every round. Each packet holds a position and a rotation but no object type. These objects sit on the building's walls, so `buildFloorPlan` (`packages/core/src/analysis/floorplan.ts`) builds the plan from them:

- **Floors.** Peaks in the heights players stood at, plus layers of map objects for floors nobody visited.
- **Building outline.** On each floor, the occupancy of the map objects is closed and its holes are filled.
- **Walls.** Runs of collinear objects become wall segments. A doorway is cut wherever a player's path crossed the wall.
- **Walkable area.** Every position a player stood on, across all rounds.

The browser draws each floor as a blueprint texture with low cut-away walls in 3D. Floors above yours are hidden and floors below are faded. A whole match adds about 40 KB to a shared report, because the objects are stored once per match.

### Official blueprints

Ubisoft's official blueprints for all 27 maps are bundled in `packages/web/public/blueprints/` as WebP, one image per floor, with wall outlines traced into `walls.json`. The registry `packages/web/src/lib/blueprints.json` lists each map's floors and the building's bounding box. Where a map has a calibration, the replay is drawn on the blueprint: the image is the floor in 2D, and its traced walls stand up as cut-away walls in 3D.

- **Calibration.** A calibration is a similarity transform from world metres to image coordinates: a quarter-turn rotation, a scale and an offset. It is fitted offline by matching player paths against each floor's outline and penalising paths that cross drawn walls. Only Kafe Dostoyevsky gives an unambiguous fit so far, so it is the only calibration shipped.
- **Align map.** For any other map, this button in the 2D view drops the blueprint under the replay. The plan rebuilt from the replay is drawn faintly over it as a guide. You move, scale and rotate the blueprint until the walls line up. The result is saved per map in the browser, and the copy button exports it so it can be added to the registry.
- **Blueprint.** This button opens the full blueprint for the current floor, zoomed to the building, on every map.

### Analysis engine

For every round, `analyzeMatch` detects these moments for the chosen player:

- opening kills and deaths
- trade kills and traded or untraded deaths
- deaths in a crossfire or while isolated from the team
- overextended roams
- deaths while running or after holding one spot for too long
- passive attacking, no plant, multi-kills, clutches won or lost

Each moment carries the facts behind it, the camera focus, and a built-in explanation and piece of advice. Skill scores come from these signals plus K/D, headshot %, KOST, survival and distance moved. The overall rating is a weighted blend of the six skills.

### AI coach agent

`POST /api/coach` runs a two-step agent on Workers AI with JSON-schema output:

1. **Moment reviews.** Batches of six moments are reviewed in parallel. For each moment the model writes a situation-specific explanation and one concrete instruction.
2. **Match summary.** The model writes the verdict, strengths, focus areas and a practice plan from the stats and the reviewed moments.

The responses are validated and merged into the report. If the model returns invalid JSON or the call fails, the browser keeps the built-in analysis.

## Limitations

- Movement reconstruction is reverse-engineered and can mislabel players in chaotic rounds. Aim is judged from outcomes (kills, headshots, duels), not from crosshair data, which replays don't expose in a usable way.
- Without a blueprint calibration, floor plans are rebuilt from replay data, not from game geometry. Solid (indestructible) walls between objects are inferred, so some rooms are drawn open. Stairs and outdoor terrain are only shown where players walked.
- Replay formats change between Siege seasons. Header and kill-feed parsing covers Y7S2 and later, which r6-dissect also supports.

## Credits

The `.rec` reading logic is a TypeScript port of [r6-dissect](https://github.com/redraskal/r6-dissect) by Benjamin Ryan (MIT). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

This project is not affiliated with or endorsed by Ubisoft. Rainbow Six Siege is a trademark of Ubisoft Entertainment.

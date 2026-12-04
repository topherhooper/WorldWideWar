# Game logs, so the next "that did not happen" can be checked

## Why now

Said on 2026-12-04, in the middle of the ports work:

> Maybe we should add game logs to help in the future

Topher had reported that Spain and France flooded and left Portugal standing alone. Built
from the code, that sequence could not happen, and the session said so. He was definite that
it had. Neither side could show the other anything: the game's record was in the database
and nothing in the repo could read one game out of it. Reading the live database directly
from the session was refused. The ports were fixed without ever learning what that game did
(#92).

## What would make it real

Given a game's address, one command writes a file a person can read: the map the game was
dealt, which places each wave takes, and turn by turn who held what, what flooded, and what
each order did. "Why was Portugal stranded on turn 6" is answered by opening it.

## What we found

- **Most of the record is already kept.** Every resolved turn stores the full report and,
  beside it, who held each place and which places were under water once the turn was over
  (`packages/server/src/resolve.ts:131-136`). Each seat's orders are stored per turn
  (`ordersCol`, `packages/server/src/store.ts:154`). The game stores the whole map it was
  dealt, lanes and waves included (`mapJson`, `store.ts:68`).
- **Nothing gets it out.** The only reader of all the turns is the replay, and it refuses
  until the game is finished, because mid-game turns are fought in fog
  (`getHistory`, `packages/server/src/games.ts:589-597`). `GET /games/:id/reports/:turn`
  gives one turn to a seated player. There is no tool under `tools/` or `scripts/` that reads
  a game.
- **The engine is pure**, so a stored map, the stored orders and the seed replay a game
  exactly (`CLAUDE.md`, Invariants). A dump of those is enough to re-run any turn locally.
- **What is not kept:** nothing records which build of the code resolved a turn, or which
  catastrophe a game drew other than inside its map.

## Assumed, not asked

- **"Logs" means a record for working out what happened afterwards**, for Topher and for a
  session like this one, not a feed the players see. The paper already is that feed.
- **The gap is getting the record out, not storing more.** If the Portugal game shows
  something the stored record cannot explain, that changes.
- **Only the owner runs it**, with his own Google Cloud sign-in, since it reads every seat's
  secret orders. It is a tool in the repo, not a page on the site.
- **It reads and never writes.**

## Prototype goal

`pnpm gamelog <game id>` writes one Markdown file for a game in the local emulator: the
catastrophe and its waves by place name, then for each turn the places that flooded and the
places that changed hands.

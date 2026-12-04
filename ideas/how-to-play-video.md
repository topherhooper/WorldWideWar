# A short video of how to play and use the interface

## Why now

Said on 2026-12-04, as the first of three improvements to the map game:

> create a short video of how to play the game and use the interface.

The last time players were stuck, a recording is what unstuck them.
`docs/onboarding-gaps.md:20` records that the "how do I move my units" thread was
"Resolved over text, then with a screen recording". That recording was made by hand, once,
of an interface that has since changed.

## What would make it real

A friend who has never played opens the game, watches one clip of about a minute, and then
places armies, moves a stack and submits, without asking anyone how.

## What we found

- The written version already exists and sits in the lobby: `HowToPlay`
  (`packages/web/src/game/HowToPlay.tsx:112`), shown at `packages/web/src/pages/Lobby.tsx:152`.
  #90 added the lobby text that explains how the game works. A video would sit beside this,
  or replace part of it.
- The steps a video has to show are the ones in the orders panel hint
  (`packages/web/src/game/OrdersPanel.tsx:166-168`): pick Move, set the army count, click
  your own place, click a dashed neighbour, click again to cancel.
- The clicks themselves are in `onTerritoryClick` (`packages/web/src/pages/Game.tsx:148-181`):
  deploy mode adds one army per click on your own place; move mode picks a source, then a
  neighbour.
- Nothing in the repo records the screen today. There is no Playwright or other browser
  driver in any `package.json`, and `packages/web/public/` holds only icons and the manifest.
- A local game needs the Firestore and Auth emulators (`pnpm dev:server`), which need Java 21.

## Assumed, not asked

- **It is a recording of the real interface**, not an animation or slides. If the interface
  is what confuses people, the video has to show that interface.
- **A script makes it**, driving a real local game, so it can be made again whenever the
  interface changes. A hand recording is quicker once and stale by the next PR.
- **No voice.** Short captions on screen, so it works muted in a group chat.
- **It covers one turn**: place armies, move, attack a neighbour, submit, then the report.
  Pacts, the ranking round and the storm are left out of the first cut.
- **It lives in the lobby beside the written how-to-play**, and is also a file that can be
  dropped into the group chat.
- **It is shot on the United States map**, the default (`DEFAULT_MAP_ID`,
  `packages/engine/src/maps/real.ts:71`), at phone width, since that is where friends open it.

## Prototype goal

One command plays a scripted first turn in a local game and writes a single captioned video
file, under 90 seconds, that shows placing armies, moving a stack and submitting.

# Real maps

The map games are played on real places: the United States by state, Europe by country,
Tennessee by county. This replaced the made-up worlds for every new game on 2026-12-02. The
generator in `packages/engine/src/mapgen/` is still there, still tested, and still what the
balance simulator runs on; games made before the change keep the made-up world frozen in
their record.

The owner's ask was one line: "The map games, let's use real maps and regions." Everything
below is what that turned into and why.

## Decisions

| Decision                                | Chosen                                                                                                                    | Rejected, and why                                                                                                                                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which maps first                        | United States (48 states), Europe (40 countries), Tennessee (95 counties)                                                 | The whole world. Offered and not picked; it wants merging countries into about 45 territories by hand, which is its own piece of work.                                                                                                                     |
| How a seat gets its start               | Players pick, in the lobby, first come first served, never next door to another pick. Anyone who does not is placed apart | Spread out and compensate weak starts with armies: fair on average, but it hides the map's unfairness behind a number nobody would trust. Spread out and leave it: some seats are simply better and nobody chose them. Both were offered; the owner chose. |
| Real maps beside made-up ones, or alone | Alone. New games are always on a real map                                                                                 | A chooser that also offered made-up worlds. Offered; the owner did not want two kinds of map.                                                                                                                                                              |
| Where the shapes come from              | Public-domain boundary files (US Census via us-atlas, Natural Earth via world-atlas), processed by `scripts/realmaps.mjs` | Drawing outlines by hand: recognisable at best, and the borders would be approximate, which is the one thing a real map has to get right.                                                                                                                  |
| What is committed                       | The processed result, one string of JSON per map in `packages/engine/src/maps/atlas/`                                     | The raw files (1.7 MB, and not ours). A dependency on the atlas packages: this PC cannot change the lockfile, and the engine should not parse TopoJSON at runtime.                                                                                         |
| Regions                                 | Hand-named for the US and Europe; for Tennessee, a county belongs to its nearest of nine cities                           | The three Grand Divisions: thirty counties each is too coarse to be worth holding. Hand-assigning 95 counties from memory would have been wrong somewhere.                                                                                                 |
| Region bonuses, garrisons               | Computed from the graph by the made-up maps' rules                                                                        | Authoring them. "Computed, never authored" was already the rule and real maps give no reason to break it.                                                                                                                                                  |
| The storm                               | Bands by distance from the map's middle, outermost first; the middle and its neighbours never collapse                    | Collapsing by compass edge (the coasts first). It reads well on a map of the US and means nothing on Tennessee.                                                                                                                                            |
| When a full table starts by itself      | As before if nobody has picked; once anyone has, it waits for every human to pick. The host's "Start now" never waits     | Always waiting for picks: every existing server test fills a table and expects it to start, and a table that does not care where it starts should not be made to. Never waiting: the last to sit down would be placed while still reading the map.         |
| The seat-fairness gate in CI            | Not applied to real maps                                                                                                  | Gating on it. The gate measures whether seat number predicts winning on a symmetric map. On a real map the players chose their seats' positions, so there is nothing for it to hold constant.                                                              |

## What a real map is, to the engine

A `GeneratedMap` like any other, with three optional additions: `mapId`, `box` (the map's
extent, since it does not fill the round world) and, on a territory, `more` (other pieces of
the same place, for drawing: Michigan's Upper Peninsula, Sicily). `realMap(mapId, players,
seed)` builds it; `assignStarts(map, picks, seed)` turns picks into starts; `pickProblem` says
why a pick is not allowed. All three are pure.

Two territories are neighbours when they share a border in the source data, including through
a piece too small to draw (Turkey meets Greece along Thrace). Corners do not count: Arizona
and Colorado touch at a point and are not neighbours. Sea lanes are named by hand in the
script, and there are few: the Channel, the North Sea crossings, the Adriatic, Maine's coast
road. The made-up maps capped a territory at six neighbours; real ones go to nine (Germany),
and nothing in the engine depended on the cap.

## What is not done

- The picks are a free-for-all, not a draft with turns. Two people reaching for the same
  state is settled by who tapped first.
- The lobby map does not show which territories the storm takes first, which matters when
  choosing a start on the edge.
- No real map has been through the balance simulator at volume. The engine tests play one
  bot game per map at its smallest and largest table and assert only that it finishes.
- On a phone the US and Europe are dragged sideways to be tappable. Tennessee always is.
  There is no pinch zoom.
- Russia is cut at 48°E, the mouth of the Volga. It is still the biggest territory on the
  map by a distance.

## The world

Added 2026-12-02, from the same countries file as Europe. Three things about it are choices
rather than facts, and each had an alternative that was tried or weighed.

- **Countries are joined, not listed.** The file has 241 of them and most are too small to tap
  at any size a world fits in. They are joined into 88 territories, about as many as Tennessee:
  a big country is itself, small neighbours share a name older than their borders (the Levant,
  Senegambia, the Balkans). Leaving the small ones out instead would have put holes in Africa
  and Europe. Far islands and specks are left off, which drops Taiwan, Sri Lanka and Cyprus
  along with the Pacific; that is a limit of what can be tapped, not a view on anything.
- **Russia and Canada are cut along meridians** (60°E and 110°E; 95°W), and the United States
  gives up Alaska. Whole, Russia bordered fourteen territories from Scandinavia to Korea and
  nobody could hold it or leave it alone. The cut is a straight line on the sheet, so the pieces
  tile exactly; each piece borders only what its own stretch of the frontier touches.
- **The sheet is Natural Earth, centred on 11°E.** An equal-area sheet was built first and
  squashed Greenland and Siberia into strips nobody recognises. Centring on 11°E puts the cut
  through the Bering Strait, so no country is split by the edge of the map, and Alaska meets the
  Russian Far East by a sea lane across it: the map goes round. So does a second lane, New
  Zealand to Chile, without which New Zealand is a dead end.

Seats are the square root of population (the Penrose rule) rather than population itself. By
population China and India hold a third of the house between them and the game is about nothing
else. A catastrophe on a map that goes round can leave its far ground in several small pieces;
it then stops a step sooner, until one piece is big enough to be the tenth of the map that
survives.

The world is drawn wider than the page and dragged, on every screen. Names are shown only
where they have room.

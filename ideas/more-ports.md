# More ports, so a flood cannot leave a place with nowhere to go

## Why now

Said on 2026-12-04, as the second of three improvements to the map game:

> Portugal was left isolated with zero options after Spain was flooded. Let's add more ports.

## What would make it real

On every real map and under every catastrophe, no place that is still standing is left
without a standing neighbour while other land remains. A test walks the waves and fails if
one is.

## What we found

All of this is from `origin/main` at `fe056ebc`, by building each map with each of its
catastrophes and flooding it one wave at a time.

**Portugal has two ways out on the Europe map:** Spain by land and France by sea. The lane is
`['Portugal', 'France']` in `scripts/realmaps.mjs:698-708`, and it has been there since the
real maps arrived in #75.

**Today's map does not strand Portugal by flooding alone.** Portugal and Spain go under in
the same wave in three of the four catastrophes (Black Death, Laki, Christmas Flood), and in
Lisbon 1755 Portugal goes first. What does happen in those three is that France floods one
wave earlier. That takes Portugal's only sea lane, and from then on Portugal's single option
is Spain. If Spain is held by someone stronger, that is "zero options" in practice.

**Other places are stranded outright**, with every neighbour under water and land still
standing elsewhere:

| Map    | Catastrophe      | Stranded                                                                        |
| ------ | ---------------- | ------------------------------------------------------------------------------- |
| Europe | Black Death      | Netherlands (19 left), Moldova (9 left)                                         |
| Europe | Laki             | Netherlands (18 left)                                                           |
| Europe | Lisbon 1755      | Netherlands (30 left), Finland (9 left)                                         |
| Europe | Christmas Flood  | Iceland, Finland (16 left)                                                      |
| US     | Dust Bowl        | Florida, Michigan, South Carolina (16 left)                                     |
| US     | Mississippi 1927 | South Carolina (29 left), Michigan (18 left)                                    |
| US     | New Madrid       | Florida, Michigan, South Carolina (23 left)                                     |
| US     | Galveston 1900   | Florida, South Carolina (25 left); North Dakota, Michigan, Washington (13 left) |
| US     | San Francisco    | nobody                                                                          |

Tennessee and the world map were not walked: the check stopped on Tennessee's four-player
minimum. The prototype should include them.

**Ports are few.** Europe has 8 sea lanes touching 10 of its 40 places. The United States
has one lane, Maine to Massachusetts, across 48 places. The world has 26 lanes and 35 ports
across 88 places.

**Where a lane is defined.** Lanes are named per map in `scripts/realmaps.mjs` (`seaLanes`,
read at `:445`), which writes `packages/engine/src/maps/atlas/<id>.ts`. The engine turns
them into edges at `packages/engine/src/maps/real.ts:972-976`. The script's three source
files are not committed and have to be fetched by hand (`scripts/realmaps.mjs:8-13`).

**A new lane moves the flood.** Waves are spread outward from the catastrophe's origin
across the same adjacency (`spreadWaves`, `packages/engine/src/maps/real.ts:786`, called at
`:1006`), so a lane also carries the flood along it and can change which wave a place is in.
Region bonuses read adjacency too (`regionBonus`, `:1032`).

**The map draws ports already.** A port gets an anchor (`MapView.tsx:357`) and its lanes
show when it is selected (`MapView.tsx:157-160`), so new lanes need no new drawing.

## Assumed, not asked

- **This was the Europe map.** The world map has no Portugal, only Iberia.
- **"Isolated" meant the sea lane was gone and Spain was the only way out**, not that every
  neighbour was under water, since the map as built cannot do the second to Portugal. If the
  game was different from this, the game's id would settle it.
- **The fix is for every stranded place, not Portugal alone.** The table shows Portugal is
  not the worst case.
- **Games already in progress keep the map they started with.** Not checked: whether a
  stored game holds its own copy of the edges or rebuilds them from the atlas.
- **More lanes, not a new rule.** Letting armies leave a stranded place some other way
  would also fix it; that is a different idea.

## Prototype goal

A test floods every real map under every catastrophe, wave by wave, and lists each place
left with no standing neighbour; then lanes are added until Europe's list is empty and
Portugal keeps a second way out after France floods.

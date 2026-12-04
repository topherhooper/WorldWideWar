# Select a place you do not own, to see what it connects to

## Why now

Said on 2026-12-04, as the third of three improvements to the map game:

> Allow select unowned regions so players can see what that region can connect to.

## What would make it real

A player clicks any standing place on the map, theirs or not, and its neighbours light up
and its sea lanes are drawn, the same way they are for a place the player owns.

## What we found

- **Only your own places can be selected.** `onTerritoryClick`
  (`packages/web/src/pages/Game.tsx:148-181`) sets the selection only when `mine` is true
  (`:166` and `:180`), and returns at once in deploy mode for a place that is not yours
  (`:153`).
- **Nothing can be selected at all** when you are a spectator, have locked your orders, or
  the game is not active: the handler returns on its first line (`:149`).
- **The map would already draw it.** `MapView` works out neighbours and lanes from
  `selected` alone, with no check on who owns it: targets at
  `packages/web/src/game/MapView.tsx:148`, lanes at `:157-160`. Sea lanes are drawn only
  for the selected port, so today a player cannot see where an enemy port leads.
- **Selecting means "move from here" everywhere else.** The orders panel reads `selected`
  as the source of a move (`packages/web/src/game/OrdersPanel.tsx:154` and `:166-168`), and
  a click on a lit neighbour writes a move order from it (`Game.tsx:173-178`). A place that
  is only being looked at must not do either.
- **In move mode everything unreachable is dimmed** (`MapView.tsx:201-202`), which suits
  looking as well as moving.

## Assumed, not asked

- **"Regions" means single places** (Portugal), not the named groups of places that give a
  bonus, which the code calls regions.
- **Looking is separate from ordering.** Clicking a place you do not own shows its
  connections and never writes or changes an order. Clicking a lit neighbour of a place you
  are only looking at moves the look to that neighbour.
- **It works in both modes and for everyone**, including spectators, players who have
  locked in, and finished games. Seeing connections gives away nothing hidden: the map's
  edges are already sent to every client.
- **The panel says what you are looking at**, in the place where it now says "Moving from".
- **Flooded places stay unclickable**, as now (`MapView.tsx:226-228`).

## Prototype goal

In a local game, clicking a place you do not own highlights its neighbours and draws its sea
lanes, and no order is added to the draft.

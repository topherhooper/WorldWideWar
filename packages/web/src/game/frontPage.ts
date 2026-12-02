import type { GeneratedMap, TurnReport } from '@www/engine';

/**
 * A turn, written up as a newspaper's front page. The engine's report is a ledger of what
 * happened; this decides what the story was. The spec for the whole game is that people come
 * back wanting to argue about what happened, and nobody argues about a ledger.
 *
 * Pure: the same report and names always give the same page.
 */
export interface FrontPage {
  paper: string;
  /** The line across the top, in capitals in print. */
  headline: string;
  /** One sentence under it. */
  deck: string;
  /** Which player the lead story is about, for its colour; null when it is nobody's. */
  lead: number | null;
  politics: string[];
  front: string[];
  weather: string[];
  money: string[];
  /** Territories that changed hands, with who holds them now: the picture on the page. */
  changed: { territory: number; winner: number | null }[];
}

const PAPERS: Record<string, string> = {
  us: 'The National Dispatch',
  europe: 'The Continental Courier',
  tennessee: 'The Tennessee Banner',
  world: 'The World Telegraph',
};

/** "A", "A and B", "A, B and C". */
export function list(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const count = (n: number): string => NUMBERS[n] ?? String(n);

export function frontPage(
  report: TurnReport,
  map: GeneratedMap,
  seatName: (slot: number | null) => string,
): FrontPage {
  const place = (id: number) => map.territories[id]?.name ?? 'somewhere';
  const paper = PAPERS[map.mapId ?? ''] ?? 'The World Herald';
  // What takes the land: a named catastrophe on a real map, a storm on a made-up one.
  const disaster = map.catastrophe?.name ?? 'The storm';
  const theDisaster = map.catastrophe?.name.replace(/^The /, 'the ') ?? 'the storm';

  // ── what happened, by section ──
  const politics: string[] = [];
  for (const p of report.pacts) {
    if (p.outcome === 'betrayal') {
      politics.push(`${seatName(p.slot)} betrayed ${seatName(p.partner)}.`);
    } else if (p.outcome === 'mutual_treachery' && p.partner !== null && p.slot < p.partner) {
      politics.push(`${seatName(p.slot)} and ${seatName(p.partner)} betrayed each other.`);
    } else if (p.outcome === 'concord' && p.partner !== null && p.slot < p.partner) {
      politics.push(
        `${seatName(p.slot)} and ${seatName(p.partner)} kept faith${p.streak > 1 ? `, ${count(p.streak)} turns running` : ''}.`,
      );
    } else if (p.outcome === 'spurned') {
      politics.push(`${seatName(p.slot)} backed ${seatName(p.pledged)}, who looked elsewhere.`);
    }
  }

  const taken = new Map<number | null, number[]>();
  const held = new Map<number | null, number[]>();
  for (const b of report.battles) {
    const into = b.captured ? taken : held;
    into.set(b.winner, [...(into.get(b.winner) ?? []), b.territory]);
  }
  const front: string[] = [];
  for (const [winner, places] of taken) {
    front.push(`${seatName(winner)} took ${list(places.map(place))}.`);
  }
  for (const [winner, places] of held) {
    front.push(`${seatName(winner)} held ${list(places.map(place))} against attack.`);
  }
  for (const c of report.clashes) {
    front.push(
      `Armies met between ${place(c.a)} and ${place(c.b)}; ${seatName(c.winner)} won the field.`,
    );
  }
  if (report.quietMoves > 0) {
    front.push(
      `${report.quietMoves === 1 ? 'One army' : `${report.quietMoves} armies`} moved without a fight.`,
    );
  }

  const weather: string[] = [];
  const money: string[] = [];
  for (const p of report.plunder ?? []) {
    money.push(
      `${seatName(p.slot)} plundered ${count(p.captures)} ${p.captures === 1 ? 'province' : 'provinces'}: ${p.income} more ${p.income === 1 ? 'army' : 'armies'} next turn.`,
    );
  }
  let stormTook = 0;
  for (const w of report.world) {
    if (w.kind === 'storm') {
      stormTook += w.territories.length;
      weather.push(
        `${disaster} swallowed ${list(w.territories.map(place))}${w.armiesLost > 0 ? `, and ${w.armiesLost} ${w.armiesLost === 1 ? 'army' : 'armies'} with ${w.territories.length === 1 ? 'it' : 'them'}` : ''}.`,
      );
    } else if (w.kind === 'storm_warning') {
      weather.push(
        `Next to go: ${list(w.territories.map(place))}. Anything standing there when this turn resolves is lost.`,
      );
    } else if (w.kind === 'routed') {
      front.push(`${seatName(w.slot)} was routed at ${place(w.at)}, losing ${w.lost}.`);
    } else if (w.kind === 'capital_fell') {
      front.push(
        `${seatName(w.slot)}’s capital at ${place(w.from)} fell${w.to !== null ? `; the government fled to ${place(w.to)}` : ''}.`,
      );
    } else if (w.kind === 'eliminated') {
      front.push(`${seatName(w.slot)} was driven from the map.`);
    }
  }

  const changed = report.battles
    .filter((b) => b.captured)
    .map((b) => ({ territory: b.territory, winner: b.winner }));

  // ── which of it is the story: the first of these that happened ──
  const base = { paper, politics, front, weather, money, changed };

  if (report.result !== null) {
    const winners = report.result.winners;
    return {
      ...base,
      headline:
        winners.length === 0
          ? 'Nobody is left to win'
          : winners.length === 1
            ? report.result.kind === 'domination' && map.seats !== undefined
              ? `${seatName(winners[0] as number)} wins a majority`
              : `${seatName(winners[0] as number)} wins the war`
            : map.seats !== undefined
              ? `${list(winners.map((w) => seatName(w)))} form a government`
              : `${list(winners.map((w) => seatName(w)))} share the victory`,
      deck: report.result.detail ?? `It ended on turn ${report.turn}.`,
      lead: winners[0] ?? null,
    };
  }

  const betrayal = report.pacts.find((p) => p.outcome === 'betrayal');
  if (betrayal !== undefined) {
    return {
      ...base,
      headline: `${seatName(betrayal.slot)} betrays ${seatName(betrayal.partner)}`,
      deck: 'They had pledged to each other. Only one of them meant it.',
      lead: betrayal.slot,
    };
  }
  const treachery = report.pacts.find((p) => p.outcome === 'mutual_treachery');
  if (treachery !== undefined) {
    return {
      ...base,
      headline: `${seatName(treachery.slot)} and ${seatName(treachery.partner)} turn on each other`,
      deck: 'Each pledged to the other, and each attacked.',
      lead: null,
    };
  }

  const out = report.world.find((w) => w.kind === 'eliminated');
  if (out !== undefined && out.kind === 'eliminated') {
    return {
      ...base,
      headline: `${seatName(out.slot)} is finished`,
      deck: `Driven from the map on turn ${report.turn}.`,
      lead: out.slot,
    };
  }

  const fell = report.world.find((w) => w.kind === 'capital_fell');
  if (fell !== undefined && fell.kind === 'capital_fell') {
    const by = report.battles.find((b) => b.territory === fell.from && b.captured)?.winner;
    return {
      ...base,
      headline: `${place(fell.from)} falls`,
      deck: `${seatName(fell.slot)}’s capital${by !== undefined && by !== null ? ` is taken by ${seatName(by)}` : ' is lost'}${fell.to !== null ? `; the government flees to ${place(fell.to)}` : ''}.`,
      lead: by ?? fell.slot,
    };
  }

  // Whoever took the most ground. Ties go to whoever comes first in the report.
  let conqueror: number | null = null;
  let most = 0;
  for (const [winner, places] of taken) {
    if (winner !== null && places.length > most) {
      most = places.length;
      conqueror = winner;
    }
  }
  if (conqueror !== null) {
    const places = (taken.get(conqueror) ?? []).map(place);
    const heldBy =
      report.battles.find((b) => b.captured && b.winner === conqueror)?.previousOwner ?? null;
    return {
      ...base,
      headline:
        places.length >= 3
          ? `${seatName(conqueror)} takes ${count(places.length)} in a turn`
          : `${seatName(conqueror)} takes ${list(places)}`,
      deck:
        places.length >= 3
          ? `${list(places)} all changed hands.`
          : heldBy === null
            ? 'Unclaimed land, until now.'
            : `${places.length === 1 ? 'It was' : 'They were'} held by ${seatName(heldBy)}.`,
      lead: conqueror,
    };
  }

  if (stormTook > 0) {
    return {
      ...base,
      headline: `${stormTook === 1 ? 'One place is' : `${stormTook} places are`} lost to ${theDisaster}`,
      deck: 'The map is smaller than it was yesterday.',
      lead: null,
    };
  }

  const peace = report.pacts.find((p) => p.outcome === 'concord' && p.streak >= 3);
  if (peace !== undefined) {
    return {
      ...base,
      headline: `${seatName(peace.slot)} and ${seatName(peace.partner)}: ${count(peace.streak)} turns of peace`,
      deck: 'Nobody else at the table has held a pact this long.',
      lead: null,
    };
  }

  return {
    ...base,
    headline: 'A quiet turn',
    deck:
      report.quietMoves > 0
        ? `${report.quietMoves === 1 ? 'One army' : `${report.quietMoves} armies`} moved and nobody fought.`
        : 'Nobody moved against anybody.',
    lead: null,
  };
}

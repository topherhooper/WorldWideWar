/* global process, console */
// Builds the real maps the war plays on, from public-domain boundary data.
//
//   node scripts/realmaps.mjs <dir with the three source files>
//
// The world is cut from the same countries file as Europe.
//
// Sources (not committed; a few hundred KB each, fetched once by hand):
//   states-10m.json     https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json
//   counties-10m.json   https://cdn.jsdelivr.net/npm/us-atlas@3/counties-10m.json
//   countries-50m.json  https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json
// us-atlas is the US Census Bureau's cartographic boundary files, world-atlas is Natural
// Earth; both are public domain.
//
// It writes packages/engine/src/maps/atlas/<id>.ts, one string of JSON each, which is what the
// engine ships. No dependencies on purpose: this PC has no pnpm, and a TopoJSON file is simple
// enough to read by hand.
//
// What it does for each map:
//   1. picks the features (states, counties, countries) and projects them;
//   2. simplifies each shared border once, so two neighbours still meet along the same line;
//      (the world first joins small countries into one territory, and cuts Russia and
//      Canada in pieces along a meridian);
//   3. keeps a feature's main outline and any other piece big enough to matter (Michigan's
//      Upper Peninsula, Sicily), and drops specks;
//   4. makes two territories neighbours when they share a border, plus the sea lanes named
//      here, and checks the result is one connected map with contiguous regions.

import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2];
if (!SRC) throw new Error('usage: node scripts/realmaps.mjs <source dir>');
const OUT = path.join(import.meta.dirname, '../packages/engine/src/maps/atlas');

/** World radius, the same unit the made-up maps use (mapgen/points.ts). */
const RADIUS = 10_000;
/** The map's longer side fills this much of the world's width. */
const FILL = 0.96;
/** A second piece of a feature is drawn if it is at least this share of the main one. */
const KEEP_PIECE = 0.04;

// ── reading TopoJSON ─────────────────────────────────────────────────────────

function readTopology(file) {
  const topo = JSON.parse(fs.readFileSync(path.join(SRC, file), 'utf8'));
  const [sx, sy] = topo.transform.scale;
  const [tx, ty] = topo.transform.translate;
  const arcs = topo.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * sx + tx, y * sy + ty];
    });
  });
  return { topo, arcs };
}

/** A feature's outer rings, each a list of arc references. Holes are ignored. */
function outerRings(geometry) {
  if (geometry.type === 'Polygon') return [geometry.arcs[0]];
  if (geometry.type === 'MultiPolygon') return geometry.arcs.map((polygon) => polygon[0]);
  return [];
}

// ── geometry ─────────────────────────────────────────────────────────────────

const rad = (deg) => (deg * Math.PI) / 180;

/** Albers equal-area conic: shapes at mid-latitudes look the way an atlas draws them. */
function albers({ parallels: [p1, p2], centre: [lon0, lat0] }) {
  const n = (Math.sin(rad(p1)) + Math.sin(rad(p2))) / 2;
  const c = Math.cos(rad(p1)) ** 2 + 2 * n * Math.sin(rad(p1));
  const rho0 = Math.sqrt(c - 2 * n * Math.sin(rad(lat0))) / n;
  return ([lon, lat]) => {
    const rho = Math.sqrt(c - 2 * n * Math.sin(rad(lat))) / n;
    const theta = n * rad(lon - lon0);
    // y grows downward on a screen, north is up.
    return [rho * Math.sin(theta), -(rho0 - rho * Math.cos(theta))];
  };
}

/**
 * Natural Earth: the whole world on one sheet, the compromise an atlas uses. Nothing is true
 * to scale and nothing is badly wrong, so every country is the shape people know. (An
 * equal-area sheet was tried first; it squashes Greenland and Siberia into strips.) The sheet
 * is cut at the meridian opposite `centre`, which is chosen to fall in the Bering Strait.
 */
function naturalEarth({ centre }) {
  return ([lon, lat]) => {
    const l = rad(((lon - centre + 540) % 360) - 180);
    const p = rad(lat);
    const p2 = p * p;
    const p4 = p2 * p2;
    return [
      l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * p2 * (0.003971 - 0.001529 * p2))),
      -p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4))),
    ];
  };
}

/**
 * Joins several features into one outline: the borders between them are used twice and
 * dropped, and what is left is stitched back into rings. A part may carry a window, which
 * keeps only its pieces whose middle is inside (the United States without Alaska).
 */
function dissolve(parts, arcs) {
  const raw = (refs) => refs.flatMap((ref) => (ref < 0 ? [...arcs[~ref]].reverse() : arcs[ref]));
  const signed = (ring) => {
    let twice = 0;
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[(i + 1) % ring.length];
      twice += ax * by - bx * ay;
    }
    return twice;
  };
  const rings = [];
  for (const { geometry, window } of parts) {
    for (const refs of outerRings(geometry)) {
      if (window !== undefined) {
        const [lon, lat] = centroid(raw(refs));
        if (lon < window[0] || lon > window[2] || lat < window[1] || lat > window[3]) continue;
      }
      rings.push(refs);
    }
  }
  if (rings.length === 0) throw new Error('dissolve: nothing left to join');
  const multi = (list) => ({ type: 'MultiPolygon', arcs: list.map((ring) => [ring]) });
  if (parts.length === 1) return multi(rings);

  const uses = new Map();
  for (const ref of rings.flat()) {
    const index = ref < 0 ? ~ref : ref;
    uses.set(index, (uses.get(index) ?? 0) + 1);
  }
  const open = rings.flat().filter((ref) => uses.get(ref < 0 ? ~ref : ref) === 1);
  const ends = (ref) => {
    const points = arcs[ref < 0 ? ~ref : ref];
    const [a, b] = [points[0], points[points.length - 1]];
    return (ref < 0 ? [b, a] : [a, b]).map((p) => `${p[0]},${p[1]}`);
  };
  const from = new Map();
  for (const ref of open) {
    const start = ends(ref)[0];
    if (!from.has(start)) from.set(start, []);
    from.get(start).push(ref);
  }
  const used = new Set();
  const out = [];
  for (const first of open) {
    if (used.has(first)) continue;
    used.add(first);
    const ring = [first];
    const [home, next] = ends(first);
    let at = next;
    while (at !== home) {
      const ref = (from.get(at) ?? []).find((r) => !used.has(r));
      if (ref === undefined) throw new Error('dissolve: an outline does not close');
      used.add(ref);
      ring.push(ref);
      at = ends(ref)[1];
    }
    out.push(ring);
  }
  // A group that surrounds a country it does not include leaves a ring wound the other way.
  const way = Math.sign(signed(raw(rings[0])));
  return multi(out.filter((ring) => Math.sign(signed(raw(ring))) === way));
}

function area(ring) {
  let twice = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    twice += ax * by - bx * ay;
  }
  return Math.abs(twice) / 2;
}

function centroid(ring) {
  let twice = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    const cross = ax * by - bx * ay;
    twice += cross;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
  }
  return [cx / (3 * twice), cy / (3 * twice)];
}

/** Douglas-Peucker on an open line. The two ends always survive, so borders still join. */
function simplify(line, tolerance) {
  if (line.length <= 2) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop();
    const [ax, ay] = line[from];
    const [bx, by] = line[to];
    const len = Math.hypot(bx - ax, by - ay);
    let worst = -1;
    let worstAt = -1;
    for (let i = from + 1; i < to; i++) {
      const [px, py] = line[i];
      const d =
        len === 0
          ? Math.hypot(px - ax, py - ay)
          : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len;
      if (d > worst) {
        worst = d;
        worstAt = i;
      }
    }
    if (worst > tolerance) {
      keep[worstAt] = 1;
      stack.push([from, worstAt], [worstAt, to]);
    }
  }
  return line.filter((_, i) => keep[i] === 1);
}

/**
 * Cuts a ring along the line through a and b, keeping the side `inside` is on.
 * Sutherland-Hodgman, one edge.
 */
function clipSide(ring, a, b, inside) {
  const side = ([x, y]) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
  const keep = Math.sign(side(inside));
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const sp = side(p) * keep;
    const sq = side(q) * keep;
    if (sp >= 0) out.push(p);
    if (sp >= 0 !== sq >= 0) {
      const t = sp / (sp - sq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

// ── one map ──────────────────────────────────────────────────────────────────

/**
 * @param spec.features   [{ geometry, name, region }] already picked and named
 * @param spec.window     [west, south, east, north]: pieces whose middle is outside are dropped
 * @param spec.clip       { name, lon: [west, east] }: one feature cut between two meridians
 * @param spec.landLinks  [[a, b]]: neighbours by land the borders cannot show, which is the
 *                        pieces of a feature that was cut
 *
 * A feature may be one piece of a bigger one (Siberia, of Russia): `cuts` is a list of
 * [meridian, a longitude on the side to keep, [south, north]], and `span` is the [west, east]
 * a border has to reach into for the piece to count as touching it.
 */
function build(spec, arcs) {
  const world = spec.projection.kind === 'naturalEarth';
  const project = world ? naturalEarth(spec.projection) : albers(spec.projection);
  // Longitude as the sheet has it: on the world, measured from the centre, cut opposite it.
  const sheetLon = (lon) => (world ? ((lon - spec.projection.centre + 540) % 360) - 180 : lon);
  const projected = new Map();
  const arcPoints = (ref) => {
    const index = ref < 0 ? ~ref : ref;
    if (!projected.has(index)) projected.set(index, arcs[index].map(project));
    const points = projected.get(index);
    return ref < 0 ? [...points].reverse() : points;
  };
  const ringOf = (refs, get) => {
    const ring = [];
    for (const ref of refs) {
      const points = get(ref);
      // Consecutive arcs share their joint; keep it once.
      ring.push(...(ring.length > 0 ? points.slice(1) : points));
    }
    ring.pop(); // a ring's last point repeats its first
    return ring;
  };

  // One feature may run off the map (Russia, to the Pacific) and is cut between two
  // meridians. On this projection a meridian is a straight line, so the cut is two
  // half-planes, in whichever space the ring is in at the time.
  const cutter = (toSpace) => {
    const line = (lon, keep, [south, north]) => ({
      a: toSpace(project([lon, south])),
      b: toSpace(project([lon, north])),
      inside: toSpace(project([keep, (south + north) / 2])),
    });
    const clipLines =
      spec.clip === undefined
        ? []
        : spec.clip.lon.map((lon) =>
            line(lon, (spec.clip.lon[0] + spec.clip.lon[1]) / 2, [30, 80]),
          );
    const linesOf = new Map();
    return (f, ring) => {
      if (!linesOf.has(f)) {
        linesOf.set(f, [
          ...(f.name === spec.clip?.name ? clipLines : []),
          ...(f.cuts ?? []).map(([lon, keep, lats]) => line(lon, keep, lats)),
        ]);
      }
      return linesOf
        .get(f)
        .reduce((cutRing, { a, b, inside }) => clipSide(cutRing, a, b, inside), ring);
    };
  };
  const cut = cutter((p) => p);

  // A map may keep only what lies inside a window of longitude and latitude, judged by where
  // each piece's middle is: France without French Guiana, Norway without Svalbard.
  const rawArc = (ref) => (ref < 0 ? [...arcs[~ref]].reverse() : arcs[ref]);
  const inWindow = (refs) => {
    if (spec.window === undefined) return true;
    const [west, south, east, north] = spec.window;
    const [lon, lat] = centroid(ringOf(refs, rawArc));
    return lon >= west && lon <= east && lat >= south && lat <= north;
  };
  // An island lying across the cut in the sheet would be smeared from one edge to the other.
  const acrossTheCut = (refs) => {
    if (!world) return false;
    const lons = ringOf(refs, rawArc).map(([lon]) => sheetLon(lon));
    return Math.max(...lons) - Math.min(...lons) > 300;
  };

  // First pass, unsimplified: which pieces of each feature are kept, and the map's extent.
  const kept = spec.features.map((f) => {
    const pieces = outerRings(f.geometry)
      // The feature that is cut to fit is judged by the cut, not by where its middle is.
      .filter((refs) => (f.name === spec.clip?.name || inWindow(refs)) && !acrossTheCut(refs))
      .map((refs) => ({ refs, size: area(cut(f, ringOf(refs, arcPoints))) }))
      .filter((piece) => piece.size > 0)
      .sort((a, b) => b.size - a.size);
    if (pieces.length === 0) throw new Error(`${f.name} has no outline`);
    return pieces.filter((piece) => piece.size >= pieces[0].size * (spec.keepPiece ?? KEEP_PIECE));
  });
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  spec.features.forEach((f, i) => {
    for (const piece of kept[i]) {
      for (const [x, y] of cut(f, ringOf(piece.refs, arcPoints))) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  });
  const scale = (2 * RADIUS * FILL) / Math.max(maxX - minX, maxY - minY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const place = ([x, y]) => [(x - midX) * scale, (y - midY) * scale];

  // Second pass: each arc is simplified once, in map units, so both sides agree on it.
  const simple = new Map();
  const simpleArc = (ref) => {
    const index = ref < 0 ? ~ref : ref;
    if (!simple.has(index)) {
      simple.set(index, simplify(arcPoints(index).map(place), spec.tolerance));
    }
    const points = simple.get(index);
    return ref < 0 ? [...points].reverse() : points;
  };
  const round = (ring) => {
    const out = [];
    for (const [x, y] of ring) {
      const p = [Math.round(x), Math.round(y)];
      const last = out[out.length - 1];
      if (last === undefined || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
    }
    if (
      out.length > 1 &&
      out[0][0] === out[out.length - 1][0] &&
      out[0][1] === out[out.length - 1][1]
    ) {
      out.pop();
    }
    return out;
  };

  const cutPlaced = cutter(place);
  const regionNames = [...new Set(spec.features.map((f) => f.region))];
  const owners = new Map(); // arc index → territories that use it
  const territories = spec.features.map((f, i) => {
    // Every piece counts for who borders whom, drawn or not: Turkey meets Greece along a
    // strip of Thrace too small to draw beside Anatolia, and it is still a border.
    for (const refs of outerRings(f.geometry)) {
      for (const ref of refs) {
        const index = ref < 0 ? ~ref : ref;
        // A piece of a cut feature touches only the borders that reach into its span.
        if (f.span !== undefined) {
          const [west, east] = f.span.map(sheetLon);
          const reaches = arcs[index].some(([lon]) => {
            const at = sheetLon(lon);
            return at >= west && at <= east;
          });
          if (!reaches) continue;
        }
        if (!owners.has(index)) owners.set(index, new Set());
        owners.get(index).add(i);
      }
    }
    const rings = kept[i].map((piece) => {
      let ring = round(cutPlaced(f, ringOf(piece.refs, simpleArc)));
      // A piece simplified away to nothing keeps its true outline instead.
      if (ring.length < 3) ring = round(ringOf(piece.refs, arcPoints).map(place));
      return ring;
    });
    const [cx, cy] = centroid(rings[0]);
    return {
      n: f.name,
      r: regionNames.indexOf(f.region),
      c: [Math.round(cx), Math.round(cy)],
      p: rings[0].flat(),
      ...(rings.length > 1 ? { m: rings.slice(1).map((ring) => ring.flat()) } : {}),
    };
  });

  // Neighbours: a shared border, or a sea lane named in the spec.
  const edgeKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const edges = new Map();
  for (const users of owners.values()) {
    const list = [...users];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        // Two pieces of one feature share its whole outline; the spec says which of them meet.
        if (spec.features[list[i]].geometry === spec.features[list[j]].geometry) continue;
        edges.set(edgeKey(list[i], list[j]), 0);
      }
    }
  }
  const idOf = (name) => {
    const id = territories.findIndex((t) => t.n === name);
    if (id < 0) throw new Error(`${spec.id}: no territory called ${name}`);
    return id;
  };
  for (const [a, b] of spec.landLinks ?? []) edges.set(edgeKey(idOf(a), idOf(b)), 0);
  for (const [a, b] of spec.seaLanes ?? []) {
    const key = edgeKey(idOf(a), idOf(b));
    if (!edges.has(key)) edges.set(key, 1);
  }
  const edgeList = [...edges.entries()]
    .map(([key, sea]) => [...key.split('-').map(Number), sea])
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);

  // Checks. A map that fails any of these is not playable, so the build stops.
  const adjacency = territories.map(() => []);
  for (const [a, b] of edgeList) {
    adjacency[a].push(b);
    adjacency[b].push(a);
  }
  const reach = (start, allowed) => {
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length > 0) {
      for (const next of adjacency[queue.pop()]) {
        if (!seen.has(next) && allowed(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return seen.size;
  };
  if (reach(0, () => true) !== territories.length) {
    const alone = territories.filter((_, i) => adjacency[i].length === 0).map((t) => t.n);
    throw new Error(`${spec.id}: the map is not connected. No neighbours: ${alone.join(', ')}`);
  }
  // Regions drawn by rule (a county's nearest city) can leave a county cut off from the rest
  // of its region. Those go to whichever neighbouring region touches them most.
  if (spec.mendRegions === true) {
    for (let pass = 0; pass < 20; pass++) {
      let moved = false;
      regionNames.forEach((_, r) => {
        const members = territories.flatMap((t, i) => (t.r === r ? [i] : []));
        if (members.length === 0) return;
        const groups = [];
        const seen = new Set();
        for (const start of members) {
          if (seen.has(start)) continue;
          const group = [start];
          seen.add(start);
          for (let k = 0; k < group.length; k++) {
            for (const next of adjacency[group[k]]) {
              if (!seen.has(next) && territories[next].r === r) {
                seen.add(next);
                group.push(next);
              }
            }
          }
          groups.push(group);
        }
        groups.sort((x, y) => y.length - x.length);
        for (const group of groups.slice(1)) {
          for (const id of group) {
            const votes = new Map();
            for (const next of adjacency[id]) {
              const other = territories[next].r;
              if (other !== r) votes.set(other, (votes.get(other) ?? 0) + 1);
            }
            const best = [...votes.entries()].sort((x, y) => y[1] - x[1])[0];
            if (best !== undefined) {
              territories[id].r = best[0];
              moved = true;
            }
          }
        }
      });
      if (!moved) break;
    }
  }
  regionNames.forEach((name, r) => {
    const members = territories.flatMap((t, i) => (t.r === r ? [i] : []));
    if (reach(members[0], (i) => territories[i].r === r) !== members.length) {
      throw new Error(`${spec.id}: region ${name} is not in one piece`);
    }
  });

  let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const t of territories) {
    for (const ring of [t.p, ...(t.m ?? [])]) {
      for (let i = 0; i < ring.length; i += 2) {
        bx0 = Math.min(bx0, ring[i]);
        bx1 = Math.max(bx1, ring[i]);
        by0 = Math.min(by0, ring[i + 1]);
        by1 = Math.max(by1, ring[i + 1]);
      }
    }
  }

  const data = {
    id: spec.id,
    name: spec.name,
    players: spec.players,
    radius: RADIUS,
    box: [bx0, by0, bx1, by1],
    regions: regionNames,
    territories,
    edges: edgeList,
  };
  const points = territories.reduce(
    (n, t) => n + t.p.length / 2 + (t.m ?? []).flat().length / 2,
    0,
  );
  const degrees = adjacency.map((list) => list.length);
  console.log(
    `${spec.id}: ${territories.length} territories, ${regionNames.length} regions, ${edgeList.length} borders ` +
      `(${edgeList.filter((e) => e[2] === 1).length} by sea), ${points} points, ` +
      `neighbours ${Math.min(...degrees)} to ${Math.max(...degrees)}`,
  );
  const lonely = territories.filter((_, i) => degrees[i] === 1).map((t) => t.n);
  if (lonely.length > 0) console.log(`  one neighbour only: ${lonely.join(', ')}`);

  fs.mkdirSync(OUT, { recursive: true });
  const json = JSON.stringify(data).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  fs.writeFileSync(
    path.join(OUT, `${spec.id}.ts`),
    `// Generated by scripts/realmaps.mjs from public-domain boundary data. Do not edit:\n` +
      `// change the tool and run it again.\nexport default '${json}';\n`,
  );
}

// ── the maps ─────────────────────────────────────────────────────────────────

const regionsOf = (table) => {
  const out = new Map();
  for (const [region, names] of Object.entries(table)) for (const n of names) out.set(n, region);
  return out;
};

{
  const { topo, arcs } = readTopology('states-10m.json');
  const regions = regionsOf({
    Pacific: ['Washington', 'Oregon', 'California'],
    'Mountain West': [
      'Montana',
      'Idaho',
      'Wyoming',
      'Nevada',
      'Utah',
      'Colorado',
      'Arizona',
      'New Mexico',
    ],
    'Great Plains': [
      'North Dakota',
      'South Dakota',
      'Nebraska',
      'Kansas',
      'Minnesota',
      'Iowa',
      'Missouri',
    ],
    'Great Lakes': ['Wisconsin', 'Illinois', 'Indiana', 'Michigan', 'Ohio'],
    'South Central': ['Texas', 'Oklahoma', 'Arkansas', 'Louisiana'],
    'Deep South': ['Mississippi', 'Alabama', 'Georgia', 'Florida', 'South Carolina'],
    'Upper South': ['Kentucky', 'Tennessee', 'West Virginia', 'Virginia', 'North Carolina'],
    'Mid-Atlantic': ['New York', 'Pennsylvania', 'New Jersey', 'Delaware', 'Maryland'],
    'New England': [
      'Maine',
      'New Hampshire',
      'Vermont',
      'Massachusetts',
      'Rhode Island',
      'Connecticut',
    ],
  });
  build(
    {
      id: 'us',
      name: 'United States',
      players: [2, 8],
      projection: { parallels: [29.5, 45.5], centre: [-96, 37.5] },
      tolerance: 38,
      // Maine borders one state; the coast road south gives it a second way out. The rest are
      // for the places a catastrophe would otherwise cut off with land still standing: the
      // Gulf and Atlantic coasting trade, the Great Lakes boats and the Pacific coast run.
      seaLanes: [
        ['Maine', 'Massachusetts'],
        ['Florida', 'Louisiana'],
        ['Florida', 'South Carolina'],
        ['South Carolina', 'Virginia'],
        ['Michigan', 'Illinois'],
        ['Michigan', 'Minnesota'],
        ['Washington', 'California'],
      ],
      features: topo.objects.states.geometries
        .filter((g) => regions.has(g.properties.name))
        .map((g) => ({
          geometry: g,
          name: g.properties.name,
          region: regions.get(g.properties.name),
        })),
    },
    arcs,
  );
}

{
  const { topo, arcs } = readTopology('countries-50m.json');
  // By ISO numeric code, with the name the map shows. Kosovo has no code in this data.
  const countries = {
    352: ['Iceland', 'Atlantic Isles'],
    372: ['Ireland', 'Atlantic Isles'],
    826: ['United Kingdom', 'Atlantic Isles'],
    620: ['Portugal', 'Iberia'],
    724: ['Spain', 'Iberia'],
    250: ['France', 'Western Europe'],
    '056': ['Belgium', 'Western Europe'],
    528: ['Netherlands', 'Western Europe'],
    442: ['Luxembourg', 'Western Europe'],
    208: ['Denmark', 'Nordics'],
    578: ['Norway', 'Nordics'],
    752: ['Sweden', 'Nordics'],
    246: ['Finland', 'Nordics'],
    276: ['Germany', 'Central Europe'],
    756: ['Switzerland', 'Central Europe'],
    '040': ['Austria', 'Central Europe'],
    203: ['Czechia', 'Central Europe'],
    616: ['Poland', 'Central Europe'],
    703: ['Slovakia', 'Central Europe'],
    348: ['Hungary', 'Central Europe'],
    380: ['Italy', 'Adriatic'],
    705: ['Slovenia', 'Adriatic'],
    191: ['Croatia', 'Adriatic'],
    '070': ['Bosnia', 'Adriatic'],
    499: ['Montenegro', 'Adriatic'],
    '008': ['Albania', 'Adriatic'],
    688: ['Serbia', 'Balkans'],
    807: ['North Macedonia', 'Balkans'],
    300: ['Greece', 'Balkans'],
    100: ['Bulgaria', 'Balkans'],
    642: ['Romania', 'Balkans'],
    792: ['Turkey', 'Balkans'],
    233: ['Estonia', 'The East'],
    428: ['Latvia', 'The East'],
    440: ['Lithuania', 'The East'],
    112: ['Belarus', 'The East'],
    804: ['Ukraine', 'The East'],
    498: ['Moldova', 'The East'],
    643: ['Russia', 'The East'],
  };
  const features = [];
  for (const g of topo.objects.countries.geometries) {
    const known =
      countries[g.id] ?? (g.properties.name === 'Kosovo' ? ['Kosovo', 'Balkans'] : null);
    if (known !== null) features.push({ geometry: g, name: known[0], region: known[1] });
  }
  const missing = Object.values(countries).filter(([n]) => !features.some((f) => f.name === n));
  if (missing.length > 0) throw new Error(`europe: not in the data: ${missing.map((m) => m[0])}`);
  build(
    {
      id: 'europe',
      name: 'Europe',
      players: [2, 7],
      projection: { parallels: [43, 62], centre: [15, 52] },
      tolerance: 34,
      // Russia runs to the Pacific; the map keeps what lies west of the Volga's mouth.
      clip: { name: 'Russia', lon: [19, 48] },
      window: [-27, 33, 50, 72],
      seaLanes: [
        ['Iceland', 'United Kingdom'],
        ['Iceland', 'Norway'],
        ['United Kingdom', 'France'],
        ['Ireland', 'United Kingdom'],
        ['Ireland', 'France'],
        ['Denmark', 'Sweden'],
        ['Denmark', 'Norway'],
        ['Italy', 'Albania'],
        ['Portugal', 'France'],
        // Added so a catastrophe cannot cut a coast off while land still stands: Portugal's
        // one lane ended in France, which goes under before it does.
        ['Portugal', 'United Kingdom'], // the Lisbon packet
        ['Spain', 'United Kingdom'], // Santander to Plymouth
        ['Spain', 'Italy'], // Barcelona to Genoa
        ['Netherlands', 'United Kingdom'], // the Hook to Harwich
        ['Finland', 'Estonia'], // Helsinki to Tallinn
        ['Iceland', 'Ireland'],
        ['Italy', 'Greece'], // Brindisi to Patras
        ['Turkey', 'Ukraine'], // Istanbul to Odesa
      ],
      features,
    },
    arcs,
  );
}

{
  const { topo, arcs } = readTopology('counties-10m.json');
  // Regions are the county's nearest city, which is how people there say where they are from.
  const cities = [
    ['Memphis', -90.05, 35.15],
    ['Jackson', -88.81, 35.61],
    ['Clarksville', -87.36, 36.53],
    ['Nashville', -86.78, 36.16],
    ['Tullahoma', -86.6, 35.3],
    ['Cookeville', -85.5, 36.16],
    ['Chattanooga', -85.31, 35.05],
    ['Knoxville', -83.92, 35.96],
    ['Tri-Cities', -82.35, 36.31],
  ];
  const tn = topo.objects.counties.geometries.filter((g) => String(g.id).startsWith('47'));
  const features = tn.map((g) => {
    const ring = [];
    for (const ref of outerRings(g)[0]) {
      const points = ref < 0 ? [...arcs[~ref]].reverse() : arcs[ref];
      ring.push(...points);
    }
    const [lon, lat] = centroid(ring);
    let nearest = cities[0];
    for (const city of cities) {
      const d = (c) => Math.hypot((c[1] - lon) * Math.cos(rad(35.8)), c[2] - lat);
      if (d(city) < d(nearest)) nearest = city;
    }
    return { geometry: g, name: g.properties.name, region: nearest[0] };
  });
  build(
    {
      id: 'tennessee',
      name: 'Tennessee',
      players: [4, 12],
      projection: { parallels: [35.25, 36.4], centre: [-86, 35.8] },
      tolerance: 22,
      mendRegions: true,
      features,
    },
    arcs,
  );
}

{
  const { topo, arcs } = readTopology('countries-50m.json');
  const byName = new Map(topo.objects.countries.geometries.map((g) => [g.properties.name, g]));
  const country = (name) => {
    const g = byName.get(name);
    if (g === undefined) throw new Error(`world: ${name} is not in the data`);
    return g;
  };
  // A territory is a list of countries joined into one (a pair is a country and the window of
  // it to keep), or one piece of a country cut along a meridian. Specks and far islands are
  // left off; so is Antarctica.
  const piece = (of, cuts, span) => ({ of, cuts, span });
  const lats = [45, 75];
  const table = {
    'North America': {
      Alaska: [['United States of America', [-180, 50, -129, 72]]],
      'Western Canada': piece('Canada', [[-95, -120, [49, 75]]], [-141.5, -95]),
      'Eastern Canada': piece('Canada', [[-95, -70, [49, 75]]], [-95, -50]),
      Greenland: ['Greenland'],
      'United States': [['United States of America', [-125, 24, -66, 50]]],
      Mexico: ['Mexico'],
      'Central America': [
        'Guatemala',
        'Belize',
        'Honduras',
        'El Salvador',
        'Nicaragua',
        'Costa Rica',
        'Panama',
      ],
      'The Caribbean': ['Cuba', 'Haiti', 'Dominican Rep.', 'Jamaica', 'Puerto Rico', 'Bahamas'],
    },
    'South America': {
      Colombia: ['Colombia'],
      Venezuela: ['Venezuela'],
      'The Guianas': ['Guyana', 'Suriname', ['France', [-56, 1, -50, 7]]],
      Ecuador: ['Ecuador'],
      Peru: ['Peru'],
      Brazil: ['Brazil'],
      Bolivia: ['Bolivia'],
      Paraguay: ['Paraguay'],
      Uruguay: ['Uruguay'],
      Chile: ['Chile'],
      Argentina: ['Argentina'],
    },
    Europe: {
      Iceland: ['Iceland'],
      'British Isles': ['United Kingdom', 'Ireland'],
      Scandinavia: ['Norway', 'Sweden', 'Finland', 'Denmark'],
      Iberia: ['Spain', 'Portugal'],
      'Western Europe': [['France', [-6, 41, 10, 52]], 'Belgium', 'Netherlands', 'Luxembourg'],
      'Central Europe': [
        'Germany',
        'Switzerland',
        'Austria',
        'Czechia',
        'Poland',
        'Slovakia',
        'Hungary',
      ],
      Italy: ['Italy'],
      'The Balkans': [
        'Slovenia',
        'Croatia',
        'Bosnia and Herz.',
        'Serbia',
        'Montenegro',
        'Kosovo',
        'Albania',
        'Macedonia',
        'Greece',
        'Bulgaria',
        'Romania',
      ],
      'Eastern Europe': ['Estonia', 'Latvia', 'Lithuania', 'Belarus', 'Ukraine', 'Moldova'],
      Russia: piece('Russia', [[60, 40, lats]], [19, 60]),
    },
    'Northern Asia': {
      Siberia: piece(
        'Russia',
        [
          [60, 85, lats],
          [110, 85, lats],
        ],
        [60, 110],
      ),
      'Russian Far East': piece('Russia', [[110, 140, lats]], [110, -169.5]),
      Kazakhstan: ['Kazakhstan'],
      Turkestan: ['Uzbekistan', 'Turkmenistan', 'Kyrgyzstan', 'Tajikistan'],
      Mongolia: ['Mongolia'],
    },
    'Middle East': {
      Turkey: ['Turkey'],
      'The Caucasus': ['Georgia', 'Armenia', 'Azerbaijan'],
      'The Levant': ['Syria', 'Lebanon', 'Israel', 'Palestine', 'Jordan'],
      Iraq: ['Iraq'],
      Iran: ['Iran'],
      Arabia: ['Saudi Arabia', 'Kuwait', 'Qatar', 'United Arab Emirates'],
      'South Arabia': ['Yemen', 'Oman'],
    },
    'South Asia': {
      Afghanistan: ['Afghanistan'],
      Pakistan: ['Pakistan'],
      India: ['India'],
      'The Himalayas': ['Nepal', 'Bhutan'],
      Bangladesh: ['Bangladesh'],
    },
    'East Asia': {
      China: ['China'],
      Korea: ['North Korea', 'South Korea'],
      Japan: ['Japan'],
    },
    'Southeast Asia': {
      Myanmar: ['Myanmar'],
      Thailand: ['Thailand'],
      Indochina: ['Vietnam', 'Laos', 'Cambodia'],
      Malaysia: ['Malaysia', 'Brunei'],
      Indonesia: ['Indonesia', 'Timor-Leste'],
      Philippines: ['Philippines'],
    },
    Oceania: {
      'Papua New Guinea': ['Papua New Guinea'],
      Australia: ['Australia'],
      'New Zealand': ['New Zealand'],
    },
    'North Africa': {
      Morocco: ['Morocco'],
      'Western Sahara': ['W. Sahara'],
      Algeria: ['Algeria'],
      Tunisia: ['Tunisia'],
      Libya: ['Libya'],
      Egypt: ['Egypt'],
    },
    'The Sahel': {
      Mauritania: ['Mauritania'],
      Mali: ['Mali'],
      Niger: ['Niger'],
      Chad: ['Chad'],
      Sudan: ['Sudan'],
    },
    'West Africa': {
      Senegambia: ['Senegal', 'Gambia', 'Guinea-Bissau', 'Guinea', 'Sierra Leone', 'Liberia'],
      'The Volta': ["Côte d'Ivoire", 'Ghana', 'Togo', 'Benin', 'Burkina Faso'],
      Nigeria: ['Nigeria'],
    },
    'Central Africa': {
      'Gulf of Guinea': ['Cameroon', 'Eq. Guinea', 'Gabon', 'Congo'],
      'Central African Republic': ['Central African Rep.'],
      'DR Congo': ['Dem. Rep. Congo'],
      Angola: ['Angola'],
    },
    'East Africa': {
      'South Sudan': ['S. Sudan'],
      'Horn of Africa': ['Ethiopia', 'Eritrea', 'Djibouti', 'Somalia', 'Somaliland'],
      Kenya: ['Kenya'],
      'The Great Lakes': ['Uganda', 'Rwanda', 'Burundi'],
      Tanzania: ['Tanzania'],
    },
    'Southern Africa': {
      'Zambia & Malawi': ['Zambia', 'Malawi'],
      Mozambique: ['Mozambique'],
      Zimbabwe: ['Zimbabwe'],
      Botswana: ['Botswana'],
      Namibia: ['Namibia'],
      'South Africa': ['South Africa', 'Lesotho', 'eSwatini'],
      Madagascar: ['Madagascar'],
    },
  };
  const whole = new Map();
  const features = [];
  for (const [region, places] of Object.entries(table)) {
    for (const [name, made] of Object.entries(places)) {
      if (Array.isArray(made)) {
        const parts = made.map((part) =>
          typeof part === 'string'
            ? { geometry: country(part) }
            : { geometry: country(part[0]), window: part[1] },
        );
        features.push({ name, region, geometry: dissolve(parts, arcs) });
      } else {
        // Every piece of one country carries the same geometry, which is how the build knows
        // they are pieces of one thing.
        if (!whole.has(made.of))
          whole.set(made.of, dissolve([{ geometry: country(made.of) }], arcs));
        features.push({
          name,
          region,
          geometry: whole.get(made.of),
          cuts: made.cuts,
          span: made.span,
        });
      }
    }
  }
  build(
    {
      id: 'world',
      name: 'The World',
      // Canada without its Arctic islands, or Indonesia with two of them, is not the shape
      // anyone knows.
      keepPiece: 0.015,
      players: [3, 12],
      // Centred so the sheet is cut at 169°W, through the Bering Strait.
      projection: { kind: 'naturalEarth', centre: 11 },
      tolerance: 30,
      landLinks: [
        ['Western Canada', 'Eastern Canada'],
        ['Russia', 'Siberia'],
        ['Siberia', 'Russian Far East'],
      ],
      seaLanes: [
        ['Alaska', 'Russian Far East'],
        ['Greenland', 'Eastern Canada'],
        ['Greenland', 'Iceland'],
        ['Iceland', 'British Isles'],
        ['Iceland', 'Scandinavia'],
        ['British Isles', 'Western Europe'],
        ['British Isles', 'Scandinavia'],
        ['Iberia', 'Morocco'],
        ['Italy', 'Tunisia'],
        ['Egypt', 'Arabia'],
        ['Horn of Africa', 'South Arabia'],
        ['Brazil', 'Senegambia'],
        ['The Caribbean', 'United States'],
        ['The Caribbean', 'Mexico'],
        ['The Caribbean', 'Venezuela'],
        ['Japan', 'Korea'],
        ['Japan', 'Russian Far East'],
        ['Philippines', 'China'],
        ['Philippines', 'Malaysia'],
        ['Philippines', 'Indonesia'],
        ['Indonesia', 'Australia'],
        ['Papua New Guinea', 'Australia'],
        ['Australia', 'New Zealand'],
        ['New Zealand', 'Chile'],
        ['Madagascar', 'Mozambique'],
        ['Madagascar', 'Tanzania'],
        // Added so a catastrophe cannot cut a coast off while land still stands.
        ['Iberia', 'British Isles'],
        ['Japan', 'China'],
        ['Bangladesh', 'Malaysia'], // down the Bay of Bengal to the Straits
        ['South Arabia', 'India'], // the monsoon run from Muscat
        ['Greenland', 'British Isles'],
      ],
      features,
    },
    arcs,
  );
}

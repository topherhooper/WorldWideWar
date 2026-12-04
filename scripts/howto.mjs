/* global process, console, document, fetch, setTimeout, URL */
// Records the how-to-play video: one turn of a real local game against bots, at phone width,
// with a caption for each step. Made by a script so it can be made again whenever the
// interface changes; a hand recording is stale by the next pull request.
//
//   pnpm howto
//
// which runs this file inside the Firestore and Auth emulators (Java 21). The script starts
// the API server and the web app itself, signs in a made-up player through the Auth
// emulator, starts a game with bots, and films a turn. It writes
//
//   packages/web/public/how-to-play.mp4   what the lobby and the board show
//   packages/web/public/how-to-play.jpg   the still shown before it plays
//
// It needs a browser once (`pnpm exec playwright-core install chromium`) and ffmpeg on the
// PATH to turn the recording into an .mp4 a phone will play. Without ffmpeg it stops and
// leaves the frames in out/howto/.
//
// `node scripts/howto.mjs --running` films a stack that is already up on :5173 and :3001.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = path.join(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'out/howto');
const PUBLIC = path.join(ROOT, 'packages/web/public');
const WEB = 'http://localhost:5173';
const API = 'http://localhost:3001';
/** A phone held upright. The film is twice this, so the small print on the map stays sharp. */
const VIEW = { width: 420, height: 800 };
const SCALE = 2;
/** Frames a second in the finished film. */
const FPS = 12;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ── the local stack ──────────────────────────────────────────────────────────

const children = [];
function start(args, cwd, env = {}) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  children.push(child);
}
async function up(url) {
  for (let tries = 0; tries < 120; tries++) {
    try {
      await fetch(url);
      return;
    } catch {
      await sleep(500);
    }
  }
  throw new Error(`${url} never came up`);
}
async function startStack() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('run this as `pnpm howto`, which starts the emulators first');
  }
  start([path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), 'packages/server/src/main.ts'], ROOT);
  start(
    [
      path.join(ROOT, 'packages/web/node_modules/vite/bin/vite.js'),
      '--port',
      '5173',
      '--strictPort',
    ],
    path.join(ROOT, 'packages/web'),
    { VITE_USE_EMULATORS: '1' },
  );
  await up(`${API}/api/games`);
  await up(WEB);
}

// ── what the camera adds to the page ─────────────────────────────────────────

/** The caption bar and the ring that shows where a tap landed. Neither is part of the game. */
async function dress(page) {
  await page.addStyleTag({
    content: `
      #howto-caption {
        position: fixed; left: 0; right: 0; bottom: 0; z-index: 9999;
        padding: 14px 18px 18px; background: rgba(42, 28, 61, 0.94); color: #fff;
        font: 600 17px/1.35 system-ui, sans-serif; text-align: center;
        min-height: 84px; display: flex; flex-direction: column; justify-content: center;
        box-shadow: 0 -6px 18px rgba(0, 0, 0, 0.25);
      }
      #howto-caption small { display: block; margin-top: 4px; font-size: 14px; font-weight: 500; opacity: 0.88; }
      .howto-tap {
        position: fixed; z-index: 9998; width: 44px; height: 44px; margin: -22px 0 0 -22px;
        border-radius: 50%; border: 4px solid #ffd77a; background: rgba(255, 215, 122, 0.35);
        pointer-events: none; animation: howto-tap 0.7s ease-out forwards;
      }
      @keyframes howto-tap {
        from { transform: scale(0.4); opacity: 1; }
        to { transform: scale(1.5); opacity: 0; }
      }
      /* Room for the caption, so the last panel can scroll clear of it. */
      body { padding-bottom: 110px !important; }
    `,
  });
  await page.evaluate(() => {
    const bar = document.createElement('div');
    bar.id = 'howto-caption';
    document.body.append(bar);
  });
}

async function caption(page, text, hold = 0) {
  await page.evaluate((html) => {
    document.getElementById('howto-caption').innerHTML = html;
  }, text);
  if (hold > 0) await page.waitForTimeout(hold);
}

async function tapAt(page, x, y) {
  await page.evaluate(
    ([px, py]) => {
      const ring = document.createElement('div');
      ring.className = 'howto-tap';
      ring.style.left = `${px}px`;
      ring.style.top = `${py}px`;
      document.body.append(ring);
      setTimeout(() => ring.remove(), 800);
    },
    [x, y],
  );
  await page.waitForTimeout(250);
  await page.mouse.click(x, y);
  await page.waitForTimeout(650);
}

/** Bring something to the middle of the screen, at a speed the eye can follow. */
async function show(page, locator, block = 'center') {
  await locator.evaluate(
    (el, where) => el.scrollIntoView({ behavior: 'smooth', block: where }),
    block,
  );
  await page.waitForTimeout(900);
}

async function tap(page, locator) {
  const box = await locator.boundingBox();
  await tapAt(page, box.x + box.width / 2, box.y + box.height / 2);
}

/** A place on the map. Its shape can be a hook (Florida), so the tap goes inside the fill. */
function place(page, name) {
  return page
    .locator('svg.map polygon')
    .filter({ has: page.locator('title', { hasText: new RegExp(`^${name} —`) }) })
    .first();
}
async function tapPlace(page, name) {
  const shape = place(page, name);
  // Sideways only: the map scrolls in its own box, and the page should not jump.
  await shape.evaluate((el) =>
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }),
  );
  await page.waitForTimeout(500);
  const point = await shape.evaluate((el) => {
    const box = el.getBBox();
    const toScreen = el.getScreenCTM();
    let best = null;
    for (let i = 1; i < 16; i++) {
      for (let j = 1; j < 16; j++) {
        const p = el.ownerSVGElement.createSVGPoint();
        p.x = box.x + (box.width * i) / 16;
        p.y = box.y + (box.height * j) / 16;
        if (!el.isPointInFill(p)) continue;
        const off = Math.hypot(i - 8, j - 8);
        if (best === null || off < best.off) {
          const s = p.matrixTransform(toScreen);
          best = { off, x: s.x, y: s.y };
        }
      }
    }
    return best;
  });
  await tapAt(page, point.x, point.y);
}

// ── the camera ───────────────────────────────────────────────────────────────

/**
 * Films the page as a run of screenshots. The browser's own recorder films at one pixel to
 * the point whatever the screen's scale, which leaves the map's small print a blur; a
 * screenshot is taken at the full scale. Returns the function that stops it.
 */
async function roll(page) {
  const frames = [];
  let rolling = true;
  const done = (async () => {
    while (rolling) {
      const at = Date.now();
      const file = path.join(OUT, `f${String(frames.length).padStart(5, '0')}.jpg`);
      await page.screenshot({
        path: file,
        type: 'jpeg',
        quality: 82,
        scale: 'device',
        caret: 'initial',
      });
      frames.push({ file, at });
      // Leave the page some time to itself between frames.
      await sleep(Math.max(0, 1000 / FPS - (Date.now() - at)));
    }
  })();
  return async () => {
    rolling = false;
    await done;
    const end = Date.now();
    // Each frame is held until the next was taken: the film keeps the script's own timing.
    const slash = (file) => file.split(path.sep).join('/');
    const list = frames.map((f, i) => {
      const hold = ((frames[i + 1]?.at ?? end) - f.at) / 1000;
      return `file '${slash(f.file)}'\nduration ${hold.toFixed(3)}`;
    });
    list.push(`file '${slash(frames.at(-1).file)}'`);
    const reel = path.join(OUT, 'reel.txt');
    fs.writeFileSync(reel, `ffconcat version 1.0\n${list.join('\n')}\n`);
    return { reel, frames: frames.length, seconds: (end - frames[0].at) / 1000 };
  };
}

// ── the film ─────────────────────────────────────────────────────────────────

/** Sign in through the Auth emulator's own pop-up, as a player called Topher. */
async function signIn(context, page) {
  await page.goto(WEB);
  const button = page.getByRole('button', { name: /sign in/i }).first();
  await button.waitFor();
  const [popup] = await Promise.all([context.waitForEvent('page'), button.click()]);
  await popup.waitForLoadState('networkidle');
  // The emulator remembers the player from an earlier take, and lists them to pick.
  const known = popup.getByText('topher@example.com').first();
  if (await known.isVisible()) {
    await known.click();
  } else {
    const email = popup.locator('#email-input');
    // The pop-up's own script can be a beat behind its markup: press until the form opens.
    for (let tries = 0; tries < 10 && !(await email.isVisible()); tries++) {
      await popup.getByText('Add new account').click();
      await popup.waitForTimeout(300);
    }
    await email.fill('topher@example.com');
    await popup.locator('#display-name-input').fill('Topher');
    await popup.locator('#sign-in').click();
  }
  await page.getByText('Start something').waitFor();
}

/** A started game against three bots, and what the server says about it. */
async function newGame(page) {
  await page.getByTestId('preset-pact-blitz').click();
  await page.getByRole('button', { name: /create a lobby/i }).click();
  const started = page.waitForResponse(
    (res) =>
      /\/api\/games\/[^/]+$/.test(new URL(res.url()).pathname) && res.request().method() === 'GET',
  );
  await page.getByRole('button', { name: /start now/i }).click();
  await page.locator('svg.map').waitFor();
  let view = await (await started).json();
  // The first answer can still be the lobby; ask until it is the board.
  while (view.state === null || view.state === undefined) {
    const next = await page.waitForResponse((res) =>
      /\/api\/games\/[^/]+$/.test(new URL(res.url()).pathname),
    );
    view = await next.json();
  }
  return { url: page.url(), view };
}

/** Which places the film uses, worked out from the game it was dealt. */
function cast(view) {
  const { map, state, mySlot } = view;
  const name = (id) => map.territories[id].name;
  const mine = (id) => state.owner[id] === mySlot;
  const capital = state.capital[mySlot];
  const lanes = map.edges.filter((e) => e.kind === 'sea');
  const isPort = (id) => lanes.some((e) => e.a === id || e.b === id);
  const near = new Set(map.adjacency[capital]);
  // Somebody else's port, a little way off, so the lane it shows is news.
  const port =
    map.territories.find(
      (t) =>
        !mine(t.id) &&
        isPort(t.id) &&
        !near.has(t.id) &&
        Math.abs(t.centroid[0] - map.territories[capital].centroid[0]) < map.radius * 0.55,
    ) ??
    map.territories.find((t) => !mine(t.id) && isPort(t.id)) ??
    map.territories.find((t) => !mine(t.id));
  // The march: from the capital if it has a neighbour to take, else from wherever does. The
  // weakest neighbour that is not ours, and not across a river or mountains if there is a choice.
  const crossing = (a, b) =>
    map.edges.some(
      (e) => e.barrier !== undefined && ((e.a === a && e.b === b) || (e.a === b && e.b === a)),
    );
  const prey = (from) =>
    [...map.adjacency[from]]
      .filter((id) => !mine(id) && !state.collapsed[id])
      .sort(
        (a, b) =>
          Number(crossing(from, a)) - Number(crossing(from, b)) ||
          state.armies[a] - state.armies[b],
      )[0];
  const held = map.territories.map((t) => t.id).filter(mine);
  const from = [capital, ...held.sort((a, b) => state.armies[b] - state.armies[a])].find(
    (id) => prey(id) !== undefined,
  );
  const second = held.find((id) => id !== from) ?? from;
  return {
    capital: name(from),
    capitalArmies: state.armies[from],
    second: name(second),
    port: name(port.id),
    target: name(prey(from)),
    income: state.income[mySlot],
    rival: view.seats.find((s) => s.slot !== mySlot).name,
  };
}

async function film(page, who) {
  const orders = page.locator('.side .panel').first();
  const map = page.locator('svg.map');

  await caption(page, 'How to play<small>One turn, start to finish</small>', 2800);

  await show(page, map);
  await caption(
    page,
    'This is the map. Your places are in your colour.<small>The number on a place is the armies standing there.</small>',
    4600,
  );

  await caption(page, 'Tap any place to see what it touches.');
  await tapPlace(page, who.port);
  await caption(
    page,
    `Its neighbours light up.<small>A dashed blue line is a sea lane: ⚓ marks a port.</small>`,
    4600,
  );
  await show(page, page.locator('.look-note'), 'center');
  await caption(page, 'Under the map: who holds it, and where it leads.', 3800);
  await show(page, map);
  await tapPlace(page, who.port);

  await show(page, orders, 'center');
  await caption(
    page,
    `Step 1: place your new armies.<small>You get some every turn. This turn it is ${who.income}.</small>`,
    4200,
  );
  await show(page, map);
  await caption(page, 'Tap one of your own places. Each tap adds one army.');
  const half = Math.ceil(who.income / 2);
  for (let n = 0; n < half; n++) await tapPlace(page, who.capital);
  for (let n = half; n < who.income; n++) await tapPlace(page, who.second);
  await page.waitForTimeout(600);

  await show(page, orders, 'center');
  await caption(page, 'Step 2: move. Tap Move, then say how many armies.', 1600);
  await tap(page, page.getByRole('button', { name: /^Move/ }));
  const count = page.locator('.side input[type="number"]').first();
  const march = Math.max(1, who.capitalArmies - 1);
  await tap(page, count);
  await count.fill(String(march));
  await page.waitForTimeout(1500);

  await show(page, map);
  await caption(page, 'Tap the place to move from.<small>Yours have a gold outline.</small>');
  await tapPlace(page, who.capital);
  await caption(
    page,
    'Where it can go is outlined in white. Tap one.<small>Moving onto a place that is not yours is an attack.</small>',
    3600,
  );
  await tapPlace(page, who.target);
  await page.waitForTimeout(500);

  await show(page, orders, 'center');
  await caption(
    page,
    'Your orders are listed here. ✕ takes one back.<small>Nobody else can see them.</small>',
    4200,
  );

  const pledge = page.locator('.pledge-btn', { hasText: who.rival }).first();
  await show(page, pledge, 'center');
  await caption(
    page,
    'Step 3: back one rival, in secret.<small>If they back you too, you both fight harder.</small>',
    1800,
  );
  await tap(page, pledge);
  await page.waitForTimeout(2200);

  const lock = page.getByRole('button', { name: /lock in orders/i });
  await show(page, lock, 'center');
  await caption(
    page,
    'Step 4: lock in.<small>You can unlock and change your mind until the turn ends.</small>',
    1800,
  );
  await tap(page, lock);
  await page.waitForTimeout(2600);

  await caption(
    page,
    'When time is up, or everyone has locked in, every order plays out at once.',
    1200,
  );
  const resolve = page.getByRole('button', { name: /resolve turn now/i });
  await show(page, resolve, 'center');
  await tap(page, resolve);
  const paper = page.locator('.paper-wrap').first();
  await paper.waitFor({ timeout: 20_000 });
  await show(page, paper, 'start');
  await caption(page, 'Then the paper tells you what happened.', 3200);
  await page.mouse.wheel(0, 260);
  await page.waitForTimeout(2600);
  await caption(page, 'That is a turn. Come back for the next one.', 3600);
}

// ── run ──────────────────────────────────────────────────────────────────────

async function main() {
  const running = process.argv.includes('--running');
  if (!running) await startStack();
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch();
  // Off camera: sign in, deal a game, read what was dealt.
  const setup = await browser.newContext({ viewport: VIEW });
  const first = await setup.newPage();
  await signIn(setup, first);
  const { url, view } = await newGame(first);
  const who = cast(view);
  console.log('filming', url, who);
  const signedIn = await setup.storageState({ indexedDB: true });
  await setup.close();

  // On camera.
  const context = await browser.newContext({
    viewport: VIEW,
    deviceScaleFactor: SCALE,
    isMobile: true,
    storageState: signedIn,
  });
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('svg.map').waitFor();
  await dress(page);
  await page.waitForTimeout(800);
  const cut = await roll(page);
  await film(page, who);
  const { reel, frames, seconds } = await cut();
  await browser.close();
  console.log(`filmed ${seconds.toFixed(0)}s in ${frames} frames`);

  const probe = spawnSync('ffmpeg', ['-version'], { shell: true });
  if (probe.status !== 0) {
    console.log(`no ffmpeg on the PATH: the frames are in ${OUT}`);
    return;
  }
  const mp4 = path.join(PUBLIC, 'how-to-play.mp4');
  const still = path.join(PUBLIC, 'how-to-play.jpg');
  const run = (args) => {
    const done = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
    if (done.status !== 0) throw new Error('ffmpeg failed');
  };
  // H.264 in yuv420p with the index up front: what an iPhone will play straight off the web.
  run([
    ...['-f', 'concat', '-safe', '0', '-i', reel, '-an'],
    ...['-vf', `fps=${FPS},scale=in_range=full:out_range=tv,format=yuv420p`],
    ...['-c:v', 'libx264', '-preset', 'slow', '-crf', '30'],
    ...['-movflags', '+faststart', mp4],
  ]);
  run(['-ss', '1', '-i', mp4, '-frames:v', '1', '-q:v', '4', still]);
  console.log(`${mp4}: ${(fs.statSync(mp4).size / 1e6).toFixed(2)} MB`);
}

try {
  await main();
} finally {
  for (const child of children) child.kill();
}

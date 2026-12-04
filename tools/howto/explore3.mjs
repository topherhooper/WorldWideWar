import { chromium } from 'playwright-core';
const out = 'tools/howto/out';
const ctx = await chromium.launchPersistentContext(`${out}/profile`, { viewport: { width: 420, height: 880 } });
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on('console', m => { if (m.type()==='error') console.log('console.error:', m.text().slice(0,200)); });
await page.goto(process.argv[2]);
await page.waitForSelector('svg.map');
const place = (name) => ({ click: async () => {
  const loc = page.locator('svg.map polygon').filter({ has: page.locator('title', { hasText: new RegExp(`^${name} —`) }) }).first();
  await loc.scrollIntoViewIfNeeded();
  const pt = await loc.evaluate((el) => {
    const svg = el.ownerSVGElement; const box = el.getBBox(); const m = el.getScreenCTM();
    let best = null;
    for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
      const p = svg.createSVGPoint(); p.x = box.x + (box.width * i) / 12; p.y = box.y + (box.height * j) / 12;
      if (!el.isPointInFill(p)) continue;
      const d = Math.hypot(i - 6, j - 6);
      if (best === null || d < best.d) { const s = p.matrixTransform(m); best = { d, x: s.x, y: s.y }; }
    }
    return best;
  });
  await page.mouse.click(pt.x, pt.y);
} });
const shot = async (tag) => { await page.waitForTimeout(500); await page.locator('.map-wrap').screenshot({ path: `${out}/${tag}.png` }); };
const note = async () => console.log('NOTE:', await page.locator('.look-note').count() ? await page.locator('.look-note').innerText() : '(none)');
const orders = async () => console.log('SIDE:', (await page.locator('.side').innerText()).replace(/\n+/g, ' | ').slice(0, 400));
await place('Florida').click(); await note(); await shot('c1-look-florida'); await orders();
await place('Georgia').click(); await note();
await place('Georgia').click(); await note();
await page.getByRole('button', { name: /^Move/ }).click();
await place('Mississippi').click(); await note(); await shot('c2-move-look-mississippi'); await orders();
await place('Louisiana').click(); await note(); await shot('c3-source-louisiana'); await orders();
await place('Mississippi').click(); await note(); await shot('c4-after-move'); await orders();
await place('Florida').click(); await note();
await ctx.close();

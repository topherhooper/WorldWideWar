import { chromium } from 'playwright-core';
import fs from 'node:fs';
const out = 'tools/howto/out'; fs.mkdirSync(out, { recursive: true });
const profile = 'tools/howto/out/profile';
const ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 420, height: 880 }, deviceScaleFactor: 1 });
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on('console', m => { if (m.type()==='error') console.log('console.error:', m.text().slice(0,200)); });
await page.goto('http://localhost:5173/');
await page.waitForTimeout(1500);
const signin = page.getByRole('button', { name: /sign in/i }).first();
if (await signin.count()) {
  const [popup] = await Promise.all([ctx.waitForEvent('page'), signin.click()]);
  await popup.waitForLoadState();
  await popup.getByText('Add new account').click();
  await popup.waitForTimeout(500);
  await popup.screenshot({ path: `${out}/2-popup.png` });
  console.log('popup inputs:', await popup.locator('input').evaluateAll(els => els.map(e => e.id + ':' + e.type)));
  console.log('popup buttons:', await popup.locator('button').allInnerTexts());
  const step = process.argv[2];
  if (step === 'go') {
    await popup.locator('#email-input').fill('topher@example.com');
    await popup.locator('#display-name-input').fill('Topher');
    await popup.locator('#sign-in').click();
    await page.waitForTimeout(2500);
  }
}
await page.screenshot({ path: `${out}/3-signed-in.png`, fullPage: true });
console.log('text:', (await page.locator('body').innerText()).slice(0, 1500));
await ctx.close();

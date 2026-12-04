import { chromium } from 'playwright-core';
const out = 'tools/howto/out';
const ctx = await chromium.launchPersistentContext(`${out}/profile`, { viewport: { width: 420, height: 880 } });
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on('console', m => { if (m.type()==='error') console.log('console.error:', m.text().slice(0,200)); });
const dump = async (tag) => {
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${tag}.png`, fullPage: true });
  console.log(`\n=== ${tag} ${page.url()}\n` + (await page.locator('main, body').first().innerText()).slice(0, 1800));
  console.log('BUTTONS:', JSON.stringify(await page.locator('button:visible').allInnerTexts()));
};
await page.goto('http://localhost:5173/');
await page.waitForTimeout(1500);
await page.getByTestId('preset-pact-blitz').click();
await dump('4-picked');
const steps = process.argv.slice(2);
for (const [i, name] of steps.entries()) {
  await page.getByRole('button', { name: new RegExp(name, 'i') }).first().click();
  await dump(`5-${i}-${name.replace(/\W+/g, '_')}`);
}
await ctx.close();

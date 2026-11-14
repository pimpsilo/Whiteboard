import { test, expect } from '@playwright/test';
/**
 * Two-client real-time sync smoke test:
 *  - open two browser contexts on the same board URL
 *  - client A creates/edits a shape
 *  - assert the change appears for client B
 * Also assert NO outbound requests leave the company host (egress allow-list).
 */
test('edit from A appears for B', async ({ browser }) => {
  const a = await browser.newContext(); const b = await browser.newContext();
  const pa = await a.newPage(); const pb = await b.newPage();
  // Egress guard: fail if the app contacts anything outside the allow-list.
  const allow = (process.env.WB_ALLOWED_EGRESS ?? 'localhost,127.0.0.1').split(',');
  for (const p of [pa, pb]) p.on('request', (r) => {
    const host = new URL(r.url()).hostname;
    expect(allow.some(h => host.includes(h)), `unexpected egress to ${host}`).toBeTruthy();
  });
  await pa.goto('http://localhost:5173/?board=e2e');
  await pb.goto('http://localhost:5173/?board=e2e');
  // TODO: create a sticky in pa; assert it renders in pb within a timeout.
});

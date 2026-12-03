import { expect, expectNoHorizontalScroll, test } from './helpers';

// Nightly app updates (docs/nightly-updates.md): Settings → General → App updates. The e2e server is no background
// service, so the real answer is "Needs the background service"; the service state is answered in the browser.
test('App updates: needs the service here; with the service, turn nightly on and pick the hour', async ({
  page,
}, info) => {
  await page.goto('/admin/settings');
  const card = page.getByTestId('app-updates-settings');
  await expect(card).toContainText('Needs the background service');
  await expect(card.getByRole('switch', { name: 'Install updates every night' })).toBeDisabled();
  await expectNoHorizontalScroll(page, `app updates blocked ${info.project.name}`);

  let saved: unknown = null;
  const status = {
    enabled: false,
    time: '03:00',
    timeZone: 'Asia/Kuala_Lumpur',
    currentVersion: '0.1.97',
    blocked: null,
    available: '0.2.0',
    nextAt: null as string | null,
    waiting: null,
    last: null,
    onThisComputer: true,
  };
  await page.route('**/api/app-updates', async (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON();
      Object.assign(status, saved as object, { nextAt: '2026-12-03T18:00:00.000Z' });
    }
    await route.fulfill({ json: status });
  });
  await page.reload();
  await expect(card).toContainText('0.2.0 is ready to install');
  await card.getByRole('switch', { name: 'Install updates every night' }).click();
  await card.getByTestId('app-updates-time').click();
  await page.getByRole('option', { name: '02:00' }).click();
  await card.getByTestId('app-updates-save').click();
  await expect(card.getByTestId('app-updates-next')).toContainText('Next install: 0.2.0');
  expect(saved).toEqual({ enabled: true, time: '02:00' });
  await expectNoHorizontalScroll(page, `app updates on ${info.project.name}`);
});

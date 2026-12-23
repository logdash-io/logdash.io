import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

const API_URL = process.env.PLAYWRIGHT_API_URL ?? 'http://localhost:3000';
const ACCESS_TOKEN_COOKIE = 'logdash_access_token_v0';
const CLAIMED_USER = {
  id: '000000000000000000000001',
  tier: 'free',
  accountClaimStatus: 'claimed',
  termsAcceptedAt: new Date(0).toISOString(),
  onboardingCompletedAt: null,
};

function signInCard(page: Page, name = 'Welcome back'): Locator {
  return page.getByRole('dialog', { name });
}

function fullScreenFrame(page: Page): Locator {
  return page.locator('#hero-showcase:modal');
}

function logIn(page: Page): Locator {
  return page.locator('nav').getByRole('link', { name: 'Log in' });
}

async function openLanding(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

async function installSession(context: BrowserContext): Promise<string> {
  const response = await context.request.post(`${API_URL}/users/anonymous`, {
    data: { clusterName: 'acme.test' },
  });
  const { token, cluster } = (await response.json()) as {
    token: string;
    cluster: { id: string };
  };

  await context.addCookies([
    {
      name: ACCESS_TOKEN_COOKIE,
      value: token,
      domain: 'localhost',
      path: '/app',
    },
  ]);

  return cluster.id;
}

async function answerPopup(page: Page, result: string): Promise<void> {
  await page.route('**/app/api/auth/oauth-start', (route) =>
    route.fulfill({ json: { url: `/app/auth/popup?${result}` } }),
  );
  await page.route('**/app/api/auth/session', (route) =>
    route.fulfill({ json: { user: CLAIMED_USER } }),
  );
}

test('Log in on the home page opens over the full-screen dashboard and Escape puts it all back', async ({
  page,
}) => {
  await openLanding(page, '/');
  const title = await page.title();

  await logIn(page).click();

  await expect(signInCard(page)).toBeVisible();
  await expect(signInCard(page)).toBeFocused();
  await expect
    .poll(() => fullScreenFrame(page).boundingBox())
    .toEqual({ x: 0, y: 0, ...page.viewportSize()! });
  await expect(page).toHaveURL('/');
  await expect(page).toHaveTitle(title);

  await page.keyboard.press('Escape');

  await expect(signInCard(page)).toHaveCount(0);
  await expect(fullScreenFrame(page)).toHaveCount(0);
  await expect(logIn(page)).toBeFocused();
});

test('Log in on another landing page keeps that page and its scroll', async ({
  page,
}) => {
  await openLanding(page, '/pricing');
  await page.evaluate(() => window.scrollTo(0, 400));

  await logIn(page).click();

  await expect(signInCard(page)).toBeVisible();
  await expect
    .poll(() => fullScreenFrame(page).boundingBox())
    .toEqual({ x: 0, y: 0, ...page.viewportSize()! });
  await expect(page).toHaveURL('/pricing');

  await signInCard(page).getByRole('button', { name: 'Close' }).click();

  await expect(page.locator('#hero-showcase')).toHaveCount(0);
  await expect(logIn(page)).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(400);
});

for (const path of ['/', '/pricing']) {
  test(`New here? leads from ${path} to the URL field`, async ({ page }) => {
    await openLanding(page, path);
    await logIn(page).click();
    await signInCard(page)
      .getByRole('link', { name: 'New here? Start with your website URL' })
      .click();

    await expect(page).toHaveURL('/#hero-url-input');
    await expect(fullScreenFrame(page)).toHaveCount(0);
    await expect(page.locator('#hero-url-input')).toBeFocused();
  });
}

test('signing in opens the real dashboard without a page load', async ({
  page,
  context,
}) => {
  const clusterId = await installSession(context);
  await answerPopup(page, 'status=ok');
  await openLanding(page, '/pricing');
  await page.evaluate(() => Object.assign(window, { samePage: true }));

  await logIn(page).click();

  const popup = page.waitForEvent('popup');
  await signInCard(page)
    .getByRole('button', { name: 'Continue with GitHub' })
    .click();
  await popup;

  await expect(signInCard(page).getByText('You are in')).toBeVisible();
  await page.waitForURL(new RegExp(`/app/domains(/${clusterId}|$)`));
  await expect(signInCard(page)).toHaveCount(0);
  await expect(page.getByText('acme.test').first()).toBeVisible();
  expect(await page.evaluate(() => 'samePage' in window)).toBe(true);
});

test('a sign-in that fails says so on the card and can be tried again', async ({
  page,
}) => {
  await answerPopup(page, 'status=error&reason=login-failed');
  await openLanding(page, '/');
  await logIn(page).click();

  const card = signInCard(page);
  await card.getByRole('button', { name: 'Continue with Google' }).click();

  await expect(card.getByRole('alert')).toHaveText(
    'Signing in did not go through. Try again.',
  );
  await expect(
    card.getByRole('button', { name: 'Continue with Google' }),
  ).toBeEnabled();
});

test('only the provider that signed in last carries the mark', async ({
  page,
  context,
}) => {
  const card = signInCard(page);
  const github = card.getByRole('button', { name: 'Continue with GitHub' });
  const google = card.getByRole('button', { name: 'Continue with Google' });

  await openLanding(page, '/pricing');
  await logIn(page).click();
  await expect(google).toBeVisible();
  await expect(card.getByText('Last used')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  await context.addCookies([
    {
      name: 'logdash_last_provider',
      value: 'google',
      domain: 'localhost',
      path: '/',
    },
  ]);
  await logIn(page).click();

  await expect(google).toContainText('Last used');
  await expect(github).not.toContainText('Last used');
});

test('a blocked sign-in window falls back to the same tab', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.route('**/app/api/auth/oauth-start', (route) =>
    route.fulfill({ json: { url: '/provider' } }),
  );
  await page.route('**/provider', (route) =>
    route.fulfill({ contentType: 'text/html', body: 'Provider' }),
  );
  await openLanding(page, '/pricing');
  await logIn(page).click();

  const start = page.waitForRequest('**/app/api/auth/oauth-start');
  await signInCard(page)
    .getByRole('button', { name: 'Continue with GitHub' })
    .click();

  const body = (await start).postDataJSON() as { popup?: boolean };
  expect(body).toMatchObject({
    provider: 'github',
    flow: 'login',
    next_url: '/app/domains',
  });
  expect(body.popup).toBeFalsy();
  await expect(page).toHaveURL('/provider');
});

test('Reopen brings back a closed sign-in window and Cancel closes it', async ({
  page,
  context,
}) => {
  await page.route('**/app/api/auth/oauth-start', (route) =>
    route.fulfill({ json: { url: '/provider' } }),
  );
  await context.route('**/provider', (route) =>
    route.fulfill({ contentType: 'text/html', body: 'Provider' }),
  );
  await openLanding(page, '/pricing');
  await logIn(page).click();

  const card = signInCard(page);
  const github = card.getByRole('button', { name: 'Continue with GitHub' });
  const first = page.waitForEvent('popup');
  await github.click();
  await (await first).waitForURL('**/provider');
  await (await first).close();

  const second = page.waitForEvent('popup');
  await card.getByRole('button', { name: 'Reopen' }).click();
  const popup = await second;
  await popup.waitForURL('**/provider');

  const closed = popup.waitForEvent('close');
  await card.getByRole('button', { name: 'Cancel' }).click();
  await closed;
  await expect(github).toBeVisible();
});

test('a claim link inside the app opens over the dashboard it claims', async ({
  page,
  context,
}) => {
  const clusterId = await installSession(context);
  await page.goto(`/app/domains/${clusterId}/uptime`);
  await page.waitForLoadState('networkidle');
  const path = new URL(page.url()).pathname;

  await page.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/app/auth?flow=claim&tier=pro';
    link.textContent = 'Claim link';
    document.querySelector('main')!.append(link);
    link.click();
  });

  const card = signInCard(page, 'Keep your dashboard');
  await expect(card).toBeVisible();
  await expect(card).toContainText('then start your Pro trial.');
  expect(new URL(page.url()).pathname).toBe(path);

  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
});

test('the /app/auth address shows the same card with the reason it was opened', async ({
  page,
}) => {
  await page.goto('/app/auth?flow=claim&error=project-limit');

  const card = signInCard(page, 'Keep your dashboard');
  await expect(card.getByRole('alert')).toContainText(
    'That account has reached its service limit.',
  );

  await card.getByRole('link', { name: 'Back to site' }).click();
  await expect(page).toHaveURL('/');
});

import { expect, request, test as base, type Page } from "@playwright/test";

import { CSRF_HEADERS, SIGNED_OUT, signIn } from "./auth";
import { startDroppableProxy, type DroppableProxy } from "./droppable-proxy";

const NOTICE = "Connection lost. Reconnecting…";

/** Resolves once the app has asked for the auth status in vain. */
function failedStatusCheck(page: Page) {
  return page.waitForEvent("requestfailed", (r) => r.url().endsWith("/api/v1/auth/status"));
}

const test = base.extend<{ upstream: string; link: DroppableProxy }>({
  upstream: async ({ baseURL }, provide) => {
    if (!baseURL) throw new Error("reconnect.spec.ts needs a baseURL");
    await provide(baseURL);
  },
  link: async ({ upstream }, provide) => {
    const link = await startDroppableProxy(upstream);
    await provide(link);
    await link.drop();
  },
});

test("a dropped connection keeps the page, its dialog and typed text, then reconnects by itself", async ({
  page,
  link,
}) => {
  await page.goto(`${link.url}/settings`);
  const lookback = page.getByRole("spinbutton", { name: "Activity history window (days)" });
  await expect(lookback).toBeVisible();
  const edited = String(Number(await lookback.inputValue()) + 1);
  await lookback.fill(edited);
  await page
    .getByTestId("connection-status-garmin-connect")
    .getByRole("button")
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Manage Garmin" });
  const email = dialog.getByLabel("Garmin email");
  await email.fill("typed-before-the-drop@example.com");

  const unanswered = failedStatusCheck(page);
  await link.drop();
  await unanswered;

  await expect(email).toHaveValue("typed-before-the-drop@example.com");
  await expect(page.getByText(NOTICE)).toBeVisible();
  await expect(email).toHaveValue("typed-before-the-drop@example.com");
  await page.screenshot({ path: `test-results/reconnect-${test.info().project.name}.png` });

  const refreshed = page.waitForResponse((r) => r.url().includes("/api/v1/settings") && r.ok(), {
    timeout: 20_000,
  });
  await link.restore();
  await refreshed;

  await expect(page.getByText(NOTICE)).toBeHidden();
  await expect(email).toHaveValue("typed-before-the-drop@example.com");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(lookback).toHaveValue(edited);
});

test("every page still opens during an outage", async ({ page, link }) => {
  await page.goto(`${link.url}/?status=all`);
  await expect(page.getByRole("heading", { level: 1, name: "Activities" })).toBeVisible();
  // React Router reloads the page when a route's file is missing, so each has to be here already.
  for (const file of ["hevy-", "hevy-mappings-", "hevy-mapping-", "settings-", "activity-detail-"]) {
    await expect
      .poll(() =>
        page.evaluate(
          (prefix) =>
            performance
              .getEntriesByType("resource")
              .some((entry) => entry.name.includes(`/assets/${prefix}`)),
          file,
        ),
      )
      .toBe(true);
  }

  const unanswered = failedStatusCheck(page);
  await link.drop();
  await unanswered;

  const activity = page.getByRole("link", { name: "Strength workout #3" }).first();
  await activity.click();
  await expect(page.getByRole("dialog", { name: "Strength workout #3" })).toBeVisible();
  await page.keyboard.press("Escape");
  const nav = page.getByRole("navigation", { name: "Primary" });
  await nav.getByRole("link", { name: "Hevy" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Hevy" })).toBeVisible();
  await page.getByRole("link", { name: "Exercise mappings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Exercise mapping" })).toBeVisible();
  await nav.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: "Activity history window (days)" })).toBeVisible();
});

test("a first load that cannot reach the server shows the error card and recovers without a click", async ({
  page,
}) => {
  await page.route("**/api/**", (route) => route.abort("connectionrefused"));
  await page.goto("/hevy");

  const card = page.getByRole("alert").filter({ hasText: "Couldn’t reach ActivSync" });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.screenshot({
    path: `test-results/reconnect-first-load-${test.info().project.name}.png`,
  });

  await page.unroute("**/api/**");

  await expect(page.getByRole("heading", { level: 1, name: "Hevy" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(card).toBeHidden();
});

test.describe("with a session of its own", () => {
  test.use({ storageState: SIGNED_OUT });

  test("a session that ended during the outage goes to login", async ({ page, link, upstream }) => {
    // Cookies ignore the port, so signing in on the server covers the proxy too.
    await signIn(page, "/hevy");
    const elsewhere = await request.newContext({
      baseURL: upstream,
      storageState: await page.context().storageState(),
    });
    await page.goto(`${link.url}/hevy`);
    await expect(page.getByRole("heading", { level: 1, name: "Hevy" })).toBeVisible();

    const unanswered = failedStatusCheck(page);
    await link.drop();
    await unanswered;
    const logout = await elsewhere.post("/api/v1/auth/logout", {
      headers: { ...CSRF_HEADERS, Origin: upstream },
    });
    expect(logout.ok()).toBeTruthy();
    await elsewhere.dispose();
    await link.restore();

    await expect(page).toHaveURL(/\/login\?next=%2Fhevy$/, { timeout: 20_000 });
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  });
});

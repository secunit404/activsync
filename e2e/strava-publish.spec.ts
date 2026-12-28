import type { Page } from "@playwright/test";

import { test, expect } from "./fixtures";

// The tests below need the connections the first one makes. No retries: a
// retry re-runs the group from the first test against a server the failed
// attempt already connected and published on, so it can only fail, and its
// errors bury the one that matters.
test.describe.configure({ mode: "serial", retries: 0 });

// The seeded e2e DB never sets `strava_tokens` or `garmin_credentials_verified`
// (see `rust/src/seed.rs` — it inserts activity rows directly,
// bypassing the sync path entirely), so every publish control starts
// disabled and no other e2e spec exercises a successful publish. Both
// connections are reachable through the real Settings form in mock mode —
// no backdoor needed:
//   - Garmin: `POST /api/v1/settings/garmin/reconnect` accepts any password
//     other than the literal string "mfa" (`mock::begin_garmin_login`), the
//     same hook e2e/setup.spec.ts already relies on.
//   - Strava: the "Connect with Strava" button saves the credentials via
//     `PUT /api/v1/settings/strava-credentials`, then follows the authorize
//     URL `POST /api/v1/settings/strava/authorize` issues. In mock mode
//     `FakeStravaClient.authorize_url` loops straight back to our own
//     `/strava/callback` with a placeholder code instead of pointing at
//     strava.com (see `rust/src/mock.rs`), so the whole OAuth round trip
//     completes locally and lands back on /settings — a real page
//     navigation Playwright follows like any other.
//
// "Saturday ride #2" (offset 0, variant 1 in rust/src/seed.rs) is the seed's
// second-newest activity — always on page 1 — and, unlike "Morning run #1"
// (used by e2e/smoke.spec.ts and e2e/overlay.spec.ts), its exact suffixed
// title appears nowhere else in the 36-row seed, so selecting it can't
// collide with another spec's row or trip Playwright's strict mode.
//
// This spec mutates the same kind of global, persisted state as
// e2e/hevy-queue.spec.ts and e2e/backfill.spec.ts (connection state, plus
// the published activity's status) and needs the same isolation:
// playwright.config.ts matches this file only from the dedicated
// `strava-publish` project, which runs after `hevy-backfill` and before
// the three main viewport projects (which `testIgnore` it) even start.
test("connecting Strava in mock mode and publishing an activity succeeds end to end", async ({
  page,
}) => {
  await page.goto("/settings");

  // Garmin must also read as connected — `require_publish_connections`
  // (rust/src/routes.rs) 409s a publish unless both services are connected, even
  // though the bulk action bar's own `publishDisabled` only looks at Strava.
  // Both dialogs' triggers keep showing "Reconnect"/"Connect" the whole
  // time they're open (that text only flips once the mutation succeeds and
  // the connection query refetches), so the in-dialog buttons below are
  // scoped to the dialog itself — an unscoped query would strict-mode-fail
  // on trigger + in-dialog button sharing the same accessible name.
  const garminStatus = page.getByTestId("connection-status-garmin-connect");
  await garminStatus.getByRole("button", { name: "Reconnect" }).click();
  const garminDialog = page.getByRole("dialog", { name: "Manage Garmin" });
  await garminDialog.getByLabel("Garmin email").fill("athlete@example.com");
  // `exact` because the field now has a `Hint` beside it (ui/hint.tsx) named
  // "About Garmin password", and Playwright's `getByLabel` matches substrings
  // by default — without this the locator is ambiguous between the two.
  await garminDialog
    .getByLabel("Garmin password", { exact: true })
    .fill("mock-garmin-password");
  await garminDialog.getByRole("button", { name: "Reconnect", exact: true }).click();
  await expect(
    page.getByText("Garmin reconnected and catch-up sync started."),
  ).toBeVisible();

  const stravaStatus = page.getByTestId("connection-status-strava");
  await stravaStatus.getByRole("button", { name: "Connect" }).click();
  const stravaDialog = page.getByRole("dialog", { name: "Manage Strava" });
  await stravaDialog.getByLabel("Strava client ID").fill("mock-strava-client-id");
  await stravaDialog
    .getByLabel("Strava client secret")
    .fill("mock-strava-client-secret");
  await stravaDialog.getByRole("button", { name: "Connect with Strava" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(stravaStatus.getByText("Connected", { exact: true })).toBeVisible();

  // All, not the default Needs review view: once published, the row leaves
  // the review list, and the assertion below follows it to PUBLISHED.
  await page.goto("/?status=all");
  const row = page
    .getByTestId("activities-table")
    .locator("tr", { hasText: "Saturday ride #2" });
  await row.getByRole("checkbox", { name: "Select Saturday ride #2" }).check();

  const bulkActionBar = page.getByTestId("bulk-action-bar");
  await expect(bulkActionBar).toContainText("1 selected");
  await bulkActionBar.getByRole("button", { name: /^Publish/ }).click();

  const toastRegion = page.getByRole("status", { name: /notifications/i });
  await expect(toastRegion).toContainText("Publishing Saturday ride #2 to Strava…");
  await expect(row.getByText("PUBLISHING…", { exact: true })).toBeVisible();
  // The server sends it once the 5s undo window has elapsed.
  await expect(toastRegion).toContainText(/Published 1 activity to Strava/i, {
    timeout: 15_000,
  });
  await expect(row.getByText("PUBLISHED", { exact: true })).toBeVisible();
});

async function serverActivity(page: Page, title: string) {
  const response = await page.request.get("/api/v1/activities?pageSize=100");
  const { items } = (await response.json()) as {
    items: { title: string; publishStatus: string; publishPhase: string | null }[];
  };
  return items.find((item) => item.title === title);
}

function tableRow(page: Page, title: string) {
  return page.getByTestId("activities-table").locator("tr", { hasText: title });
}

test("Publish closes the detail view, leaving one Undo and focus on the row", async ({ page }) => {
  const link = page.getByRole("link", { name: "Rowing intervals #1", exact: true });
  await link.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Publish to Strava" })
    .locator("visible=true")
    .click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/\?status=all$/);
  await expect(link).toBeFocused();
  await expect(
    tableRow(page, "Rowing intervals #1").getByText("PUBLISHING…", { exact: true }),
  ).toBeVisible();
  const undo = page.getByRole("button", { name: /^Undo/ });
  await expect(undo).toHaveCount(1);
  await undo.click();
  await expect(page.getByRole("status", { name: /notifications/i })).toContainText("Not published");
});

test("a publish still goes through when the page is reloaded inside the undo window", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Forest trail run #2", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Publish to Strava" }).locator("visible=true").click();
  await expect(page.getByRole("status", { name: /notifications/i })).toContainText(
    "Publishing Forest trail run #2 to Strava…",
  );

  await page.reload();
  await page.getByRole("link", { name: "Forest trail run #2", exact: true }).click();

  const statusLine = dialog.getByTestId("activity-status-line");
  await expect(statusLine).toContainText("PUBLISHING…");
  await expect(statusLine).toContainText("PUBLISHED", { timeout: 15_000 });
  await expect(statusLine).not.toContainText("PUBLISHING…");
  expect((await serverActivity(page, "Forest trail run #2"))?.publishStatus).toBe("published");
});

test("Undo inside the window sends nothing", async ({ page }) => {
  const row = tableRow(page, "Indoor bike #2");
  await row.getByRole("checkbox", { name: "Select Indoor bike #2" }).check();
  await page.getByTestId("bulk-action-bar").getByRole("button", { name: /^Publish/ }).click();
  const toastRegion = page.getByRole("status", { name: /notifications/i });
  await expect(row.getByText("PUBLISHING…", { exact: true })).toBeVisible();

  await toastRegion.getByRole("button", { name: "Undo" }).click();

  await expect(toastRegion).toContainText("Not published");
  // Past the deadline the server would have sent it, had the undo not held.
  await page.waitForTimeout(6_000);
  await expect(row.getByText("PENDING", { exact: true })).toBeVisible();
  const activity = await serverActivity(page, "Indoor bike #2");
  expect(activity?.publishStatus).toBe("pending");
  expect(activity?.publishPhase).toBeNull();
});

test("a publish still goes through after the page is closed inside the undo window", async ({
  page,
  context,
}) => {
  await page.getByRole("link", { name: "Mountain hike #3", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Publish to Strava" })
    .locator("visible=true")
    .click();
  await expect(page.getByRole("status", { name: /notifications/i })).toContainText(
    "Publishing Mountain hike #3 to Strava…",
  );

  await page.close();
  const later = await context.newPage();
  await later.waitForTimeout(6_000);
  await later.goto("/?status=all");

  await expect(tableRow(later, "Mountain hike #3").getByText("PUBLISHED", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  expect((await serverActivity(later, "Mountain hike #3"))?.publishStatus).toBe("published");
});

async function tableLayout(page: Page) {
  return page.getByTestId("activities-table").evaluate(async (table) => {
    // Each navigation fetches JetBrains Mono again, and only once the table
    // renders. Measured before it lands, the mono columns are still in the
    // fallback font and every column shifts when it swaps in.
    await document.fonts.ready;
    return {
      columns: [...table.querySelectorAll("thead th")].map((th) => th.getBoundingClientRect().width),
      rows: [...table.querySelectorAll("tbody tr")].map((tr) => tr.getBoundingClientRect().height),
    };
  });
}

// Narrow enough that a row's reason wraps under its pill, which is where
// dropping the reason while publishing used to shrink the row.
test("publishing and undoing leave the table layout as it was", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  // Held, not Needs review: once Strava is connected the background check
  // can turn seeded published rows into Missing mid-test, adding rows.
  await page.goto("/?status=held");
  const row = tableRow(page, "Mountain hike #1");
  await expect(row.getByText("Older activity found after a reconnect")).toBeVisible();
  const before = await tableLayout(page);

  await row.getByRole("checkbox", { name: "Select Mountain hike #1" }).check();
  await page.getByTestId("bulk-action-bar").getByRole("button", { name: /^Publish/ }).click();
  await expect(row.getByText("PUBLISHING…", { exact: true })).toBeVisible();
  expect(await tableLayout(page)).toEqual(before);

  await page.getByRole("status", { name: /notifications/i }).getByRole("button", { name: "Undo" }).click();
  await expect(row.getByText("HELD", { exact: true })).toBeVisible();
  expect(await tableLayout(page)).toEqual(before);
});

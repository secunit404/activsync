import { test, expect, type APIRequestContext } from "@playwright/test";

import { CSRF_HEADERS } from "./auth";

// This spec starts at /setup, not /, so it doesn't use the seeded
// `fixtures.ts` (which navigates to / and waits on /api/v1/activities) —
// import straight from @playwright/test instead.
//
// The shared dev-mock E2E server always boots already onboarded (see
// rust/src/main.rs's ACTIVSYNC_DEV_E2E_ONBOARDED, set by `npm run dev:e2e`), so on
// its own /setup shows the "you're all set" screen and POST /setup/garmin
// 409s — there is no way to reach the wizard's Garmin step against that
// state. The mock-only POST /api/v1/dev/onboarding-state endpoint
// (rust/src/settings_routes.rs) flips `initial_sync_done` off for the duration
// of this test and back on afterwards, and playwright.config.ts runs this
// file, alone, before any other spec (see the `setup-*` projects and their
// `dependencies` chain) so the flip never races another spec's assumption
// that the server stays onboarded.
//
// rust/src/mock.rs already has a real MFA trigger for exactly this: any Garmin
// password other than the literal string "mfa" succeeds immediately, and
// "mfa" simulates Garmin demanding a verification code — so this spec uses
// that existing hook rather than inventing a new one.

// `page.request` shares the page's signed-in cookies (the project's
// storageState); the standalone `request` fixture would be signed out.
async function resetOnboarding(request: APIRequestContext) {
  const response = await request.post("/api/v1/dev/onboarding-state", {
    headers: CSRF_HEADERS,
    data: { complete: false },
  });
  expect(response.ok()).toBeTruthy();
}

async function restoreOnboarding(request: APIRequestContext) {
  const response = await request.post("/api/v1/dev/onboarding-state", {
    headers: CSRF_HEADERS,
    data: { complete: true },
  });
  expect(response.ok()).toBeTruthy();
}

// Every test here changes the one shared server, so they take turns.
test.describe.configure({ mode: "default" });

test("wizard reaches the MFA step and presents correctly", async ({ page }) => {
  const request = page.request;
  await resetOnboarding(request);
  try {
    await page.goto("/setup");
    await page.getByLabel("Email").fill("athlete@example.com");
    await page.getByLabel("Password").fill("mfa");
    await page.getByRole("button", { name: /connect/i }).click();
    await expect(page.getByRole("dialog", { name: /verification/i })).toBeVisible();
    await expect(page.getByRole("textbox", { name: /digit 1/i })).toBeFocused();
  } finally {
    await restoreOnboarding(request);
  }
});

// The mock's "000000" is a code Garmin refuses.
test("a wrong Garmin code in the wizard shows an error and keeps the code", async ({ page }) => {
  const request = page.request;
  await resetOnboarding(request);
  try {
    await page.goto("/setup");
    await page.getByLabel("Email").fill("athlete@example.com");
    await page.getByLabel("Password").fill("mfa");
    await page.getByRole("button", { name: /connect/i }).click();
    const dialog = page.getByRole("dialog", { name: /verification/i });
    await dialog.getByRole("textbox", { name: /digit 1/i }).pressSequentially("000000");
    // Keyboard, because on a phone the "code sent" toast covers this button.
    await dialog.getByRole("button", { name: "Verify" }).press("Enter");

    await expect(dialog.getByRole("alert")).toContainText("Invalid MFA code");
    await expect(page).toHaveURL(/\/setup$/);
    await expect(dialog.getByRole("textbox", { name: /digit 6/i })).toHaveValue("0");
    await expect(dialog.getByRole("button", { name: "Verify" })).toBeEnabled();
  } finally {
    await restoreOnboarding(request);
  }
});

// Here rather than in a spec of its own: a pending code opens the Garmin
// dialog on every Settings page, so nothing else may run beside it. It ends
// without connecting Garmin, which strava-publish.spec.ts does for real.
test("a wrong Garmin code in Settings shows an error and keeps the code", async ({ page }) => {
  try {
    await page.goto("/settings");
    await page
      .getByTestId("connection-status-garmin-connect")
      .getByRole("button", { name: "Reconnect" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Manage Garmin" });
    await dialog.getByLabel("Garmin email").fill("athlete@example.com");
    await dialog.getByLabel("Garmin password", { exact: true }).fill("mfa");
    await dialog.getByRole("button", { name: "Reconnect" }).click();
    const code = dialog.getByLabel("Verification code");
    await code.fill("000000");
    await code.press("Enter");

    await expect(dialog.getByRole("alert")).toContainText("Invalid MFA code");
    await expect(page).toHaveURL(/\/settings$/);
    await expect(code).toHaveValue("000000");
    await expect(dialog.getByRole("button", { name: "Verify code" })).toBeEnabled();

    await dialog.getByRole("button", { name: "Cancel verification" }).click();
    await expect(dialog).toBeHidden();
  } finally {
    await restoreOnboarding(page.request);
  }
});

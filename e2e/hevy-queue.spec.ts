import type { Page } from "@playwright/test";

import { test, expect } from "./fixtures";
import { reportBroken } from "./broken-connections";

// The seeded e2e DB has no `hevy_api_key`, so Hevy starts disconnected (see
// `rust/src/hevy_seed.rs` — it seeds Hevy *workouts* unconditionally,
// but never the API key that gates `/hevy`'s connected view). Reaching the
// sync queue's Skip flow therefore requires connecting Hevy first, through
// the real Settings form — `save_hevy_credentials` accepts any non-empty
// key in mock mode (`rust/src/mock.rs`), so this is a legitimate
// user path, not a backdoor into the seeded data.
//
// This spec performs real, persisted mutations (connecting Hevy, then
// skipping "Ring circuit (Hevy)") against the shared e2e server/DB every
// project points at. Isolation is enforced by playwright.config.ts, not by
// a project-name check here: this file is matched only by the dedicated
// `hevy-queue` project, which runs alone — after the setup-* chain
// confirms onboarding is stable, before `hevy-backfill`, and before the
// three main viewport projects even start (they `testIgnore` this file
// entirely). One end-to-end pass is what the coverage requirement asks
// for, and running it under any other project would either duplicate the
// mutation or race it against e2e/backfill.spec.ts's own Hevy-connect step.
//
// Serial: the merge tests below rely on the skip test having connected Hevy.
test.describe.configure({ mode: "serial" });

test("skip: cancelling leaves the workout queued, confirming skips it — via the real dialog, not window.confirm", async ({
  page,
}) => {
  await page.goto("/settings");
  await page
    .getByTestId("connection-status-hevy")
    .getByRole("button", { name: "Connect" })
    .click();
  await page.getByLabel("Hevy API key").fill("mock-hevy-key");
  await page.getByRole("button", { name: "Connect Hevy" }).click();
  await expect(page.getByText("Hevy connected.")).toBeVisible();

  await page.goto("/hevy");
  await expect(page.getByText("Ring circuit (Hevy)")).toBeVisible();

  // Scoped to the one row this test acts on. Skip is offered by every queue
  // row that has a decision pending — the seeded queue also holds an
  // awaiting-match workout ("Leg day (Hevy)") with its own Skip — so a
  // page-wide locator matches more than one button and is ambiguous about
  // which workout is being skipped. The row survives the skip: it moves into
  // the Skipped group, still carrying this title.
  const row = page.getByRole("listitem").filter({ hasText: "Ring circuit (Hevy)" });

  // Cancel: the previously-native `window.confirm()` would have hung
  // Playwright's CDP browser here — this dialog does not.
  await row.getByRole("button", { name: "Skip Ring circuit (Hevy)", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Skip this workout?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription("Ring circuit (Hevy) will not be synced. You can unskip it later.");

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Ring circuit (Hevy)")).toBeVisible();
  await expect(row.getByRole("button", { name: "Unskip Ring circuit (Hevy)" })).not.toBeVisible();

  // Confirm: the destructive action actually runs.
  await row.getByRole("button", { name: "Skip Ring circuit (Hevy)", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "Skip this workout?" })
    .getByRole("button", { name: "Skip", exact: true })
    .click();

  await expect(page.getByText(/^Skipped .+\.$/)).toBeVisible();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(row.getByRole("button", { name: "Unskip Ring circuit (Hevy)" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Skip Ring circuit (Hevy)", exact: true })).not.toBeVisible();
});

// "Leg day (Hevy)" is the seeded awaiting-match workout. The mock server
// applies a decision with the mock's Hevy apply once the 5s undo window
// passes. The undo test runs first and leaves the workout awaiting a
// decision; the apply test then consumes it.
test.describe("merge undo window", () => {
  test.describe.configure({ mode: "serial" });

  const row = (page: Page) => page.getByRole("listitem").filter({ hasText: "Leg day (Hevy)" });
  // Strava is still disconnected at this point in the run, which would
  // disable Publish on its own.
  const openMatchedActivity = async (page: Page) => {
    await reportBroken(page, []);
    await page.goto("/?status=all");
    await page
      .getByRole("link", { name: "Strength (watch)", exact: true })
      .locator("visible=true")
      .click();
  };

  test("Merge then Undo leaves the workout awaiting a decision", async ({ page }) => {
    await page.goto("/hevy");
    const leg = row(page);

    await leg.getByRole("button", { name: "Merge Leg day (Hevy)" }).click();
    await expect(page.getByText("Merging Leg day (Hevy) into Garmin…")).toBeVisible();
    await expect(leg.getByText("Applying shortly")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Undo/ })).toHaveCount(1);
    await expect(leg.getByRole("button", { name: "Merge Leg day (Hevy)" })).toHaveCount(0);

    await page.getByRole("button", { name: "Undo", exact: true }).click();

    await expect(page.getByText("Not changed")).toBeVisible();
    await expect(page.getByText("Garmin was left as it was.")).toBeVisible();
    await expect(leg.getByRole("button", { name: "Merge Leg day (Hevy)" })).toBeVisible();
    await page.waitForTimeout(6000);
    await expect(leg.getByRole("button", { name: "Merge Leg day (Hevy)" })).toBeVisible();
  });

  test("after a reload inside the window there is no toast, so the row offers Undo", async ({
    page,
  }) => {
    await page.goto("/hevy");
    const leg = row(page);

    await leg.getByRole("button", { name: "Merge Leg day (Hevy)" }).click();
    await expect(page.getByText("Merging Leg day (Hevy) into Garmin…")).toBeVisible();
    await page.reload();
    await leg.getByRole("button", { name: "Undo Leg day (Hevy)" }).click();

    await expect(page.getByText("Not changed")).toBeVisible();
    await expect(leg.getByRole("button", { name: "Merge Leg day (Hevy)" })).toBeVisible();
  });

  for (const [device, viewport] of [
    ["phone", { width: 412, height: 839 }],
    ["tablet", { width: 834, height: 1112 }],
    ["desktop", { width: 1280, height: 800 }],
  ] as const) {
    test(`the matched activity says it waits for the decision and links to it (${device})`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await openMatchedActivity(page);
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByTestId("activity-status-line")).toHaveText(
        "PENDINGWaiting for you to choose how to apply its Hevy workout.",
      );
      const publish = dialog
        .getByRole("button", { name: "Publish to Strava" })
        .locator("visible=true");
      await expect(publish).toBeDisabled();
      await expect(publish).toHaveAccessibleDescription("Review the Hevy match to publish.");

      await dialog.getByRole("link", { name: "Review the Hevy match" }).click();
      await expect(page).toHaveURL(/\/hevy$/);
      await expect(
        row(page).getByRole("button", { name: "Merge Leg day (Hevy)" }),
      ).toBeVisible();
    });
  }

  test("Merge, left alone past the window, is applied and the row leaves awaiting", async ({
    page,
  }) => {
    await page.goto("/hevy");
    const leg = row(page);

    await leg.getByRole("button", { name: "Merge Leg day (Hevy)" }).click();
    await expect(leg.getByText("Applying shortly")).toBeVisible();

    await expect(page.getByText("Merged Leg day (Hevy).")).toBeVisible({ timeout: 15_000 });
    await expect(leg.getByRole("button", { name: "Merge Leg day (Hevy)" })).toHaveCount(0);
    await expect(leg.getByRole("button", { name: "Undo Leg day (Hevy)" })).toHaveCount(0);
  });

  test("the matched activity can be published once the match is applied", async ({ page }) => {
    await openMatchedActivity(page);
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("activity-status-line")).toContainText(
      "Publishes to Strava automatically",
    );
    await expect(
      dialog.getByRole("button", { name: "Publish to Strava" }).locator("visible=true"),
    ).toBeEnabled();
  });
});

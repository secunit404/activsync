import type { Dialog, Page } from "@playwright/test";

import { test, expect } from "./fixtures";

const ACTIVITY_NAME = "Morning run #1";

const question = (page: Page) =>
  page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
const keepEditing = (page: Page) => page.getByRole("button", { name: "Keep editing" }).click();
const discard = (page: Page) => page.getByRole("button", { name: "Discard changes" }).click();
const historyWindow = (page: Page) =>
  page.getByRole("spinbutton", { name: "Activity history window (days)" });

function collectBrowserQuestions(page: Page) {
  const types: string[] = [];
  page.on("dialog", (dialog: Dialog) => {
    types.push(dialog.type());
    void dialog.accept();
  });
  return types;
}

async function editHistoryWindow(page: Page) {
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(historyWindow(page)).toBeVisible();
  const edited = String(Number(await historyWindow(page).inputValue()) + 1);
  await historyWindow(page).click();
  await historyWindow(page).fill(edited);
  await expect(page.getByTestId("settings-footer")).toHaveAttribute("data-dirty", "true");
  return edited;
}

async function editTitle(page: Page) {
  await page.getByRole("link", { name: ACTIVITY_NAME, exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const title = page.getByLabel("Title");
  await title.click();
  await title.fill("Typed but not saved");
  return title;
}

test("leaving Settings through a tab or Back asks first", async ({ page }) => {
  const edited = await editHistoryWindow(page);
  const hevyTab = page.getByRole("link", { name: "Hevy", exact: true });

  await hevyTab.click();
  await expect(question(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Keep editing" })).toBeFocused();
  await page.screenshot({
    path: `test-results/unsaved-settings-${test.info().project.name}.png`,
    animations: "disabled",
  });
  await keepEditing(page);
  await expect(question(page)).toBeHidden();
  await expect(historyWindow(page)).toBeFocused();
  await expect(historyWindow(page)).toHaveValue(edited);

  await page.goBack();
  await expect(question(page)).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  await keepEditing(page);
  await expect(question(page)).toBeHidden();

  await hevyTab.click();
  await discard(page);
  await expect(page).toHaveURL(/\/hevy$/);
  await expect(question(page)).toBeHidden();
});

test("reloading asks through the browser only while something is unsaved", async ({ page }) => {
  const asked = collectBrowserQuestions(page);
  await editHistoryWindow(page);
  await page.reload();
  await expect(historyWindow(page)).toBeVisible();
  expect(asked).toEqual(["beforeunload"]);

  await historyWindow(page).click();
  await page.reload();
  await expect(historyWindow(page)).toBeVisible();
  expect(asked).toHaveLength(1);
});

test("a session that ended still goes to login without asking", async ({ page }) => {
  const asked = collectBrowserQuestions(page);
  await editHistoryWindow(page);
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page).toHaveURL(/\/login\?next=%2Fsettings$/);
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  expect(asked).toEqual([]);
});

test("every way of closing the edit form asks and keeps the text", async ({ page }) => {
  const title = await editTitle(page);
  const mobile = test.info().project.name === "mobile";
  const sheet = page.getByRole("dialog").first();
  const resting = await sheet.boundingBox();

  const swipeDown = async () => {
    const handle = (await page.getByTestId("responsive-overlay-handle").boundingBox())!;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 180, { steps: 6 });
    await page.mouse.up();
  };
  const ways = {
    Escape: () => page.keyboard.press("Escape"),
    close: () => page.getByRole("button", { name: "Close" }).click(),
    backdrop: () => page.mouse.click(10, 10),
    back: () => page.goBack(),
    ...(mobile ? { swipe: swipeDown } : {}),
  };
  for (const [name, leave] of Object.entries(ways)) {
    await test.step(name, async () => {
      await leave();
      await expect(question(page)).toBeInViewport({ ratio: 1 });
      if (name === "swipe" || name === "Escape") {
        await page.screenshot({
          path: `test-results/unsaved-edit-${name}-${test.info().project.name}.png`,
          animations: "disabled",
        });
      }
      await keepEditing(page);
      await expect(question(page)).toBeHidden();
      await expect(title).toBeFocused();
      await expect(title).toHaveValue("Typed but not saved");
      await expect.poll(async () => (await sheet.boundingBox())?.y).toBeCloseTo(resting!.y, 0);
    });
  }

  await page.keyboard.press("Escape");
  await discard(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(question(page)).toBeHidden();
  await expect(page).toHaveURL(/\/\?status=all$/);
  await expect(page.getByRole("link", { name: ACTIVITY_NAME, exact: true })).toBeFocused();
  await page.getByRole("link", { name: "Hevy", exact: true }).click();
  await expect(page).toHaveURL(/\/hevy$/);
});

test("Back out of the edit form can be discarded, and Cancel never asks", async ({ page }) => {
  await editTitle(page);
  await page.goBack();
  await discard(page);
  await expect(page.getByLabel("Title")).toBeHidden();
  const detail = page.getByRole("dialog", { name: ACTIVITY_NAME });
  await expect(detail).toBeFocused();

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Title")).toHaveValue(ACTIVITY_NAME);
  await page.getByLabel("Title").fill("Typed but not saved");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Title")).toBeHidden();
  await expect(question(page)).toBeHidden();
  await expect(detail).toBeVisible();
});

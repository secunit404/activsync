import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** At the top of the window, or as near to it as the end of the page allows. */
async function expectOpenAt(page: Page, id: string) {
  await expect
    .poll(() =>
      page.locator(`#${id}`).evaluate((el) => {
        const { top } = el.getBoundingClientRect();
        const below = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
        return Math.abs(top) < 1 || (top > 0 && below < 1) ? "at the section" : `${top}px away`;
      }),
    )
    .toBe("at the section");
}

async function openTab(page: Page, name: "Activities" | "Settings") {
  const isMobile = test.info().project.name === "mobile";
  await page
    .getByTestId(isMobile ? "app-tab-bar" : "app-rail")
    .getByRole("link", { name })
    .click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

/** Resolves once the page has everything that changes its height. */
async function settingsLoaded(page: Page) {
  await expect(page.locator("#autosync")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Single sign-on" })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Signed-in sessions" }).getByRole("listitem").first(),
  ).toBeVisible();
}

async function scrollSettingsTo(page: Page, y: number) {
  await settingsLoaded(page);
  await page.evaluate((top) => window.scrollTo(0, top), y);
  await expect.poll(() => scrollY(page)).toBe(y);
}

/** Empties the activity list on the wire: its empty states carry the links under test. */
test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/activities?*", async (route) => {
    const response = await route.fetch();
    const list = await response.json();
    await route.fulfill({
      response,
      json: { ...list, items: [], pagination: { ...list.pagination, totalCount: 0 } },
    });
  });
});

const links = [
  { name: "Check connections", from: "/?status=all", section: "connections" },
  { name: "Choose which types auto-sync", from: "/?status=pending", section: "autosync" },
];

for (const { name, from, section } of links) {
  test(`"${name}" opens Settings at #${section} after Settings was left scrolled down`, async ({
    page,
  }) => {
    await page.goto(from);
    await openTab(page, "Settings");
    await scrollSettingsTo(page, 1500);
    await page.goBack();

    await page.getByRole("link", { name }).click();

    await expect(page).toHaveURL(new RegExp(`/settings#${section}$`));
    await settingsLoaded(page);
    await expectOpenAt(page, section);
  });
}

test("a section link waits for Settings to load, then opens at the section", async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/v1/settings", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/?status=pending");

  await page.getByRole("link", { name: "Choose which types auto-sync" }).click();
  await expect(page.getByText("Loading settings…")).toBeVisible();
  answer();

  await settingsLoaded(page);
  await expectOpenAt(page, "autosync");
});

/**
 * Follows the auto-sync link while Access, the section above it, is still
 * loading. Scroll anchoring is off, as in Safari before 27, so only the app
 * can keep the section in place when Access grows.
 */
async function openAutosyncBeforeAccessLoads(page: Page) {
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/v1/auth/settings", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/?status=pending");
  await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
  await page.getByRole("link", { name: "Choose which types auto-sync" }).click();
  // Into the corner, or it can rest on a hint, which takes focus and scrolls as it closes.
  await page.mouse.move(0, 0);
  await expect(page.getByText("Loading sign-in settings…")).toBeAttached();
  await expectOpenAt(page, "autosync");
  return answer;
}

test("the section stays in place when Access loads above it", async ({ page }) => {
  const answer = await openAutosyncBeforeAccessLoads(page);

  answer();

  await settingsLoaded(page);
  await expectOpenAt(page, "autosync");
});

const uses = {
  scrolled: (page: Page) => page.evaluate(() => window.scrollTo(0, 300)),
  touched: async (page: Page) => {
    await page.getByRole("heading", { name: "Auto-sync by type" }).click();
    await page.mouse.move(0, 0);
  },
  "typed on": (page: Page) => page.keyboard.press("a"),
};

for (const [use, act] of Object.entries(uses)) {
  test(`a page ${use} since the link was followed is left alone`, async ({ page }) => {
    const answer = await openAutosyncBeforeAccessLoads(page);
    await act(page);
    const before = await scrollY(page);

    answer();

    await settingsLoaded(page);
    expect(await scrollY(page)).toBe(before);
  });
}

test("going back, forward or to the Settings tab keeps the old position", async ({ page }) => {
  await page.goto("/?status=pending");
  await page.getByRole("link", { name: "Choose which types auto-sync" }).click();
  await scrollSettingsTo(page, 700);

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Activities" })).toBeVisible();
  await page.goForward();
  await settingsLoaded(page);
  await expect.poll(() => scrollY(page)).toBe(700);

  await openTab(page, "Activities");
  await openTab(page, "Settings");
  await expect(page).toHaveURL(/\/settings$/);
  await settingsLoaded(page);
  await expect.poll(() => scrollY(page)).toBe(700);
});

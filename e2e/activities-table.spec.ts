import type { Page } from "@playwright/test";

import { test, expect } from "./fixtures";

const LONG_TITLE =
  "Long Sunday ride around the lake with the club, coffee stop and a headwind home";

test.beforeEach(() => {
  test.skip(test.info().project.name === "mobile", "desktop/tablet only");
});

// Changed on its way to the page, not saved: the viewport projects share one
// server, and other specs find rows by their seeded titles.
async function reloadWithFirstTitle(page: Page, title: string) {
  await page.route("**/api/v1/activities?*", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { items: { title: string }[] };
    const [first, ...rest] = body.items;
    await route.fulfill({ response, json: { ...body, items: [{ ...first, title }, ...rest] } });
  });
  await page.reload();
}

async function tableLayout(page: Page) {
  const table = page.getByTestId("activities-table");
  await expect(table.locator("tbody tr").first()).toBeVisible();
  return table.evaluate(async (box) => {
    // The mono columns change width when JetBrains Mono replaces the fallback.
    await document.fonts.ready;
    const edge = box.getBoundingClientRect().right;
    return {
      columnsInView: [...box.querySelectorAll("thead th")]
        .map((th) => ({ name: th.textContent, rect: th.getBoundingClientRect() }))
        .filter(({ name, rect }) => name && rect.width > 0 && rect.right <= edge)
        .map(({ name }) => name),
      cutTitles: [...box.querySelectorAll("[data-activity-link]")]
        .filter((link) => link.scrollWidth > link.clientWidth)
        .map((link) => link.textContent),
    };
  });
}

test("a long title is cut short instead of pushing columns out of view", async ({ page }) => {
  const seeded = await tableLayout(page);
  expect(seeded.columnsInView).toEqual(
    expect.arrayContaining(["ACTIVITY", "TYPE", "TIME", "DISTANCE", "STATUS"]),
  );
  expect(seeded.cutTitles).toEqual([]);

  await reloadWithFirstTitle(page, LONG_TITLE);

  const link = page.getByRole("link", { name: LONG_TITLE, exact: true });
  await expect(link).toBeVisible();
  expect(await tableLayout(page)).toEqual({ ...seeded, cutTitles: [LONG_TITLE] });
  await expect(link).toHaveCSS("text-overflow", "ellipsis");
  await expect(link).toHaveAttribute("title", LONG_TITLE);
});

import type { Page } from "@playwright/test";

import { test, expect } from "./fixtures";

const LONG_TITLE =
  "Long Sunday ride around the lake with the club, coffee stop and a headwind home";
const LONG_TYPE = "stand_up_paddleboarding_v2";

test.beforeEach(() => {
  test.skip(test.info().project.name === "mobile", "desktop/tablet only");
});

// Changed on its way to the page, not saved: the viewport projects share one
// server, and other specs find rows by their seeded titles.
async function reloadWithFirst(page: Page, changes: { title: string; activityType?: string }) {
  await page.route("**/api/v1/activities?*", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { items: object[] };
    const [first, ...rest] = body.items;
    await route.fulfill({ response, json: { ...body, items: [{ ...first, ...changes }, ...rest] } });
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
    const cut = (selector: string) =>
      [...box.querySelectorAll(selector)]
        .filter((element) => element.scrollWidth > element.clientWidth)
        .map((element) => element.textContent);
    return {
      columnsInView: [...box.querySelectorAll("thead th")]
        .map((th) => ({ name: th.textContent, rect: th.getBoundingClientRect() }))
        .filter(({ name, rect }) => name && rect.width > 0 && rect.right <= edge)
        .map(({ name }) => name),
      cutTitles: cut("[data-activity-link]"),
      cutTypes: cut("tbody td:nth-child(3) span"),
    };
  });
}

test("a long title is cut short instead of pushing columns out of view", async ({ page }) => {
  const seeded = await tableLayout(page);
  expect(seeded.columnsInView).toEqual(
    expect.arrayContaining(["ACTIVITY", "TYPE", "TIME", "DISTANCE", "STATUS", "Open"]),
  );
  expect(seeded.cutTitles).toEqual([]);

  await reloadWithFirst(page, { title: LONG_TITLE });

  const link = page.getByRole("link", { name: LONG_TITLE, exact: true });
  await expect(link).toBeVisible();
  expect(await tableLayout(page)).toEqual({ ...seeded, cutTitles: [LONG_TITLE] });
  await expect(link).toHaveCSS("text-overflow", "ellipsis");
  await expect(link).toHaveAttribute("title", LONG_TITLE);
});

test.describe("on a tablet", () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== "tablet", "sets its own tablet sizes");
  });

  for (const viewport of [
    { width: 768, height: 1024 },
    { width: 834, height: 1112 },
  ]) {
    test(`a long type name leaves every column in view at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);

      for (const title of ["Morning paddle", LONG_TITLE]) {
        await reloadWithFirst(page, { title, activityType: LONG_TYPE });
        await expect(page.getByRole("link", { name: title, exact: true })).toBeVisible();

        const layout = await tableLayout(page);
        expect(layout.columnsInView).toEqual([
          "ACTIVITY", "TYPE", "TIME", "DISTANCE", "STATUS", "Open",
        ]);
        expect(layout.cutTitles).toEqual(title === LONG_TITLE ? [LONG_TITLE] : []);
        expect(layout.cutTypes).toContain("STAND UP PADDLEBOARDING V2");
        // The usual types only shorten on the narrowest tablets.
        if (viewport.width === 834) {
          expect(layout.cutTypes).not.toContain("STRENGTH TRAINING");
        }
      }

      const type = page.getByTestId("activities-table").getByTitle(LONG_TYPE, { exact: true });
      await expect(type.first()).toHaveCSS("text-overflow", "ellipsis");
    });
  }

  test("the type column takes only the room its labels need", async ({ page }) => {
    await page.goto("/?status=review");
    expect((await tableLayout(page)).cutTypes).toEqual([]);

    const spare = await page.getByTestId("activities-table").evaluate((box) => {
      const labels = [...box.querySelectorAll("tbody td:nth-child(3) span")].map((label) => {
        const text = document.createRange();
        text.selectNodeContents(label);
        return label.getBoundingClientRect().width - text.getBoundingClientRect().width;
      });
      return Math.min(...labels);
    });
    expect(spare).toBeLessThan(1);
  });
});

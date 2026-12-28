import { test, expect } from "./fixtures";

test("with Hevy sync off, its connection row leads to the switch", async ({ page }) => {
  await page.route("**/api/v1/settings", async (route) => {
    const response = await route.fetch();
    const state = await response.json();
    Object.assign(state.hevy, {
      connected: true,
      enabled: false,
      status: "Connected — sync is off",
    });
    await route.fulfill({ response, json: state });
  });
  await page.goto("/settings");
  const row = page.getByTestId("connection-status-hevy");
  await expect(row.getByText("Connected — sync is off")).toBeVisible();

  await row.getByRole("button", { name: "Turn it on below" }).click();

  const toggle = page.getByRole("switch", { name: "Enable Hevy sync" });
  await expect(toggle).toBeInViewport({ ratio: 1 });
  await expect(toggle).toBeFocused();
  await expect(toggle).not.toBeChecked();
});

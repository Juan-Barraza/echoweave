import { expect, test } from "@playwright/test";

test("loads the local shell and keeps the demo independent", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "EchoWeave" })).toBeVisible();
  await expect(page.getByText("Muestra local · Dos muelles")).toBeVisible();
  expect(await page.content()).not.toContain("analysisInput");

  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "Demo" })).toBeVisible();
  expect(await page.content()).not.toMatch(/analysisInput|Dos muelles|otro muelle/);
});

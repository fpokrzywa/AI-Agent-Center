const { test, expect } = require("@playwright/test");

test.beforeEach(async ({ page }) => {
  await page.route("**/jobs/", route => route.fulfill({ status: 404, body: "No live jobs in the smoke test" }));
  const response = await page.goto("/control-center.html?view=deck#floor");
  expect(response.ok()).toBe(true);
  await expect(page.getByRole("combobox", { name: "Data source" })).toHaveValue("example");
});

test("Deck opens the Review Lab and the recorded code review", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Deck", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/Showing the recorded example run/)).toBeVisible();

  const scene = page.locator("#scene");
  await scene.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await scene.boundingBox();
  // The Review Lab's screen is at 35% across and 55% down the Deck artwork.
  await page.mouse.move(x + width * 0.35, y + height * 0.55);
  await expect(page.getByText("Review lab · Inspect screen")).toBeVisible();
  await page.mouse.click(x + width * 0.35, y + height * 0.55);

  const room = page.getByRole("dialog", { name: "Review lab" });
  await expect(room).toBeVisible();
  await expect(room.getByText("Recorded activity", { exact: true })).toBeVisible();
  await room.getByRole("button", { name: /^#3 · Needs human/ }).click();
  const review = page.getByRole("dialog", { name: /^Add multiply/ });
  await expect(review.getByRole("button", { name: "round-2/review-code.md" })).toHaveAttribute("aria-pressed", "true");
  await expect(review.getByRole("article", { name: "Selected artifact" })).toContainText("VERDICT: CHANGES");
});

test("Roadmap filters blocked stories and opens the next decision", async ({ page }) => {
  await page.getByRole("link", { name: "Roadmap", exact: true }).click();
  const roadmap = page.getByRole("region", { name: "Production roadmap" });
  await expect(roadmap).toBeVisible();
  const blocked = roadmap.locator('.roadmap-story[data-status="blocked"]');
  const blockedCount = await blocked.count();
  const filter = roadmap.getByRole("button", { name: "Blocked " + blockedCount, exact: true });
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(roadmap.locator(".roadmap-story:visible")).toHaveCount(blockedCount);
  await expect(blocked.filter({ visible: true })).toHaveCount(blockedCount);

  await roadmap.getByRole("link", { name: "Open SF-01" }).click();
  const next = roadmap.locator("#story-sf-01");
  await expect(next.getByText("Done when", { exact: true })).toBeVisible();
});

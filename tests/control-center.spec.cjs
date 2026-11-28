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
  await roadmap.getByRole("button", { name: /^Blocked \d+$/ }).click();
  const gate = roadmap.getByText("Configure real project checks", { exact: true });
  await expect(gate).toBeVisible();
  await expect(roadmap.getByText("Build the interactive Control Center", { exact: true })).toBeHidden();
  await gate.click();
  await expect(roadmap.getByText("SF-01 must identify the first target repository.")).toBeVisible();

  await roadmap.getByRole("link", { name: "Open SF-01" }).click();
  await expect(roadmap.getByText(/The production host, operators and first target repository are undecided/)).toBeVisible();
});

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

const jobRow = (page, id) => page.locator(`#job-list button.job-row[data-job="${id}"]`);

test("Job register shows round labels for the recorded run", async ({ page }) => {
  await page.goto("/control-center.html?view=deck#register");
  await expect(page.getByRole("combobox", { name: "Data source" })).toHaveValue("example");
  await expect(jobRow(page, "003-add-multiply-divide-power")).toContainText("Round 3 of 3");
  for (const id of ["001-add-a-subtract-function", "002-show-a-history-of"]) {
    await expect(jobRow(page, id).locator(".round")).toHaveText("Round 1 of 3");
  }
  const rejected = jobRow(page, "005-add-a-crypto-miner");
  await expect(rejected).toBeVisible();
  await expect(rejected.locator(".round")).toHaveCount(0);
  await expect(rejected).not.toContainText(/Round/);
});

test("Job register filters and opens jobs with round labels in place", async ({ page }) => {
  await page.goto("/control-center.html?view=deck#register");
  const rows = page.locator("#job-list button.job-row");
  await page.getByRole("searchbox", { name: /^Find a job/ }).fill("multiply");
  await expect(rows).toHaveCount(1);
  await expect(jobRow(page, "003-add-multiply-divide-power").locator(".round")).toHaveText("Round 3 of 3");
  await expect(page.locator("#result-count")).toHaveText("1");

  await page.getByRole("searchbox", { name: /^Find a job/ }).fill("");
  await page.getByRole("combobox", { name: "Filter by stage" }).selectOption({ label: "Rejected" });
  await expect(rows).toHaveCount(1);
  await expect(jobRow(page, "005-add-a-crypto-miner")).toBeVisible();
  await expect(jobRow(page, "005-add-a-crypto-miner").locator(".round")).toHaveCount(0);

  await page.getByRole("combobox", { name: "Filter by stage" }).selectOption("");
  await jobRow(page, "003-add-multiply-divide-power").click();
  await expect(page.getByRole("dialog", { name: /^Add multiply/ })).toBeVisible();
});

test("Job register rows fit a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/control-center.html?view=deck#register");
  await expect(jobRow(page, "003-add-multiply-divide-power").locator(".round")).toBeVisible();
  const overflowing = await page.locator("#job-list button.job-row").evaluateAll(rows =>
    rows.filter(row => row.scrollWidth > row.clientWidth).map(row => row.dataset.job));
  expect(overflowing).toEqual([]);
});

test("Job register shows a round without a limit", async ({ page }) => {
  const id = "009-live-round-check";
  await page.route("**/jobs/", route => route.fulfill({
    contentType: "text/html",
    body: `<title>Directory listing for /jobs/</title><a href="${id}/">${id}/</a>`,
  }));
  await page.route(`**/jobs/${id}/job.json`, route => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ id, title: "Check a live round", stage: "build", round: 2 }),
  }));
  await page.getByRole("combobox", { name: "Data source" }).selectOption({ label: "Live jobs" });
  await expect(jobRow(page, id).locator(".round")).toHaveText("Round 2");
});

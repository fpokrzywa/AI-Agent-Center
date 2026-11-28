const { test, expect } = require("@playwright/test");

test("one owner sign-in supports two explicitly approved pull requests", async ({ page }) => {
  const id = "001-owner-approval";
  const commit = "a".repeat(40);
  const secondId = "002-owner-approval";
  const secondCommit = "b".repeat(40);
  const jobs = [
    { id, title: "Review approval test", issue: 4, pr: 5, commit, confirmation: "first-confirmation" },
    { id: secondId, title: "Second approval test", issue: 5, pr: 6, commit: secondCommit, confirmation: "second-confirmation" },
  ];
  const calls = [];
  let signedIn = false;
  await page.clock.install();
  await page.route("**/jobs/", route => route.fulfill({
    contentType: "text/html",
    body: "<title>Directory listing for /jobs/</title>" + jobs.map(job => `<a href="${job.id}/">${job.id}/</a>`).join(""),
  }));
  for (const { id, title, issue, pr } of jobs) {
    await page.route(`**/jobs/${id}/job.json`, route => route.fulfill({ json: {
      id, title, stage: "review", gate: "PASS", round: 1, issue, pr,
      pr_url: `https://github.com/owner/center/pull/${pr}`,
    } }));
  }
  await page.route("**/api/approvals/*", route => {
    const action = new URL(route.request().url()).pathname.split("/").pop();
    const body = route.request().postDataJSON();
    const job = jobs.find(job => job.id === body.job);
    calls.push({ action, body });
    if (action === "poll") signedIn = true;
    if (action === "sign-out") signedIn = false;
    const session = signedIn ? { state: "ready", owner: "owner", confirmation: job.confirmation } : { state: "signed-out" };
    return route.fulfill({ json: {
      target: { number: job.pr, commit: job.commit, ...session },
      start: { state: "pending", interval: 5, code: "ABCD-1234" },
      poll: session, approve: { state: "approved", owner: "owner" }, "sign-out": session,
    }[action] });
  });
  await page.goto("/control-center.html?view=deck#register");
  await page.getByRole("button", { name: /#4 Review approval test/ }).click();
  const dialog = page.getByRole("dialog", { name: "Review approval test" });
  await dialog.getByRole("button", { name: "Review approval" }).click();
  await expect(dialog.getByRole("link", { name: "View changed files" })).toHaveAttribute("href", "https://github.com/owner/center/pull/5/files");
  await dialog.getByRole("button", { name: "Sign in to approve" }).click();
  await expect(dialog.getByRole("status")).toContainText("ABCD-1234");
  await page.clock.runFor(5100);
  await expect(dialog.getByRole("status")).toContainText("Signed in as @owner");
  expect(calls.map(call => call.action)).toEqual(["target", "start", "poll"]);
  await dialog.getByRole("button", { name: "Submit approval" }).click();
  await expect(dialog.getByRole("status")).toContainText("GitHub recorded your approval as @owner");
  expect(calls.at(-1)).toEqual({ action: "approve", body: { job: id, commit, number: 5, confirmation: "first-confirmation" } });

  await page.reload();
  await page.getByRole("button", { name: /#5 Second approval test/ }).click();
  const second = page.getByRole("dialog", { name: "Second approval test" });
  await second.getByRole("button", { name: "Review approval" }).click();
  await expect(second.getByRole("status")).toContainText("Signed in as @owner");
  await expect(second.getByRole("button", { name: "Sign in to approve" })).toBeHidden();
  expect(calls.filter(call => call.action === "approve")).toHaveLength(1);
  await second.getByRole("button", { name: "Submit approval" }).click();
  await expect(second.getByRole("status")).toContainText("GitHub recorded your approval as @owner");
  expect(calls.at(-1)).toEqual({ action: "approve", body: { job: secondId, commit: secondCommit, number: 6, confirmation: "second-confirmation" } });
  expect(calls.filter(call => call.action === "start")).toHaveLength(1);

  await second.getByRole("button", { name: "Sign out of Control Center" }).click();
  await expect(second.getByRole("button", { name: "Sign in to approve" })).toBeVisible();
});

test("browser GitHub sign-in returns to the checked pull request without submitting it", async ({ page, baseURL }) => {
  const id = "001-browser-sign-in";
  const commit = "c".repeat(40);
  const auth = "https://github.com/login/oauth/authorize?client_id=sample";
  const actions = [];
  let signedIn = false;
  await page.route("**/jobs/", route => route.fulfill({
    contentType: "text/html",
    body: `<title>Directory listing for /jobs/</title><a href="${id}/">${id}/</a>`,
  }));
  await page.route(`**/jobs/${id}/job.json`, route => route.fulfill({ json: {
    id, title: "Browser sign-in test", stage: "review", gate: "PASS", round: 1, issue: 4, pr: 5,
    pr_url: "https://github.com/owner/center/pull/5",
  } }));
  await page.route(auth, route => {
    signedIn = true;
    return route.fulfill({ status: 303, headers: {
      Location: new URL(`/control-center.html?review_job=${id}#register`, baseURL).href,
    } });
  });
  await page.route("**/api/approvals/*", route => {
    const action = new URL(route.request().url()).pathname.split("/").pop();
    actions.push(action);
    return route.fulfill({ json: {
      target: { number: 5, commit, sign_in: "browser", ...(signedIn ? {
        state: "ready", owner: "owner", confirmation: "checked-head",
      } : { state: "signed-out" }) },
      start: { state: "browser", url: auth },
    }[action] });
  });
  await page.goto("/control-center.html?view=deck#register");
  await page.getByRole("button", { name: /#4 Browser sign-in test/ }).click();
  const dialog = page.getByRole("dialog", { name: "Browser sign-in test" });
  await dialog.getByRole("button", { name: "Review approval" }).click();
  await dialog.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(dialog.getByRole("status")).toContainText("Signed in as @owner");
  await expect(dialog.getByRole("button", { name: "Submit approval" })).toBeVisible();
  await expect(page).toHaveURL(/\/control-center\.html#register$/);
  expect(actions).toEqual(["target", "start", "target"]);
});

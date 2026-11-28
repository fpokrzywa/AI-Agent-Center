(() => {
  const statuses = [
    ["all", "All"],
    ["next", "Next"],
    ["planned", "Planned"],
    ["blocked", "Blocked"],
    ["done", "Done"]
  ];

  // Update this backlog as release decisions and acceptance checks are completed.
  const stories = [
    {
      id: "SF-01", status: "next", priority: "P0", title: "Choose the production setup and connect the first repo",
      progress: "AI-Agent-Center is the first target. Freddie will approve merges, and an always-on Linux machine is available. Host access and repository connectivity still need verification.",
      acceptance: "The app has a version-controlled home. The production host and authorized operators are named. The runner can read the selected target repo, verify its default branch and check its access."
    },
    {
      id: "SF-02", status: "done", priority: "P0", title: "Configure real project checks",
      progress: "The factory gate runs the same source checks and Chromium smoke tests as PR CI. Gate tests cover passing checks, a recorded failure, and protected workflow changes.",
      acceptance: "The target base branch passes its required checks. A failing test in a test worktree stops the job before review and shows the reason in Control Center."
    },
    {
      id: "SF-03", status: "blocked", priority: "P0", title: "Prove the production workflow end to end",
      progress: "The recorded calculator run covers merges, escalation and rejection. The updated app still needs release verification.",
      blocker: "Depends on project checks (SF-02), the managed runner (SF-08) and approval controls (SF-09).",
      acceptance: "A labeled issue goes from intake through spec, build, checks and review to an authorized merge. Its issue closes, its evidence appears in Control Center, and a denied merge leaves the base branch untouched."
    },
    {
      id: "SF-04", status: "planned", priority: "P1", title: "Catch conflicting specs before build",
      progress: "Recorded job #3 reached round 3 after the spec required edits to a protected test file.",
      acceptance: "A regression case like job #3 is caught before the first build. The spec names an allowed path or the operator sees the exact decision needed."
    },
    {
      id: "SF-05", status: "planned", priority: "P0", title: "Recover interrupted jobs and human handoffs",
      progress: "Resume and feedback paths exist. Closed or delabeled issues can be skipped while still occupying a concurrency slot.",
      acceptance: "Restarting during build or merge reconciles existing GitHub state without duplicate PRs or comments. Human feedback starts a new round. Closed or delabeled issues release their slots."
    },
    {
      id: "SF-06", status: "blocked", priority: "P1", title: "Validate live activity and costs",
      progress: "Room animations and monitors work in replay. Live status and cost updates were verified with fixtures.",
      blocker: "Needs real production-shaped run data from SF-03.",
      acceptance: "Job transitions and verdicts appear in the right room. Role costs reconcile with the API-equivalent job total and any unattributed spend is labeled."
    },
    {
      id: "SF-07", status: "planned", priority: "P1", title: "Package and launch Control Center",
      progress: "The install guide lists the classic board. Control Center currently runs from this local copy.",
      acceptance: "A clean install includes the current Control Center and all six themes. One documented command starts the local preview on an available port and prints its URL."
    },
    {
      id: "SF-08", status: "planned", priority: "P0", title: "Run jobs through a managed service",
      progress: "A Claude Code session currently coordinates runs and stores job state in local files.",
      acceptance: "A supported runner processes the queue, persists job state and artifacts, and serves status to Control Center. Restarting the service preserves ownership and progress. Two submissions for the same issue create one job."
    },
    {
      id: "SF-09", status: "planned", priority: "P0", title: "Enforce access, approvals and spend limits",
      progress: "The reference can open and merge PRs through GitHub. Production permissions and spending policy still need decisions.",
      acceptance: "Authorized operators can access their repos. Repository access uses scoped credentials. Merge rules, spend limits and pause controls are enforced by the runner, and approvals and merge outcomes are auditable."
    },
    {
      id: "SF-10", status: "planned", priority: "P0", title: "Deploy, monitor and recover the app",
      progress: "The current server is a local development server.",
      acceptance: "A repeatable deployment runs the app and runner on the selected host. Operators can see unhealthy jobs and service failures. A backup restore and a release rollback are both exercised."
    },
    {
      id: "SF-11", status: "done", title: "Record the calculator workflow",
      progress: "The reference ships artifacts for four jobs covering two merges, one human escalation and one intake rejection."
    },
    {
      id: "SF-12", status: "done", title: "Build the interactive Control Center",
      progress: "Six themes, room monitors, job dossiers, replay and motion controls are implemented and browser-tested."
    },
    {
      id: "SF-13", status: "done", priority: "P0", title: "Add continuous integration for the application",
      progress: "Pull requests to main run JavaScript, Python, Bash and JSON checks, followed by a Chromium smoke test of Review Lab and the Roadmap.",
      acceptance: "Pull requests run repeatable checks for the application source and Control Center. The checks report failures on the PR, and a browser smoke test covers the demo and roadmap."
    }
  ];

  const filters = document.getElementById("roadmap-filters");
  const list = document.getElementById("roadmap-stories");
  const count = document.getElementById("roadmap-count");
  const labels = new Map(statuses);

  function node(tag, content, className) {
    const el = document.createElement(tag);
    if (content) el.textContent = content;
    if (className) el.className = className;
    return el;
  }

  function detail(label, description, className) {
    const field = node("p", undefined, className);
    field.append(node("strong", label), document.createTextNode(description));
    return field;
  }

  for (const story of stories) {
    const card = node("details", undefined, "roadmap-story");
    card.dataset.status = story.status;
    card.id = "story-" + story.id.toLowerCase();

    const summary = node("summary");
    const meta = [story.id, story.priority].filter(Boolean).join(" / ");
    summary.append(
      node("span", meta, "story-id"),
      node("span", story.title, "story-title"),
      node("span", labels.get(story.status), "story-status")
    );

    const body = node("div", undefined, "story-body");
    body.append(node("p", story.progress));
    if (story.blocker) body.append(detail("Blocked by", story.blocker, "story-blocker"));
    if (story.acceptance) body.append(detail("Done when", story.acceptance));

    card.append(summary, body);
    list.append(card);
  }

  function filterStories(status) {
    let visible = 0;
    for (const card of list.children) {
      card.hidden = status !== "all" && card.dataset.status !== status;
      if (!card.hidden) visible++;
    }
    for (const filter of filters.children) {
      filter.setAttribute("aria-pressed", String(filter.dataset.status === status));
    }
    count.textContent = "Showing " + visible + " of " + stories.length + " stories";
  }

  for (const [status, label] of statuses) {
    const total = status === "all" ? stories.length : stories.filter(story => story.status === status).length;
    const filter = node("button", label + " " + total);
    filter.type = "button";
    filter.dataset.status = status;
    filter.addEventListener("click", () => filterStories(status));
    filters.append(filter);
  }

  function showLinkedStory() {
    const story = document.getElementById(location.hash.slice(1));
    if (!story || !list.contains(story)) return;
    filterStories("all");
    story.open = true;
    story.scrollIntoView();
  }

  filterStories("all");
  showLinkedStory();
  window.addEventListener("hashchange", showLinkedStory);
  document.getElementById("roadmap-next-link").addEventListener("click", () => {
    filterStories("all");
    document.getElementById("story-sf-01").open = true;
  });
})();

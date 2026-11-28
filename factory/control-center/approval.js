const updateJobApproval = (() => {
  const section = document.getElementById("job-approval");
  const details = document.getElementById("approval-details");
  const status = document.getElementById("approval-status");
  const open = document.getElementById("open-approval");
  const diff = document.getElementById("approval-diff");
  const device = document.getElementById("approval-device");
  const submit = document.getElementById("submit-approval");
  const cancel = document.getElementById("cancel-approval");
  const signOut = document.getElementById("sign-out-approval");
  let job, context, timer, active, signInPending = false, signInMethod;

  async function request(action, fields, signal) {
    const response = await fetch("/api/approvals/" + action, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields), signal
    });
    if (!(response.headers.get("Content-Type") || "").startsWith("application/json")) {
      throw new Error("This server is read-only. Use the PR link to approve on GitHub.");
    }
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error || "Approval service unavailable.");
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function reset() {
    if (signInPending) request("cancel", context).catch(() => {});
    signInPending = false;
    clearTimeout(timer);
    active?.abort();
    active = null;
    details.hidden = device.hidden = diff.hidden = submit.hidden = signOut.hidden = true;
    context = null;
  }

  function setAction(label, handler) {
    submit.textContent = label;
    submit.hidden = false;
    submit.disabled = false;
    submit.onclick = handler;
  }

  async function attempt(action, done) {
    const signal = active.signal;
    try {
      const result = await request(action, context, signal);
      if (!signal.aborted) done(result);
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = error.message;
      submit.hidden = device.hidden = true;
      if (error.status === 401 && context.commit) offerSignIn(error.message);
    }
  }

  function waitForSignIn(interval) {
    timer = setTimeout(() => attempt("poll", result => {
      if (result.state === "pending") {
        waitForSignIn(result.interval);
        return;
      }
      showSignedIn(result);
    }), interval * 1000);
  }

  function showSignedIn(result) {
    signInPending = false;
    device.hidden = true;
    signOut.hidden = false;
    signOut.disabled = false;
    context.confirmation = result.confirmation;
    status.textContent = `Signed in as @${result.owner}. Review PR #${job.pr} at ${context.commit.slice(0, 7)} before approving.`;
    setAction("Submit approval", () => {
      submit.disabled = true;
      status.textContent = "Submitting your GitHub review…";
      attempt("approve", approved => {
        submit.hidden = true;
        cancel.textContent = "Done";
        status.textContent = `GitHub recorded your approval as @${approved.owner}. Merge on GitHub when ready.`;
      });
    });
  }

  function offerSignIn(message) {
    signInPending = false;
    device.hidden = signOut.hidden = true;
    delete context.confirmation;
    status.textContent = message;
    setAction(signInMethod === "browser" ? "Continue with GitHub" : "Sign in to approve", () => {
      submit.disabled = true;
      status.textContent = "Starting GitHub sign-in…";
      attempt("start", result => {
        if (result.state === "ready") {
          showSignedIn(result);
          return;
        }
        if (result.state === "browser") {
          const url = new URL(result.url);
          if (url.origin !== "https://github.com" || url.pathname !== "/login/oauth/authorize") {
            throw new Error("The GitHub sign-in link is invalid.");
          }
          location.assign(url);
          return;
        }
        signInPending = true;
        submit.hidden = true;
        status.textContent = `Enter code ${result.code} on GitHub. Come back here to submit your approval.`;
        device.hidden = false;
        waitForSignIn(result.interval);
      });
    });
  }

  open.onclick = () => {
    active = new AbortController();
    open.disabled = true;
    cancel.textContent = "Cancel";
    details.hidden = false;
    status.textContent = "Checking the factory gate…";
    context = { job: job.id };
    attempt("target", target => {
      if (target.number !== job.pr) {
        status.textContent = "The pull request changed. Reopen the job to review the current pull request.";
        return;
      }
      diff.href = job.pr_url + "/files";
      diff.hidden = false;
      context.commit = target.commit;
      context.number = target.number;
      signInMethod = target.sign_in;
      if (target.state === "ready") {
        showSignedIn(target);
        return;
      }
      offerSignIn(`PR #${target.number} passed the factory gate at commit ${target.commit.slice(0, 7)}. Review the changed files before approving.`);
    });
  };

  cancel.onclick = () => { reset(); open.disabled = false; open.focus(); };
  signOut.onclick = () => {
    signOut.disabled = submit.disabled = true;
    attempt("sign-out", () => offerSignIn("Signed out of Control Center."));
  };

  return candidate => {
    const available = candidate?.pr && candidate.gate === "PASS" &&
      ["review", "approve", "needs-human"].includes(candidate.stage) &&
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(candidate.pr_url);
    const next = available ? candidate : null;
    if (job?.id === next?.id && job?.pr === next?.pr && job?.round === next?.round) return;
    reset();
    job = next;
    section.hidden = !job;
    open.disabled = false;
  };
})();

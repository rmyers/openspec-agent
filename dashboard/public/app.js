// Vanilla-JS client for the read-only status API. No dependencies, no build
// step: it polls /api/status and renders the agent's session state.
const STATUS_URL = "api/status";
const LOGIN_URL = "api/login";
const REFRESH_INTERVAL_MS = 5000;

const loginSection = document.getElementById("login-section");
const statusSection = document.getElementById("status-section");
const loginForm = document.getElementById("login-form");
const passwordInput = document.getElementById("password-input");
const loginError = document.getElementById("login-error");

const lastPollTimeEl = document.getElementById("last-poll-time");
const pollIntervalEl = document.getElementById("poll-interval");
const activeIssuesEl = document.getElementById("active-issues");
const recentActivityEl = document.getElementById("recent-activity");
const footerEl = document.getElementById("footer");

let refreshIntervalId = null;
let isAuthenticated = false;

function formatTime(iso) {
  if (!iso) {
    return "—";
  }
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function formatInterval(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) {
    return "—";
  }
  if (ms === 0) {
    return "off";
  }
  if (ms < 1000) {
    return `${ms} ms`;
  }
  const seconds = ms / 1000;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} s`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function renderActiveIssues(issues) {
  activeIssuesEl.replaceChildren();
  const numbers = Object.keys(issues);
  if (numbers.length === 0) {
    activeIssuesEl.appendChild(el("p", "empty", "No active issues."));
    return;
  }
  const table = el("table");
  const thead = el("thead");
  const headRow = el("tr");
  for (const heading of ["Issue", "Labels", "Branch", "PR"]) {
    const th = el("th");
    th.scope = "col";
    th.textContent = heading;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el("tbody");
  for (const number of numbers) {
    const issue = issues[number];
    const row = el("tr");

    const numberCell = el("td", "mono", `#${number}`);
    row.appendChild(numberCell);

    const labelsCell = el("td");
    if (Array.isArray(issue.labels) && issue.labels.length > 0) {
      const labelsFragment = document.createDocumentFragment();
      for (const name of issue.labels) {
        labelsFragment.appendChild(el("span", "badge", name));
      }
      labelsCell.appendChild(labelsFragment);
    } else {
      labelsCell.textContent = "—";
    }
    row.appendChild(labelsCell);

    const branch = issue.branch ?? {};
    const branchCell = el("td", "mono");
    const branchName = branch.localSha || branch.remoteSha;
    branchCell.textContent = branchName ? "issue branch" : "—";
    row.appendChild(branchCell);

    const prCell = el("td");
    if (issue.pullRequest) {
      const prNumber = issue.pullRequest.number ?? "?";
      const prState = issue.pullRequest.state ?? "unknown";
      prCell.textContent = `!${prNumber} (${prState})`;
    } else {
      prCell.textContent = "—";
    }
    row.appendChild(prCell);

    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  activeIssuesEl.appendChild(table);
}

function renderRecentActivity(activity) {
  recentActivityEl.replaceChildren();
  if (!Array.isArray(activity) || activity.length === 0) {
    recentActivityEl.appendChild(
      el("p", "empty", "No recent activity detected in the session state files.")
    );
    return;
  }
  const list = el("ul");
  for (const entry of activity) {
    const item = el("li");
    if (entry.kind === "pr-comment") {
      item.appendChild(el("span", "badge", "PR comment"));
    } else if (entry.kind === "pr-review-comment") {
      item.appendChild(el("span", "badge", "PR review"));
    } else {
      item.appendChild(el("span", "badge", "Issue comment"));
    }
    const when = entry.createdAt ? formatTime(entry.createdAt) : "unknown time";
    const author = entry.author ? `${entry.author} ` : "";
    const issue = entry.issue ? `issue #${entry.issue}` : "an issue";
    item.appendChild(
      el("span", "mono", `${author}${entry.kind} on ${issue} (${when})`)
    );
    list.appendChild(item);
  }
  recentActivityEl.appendChild(list);
}

function renderStatus(status) {
  lastPollTimeEl.textContent = formatTime(status.lastPollTime);
  pollIntervalEl.textContent = formatInterval(status.pollIntervalMs);

  renderActiveIssues(status.activeIssues ?? {});
  renderRecentActivity(status.recentActivity ?? []);

  const generatedAt = formatTime(status.generatedAt);
  footerEl.textContent = `Status generated at ${generatedAt} — poll interval ${formatInterval(
    status.pollIntervalMs
  )}.`;
}

function renderError(message) {
  lastPollTimeEl.textContent = "—";
  pollIntervalEl.textContent = "—";
  activeIssuesEl.replaceChildren(el("p", "error", message));
  recentActivityEl.replaceChildren();
  footerEl.textContent = "";
}

async function refresh() {
  if (!isAuthenticated) {
    return;
  }
  try {
    const response = await fetch(STATUS_URL, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    renderStatus(await response.json());
  } catch (error) {
    renderError(
      `Unable to load agent status: ${error instanceof Error ? error.message : error}`
    );
  }
}

async function handleLogin(event) {
  event.preventDefault();
  
  const password = passwordInput.value;
  if (!password) {
    loginError.textContent = "Please enter a password.";
    loginError.style.display = "block";
    return;
  }

  try {
    const response = await fetch(LOGIN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password }),
    });

    if (response.ok) {
      // Login successful
      isAuthenticated = true;
      loginSection.style.display = "none";
      statusSection.style.display = "block";
      passwordInput.value = ""; // Clear password from input
      loginError.style.display = "none";
      
      // Start refreshing status
      refresh();
      refreshIntervalId = setInterval(refresh, REFRESH_INTERVAL_MS);
    } else {
      // Login failed
      loginError.textContent = "Invalid password. Please try again.";
      loginError.style.display = "block";
      passwordInput.value = ""; // Clear password from input
    }
  } catch (error) {
    loginError.textContent = "Unable to connect to the server. Please try again.";
    loginError.style.display = "block";
  }
}

// Initialize: show login form
loginSection.style.display = "block";
statusSection.style.display = "none";

// Attach login form handler
loginForm.addEventListener("submit", handleLogin);

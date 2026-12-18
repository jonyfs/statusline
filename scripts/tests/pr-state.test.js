import assert from "node:assert/strict";
import { test, stripAnsi } from "../test-harness.js";
import { renderPayload, ageLabel } from "../../src/render.js";
import { normalizePr, summarizeChecks } from "../../src/git.js";
import { buildReport } from "../../src/doctor.js";
import { gitSources, fullPayload } from "./fixtures/sources.js";

// specs/074-pr-state: what decides the pull request's next step, and the branch's.

const NOW = Date.parse("2026-11-05T12:00:00.000Z");
const HOUR = 3600 * 1000;

const raw = (over = {}) => ({
  number: 81,
  state: "OPEN",
  isDraft: false,
  url: "https://github.com/someone/their-project/pull/81",
  reviewDecision: "APPROVED",
  mergeStateStatus: "BLOCKED",
  reviewRequests: 2,
  statusCheckRollup: [
    { name: "test (ubuntu-latest, 18)", status: "COMPLETED", conclusion: "SUCCESS" },
    { name: "test (ubuntu-latest, 20)", status: "COMPLETED", conclusion: "SUCCESS" },
    { name: "lint", status: "COMPLETED", conclusion: "FAILURE" },
    { name: "build", status: "IN_PROGRESS", conclusion: null },
    { name: "docs", status: "COMPLETED", conclusion: "SKIPPED" },
  ],
  autoMergeRequest: { mergeMethod: "SQUASH" },
  createdAt: new Date(NOW - 2 * 24 * HOUR - HOUR).toISOString(),
  additions: 412,
  deletions: 87,
  changedFiles: 23,
  threads: 3,
  ...over,
});

const sources = (pr, over = {}) => ({
  ...gitSources({ branch: "feature/theirs", upstream: "origin/feature/theirs" }),
  getRemoteUrl: () => "https://github.com/someone/their-project",
  getPrInfo: () => pr,
  ...over,
});
const render = (src, width = 300, payload = fullPayload({ now: NOW })) =>
  stripAnsi(renderPayload({ ...payload, cwd: "/tmp/their-project" }, { sources: src, trackChanges: false, now: NOW, maxWidth: width, maxHeight: 40 }));

await test("the checks are counted by outcome, skips count as passed, and the first failure is named", () => {
  assert.deepEqual(summarizeChecks(raw().statusCheckRollup), { ok: 3, failed: 1, running: 1, failedName: "lint" });
  assert.equal(summarizeChecks([]), null);
  assert.deepEqual(summarizeChecks([{ context: "ci/circle", state: "FAILURE" }]), { ok: 0, failed: 1, running: 0, failedName: "ci/circle" });
});

await test("the normalised request carries the merge state, the reviewers awaited, the size, the age and the threads", () => {
  const pr = normalizePr(raw(), "gh");
  assert.equal(pr.mergeState, "BLOCKED");
  assert.equal(pr.awaiting, 2);
  assert.equal(pr.autoMerge, "SQUASH");
  assert.equal(pr.additions, 412);
  assert.equal(pr.threads, 3);
  const bare = normalizePr({ number: 4, state: "OPEN", url: "u" }, "gh");
  assert.equal(bare.mergeState, null);
  assert.equal(bare.checks, null);
  assert.equal(bare.awaiting, 0);
  assert.equal(ageLabel(20 * 60_000), "20m");
  assert.equal(ageLabel(5 * HOUR), "5h");
  assert.equal(ageLabel(49 * HOUR), "2d");
});

await test("line 1 says blocked with automerge, counts the checks naming the failure, the reviewers and threads, and the size with age", () => {
  const out = render(sources(raw()));
  assert.match(out, /blocked · automerge/);
  assert.match(out, /\u{F4A4}3 \u{F530}1 \u{F0996}1 · lint/u);
  assert.match(out, /2 awaiting · 3 threads/);
  assert.match(out, /\+412 −87 · 23f · 2d/);
  const clean = render(sources(raw({ mergeStateStatus: "CLEAN", autoMergeRequest: null, reviewRequests: 0, threads: 0 })));
  assert.match(clean, / mergeable /);
  assert.doesNotMatch(clean, /automerge|awaiting|threads/);
  const draft = render(sources(raw({ isDraft: true })));
  assert.doesNotMatch(draft, /blocked|awaiting/);
  const unknown = render(sources(raw({ mergeStateStatus: "UNKNOWN", statusCheckRollup: [], threads: null, reviewRequests: 0 })));
  assert.doesNotMatch(unknown, /unknown|awaiting|\u{F4A4}\d/u);
});

await test("width sheds the failing check's name and the request's files and age before the figures", () => {
  const widths = Array.from({ length: 40 }, (_, i) => 240 - i * 4);
  const shed = widths.map((w) => render(sources(raw()), w)).find((o) => /\u{F530}1/u.test(o) && !/· lint/.test(o));
  assert.ok(shed, "the failing check's name goes before its count");
});

await test("the open issues draw on line 1 with a link to the issue list, and nothing at zero", () => {
  const src = sources(null, { getIssues: () => ({ open: 12 }) });
  assert.match(render(src).split("\n")[0], /12 issues/);
  assert.match(render(sources(null, { getIssues: () => ({ open: 1 }) })).split("\n")[0], /\b1 issue\b(?!s)/, "one issue reads singular");
  const raw = renderPayload({ ...fullPayload({ now: NOW }), cwd: "/tmp/their-project" }, { sources: src, trackChanges: false, now: NOW, maxWidth: 300, maxHeight: 40 });
  assert.match(raw, /\x1b\]8;;https:\/\/[^\x07\x1b]*\/issues(\x07|\x1b\\)/, "the chip links to the repository's issues");
  assert.doesNotMatch(render(sources(null, { getIssues: () => null })), /\d issues?\b/);
});

await test("the alerts draw in the attention role with a link, and the branch's age after its state", () => {
  const src = sources(null, {
    getAlerts: () => ({ dependabot: 2, codeScanning: 1, total: 3 }),
    getBranchMeta: () => ({ branch: "feature/theirs", defaultBranch: "main", firstCommitAt: Math.floor((NOW - 14 * 24 * HOUR) / 1000) }),
  });
  const out = render(src);
  assert.match(out, /alerts 3/);
  assert.match(out.split("\n")[0], /\u{F0A33} 14d/u);
  const young = render(sources(null, { getBranchMeta: () => ({ branch: "feature/theirs", defaultBranch: "main", firstCommitAt: Math.floor((NOW - 10 * 60_000) / 1000) }) }));
  assert.doesNotMatch(young, /\u{F0A33} \d+m/u, "not before an hour");
  assert.doesNotMatch(render(sources(null, { getAlerts: () => ({ dependabot: 0, codeScanning: 0, total: 0 }) })), /alerts/);
});

await test("the branch chip turns critical with a mark on the default branch", () => {
  const onMain = { ...gitSources({ branch: "main", upstream: "origin/main" }), getBranchMeta: () => ({ branch: "main", defaultBranch: "main", firstCommitAt: null }) };
  const out = render(onMain);
  assert.match(out, /\u{F418} main! /u);
  assert.doesNotMatch(out.split("\n")[0], /\u{F0A33}/u, "the default branch has no age");
  const elsewhere = render(sources(null, { getBranchMeta: () => ({ branch: "feature/theirs", defaultBranch: "main", firstCommitAt: null }) }));
  assert.doesNotMatch(elsewhere, /!/);
});

await test("the doctor has a row for each, with the figures in words", () => {
  const src = sources(raw(), { getAlerts: () => ({ dependabot: 2, codeScanning: 0, total: 2 }), getBranchMeta: () => ({ branch: "feature/theirs", defaultBranch: "main", firstCommitAt: 1757000000 }) });
  const report = buildReport({ ...fullPayload({ now: NOW }), cwd: "/tmp/their-project" }, { now: NOW, live: false, probe: src });
  const by = Object.fromEntries(report.segments.map((s) => [s.key, s]));
  assert.match(by.prMerge.value, /blocked, automerge SQUASH/);
  assert.match(by.prChecks.value, /3 passed, 1 failed, 1 running \(lint\)/);
  assert.match(by.prReview.value, /2 awaiting, 3 unresolved/);
  assert.match(by.prSize.value, /\+412 -87, 23 files/);
  assert.match(by.alerts.value, /2 dependabot/);
  assert.match(by.branchAge.value, /first commit past main/);
});

await test("the issues answer: a count, issues off, a repository GitHub does not know, and a broken reply (specs/081)", async () => {
  const { parseIssuesAnswer } = await import("../../src/git.js");
  const answer = (repository) => JSON.stringify({ data: { repository } });
  assert.deepEqual(parseIssuesAnswer(answer({ hasIssuesEnabled: true, issues: { totalCount: 4 } })), { state: "found", value: { open: 4 } });
  assert.deepEqual(parseIssuesAnswer(answer({ hasIssuesEnabled: true, issues: { totalCount: 0 } })), { state: "found", value: { open: 0 } });
  assert.equal(parseIssuesAnswer(answer({ hasIssuesEnabled: false, issues: { totalCount: 3 } })).state, "none");
  const missing = JSON.stringify({ data: { repository: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a Repository with the name 'o/r'." }] });
  assert.equal(parseIssuesAnswer(missing, "gh: Could not resolve to a Repository").state, "none", "cached, so it is not asked again every few minutes");
  assert.equal(parseIssuesAnswer(answer({ hasIssuesEnabled: true, issues: {} })).state, "failed");
  assert.equal(parseIssuesAnswer("", "HTTP 502").state, "failed");
  assert.equal(parseIssuesAnswer("not json").state, "failed");
});

await test("a linked https chip carries its hint as the fragment, and the switch takes it off (specs/082)", async () => {
  const { withHint } = await import("../../src/segments.js");
  assert.equal(withHint("https://github.com/o/r/issues", "issues", {}), "https://github.com/o/r/issues#open-issues,-pull-requests-not-counted");
  assert.equal(withHint("https://github.com/o/r/issues", "issues", { CLAUDE_STATUSLINE_LINK_HINTS: "off" }), "https://github.com/o/r/issues");
  assert.equal(withHint("file:///tmp/x", "repo", {}), "file:///tmp/x", "only https links");
  assert.equal(withHint("https://x.test/#a", "repo", {}), "https://x.test/#a", "an existing fragment stays");
  assert.equal(withHint("https://x.test/", "dir", {}), "https://x.test/", "no hint, no fragment");
  const was = process.env.CLAUDE_STATUSLINE_LINK_HINTS;
  delete process.env.CLAUDE_STATUSLINE_LINK_HINTS;
  let raw;
  try {
    raw = renderPayload({ ...fullPayload({ now: NOW }), cwd: "/tmp/their-project" }, { sources: sources(null, { getIssues: () => ({ open: 3 }) }), trackChanges: false, now: NOW, maxWidth: 300, maxHeight: 40 });
  } finally {
    if (was !== undefined) process.env.CLAUDE_STATUSLINE_LINK_HINTS = was;
  }
  assert.match(raw, /\/issues#open-issues,-pull-requests-not-counted\x07/);
});

await test("a remote on another host starts no issues refresh at all (specs/081)", async () => {
  const { getIssues, isGithubRemote } = await import("../../src/git.js");
  const { repoKey, takeLock } = await import("../../src/cache.js");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os");
  const path = await import("node:path");
  assert.equal(isGithubRemote("https://github.com/o/r"), true);
  assert.equal(isGithubRemote("https://gitlab.com/o/r"), false);
  assert.equal(isGithubRemote(null), false);
  const dir = mkdtempSync(path.join(os.tmpdir(), "issues-host-"));
  const was = process.env.CLAUDE_STATUSLINE_NO_REFRESH;
  const passive = process.env.CLAUDE_STATUSLINE_PASSIVE;
  delete process.env.CLAUDE_STATUSLINE_NO_REFRESH;
  delete process.env.CLAUDE_STATUSLINE_PASSIVE;
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["remote", "add", "origin", "https://gitlab.com/someone/project.git"], { cwd: dir });
    assert.equal(getIssues(dir, { now: NOW }), null);
    // The payload's address wins over the remote, without git.
    assert.equal(getIssues(dir, { now: NOW, remoteUrl: "https://gitlab.com/someone/project" }), null);
    // Had a refresh started, it would hold the lock.
    assert.equal(takeLock(repoKey(dir), "issues", { now: NOW }), true, "no refresh took the lock");
    takeLock(repoKey(dir), "issues", { now: NOW, release: true });
  } finally {
    if (was !== undefined) process.env.CLAUDE_STATUSLINE_NO_REFRESH = was;
    if (passive !== undefined) process.env.CLAUDE_STATUSLINE_PASSIVE = passive;
    rmSync(dir, { recursive: true, force: true });
  }
});

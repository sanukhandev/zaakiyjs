import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const shaPattern = /^[a-f0-9]{40}$/;
const workflow = name => ".github/workflows/" + name + ".yml";
const legacy = workflow("h4-hydration-locks");
const orchestration = new Set([workflow("npm-publish"), workflow("release-prepare")]);
const required = ["quality", "release-hardening", "production-benchmark", "m1-browser-matrix", "cli-generated-app-acceptance"].map(workflow);
// Only these exact release-control files may change after the original version PR.
// Never allow package sources/manifests, locks, build scripts, benchmark definitions, or CI test gates.
// The Release Hardening workflow has a separate, exact-content migration rule below.
const hardeningPath = workflow("release-hardening");
const hardeningHost = "  security-accessibility:\n    name: release / csp-axe-heap\n    # Stable native browser image during Ubuntu 26.04 latest migration.\n    runs-on: ubuntu-24.04\n    timeout-minutes: 55\n";
const hardeningContainer = hardeningHost.replace("    timeout-minutes: 55\n", "    # Use the verified Playwright image with native WebKit libraries preinstalled.\n    container:\n      image: mcr.microsoft.com/playwright/python:v1.64.1-noble@sha256:330d401ae23c905896a0c26c66c36fc971b621519e7b11b435a8328d7bf6e031\n    timeout-minutes: 55\n");
// Narrow, reviewed direct-publishing migration. Do not allow arbitrary edits
// to the credentialed staging script or its tests. Git blob identities must
// match both sides of this exact reviewed correction, including the net diff.
const stagingMigration = new Map([
  ["scripts/release/npm-stage.mjs", ["4d424dc8231e8246a9e8e8deac9b87c2623e9721", "4e57fd05393d26791e6401a1c7946fca427642f9"]],
  ["scripts/release/npm-stage.test.mjs", ["831fe9e564308bd9a2001c18ad616f84e95aea2e", "7e4a8d94d8d7d7e2c0c5de56f2f1799c46337ad0"]]
]);
const correctionPaths = new Set([
  workflow("npm-publish"), workflow("npm-verify"), workflow("release-version-policy"), legacy,
  "scripts/release/release-ci.mjs", "scripts/release/release-ci.test.mjs",
  "docs/releasing/pr-driven-release.md", "docs/releasing/independent-npm.md"
]);
const latest = runs => {
  const byPath = new Map();
  for (const run of runs) {
    assert(typeof run.path === "string" && run.path.startsWith(".github/workflows/"), "Invalid workflow path");
    assert(Number.isInteger(run.run_number) && Number.isInteger(run.run_attempt), "Invalid workflow run sequence");
    const prev = byPath.get(run.path);
    if (!prev || run.run_number > prev.run_number ||
      (run.run_number === prev.run_number && run.run_attempt > prev.run_attempt)) byPath.set(run.path, run);
  }
  return [...byPath.values()];
};
const passed = run => run.status === "completed" && run.conclusion === "success";
function exactRuns(pages, sha, event) {
  assert(Array.isArray(pages) && pages.length > 0 && pages.every(page => Array.isArray(page.workflow_runs)), "Malformed workflow response");
  const runs = pages.flatMap(page => page.workflow_runs);
  assert(runs.length === pages[0].total_count, "Incomplete workflow evidence for " + sha);
  assert(runs.every(run => run.head_sha === sha && run.event === event), "Nonmatching workflow evidence for " + sha);
  return runs;
}
export function validatePushRuns(pages, sha) {
  const runs = latest(exactRuns(pages, sha, "push"));
  assert(runs.every(run => run.head_branch === "main"), "Push evidence is not from main: " + sha);
  const ignored = runs.filter(run => run.path === legacy || orchestration.has(run.path));
  const active = runs.filter(run => run.path !== legacy && !orchestration.has(run.path));
  const missing = required.filter(path => !active.some(run => run.path === path));
  const failed = active.filter(run => !passed(run)).map(run => run.path + " (" + run.status + "/" + run.conclusion + ", run " + run.id + ")");
  assert(!missing.length && !failed.length,
    "Post-merge CI incomplete for " + sha + "; missing: " + (missing.join(", ") || "none") + "; not passed: " + (failed.join(", ") || "none"));
  return {sha, passed: active.map(run => ({path: run.path, id: run.id})), ignored: ignored.map(run => ({path: run.path, id: run.id, reason: run.path === legacy ? "Retired branch-only comparator lock generator; not a main certification gate" : "Release orchestration; not a main certification gate"}))};
}
export function validateCorrection(paths, title, hardeningChange, stagingChange) {
  assert(/^ci(?:\([a-z0-9-]+\))?:\s+\S/.test(title), "Only explicitly classified ci: correction PRs may follow a release");
  const forbidden = paths.filter(path => !correctionPaths.has(path) && path !== hardeningPath && !stagingMigration.has(path));
  assert(paths.length > 0 && !forbidden.length, "Non-release-control change after version PR: " + forbidden.join(", "));
  if (paths.some(path => stagingMigration.has(path))) {
    assert([...stagingMigration].every(([path, [before, after]]) => paths.includes(path) &&
      stagingChange?.[path]?.before === before && stagingChange?.[path]?.after === after),
      "Non-release-control change: staging transport migration must match the exact reviewed script and regression-test blobs");
  }
  if (paths.includes(hardeningPath)) {
    const {before, after} = hardeningChange ?? {};
    assert(typeof before === "string" && typeof after === "string" &&
      before.includes(hardeningHost) && before.indexOf(hardeningHost) === before.lastIndexOf(hardeningHost) &&
      after === before.replace(hardeningHost, hardeningContainer),
      "Release Hardening correction must be the exact pinned browser container migration; all test gates must remain unchanged");
  }
}
function validateCorrectionDiff(git, base, head, title) {
  const paths = git(["diff", "--name-only", "--no-renames", "-z", base, head]).split("\0").filter(Boolean);
  const hardeningChange = paths.includes(hardeningPath) ? {
    before: git(["show", base + ":" + hardeningPath]),
    after: git(["show", head + ":" + hardeningPath])
  } : undefined;
  const stagingChange = paths.some(path => stagingMigration.has(path)) ? Object.fromEntries(
    [...stagingMigration.keys()].map(path => [path, {
      before: git(["rev-parse", base + ":" + path]).trim(),
      after: git(["rev-parse", head + ":" + path]).trim()
    }])
  ) : undefined;
  validateCorrection(paths, title, hardeningChange, stagingChange);
}
export function certifyRelease({current, plan, git, api}) {
  const source = plan.sourceSha;
  assert(plan.schema === "zaakiy.release/1" && Array.isArray(plan.releases) && plan.releases.length && shaPattern.test(source) && shaPattern.test(current), "Invalid release manifest or certification SHA");
  const rev = args => git(args).trim();
  assert(rev(["rev-parse", "HEAD"]) === current && api("/branches/main").commit.sha === current, "Certification SHA must be exact current main");
  const commits = rev(["rev-list", "--first-parent", "--reverse", source + ".." + current]).split("\n").filter(Boolean);
  assert(commits.length && commits.every(sha => shaPattern.test(sha)) && rev(["rev-parse", commits[0] + "^1"]) === source, "Manifest source must be first parent of the version merge");
  const original = commits[0];
  function verifyPR(commit, release) {
    const pages = api("/commits/" + commit + "/pulls", true);
    assert(Array.isArray(pages) && pages.every(Array.isArray), "Malformed PR association");
    const matches = pages.flat().filter(pr => pr.merged_at && pr.base.ref === "main" && pr.merge_commit_sha === commit);
    assert(matches.length === 1, "Not a unique merged main PR: " + commit);
    const pr = matches[0];
    assert(shaPattern.test(pr.head.sha), "Invalid reviewed PR head");
    if (release) assert(pr.title.startsWith("release:"), "Original version commit is not a generated release PR");
    else validateCorrectionDiff(git, commit + "^1", commit, pr.title);
    assert(api("/git/commits/" + pr.head.sha).tree.sha === rev(["rev-parse", commit + "^{tree}"]), "Merged tree differs from reviewed PR: " + commit);
    const runs = latest(exactRuns(api("/actions/runs?head_sha=" + pr.head.sha + "&event=pull_request&per_page=100", true), pr.head.sha, "pull_request"));
    const policy = runs.find(run => run.path === workflow("release-version-policy"));
    assert(policy && passed(policy), "Release Version Policy missing or failed for PR #" + pr.number);
    return {number: pr.number, commit, head: pr.head.sha, policyRun: policy.id};
  }
  const versionPR = verifyPR(original, true);
  const corrections = commits.slice(1).map(commit => verifyPR(commit, false));
  // Explicitly recheck the net diff too; an approved correction cannot mutate the manifest.
  if (corrections.length) validateCorrectionDiff(git, original, current, "ci: verify net release-control diff");
  const push = [...new Set([original, current])].map(sha => validatePushRuns(api("/actions/runs?head_sha=" + sha + "&event=push&per_page=100", true), sha));
  return {releaseCommit: original, certificationCommit: current, versionPR, corrections, push};
}
function main() {
  const git = args => execFileSync("git", args, {encoding:"utf8", maxBuffer:16*1024*1024});
  const api = (path, paginate = false) => JSON.parse(execFileSync("gh", ["api", ...(paginate ? ["--paginate", "--slurp"] : []), "repos/" + process.env.GITHUB_REPOSITORY + path], {encoding:"utf8", maxBuffer:32*1024*1024}));
  assert(process.env.GITHUB_REPOSITORY === "sanukhandev/zaakiyjs" && process.env.GITHUB_REF === "refs/heads/main", "Certification restricted to ZaakiyJS main");
  const evidence = certifyRelease({current:process.env.RELEASE_SHA, plan:JSON.parse(readFileSync(".release/manifest.json", "utf8")), git, api});
  console.log(JSON.stringify(evidence, null, 2));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

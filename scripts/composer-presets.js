/**
 * The starting points the composer page offers.
 *
 * A preset is an arrangement with an argument attached. The three sentences
 * are not decoration: a set of designs where only one has a case made for it
 * is a rigged vote, so every entry says what it optimises for, what it gives
 * up and who it is for, and the page shows all three.
 *
 * `conflicts` names any principle the design breaks. It is empty for every
 * preset that stays inside the constitution, and the page marks the ones
 * where it is not, so a choice is made with its cost in view rather than
 * discovered afterwards.
 */

import { SEGMENTS } from "../src/segments.js";

/**
 * @typedef {object} Preset
 * @property {string} id
 * @property {string} label
 * @property {string} optimisesFor
 * @property {string} givesUp
 * @property {string} forWhom
 * @property {string[]} conflicts
 * @property {object} arrangement  An arrangement, in the file's own shape
 */

/**
 * Turns a list of keys into the `off` half of an arrangement, so a preset
 * that is mostly subtraction reads as the list of what it keeps.
 */
const off = (...keys) => Object.fromEntries(keys.map((k) => [k, { on: false }]));

/**
 * Everything the bar can draw, so a preset can subtract from it.
 *
 * Read from the registry rather than listed here. A hand-written copy stops
 * covering the bar the day a segment is added, and the failure is silent in
 * exactly the wrong direction: a preset that promises "no skills" would keep
 * drawing whatever it had never heard of.
 */
const EVERY_KEY = SEGMENTS.map((s) => s.key);

/** Keeps the named keys and switches off everything else. */
const only = (...keep) => off(...EVERY_KEY.filter((k) => !keep.includes(k)));

/** @type {Preset[]} */
export const PRESETS = [
  {
    id: "today",
    label: "Today",
    optimisesFor: "Nothing being lost. Every fact the bar can report has a slot, on the line whose subject it belongs to.",
    givesUp: "Reading in one glance. Twenty-four segments compete for the columns the terminal reports, and on an 80-column window most of them lose.",
    forWhom: "Somebody who wants the whole session state available and is willing to look for the part they need.",
    conflicts: [],
    arrangement: { version: 1, name: "today", segments: {} },
  },
  {
    id: "lean",
    label: "Lean",
    optimisesFor: "Reading the whole bar in one fixation. Ten segments, eleven behind a gateway that reports a spend limit, and nothing that repeats what a neighbour already says.",
    givesUp: "The counters and the second-order figures: the working-tree counts, the CI tick, the burn rate, the projection, the session duration and the savings.",
    forWhom: "Somebody who checks the bar between thoughts rather than studying it.",
    conflicts: [],
    arrangement: {
      version: 1,
      name: "lean",
      segments: only(
        "dir", "branch", "pr",
        "skills", "activity",
        "model",
        "context", "fiveHour", "sevenDay", "spendLimit"
      ),
    },
  },
  {
    id: "operational",
    label: "Operational",
    optimisesFor: "What the agent is doing. Skills, the todo and the working state come first; the repository moves below them.",
    givesUp: "Where you are being the first thing you read. The directory and the branch are on the second line.",
    forWhom: "Somebody watching a long agent run more than they are watching a checkout.",
    conflicts: [],
    arrangement: {
      version: 1,
      name: "operational",
      segments: {
        skills: { line: 1, order: 5 },
        todo: { line: 1, order: 6 },
        activity: { line: 1, order: 7 },
        dir: { line: 2, order: 10 },
        branch: { line: 2, order: 20 },
        worktree: { line: 2, order: 25 },
        conflicts: { line: 2, order: 28 },
        worktreeState: { line: 2, order: 30 },
        linesChanged: { line: 2, order: 35 },
        pr: { line: 2, order: 50 },
        ci: { line: 2, order: 60 },
        repo: { on: false },
        projectDir: { on: false },
      },
    },
  },
  {
    id: "peripheral",
    label: "Peripheral",
    optimisesFor: "Registering without being read. Five segments and three colour ramps, plus the spend limit where a gateway reports one, so the state lands in the corner of the eye.",
    givesUp: "Almost everything. No pull request, no skills, no counters, no countdown.",
    forWhom: "Somebody with the terminal on a second monitor who wants to notice trouble, not audit a session.",
    conflicts: [],
    arrangement: {
      version: 1,
      name: "peripheral",
      segments: only("branch", "model", "context", "fiveHour", "sevenDay", "spendLimit"),
    },
  },
  {
    id: "compact",
    label: "Compact",
    optimisesFor: "Height and width together. The directory, the branch, the model, the context and the nearest limit fit on one line, in a pane a third of the usual size.",
    givesUp: "Everything on the second and third lines: skills, the todo, the working state, the 7-day window, the spend, the savings and every counter.",
    forWhom: "Somebody with a small tmux pane or a narrow window who wants one line and nothing else.",
    conflicts: [],
    arrangement: {
      version: 1,
      name: "compact",
      segments: {
        ...only("dir", "branch", "model", "context", "fiveHour"),
        model: { line: 1, order: 40 },
        context: { line: 1, order: 42 },
        fiveHour: { line: 1, order: 44 },
      },
    },
  },
  {
    id: "twoLine",
    label: "Two lines",
    optimisesFor: "Height. The repository and the work share the first line, the limits and the model share the second.",
    givesUp: "The line-per-subject structure. A reader learns two lines by position rather than four by topic.",
    forWhom: "Somebody working in a short window, or with several terminals stacked.",
    conflicts: [],
    arrangement: {
      version: 1,
      name: "twoLine",
      segments: {
        skills: { line: 1, order: 70 },
        activity: { line: 1, order: 72 },
        model: { line: 2, order: 5 },
        projectDir: { on: false },
        repo: { on: false },
        linesChanged: { on: false },
        ci: { on: false },
        todo: { on: false },
        effort: { on: false },
        duration: { on: false },
        rtk: { on: false },
      },
    },
  },
  {
    id: "oneLine",
    label: "One line",
    optimisesFor: "A single row. Everything the bar keeps is on line 1, and the terminal's width decides the rest by priority.",
    givesUp: "The four-line structure, and with it any guarantee about what survives: on an 80-column window this is the context figure, the branch and little else.",
    forWhom: "Somebody who wants the statusline to cost one terminal row and is content to lose whatever does not fit.",
    conflicts: ["Principle II — the four-line display structure"],
    arrangement: {
      version: 1,
      name: "oneLine",
      segments: {
        skills: { line: 1, order: 70 },
        todo: { line: 1, order: 72 },
        activity: { line: 1, order: 74 },
        vim: { line: 1, order: 75 },
        model: { line: 1, order: 76 },
        effort: { line: 1, order: 78 },
        fastMode: { line: 1, order: 79 },
        allowAll: { line: 1, order: 79.5 },
        premiumRequests: { line: 1, order: 88 },
        context: { line: 1, order: 80 },
        fiveHour: { line: 1, order: 82 },
        sevenDay: { line: 1, order: 84 },
        sevenDayRate: { line: 1, order: 84.2 },
        weeklyModels: { line: 1, order: 84.4 },
        spendLimit: { line: 1, order: 86 },
        spendPace: { line: 1, order: 86.5 },
        usageCredits: { line: 1, order: 86.2 },
        prMerge: { line: 1, order: 41 },
        prChecks: { line: 1, order: 42 },
        prReview: { line: 1, order: 43 },
        prSize: { line: 1, order: 44 },
        alerts: { line: 1, order: 46 },
        issues: { line: 1, order: 46.5 },
        branchAge: { line: 1, order: 21 },
        sessionTokens: { line: 1, order: 89.2 },
        help: { line: 1, order: 99 },
        toolCalls: { line: 1, order: 7.5 },
        permissionMode: { line: 1, order: 7.2 },
        mcp: { line: 1, order: 7.8 },
        cacheHit: { line: 1, order: 88.2 },
        account: { line: 1, order: 75 },
        promptCache: { line: 1, order: 88 },
        // Copilot CLI's month and credits (specs/033-copilot-parity), beside
        // the windows they stand in for there.
        premiumQuota: { line: 1, order: 82.5 },
        chatQuota: { line: 1, order: 84.5 },
        aiCredits: { line: 1, order: 88.5 },
        // Codex's other window and credits (specs/037-codex-windows).
        codexWindow: { line: 1, order: 83.5 },
        codexCredits: { line: 1, order: 88.7 },
        burnRate: { on: false },
        duration: { on: false },
        rtk: { on: false },
        projectDir: { on: false },
        repo: { on: false },
        linesChanged: { on: false },
        ci: { on: false },
      },
    },
  },
];

/** Every preset, in the order the page shows them. */
export function presets() {
  return PRESETS;
}

/** One preset by id, or undefined. */
export function preset(id) {
  return PRESETS.find((p) => p.id === id);
}

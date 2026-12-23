import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { test } from "../test-harness.js";
import { PRESETS } from "../composer-presets.js";
import { PAYLOAD, SOURCES, FIXED_NOW, SAMPLES } from "../composer-fixture.js";
import { gather, renderReadings } from "../../src/render.js";
import { SEGMENTS } from "../../src/segments.js";
import { loadGlyphs } from "../../src/preview/ansiToSvg.js";

// fileURLToPath, not `.pathname`: on Windows a file URL's pathname carries a
// leading slash before the drive letter, and a child process cannot find the
// module that produces (Principle IX).
const PAGE = fileURLToPath(new URL("../../specs/004-statusline-redesign-research/composer.html", import.meta.url));
const GENERATOR = fileURLToPath(new URL("../generate-composer.js", import.meta.url));

const generate = () => execFileSync(process.execPath, [GENERATOR], { encoding: "utf8" });

await test("the page regenerates to the same bytes", () => {
  generate();
  const first = readFileSync(PAGE, "utf8");
  generate();
  const second = readFileSync(PAGE, "utf8");
  assert.equal(first, second, "two generations disagree, so the page is not reproducible");
});

// The page is opened from a file:// URL by somebody who may be offline, on a
// machine with no Nerd Font. A script src, a stylesheet link or a fetch would
// quietly break that for exactly the reader most likely to be in a terminal.
await test("the page reaches for nothing outside itself", () => {
  const html = readFileSync(PAGE, "utf8");
  assert.doesNotMatch(html, /<script[^>]+src=/i, "no external script");
  assert.doesNotMatch(html, /<link[^>]+stylesheet/i, "no external stylesheet");
  assert.doesNotMatch(html, /@import/, "no imported stylesheet");
  assert.doesNotMatch(html, /\bfetch\(/, "no network call");
  // The SVG namespace is a name rather than an address, and nothing fetches
  // it. Every other URL in the file would be a request.
  // The usage pages are the targets of the credit chips' links
  // (specs/070, FR-009), and the help page is the target of the help chip
  // (specs/078), inlined with the renderer; nothing fetches them.
  const LINK_TARGETS = ["https://claude.ai/settings/usage", "https://chatgpt.com/codex/settings/usage", "https://jonyfs.github.io/statusline/"];
  const urls = [...html.matchAll(/https?:\/\/[^\s"'<)]+/g)].map((m) => m[0]);
  const unexpected = urls.filter(
    (u) => u !== "http://www.w3.org/2000/svg" && !u.startsWith("https://github.com/") && !LINK_TARGETS.includes(u)
  );
  assert.deepEqual(unexpected, [], `the page references ${unexpected.join(", ")}`);
});

await test("the inlined renderer carries no import, export or node builtin", () => {
  const html = readFileSync(PAGE, "utf8");
  const script = html.slice(html.indexOf('<script type="module">'), html.lastIndexOf("</script>"));
  assert.doesNotMatch(script, /^\s*import\s/m, "an import survived inlining");
  assert.doesNotMatch(script, /^\s*export\s/m, "an export survived inlining");
  assert.doesNotMatch(script, /node:/, "a node builtin survived inlining");
  assert.match(script, /function resolveArrangement/, "the resolver was not inlined");
  assert.match(script, /function fitToWidth/, "the layout was not inlined");
  assert.match(script, /function renderRow/, "the palette chain was not inlined");
  assert.match(script, /function createAnsiToSvg/, "the drawer was not inlined");
});

await test("every name the inlined files import is declared on the page (specs/082)", () => {
  // A cheap static check; the case after it, which runs the page, is the
  // real guard. A name imported from a file the generator does not inline
  // not inline is a ReferenceError the moment the page draws a bar.
  const html = readFileSync(PAGE, "utf8");
  const script = html.slice(html.indexOf('<script type="module">'), html.lastIndexOf("</script>"));
  const root = new URL("../../", import.meta.url);
  const missing = [];
  for (const file of ["src/theme.js", "src/layout.js", "src/arrangement.js", "src/preview/ansiToSvg.js"]) {
    const source = readFileSync(new URL(file, root), "utf8");
    for (const m of source.matchAll(/^import\s*\{([^}]*)\}\s*from\s*"\.[^"]*";/gm)) {
      for (const raw of m[1].split(",")) {
        const name = raw.trim().split(/\s+as\s+/).pop();
        if (!name) continue;
        const used = new RegExp(`\\b${name}\\b`).test(script);
        const declared = new RegExp(`(function\\*?|const|let|var|class)\\s+${name}\\b|\\b${name}\\s*[,}]`).test(script);
        if (used && !declared) missing.push(`${file}: ${name}`);
      }
    }
  }
  assert.deepEqual(missing, [], `used on the page but never declared: ${missing.join(", ")}`);
});

/**
 * Runs the page's script against a document that answers every question with
 * another stand-in, then `after` in the same module, and returns what it printed.
 */
function runPage(after = "") {
  const html = readFileSync(PAGE, "utf8");
  const script = html.slice(html.indexOf('<script type="module">') + '<script type="module">'.length, html.lastIndexOf("</script>"));
  const dir = mkdtempSync(path.join(os.tmpdir(), "composer-page-"));
  const file = path.join(dir, "page.mjs");
  writeFileSync(file, `${script}\n${after}`);
  // In a process of its own: the page writes to process.env as it draws, and
  // that must not reach the cases that run after this one.
  const runner = path.join(dir, "run.mjs");
  writeFileSync(
    runner,
    `const stub = () =>
  new Proxy(function () {}, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === Symbol.iterator) return function* () {};
      if (k === "length") return 0;
      if (k === "then" || typeof k === "symbol") return undefined;
      return t[k] ?? (t[k] = stub());
    },
    set(t, k, v) { t[k] = v; return true; },
    apply: () => stub(),
    construct: () => stub(),
  });
globalThis.document = stub();
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.addEventListener = () => {};
Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: async () => {} } }, configurable: true });
// A browser has no process: the page must load on its own shim.
delete globalThis.process;
await import("./page.mjs");
`
  );
  try {
    // A timeout, so a page that loops on the stand-in document fails the case
    // instead of hanging the job.
    const run = spawnSync(process.execPath, [runner], { encoding: "utf8", cwd: dir, timeout: 30_000 });
    assert.equal(run.error, undefined, `the page could not be run: ${run.error?.message}`);
    assert.equal(run.signal, null, `the page's script did not finish (${run.signal})`);
    const stderr = run.stderr ?? "";
    const error = (stderr.match(/^\w*Error:.*$/m) ?? [stderr.trim()])[0];
    assert.equal(run.status, 0, `the page's script threw: ${error}`);
    return run.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await test("the page's script loads and runs, not only reads right (issue #102)", () => {
  // Reading the page found nothing while it threw on load: two inlined
  // modules declared the same helper, a SyntaxError that stopped everything.
  runPage();
});

await test("a segment that is off by default can be switched on, and back, from the page (specs/083)", () => {
  const out = runPage(`
const at = () => JSON.stringify([placementOf("sessionName").on, state.arrangement.segments, composeAnsi(400, "nerd", state.arrangement).ansi.includes("Tidy the release notes")]);
console.log(at());
toggle("sessionName");
console.log(at());
toggle("sessionName");
console.log(at());
toggle("model");
console.log(at());
toggle("model");
console.log(at());`);
  assert.deepEqual(out.trim().split("\n").map((line) => JSON.parse(line)), [
    [false, {}, false],
    [true, { sessionName: { on: true } }, true],
    [false, {}, false],
    [false, { model: { on: false } }, false],
    [false, {}, false],
  ]);
});

await test("a line with nothing but chips that take spare columns is no line on the page either", () => {
  const out = runPage(`
const segments = Object.fromEntries(REGISTRY.filter((r) => r.line === 2).map((r) => [r.key, { on: r.key === "sessionName" }]));
console.log(composeAnsi(200, "nerd", { version: 1, segments }).lines.join());`);
  assert.equal(out.trim(), "1,3");
});

await test("every segment the bar can draw is on the page", () => {
  const html = readFileSync(PAGE, "utf8");
  for (const row of SEGMENTS) {
    assert.ok(html.includes(`"key":"${row.key}"`), `${row.key} is missing from the page`);
  }
});

await test("every preset is on the page with its three sentences", () => {
  const html = readFileSync(PAGE, "utf8");
  for (const p of PRESETS) {
    assert.ok(html.includes(`data-preset="${p.id}"`), `${p.id} has no card`);
    assert.ok(html.includes(p.label), `${p.id}'s label is missing`);
    for (const field of ["optimisesFor", "givesUp", "forWhom"]) {
      const sentence = p[field].replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
      assert.ok(html.includes(sentence), `${p.id}'s ${field} is missing`);
    }
    for (const conflict of p.conflicts) {
      assert.ok(html.includes(conflict.replace(/—/g, "—")), `${p.id}'s conflict is not stated`);
    }
  }
});

await test("the widths and both glyph modes are offered", () => {
  const html = readFileSync(PAGE, "utf8");
  for (const width of [80, 120, 160]) {
    assert.ok(html.includes(`${width}`), `${width} columns is not offered`);
  }
  assert.match(html, /Nerd Font/, "the Nerd Font mode is not offered");
  assert.match(html, /Plain text/, "the plain mode is not offered");
  assert.match(html, /"nerd":\[/, "the Nerd Font pool is missing");
  assert.match(html, /"plain":\[/, "the plain pool is missing");
});

await test("the handover and the warnings are on the page", () => {
  const html = readFileSync(PAGE, "utf8");
  assert.match(html, /id="handover"/, "there is nowhere to read the arrangement");
  assert.match(html, /Copy the arrangement/, "there is no way to copy it");
  assert.match(html, /~\/\.claude\/statusline\/layout\.json/, "the user path is not named");
  assert.match(html, /\.statusline\.json/, "the repository path is not named");
  assert.match(html, /id="warnings"/, "there is nowhere for a warning to appear");
  assert.match(html, /Every segment is switched off/, "the empty-bar warning is missing");
  assert.match(html, /cannot fit the narrowest terminal/, "the too-wide warning is missing");
});

await test("work in progress is kept across a reload", () => {
  const html = readFileSync(PAGE, "utf8");
  assert.match(html, /localStorage\.setItem/, "nothing is stored");
  assert.match(html, /localStorage\.getItem/, "nothing is restored");
});

await test("the embedded pool is what the renderer builds", () => {
  const html = readFileSync(PAGE, "utf8");
  const now = FIXED_NOW * 1000;
  const readings = gather(PAYLOAD, { ...SOURCES }, { now });
  const pool = renderReadings(readings, PAYLOAD, {
    flavor: "mocha", tracking: false, now, samples: SAMPLES,
    maxWidth: 400, maxHeight: 40, asPool: true,
  });
  assert.ok(pool.length > 0, "the renderer built nothing");
  assert.ok(html.includes(JSON.stringify(pool).slice(1, -1).slice(0, 400)), "the page's pool is not the renderer's");
});

await test("every Nerd Font codepoint the pool draws has an outline in the page", () => {
  const now = FIXED_NOW * 1000;
  const readings = gather(PAYLOAD, { ...SOURCES }, { now });
  const pool = renderReadings(readings, PAYLOAD, {
    flavor: "mocha", tracking: false, now, samples: SAMPLES,
    maxWidth: 400, maxHeight: 40, asPool: true,
  });
  const glyphs = loadGlyphs();
  const html = readFileSync(PAGE, "utf8");
  const isPrivateUse = (cp) =>
    (cp >= 0xe000 && cp <= 0xf8ff) || (cp >= 0xf0000 && cp <= 0xffffd) || (cp >= 0x100000 && cp <= 0x10fffd);
  for (const entry of pool) {
    for (const ch of entry.text) {
      const cp = ch.codePointAt(0);
      if (!isPrivateUse(cp)) continue;
      const hex = cp.toString(16).toUpperCase().padStart(4, "0");
      assert.ok(glyphs.glyphs[hex], `${entry.key} draws ${hex}, which has no outline`);
      assert.ok(html.includes(`"${hex}"`), `${hex} is not embedded in the page`);
    }
  }
});

// The promise the whole page rests on: what it draws is what the terminal
// draws. This runs the page's own composition in Node, over the same pool it
// embeds, and compares it against the renderer for the same arrangement at
// the same width. It cannot drive a browser, and it does not need to: the
// composition is the four calls below, and they are the ones the page makes.
await test("the page composes the same bar the renderer draws", async () => {
  const { resolveArrangement, placementsForLine } = await import("../../src/arrangement.js");
  const { fitToWidth, layLines } = await import("../../src/layout.js");
  const { PALETTES, renderRow } = await import("../../src/theme.js");
  const { stripAnsi } = await import("../test-harness.js");

  const now = FIXED_NOW * 1000;
  const readings = (sources = SOURCES) => gather(PAYLOAD, { ...sources }, { now });
  // The page composes the bar's segments; the git gate rows the fixture has
  // running follow the bar and belong to no arrangement (specs/031).
  const base = { flavor: "mocha", tracking: false, now, samples: SAMPLES, maxHeight: 40, trailingRows: false };
  // The pool is built at the width being composed, because one segment's
  // content depends on it: the agent chip names as many subagents as the line
  // has room for rather than being dropped whole. What this case is for is
  // the composition logic — placement, order and the width guard — and that
  // is what it compares. The page embeds a single pool for all three of its
  // widths, so its agent chip is its widest form; a real terminal names fewer
  // rather than none, and generate-composer.js records that.
  const compose = (arrangement, width, sources = SOURCES) => {
    const pool = renderReadings(readings(sources), PAYLOAD, { ...base, maxWidth: width, asPool: true });
    const byKey = new Map(pool.map((s) => [s.key, s]));
    const resolved = resolveArrangement(SEGMENTS, arrangement, "page");
    const rows = [];
    for (const line of [1, 2, 3, 4]) {
      const row = placementsForLine(resolved, line)
        // The pool says what a chip may do with spare columns, resolved for the
        // account; the registry's row holds the rule before that.
        .map((p) => (byKey.has(p.key) ? { ...p, spare: undefined, ...byKey.get(p.key) } : null))
        .filter(Boolean);
      const fitted = fitToWidth(row, width);
      if (fitted.length) rows.push({ row, fitted });
    }
    if (!rows.length) return "";
    return layLines(rows, width)
      .map((row) => renderRow(PALETTES.mocha, row, { asciiArrows: false, width }))
      .join("\n");
  };

  for (const preset of PRESETS) {
    for (const width of [120, 160]) {
      const fromPage = stripAnsi(compose(preset.arrangement, width));
      const fromRenderer = stripAnsi(
        renderReadings(readings(), PAYLOAD, {
          ...base,
          maxWidth: width,
          arrangement: preset.arrangement,
          arrangementOrigin: "test",
        })
      );
      assert.equal(fromPage, fromRenderer, `${preset.id} differs at ${width} columns`);
    }
  }
  // What takes spare columns (specs/083-statusline-info): the name switched on,
  // jobs in the background, an account with and without credits.
  const named = { version: 1, segments: { sessionName: { on: true }, usageCredits: { line: 4 } } };
  const working = { ...SOURCES, getSessionActivity: () => ({ ...SOURCES.getSessionActivity(), background: { agents: 1, shells: 2 } }) };
  for (const sources of [working, { ...working, getUsageCredits: () => null }]) {
    for (let width = 80; width <= 400; width += 8) {
      const options = { ...base, maxWidth: width, arrangement: named, arrangementOrigin: "test" };
      assert.equal(stripAnsi(compose(named, width, sources)), stripAnsi(renderReadings(readings(sources), PAYLOAD, options)), `spare columns at ${width}`);
    }
  }
});

// The arrangement the page hands over has to be usable exactly as copied.
await test("what the page hands back needs no editing", async () => {
  const { resolveArrangement } = await import("../../src/arrangement.js");
  for (const preset of PRESETS) {
    const resolved = resolveArrangement(SEGMENTS, preset.arrangement, "page");
    assert.deepEqual(resolved.ignored, [], `${preset.id} would be partly ignored`);
    assert.equal(preset.arrangement.version, 1, `${preset.id} does not name a version`);
  }
});

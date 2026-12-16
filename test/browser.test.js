import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPresenter } from "../browser.js";
import { buildChrome } from "../scripts/build-chrome.mjs";

const ROWS = [{ content: "a", label: "a" }, { content: "a #1", label: `a › #1 <b> & "q" 'x'\u0007` }];

test("Firefox: fixed first row, every match below it, plain text", () => {
  const present = createPresenter(true);
  assert.deepEqual(present("a ", ROWS), {
    first: "Enter opens the top match",
    suggestions: ROWS.map(r => ({ content: r.content, description: r.label })),
  });
});

test("Chrome: first row is the top match, the rest below it, escaped", () => {
  const present = createPresenter(false);
  assert.deepEqual(present("a ", ROWS), {
    first: "<match>a</match>",
    suggestions: [{ content: "a #1", description: "a › #1 &lt;b&gt; &amp; &quot;q&quot; &apos;x&apos; " }],
  });
  assert.equal(present("zzz", []).first, "No match. Enter opens GitHub");
  assert.equal(present("", []).first, "Type a repository name");
});

async function loadBackground(scheme) {
  const on = {}, seen = { first: [], opened: [] };
  const event = name => ({ addListener: f => (on[name] = f) });
  const area = data => ({ get: async k => ({ [k]: structuredClone(data[k]) }), set: async o => void Object.assign(data, o) });
  const list = ["flex-service", "flex-admin"].map(name => ({ owner: "Acme", name, archived: false, private: true }));
  globalThis.chrome = {
    runtime: { getURL: () => `${scheme}://id/`, openOptionsPage: () => seen.opened.push("options") },
    storage: { local: area({ settings: { token: "t" }, repoList: { at: Date.now(), list } }), session: area({}) },
    tabs: { update: o => seen.opened.push(o), create: o => seen.opened.push(o) },
    omnibox: {
      setDefaultSuggestion: s => seen.first.push(s.description),
      onInputStarted: event("started"), onInputChanged: event("changed"), onInputEntered: event("entered"),
    },
  };
  await import(`../background.js?${scheme}`);
  return { on, seen };
}

test("background script in both browsers", async () => {
  for (const [scheme, first, below] of [
    ["moz-extension", "Enter opens the top match", ["flex-admin", "flex-service"]],
    ["chrome-extension", "<match>flex-admin</match>", ["flex-service"]],
  ]) {
    const { on, seen } = await loadBackground(scheme);
    let rows;
    on.started();
    await on.changed("flex", r => (rows = r));
    assert.equal(seen.first.at(-1), first);
    assert.deepEqual(rows.map(r => r.content), below);
    await on.entered("flex 504", "currentTab");
    await on.entered("flex", "newBackgroundTab");
    assert.deepEqual(seen.opened, [
      { url: "https://github.com/Acme/flex-admin/pull/504" },
      { url: "https://github.com/Acme/flex-admin", active: false },
    ]);
  }
});

test("Chrome build: own manifest, every referenced file present", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "gh-omnibox-build-"));
  try {
    buildChrome(out);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    const source = JSON.parse(fs.readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
    assert.deepEqual(manifest.background, { service_worker: "background.js", type: "module" });
    assert.equal(manifest.browser_specific_settings, undefined);
    assert.equal(manifest.minimum_chrome_version, "116");
    assert.equal(manifest.version, source.version);
    assert.deepEqual(source.background, { scripts: ["background.js"], type: "module" });
    const files = fs.readdirSync(out);
    assert.ok(files.includes(manifest.options_ui.page));
    for (const f of files.filter(f => f.endsWith(".js")))
      for (const [, dep] of fs.readFileSync(path.join(out, f), "utf8").matchAll(/from "\.\/(.+?)"/g)) assert.ok(files.includes(dep), `${f} needs ${dep}`);
  } finally { fs.rmSync(out, { recursive: true }); }
});

// Drives a headless Firefox with a temporary profile against a fake GitHub server.
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const FIREFOX = process.env.FIREFOX ?? "/Applications/Firefox.app/Contents/MacOS/firefox";
const ROOT = path.resolve(import.meta.dirname, "..");
const ID = "gh-omnibox@local.invalid";
const sleep = ms => new Promise(r => setTimeout(r, ms));

const REPOS = ["flex-service", "flex-admin", "billing"].map(name => ({ name, archived: false, private: true }));
const PULLS = [{ number: 504, title: "Fix argon2 & <b> hashing" }, { number: 503, title: "Bump rails" }];
const server = http.createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization, content-type" });
    res.end(JSON.stringify(body));
  };
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return send(200, {});
  if (url.pathname.startsWith("/web/")) return send(200, {});
  if (req.headers.authorization !== "Bearer fake-token") return send(401, {});
  if (url.pathname === "/orgs/Acme/repos") return send(200, REPOS);
  if (url.pathname === "/graphql") return send(200, { data: { repository: { pullRequests: { nodes: PULLS } } } });
  if (url.pathname === "/search/issues") return send(200, { items: [{ number: 12, title: "Ancient thing" }] });
  if (url.pathname.endsWith("/pulls/77")) return send(200, { number: 77, title: "Old PR" });
  return send(404, {});
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gh-omnibox-"));
const addon = path.join(tmp, "addon");
const profile = path.join(tmp, "profile");
fs.mkdirSync(addon);
fs.mkdirSync(profile);
for (const f of ["manifest.json", "background.js", "app.js", "match.js", "github.js", "options.html", "options.js"]) {
  let s = fs.readFileSync(path.join(ROOT, f), "utf8");
  if (f === "github.js") s = s.replace("https://api.github.com", origin);
  if (f === "app.js") s = s.replaceAll("https://github.com", `${origin}/web`);
  if (f === "manifest.json") {
    const m = JSON.parse(s);
    m.host_permissions = ["http://127.0.0.1/*"];
    m.content_security_policy = { extension_pages: "script-src 'self'" };
    s = JSON.stringify(m);
  }
  fs.writeFileSync(path.join(addon, f), s);
}

const probe = net.createServer();
await new Promise(r => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise(r => probe.close(r));
fs.writeFileSync(path.join(profile, "user.js"), Object.entries({
  "marionette.port": port,
  "browser.shell.checkDefaultBrowser": false,
  "browser.aboutwelcome.enabled": false,
  "browser.search.suggest.enabled": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  "app.update.auto": false,
  "app.update.disabledForTesting": true,
  "extensions.webextensions.keepStorageOnUninstall": true,
  "extensions.webextensions.keepUuidOnUninstall": true,
}).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n"));

async function start() {
  const proc = spawn(FIREFOX, ["--headless", "--no-remote", "--profile", profile, "--marionette", "--remote-allow-system-access"],
    { stdio: "ignore", env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });
  let sock;
  for (let i = 0; ; i++) {
    try {
      await new Promise((ok, no) => { sock = net.connect(port, "127.0.0.1", ok); sock.once("error", no); });
      break;
    } catch (e) { if (i > 80) throw e; await sleep(400); }
  }
  let buf = Buffer.alloc(0), id = 0;
  const waiting = new Map();
  sock.on("error", () => {});
  sock.on("data", d => {
    buf = Buffer.concat([buf, d]);
    for (let c; (c = buf.indexOf(58)) >= 0;) {
      const n = Number(buf.subarray(0, c));
      if (buf.length < c + 1 + n) return;
      const m = JSON.parse(buf.subarray(c + 1, c + 1 + n));
      buf = buf.subarray(c + 1 + n);
      if (!Array.isArray(m)) continue;
      const [ok, no] = waiting.get(m[1]);
      m[2] ? no(new Error(`${m[2].error}: ${m[2].message}`)) : ok(m[3]);
    }
  });
  const cmd = (name, params = {}) => new Promise((ok, no) => {
    waiting.set(++id, [ok, no]);
    const s = JSON.stringify([0, id, name, params]);
    sock.write(`${Buffer.byteLength(s)}:${s}`);
  });
  await cmd("WebDriver:NewSession", {});
  await cmd("Addon:Install", { path: addon, temporary: true });
  await cmd("Marionette:SetContext", { value: "chrome" });
  await sleep(1000);
  const js = async (script, ...args) => (await cmd("WebDriver:ExecuteScript", { script: `const w = Services.wm.getMostRecentWindow("navigator:browser"); ${script}`, args })).value;
  const key = (k, mods = {}) => js(`
    const t = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
    t.beginInputTransactionForTests(w);
    const code = { ArrowDown: 40, Enter: 13 }[arguments[0]] || 0;
    const mod = arguments[1].alt ? new w.KeyboardEvent("", { key: "Alt", keyCode: 18 }) : null;
    if (mod) t.keydown(mod);
    const e = new w.KeyboardEvent("", { key: arguments[0], keyCode: code });
    t.keydown(e); t.keyup(e);
    if (mod) t.keyup(mod);`, k, mods);
  return {
    js, key, cmd,
    async type(text) {
      await js(`w.focus(); w.gURLBar.view?.close(); w.gURLBar.value = ""; w.gURLBar.focus();`);
      for (const c of text) { await key(c); await sleep(40); }
      await sleep(900);
    },
    value: () => js(`return w.gURLBar.value`),
    rows: () => js(`return [...w.document.querySelectorAll(".urlbarView-row")].filter(r => r.getBoundingClientRect().height > 0).map(r => (r.querySelector(".urlbarView-title")?.textContent || r.textContent).trim())`),
    url: async () => { await sleep(1200); return (await js(`return w.gBrowser.currentURI.spec`)).replace(`${origin}/web`, ""); },
    tabs: () => js(`return w.gBrowser.tabs.length`),
    async stop() {
      await cmd("Marionette:Quit", { flags: ["eForceQuit"] }).catch(() => {});
      sock.destroy();
      for (let i = 0; i < 40 && proc.exitCode === null && proc.signalCode === null; i++) await sleep(250);
    },
  };
}

let ff, failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message.replace(/\n/g, "\n     ")}`); }
}
const FIRST = "Enter opens the top match";

async function options(fill) {
  const host = await ff.js(`return WebExtensionPolicy.getByID(arguments[0]).mozExtensionHostname`, ID);
  await ff.cmd("Marionette:SetContext", { value: "content" });
  await ff.cmd("WebDriver:Navigate", { url: `moz-extension://${host}/options.html` });
  await sleep(500);
  const run = async (script, ...args) => (await ff.cmd("WebDriver:ExecuteScript", { script, args })).value;
  if (fill) {
    await run(`document.getElementById("org").value = arguments[0]; document.getElementById("token").value = arguments[1]; document.querySelector("button").click();`, ...fill);
    await sleep(1200);
  }
  const seen = await run(`return { org: document.getElementById("org").value, token: document.getElementById("token").value, hint: document.getElementById("token").placeholder, status: document.getElementById("status").textContent }`);
  await ff.cmd("Marionette:SetContext", { value: "chrome" });
  return seen;
}

try {
  ff = await start();
  console.log("Firefox", await ff.js(`return Services.appinfo.version`));
  await check("no settings: Enter opens the options page", async () => {
    await ff.type("gh flex"); await ff.key("Enter"); await sleep(1200);
    const all = await ff.js(`return w.gBrowser.tabs.map(t => t.linkedBrowser.currentURI.spec)`);
    assert.ok(all.some(u => u.endsWith("/options.html")), all.join(", "));
  });
  await check("options: wrong token shows an error", async () => assert.match((await options(["Acme", "wrong"])).status, /rejected the token/));
  await check("options: good token loads repos and is not shown", async () => {
    const seen = await options(["Acme", "fake-token"]);
    assert.match(seen.status, /loaded 3 repositories, 3 private/);
    assert.equal(seen.token, "");
    assert.match(seen.hint, /Saved/);
  });
  await check("gh flex", async () => { await ff.type("gh flex"); assert.deepEqual(await ff.rows(), [FIRST, "flex-admin", "flex-service"]); });
  await check("down, down, space: name filled in, pull requests listed", async () => {
    await ff.key("ArrowDown"); await ff.key("ArrowDown");
    assert.equal(await ff.value(), "gh flex-service");
    await ff.key(" "); await sleep(900);
    assert.deepEqual(await ff.rows(), [FIRST, "flex-service", "flex-service › #504 Fix argon2 & <b> hashing", "flex-service › #503 Bump rails"]);
  });
  await check("exact name stays listed", async () => { await ff.type("gh flex-admin"); assert.deepEqual(await ff.rows(), [FIRST, "flex-admin"]); });
  await check("number", async () => { await ff.type("gh flex 504"); assert.deepEqual(await ff.rows(), [FIRST, "flex-admin › #504 Fix argon2 & <b> hashing"]); });
  await check("number outside the recent list", async () => { await ff.type("gh flex 77"); assert.deepEqual(await ff.rows(), [FIRST, "flex-admin › #77 Old PR"]); });
  await check("fuzzy title", async () => { await ff.type("gh flex argn"); assert.deepEqual(await ff.rows(), [FIRST, "flex-admin › #504 Fix argon2 & <b> hashing"]); });
  await check("GitHub search fallback", async () => { await ff.type("gh flex ancient"); assert.deepEqual(await ff.rows(), [FIRST, "flex-admin › #12 Ancient thing"]); });
  for (const [text, want] of [
    ["gh flex", "/Acme/flex-admin"], ["gh flex ", "/Acme/flex-admin"], ["gh flex 504", "/Acme/flex-admin/pull/504"],
    ["gh flex argn", "/Acme/flex-admin/pull/504"], ["gh zzz", "/search?q=org%3AAcme%20zzz&type=repositories"],
  ]) await check(`Enter on "${text}"`, async () => { await ff.type(text); await ff.key("Enter"); assert.equal(await ff.url(), want); });
  await check("Enter on a highlighted pull request", async () => {
    await ff.type("gh flex "); await ff.key("ArrowDown"); await ff.key("ArrowDown"); await ff.key("ArrowDown"); await ff.key("Enter");
    assert.equal(await ff.url(), "/Acme/flex-admin/pull/503");
  });
  await check("Option+Enter opens a new tab", async () => {
    const before = await ff.tabs();
    await ff.type("gh billing"); await ff.key("Enter", { alt: true });
    assert.equal(await ff.url(), "/Acme/billing");
    assert.equal(await ff.tabs(), before + 1);
  });
  await check("picked repo is remembered", async () => {
    await ff.type("gh flex"); await ff.key("ArrowDown"); await ff.key("ArrowDown"); await ff.key("Enter");
    assert.equal(await ff.url(), "/Acme/flex-service");
    await ff.type("gh flex"); assert.deepEqual(await ff.rows(), [FIRST, "flex-service", "flex-admin"]);
    await ff.key("Enter"); assert.equal(await ff.url(), "/Acme/flex-service");
  });
  await check("repo picked with space, then a pull request, is remembered", async () => {
    await ff.type("gh fle"); await ff.key("ArrowDown"); await ff.key("ArrowDown");
    for (const c of " 504") { await ff.key(c); await sleep(60); }
    await sleep(900); await ff.key("Enter");
    assert.equal(await ff.url(), "/Acme/flex-service/pull/504");
    await ff.type("gh fle"); await ff.key("Enter"); assert.equal(await ff.url(), "/Acme/flex-service");
    await ff.type("gh fl"); await ff.key("Enter"); assert.equal(await ff.url(), "/Acme/flex-admin");
  });
  await ff.stop();
  ff = await start();
  await check("picked repo survives the restart", async () => {
    await ff.type("gh flex"); assert.deepEqual(await ff.rows(), [FIRST, "flex-service", "flex-admin"]);
  });
  await check("settings survive a restart with the two about:config settings", async () => {
    const seen = await options();
    assert.equal(seen.org, "Acme");
    assert.match(seen.hint, /Saved/);
  });
} catch (e) { failed++; console.log("FAILED", e.stack); } finally {
  await ff?.stop();
  server.close();
  // Only processes using this run's temporary profile.
  try { execFileSync("pkill", ["-f", profile]); await sleep(1000); } catch {}
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);

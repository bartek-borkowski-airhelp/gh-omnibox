import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../app.js";

const HOUR = 3600e3;
const REPOS = [["flex-service", 0], ["flex-admin", 0], ["old-flex", 1]].map(([name, archived]) => ({ name, owner: { login: "Acme" }, archived: !!archived, private: true, extra: "x" }));
const cachedForm = list => list.map(({ name, owner, archived, private: p }) => ({ owner: owner.login, name, archived, private: p }));
const PULLS = [{ number: 504, title: "Fix argon2 & <b>" }, { number: 503, title: "Bump rails" }];

function area(data = {}) {
  return { data, get: async k => ({ [k]: structuredClone(data[k]) }), set: async o => void Object.assign(data, structuredClone(o)) };
}

function setup({ settings = { token: "t0k" }, handler, cached, list = REPOS } = {}) {
  const calls = [];
  const clock = { t: 1000 * HOUR };
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push(u.pathname + (u.pathname.startsWith("/search") ? "?" + u.searchParams.get("q") : ""));
    assert.equal(u.origin, "https://api.github.com");
    assert.equal(init.headers.Authorization, "Bearer t0k");
    const custom = await handler?.(u, init, reply);
    if (custom) return custom;
    if (u.pathname === "/user/repos") return reply(200, u.searchParams.get("page") === "1" ? list : []);
    if (u.pathname === "/graphql") return reply(200, { data: { repository: { pullRequests: { nodes: PULLS } } } });
    if (u.pathname.startsWith("/search/issues")) return reply(200, { items: [{ number: 12, title: "Ancient thing" }] });
    const m = /\/pulls\/(\d+)$/.exec(u.pathname);
    if (m) return m[1] === "77" ? reply(200, { number: 77, title: "Old PR" }) : reply(404, {});
    throw Error("unexpected " + url);
  };
  const local = area({ settings, ...(cached ? { repoList: { at: clock.t - cached * HOUR, list: cachedForm(list) } } : {}) });
  const session = area();
  return { calls, clock, local, session, app: createApp({ local, session, fetch, now: () => clock.t, delay: async () => {} }) };
}
const contents = rows => rows.map(r => r.content);
const GH = "https://github.com/Acme";

test("repo rows and Enter", async () => {
  const { app } = setup();
  assert.deepEqual(contents(await app.rows("flex")), ["flex-admin", "flex-service", "old-flex"]);
  assert.equal(await app.resolve("flex"), `${GH}/flex-admin`);
  assert.equal(await app.resolve("flex-service"), `${GH}/flex-service`);
  assert.equal(await app.resolve("flex "), `${GH}/flex-admin`);
  assert.equal(await app.resolve(""), GH);
});

test("a row never repeats the typed text", async () => {
  const { app } = setup();
  assert.equal((await app.rows("flex-admin"))[0].content, "flex-admin/");
  assert.equal((await app.rows("flex-admin "))[0].content, "flex-admin/");
  assert.equal(await app.resolve("flex-admin/"), `${GH}/flex-admin`);
});

test("space lists the repo, then its pull requests", async () => {
  const { app } = setup();
  const rows = await app.rows("flex ");
  assert.deepEqual(contents(rows), ["flex-admin", "flex-admin #504", "flex-admin #503"]);
  assert.equal(rows[1].label, "flex-admin › #504 Fix argon2 & <b>");
});

test("digits find the exact pull request only", async () => {
  const { app, calls } = setup();
  assert.deepEqual(contents(await app.rows("flex 504")), ["flex-admin #504"]);
  assert.equal((await app.rows("flex 77"))[0].label, "flex-admin › #77 Old PR");
  assert.deepEqual(await app.rows("flex 50"), []);
  assert.ok(!calls.some(c => c.startsWith("/search")));
});

test("Enter on a number asks GitHub nothing once repos are cached", async () => {
  const { app, calls } = setup({ cached: 1 });
  assert.equal(await app.resolve("flex 504"), `${GH}/flex-admin/pull/504`);
  assert.deepEqual(calls, []);
});

test("text matches titles locally, GitHub search only when nothing matches", async () => {
  const { app, calls } = setup();
  assert.deepEqual(contents(await app.rows("flex argn")), ["flex-admin #504"]);
  assert.ok(!calls.some(c => c.startsWith("/search")));
  assert.deepEqual(contents(await app.rows("flex ancient")), ["flex-admin #12"]);
  assert.ok(calls.includes("/search/issues?ancient repo:Acme/flex-admin is:pr in:title"));
  assert.equal(await app.resolve("flex argn"), `${GH}/flex-admin/pull/504`);
  assert.equal(await app.resolve("flex ancient"), `${GH}/flex-admin/pull/12`);
});

test("no pull request found: Enter opens the repo's pull request search", async () => {
  const { app } = setup({ handler: (u, i, reply) => u.pathname.startsWith("/search") && reply(200, { items: [] }) });
  assert.equal(await app.resolve("flex zzz"), `${GH}/flex-admin/pulls?q=is%3Apr%20zzz`);
});

test("no repo match: Enter searches the only owner", async () => {
  const { app } = setup();
  assert.deepEqual(await app.rows("zzz"), []);
  assert.equal(await app.resolve("zzz"), "https://github.com/search?q=user%3AAcme%20zzz&type=repositories");
});

test("repo cache: fresh is reused, stale is served while one refresh runs", async () => {
  const fresh = setup({ cached: 23 });
  await fresh.app.rows("flex");
  assert.deepEqual(fresh.calls, []);

  let release;
  const gate = new Promise(r => (release = r));
  const stale = setup({ cached: 25, handler: async () => { await gate; } });
  assert.equal((await stale.app.rows("flex")).length, 3);
  assert.equal((await stale.app.rows("fle")).length, 3);
  assert.deepEqual(stale.calls, ["/user/repos"]);
  release();
  await stale.app.refresh();
  assert.equal(stale.local.data.repoList.at, stale.clock.t);
  assert.deepEqual(Object.keys(stale.local.data.repoList.list[0]), ["owner", "name", "archived", "private"]);
});

test("pull request cache lasts 5 minutes, parallel lookups share one call", async () => {
  const { app, calls, clock } = setup({ cached: 1 });
  await Promise.all([app.resolve("flex argn"), app.resolve("flex rails")]);
  assert.deepEqual(calls, ["/graphql"]);
  clock.t += 4 * 60e3;
  await app.rows("flex ");
  assert.equal(calls.length, 1);
  clock.t += 2 * 60e3;
  await app.rows("flex ");
  assert.equal(calls.length, 2);
});

test("repo list follows pagination", async () => {
  const many = Array.from({ length: 100 }, (_, i) => ({ name: `r${i}`, owner: { login: "Acme" }, archived: false, private: true }));
  const { app } = setup({ handler: (u, i, reply) => u.pathname === "/user/repos" && u.searchParams.get("page") === "1" && reply(200, many) });
  // page 2 returns [] from the default handler, so only the first 100 are listed
  assert.equal(await app.resolve("r99"), `${GH}/r99`);
});

test("no token: no calls, resolve returns null", async () => {
  for (const settings of [undefined, { token: "" }]) {
    const { app, calls, local } = setup({ settings: settings ?? null });
    if (!settings) delete local.data.settings;
    assert.deepEqual(await app.rows("flex"), []);
    assert.equal(await app.resolve("flex 504"), null);
    assert.deepEqual(calls, []);
  }
});

test("token fails before any list was loaded: Enter searches all of GitHub", async () => {
  const { app } = setup({ handler: (u, i, reply) => reply(401, {}) });
  assert.equal(await app.resolve("flex"), "https://github.com/search?q=flex&type=repositories");
});

test("expired token: cached repos still open, the error is saved", async () => {
  const { app, local } = setup({ cached: 25, handler: (u, i, reply) => reply(401, {}) });
  assert.equal(await app.resolve("flex"), `${GH}/flex-admin`);
  assert.deepEqual(contents(await app.rows("flex ")), ["flex-admin"]);
  assert.equal(await app.resolve("flex argn"), `${GH}/flex-admin/pulls?q=is%3Apr%20argn`);
  assert.match(local.data.status.error, /token/i);
});

test("a failed repo refresh is retried after a minute, not on every key", async () => {
  const { app, calls, clock } = setup({ handler: (u, i, reply) => reply(401, {}) });
  await app.rows("f");
  await app.rows("fl");
  assert.equal(calls.length, 1);
  clock.t += 61e3;
  await app.rows("fle");
  assert.equal(calls.length, 2);
});

test("number row stays when its title cannot load", async () => {
  const { app } = setup({ cached: 1, handler: (u, i, reply) => reply(500, {}) });
  assert.deepEqual(await app.rows("flex 9"), [{ content: "flex-admin #9", label: "flex-admin › #9" }]);
});

test("rows for old text are dropped when newer text arrived", async () => {
  const { app } = setup();
  const old = app.rows("flex argn");
  const latest = app.rows("flex rails");
  assert.equal(await old, null);
  assert.deepEqual(contents(await latest), ["flex-admin #503"]);
});

test("picking another repo is remembered for exactly that text", async () => {
  const { app } = setup({ cached: 1 });
  app.start();
  await app.rows("fl");
  await app.rows("flex");
  assert.equal(await app.resolve("flex-service"), `${GH}/flex-service`);
  assert.equal(await app.resolve("flex"), `${GH}/flex-service`);
  assert.equal(await app.resolve("FLEX 504"), `${GH}/flex-service/pull/504`);
  assert.deepEqual(contents(await app.rows("flex")), ["flex-service", "flex-admin", "old-flex"]);
  assert.equal(await app.resolve("fl"), `${GH}/flex-admin`);
  app.start();
  await app.rows("flex");
  await app.resolve("flex-admin");
  assert.equal(await app.resolve("flex"), `${GH}/flex-admin`);
});

test("picking with space and opening a pull request is remembered too", async () => {
  const { app } = setup({ cached: 1 });
  app.start();
  await app.rows("flex");
  await app.rows("flex-service ");
  await app.rows("flex-service 504");
  await app.resolve("flex-service 504");
  assert.equal(await app.resolve("flex"), `${GH}/flex-service`);
});

test("not remembered: no Enter, typed or pasted full names, the top match", async () => {
  const { app, local } = setup({ cached: 1 });
  app.start();
  await app.rows("flex");
  await app.rows("flex-service ");
  app.start();
  await app.rows("flex-service 504");
  await app.resolve("flex-service 504");
  app.start();
  await app.rows("flex-servic");
  await app.rows("flex-service");
  await app.resolve("flex-service");
  app.start();
  await app.rows("flex");
  await app.resolve("flex-admin");
  assert.equal(local.data.picks, undefined);
});

test("a full name always opens its own repo", async () => {
  const { app } = setup({ cached: 1 });
  app.start();
  await app.rows("flex-admin");
  await app.resolve("flex-service");
  assert.equal(await app.resolve("flex-admin"), `${GH}/flex-admin`);
});

test("a remembered repo that no longer exists is ignored", async () => {
  const { app, local } = setup({ cached: 1 });
  local.data.picks = { flex: "Acme/gone" };
  assert.equal(await app.resolve("flex"), `${GH}/flex-admin`);
});

const MIXED = [["Acme", "flex"], ["Zed", "flex"], ["Zed", "flex-tool"]].map(([login, name]) => ({ name, owner: { login }, archived: false, private: true }));

test("several owners: each repo keeps its own, shown only for shared names", async () => {
  const { app, calls } = setup({ cached: 1, list: MIXED });
  assert.deepEqual((await app.rows("fl")).map(r => r.label), ["Acme/flex", "Zed/flex", "flex-tool"]);
  assert.equal(await app.resolve("flex-tool"), "https://github.com/Zed/flex-tool");
  assert.equal(await app.resolve("Zed/flex"), "https://github.com/Zed/flex");
  assert.equal(await app.resolve("Zed/flex 504"), "https://github.com/Zed/flex/pull/504");
  assert.equal((await app.rows("Zed/flex"))[0].content, "Zed/flex/");
  assert.equal((await app.rows("Zed/flex 504"))[0].content, "Zed/flex #504");
  await app.rows("flex-tool ancient");
  assert.ok(calls.includes("/search/issues?ancient repo:Zed/flex-tool is:pr in:title"));
});

test("several owners: no match searches all of GitHub, empty text opens the repo list", async () => {
  const { app } = setup({ cached: 1, list: MIXED });
  assert.equal(await app.resolve("qqq"), "https://github.com/search?q=qqq&type=repositories");
  assert.equal(await app.resolve(""), "https://github.com/repos");
});

test("a pick between repos that share a name is remembered", async () => {
  const { app } = setup({ cached: 1, list: MIXED });
  app.start();
  await app.rows("flex");
  await app.resolve("Zed/flex");
  assert.equal(await app.resolve("flex"), "https://github.com/Zed/flex");
  assert.equal(await app.resolve("Acme/flex"), "https://github.com/Acme/flex");
});

test("refresh saves counts and owners", async () => {
  const { app, local, clock } = setup({ list: MIXED });
  await app.refresh();
  assert.deepEqual(local.data.status, { at: clock.t, total: 3, private: 3, owners: ["Acme", "Zed"] });
});

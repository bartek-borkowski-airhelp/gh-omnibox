import test from "node:test";
import assert from "node:assert/strict";
import { parse, rankRepos, rankPulls } from "../match.js";

const repos = (...names) => names.map(n => ({ name: n.replace("!", ""), archived: n.endsWith("!"), private: true }));
const names = (q, list) => rankRepos(q, list).map(r => r.name);
const numbers = (q, list) => rankPulls(q, list).map(p => p.number);

test("parse splits name, query and number", () => {
  assert.deepEqual(parse("flex"), { name: "flex", query: "", number: null, hasSpace: false });
  assert.deepEqual(parse("flex "), { name: "flex", query: "", number: null, hasSpace: true });
  assert.deepEqual(parse("  flex/  504 "), { name: "flex", query: "504", number: 504, hasSpace: true });
  assert.equal(parse("flex #504").number, 504);
  assert.equal(parse("flex 504 fix").number, null);
});

test("repo tiers: exact, prefix, later word, initials, groups, inside a word, scattered", () => {
  assert.deepEqual(
    names("mag", repos("amp-ray-go", "image-store", "main-grid", "mobile-app-gateway", "big-magnet", "magic-number", "mag", "billing")),
    ["mag", "magic-number", "big-magnet", "mobile-app-gateway", "main-grid", "image-store", "amp-ray-go"]);
  assert.deepEqual(names("mag", repos("template-ring", "image-store", "billing")), ["image-store", "template-ring"]);
  assert.deepEqual(names("mag", repos("tamarag", "image-store")), ["image-store", "tamarag"]);
});

test("initials beat groups, groups beat stray letters", () => {
  const list = repos("muvo-astral-plane", "mobile-app");
  assert.deepEqual(names("map", list), ["muvo-astral-plane", "mobile-app"]);
  assert.deepEqual(names("moap", list), ["mobile-app", "muvo-astral-plane"]);
});

test("fewer groups win over more words", () => {
  const list = repos("mobile-app-playground", "mobile-app-x-gateway-long", "mobile-app");
  for (const q of ["moap", "mobapp", "mapp"]) assert.equal(names(q, list)[0], "mobile-app", q);
  assert.equal(names("map", list)[0], "mobile-app-playground");
});

test("words also split on underscore and camelCase; typed separators are optional", () => {
  assert.deepEqual(names("mag", repos("mobile_app_gateway")), ["mobile_app_gateway"]);
  assert.deepEqual(names("mag", repos("image", "MobileAppGateway")), ["MobileAppGateway", "image"]);
  assert.deepEqual(names("mobile-gateway", repos("mobile-app-gateway")), ["mobile-app-gateway"]);
  assert.deepEqual(names("-", repos("a-b", "c")), ["a-b"]);
});

test("scattered: fewest stray letters first", () => {
  assert.deepEqual(names("moap", repos("xmxoxaxp", "muvo-astral-plane")), ["muvo-astral-plane", "xmxoxaxp"]);
});

test("a later word start beats an earlier substring", () => {
  assert.deepEqual(names("flex", repos("reflex", "reflex-flex")), ["reflex-flex", "reflex"]);
});

test("repo ties: shorter first, then alphabetical", () => {
  assert.deepEqual(names("flex", repos("flex-zz", "flex-service", "flex-aa")), ["flex-aa", "flex-zz", "flex-service"]);
});

test("archived repos come last, except on an exact name", () => {
  assert.deepEqual(names("flex", repos("flex-a!", "reflex")), ["reflex", "flex-a"]);
  assert.deepEqual(names("flex", repos("flex!", "flex-admin")), ["flex", "flex-admin"]);
});

test("repo match ignores case; empty name matches nothing", () => {
  assert.deepEqual(names("FLEX", repos("Flex-api")), ["Flex-api"]);
  assert.deepEqual(names("", repos("flex")), []);
});

test("pull titles: substring, scattered letters in one word, every word needed", () => {
  const pulls = [
    { number: 1, title: "Fix argon2 hashing" },
    { number: 2, title: "Bump rails" },
    { number: 3, title: "[TEAM-123] Remove argon" },
  ];
  assert.deepEqual(numbers("argn", pulls), [1, 3]);
  assert.deepEqual(numbers("team-123", pulls), [3]);
  assert.deepEqual(numbers("argon fix", pulls), [1]);
  assert.deepEqual(numbers("fxb", pulls), []);
  assert.deepEqual(numbers("", pulls), [1, 2, 3]);
});

import { createApp } from "./app.js";

const app = createApp({ local: chrome.storage.local, session: chrome.storage.session, fetch: (...args) => fetch(...args) });

// Chrome reads descriptions as XML, Firefox as plain text.
const isFirefox = chrome.runtime.getURL("").startsWith("moz-extension:");
const XML = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const describe = label => (isFirefox ? label : label.replace(/[&<>"']/g, c => XML[c]));

// Firefox updates this row one keystroke late, so its text stays fixed.
chrome.omnibox.setDefaultSuggestion({ description: "Enter opens the top match" });

chrome.omnibox.onInputStarted.addListener(() => app.start());

chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const rows = await app.rows(text);
  if (rows) suggest(rows.map(({ content, label }) => ({ content, description: describe(label) })));
});

chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  const url = await app.resolve(text);
  if (!url) return chrome.runtime.openOptionsPage();
  if (disposition === "currentTab") return chrome.tabs.update({ url });
  return chrome.tabs.create({ url, active: disposition === "newForegroundTab" });
});

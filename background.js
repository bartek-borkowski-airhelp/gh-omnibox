import { createApp } from "./app.js";
import { createPresenter } from "./browser.js";

const app = createApp({ local: chrome.storage.local, session: chrome.storage.session, fetch: (...args) => fetch(...args) });
const present = createPresenter(chrome.runtime.getURL("").startsWith("moz-extension:"));

chrome.omnibox.setDefaultSuggestion({ description: present("", []).first });

chrome.omnibox.onInputStarted.addListener(() => app.start());

chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const rows = await app.rows(text);
  if (!rows) return;
  const { first, suggestions } = present(text, rows);
  chrome.omnibox.setDefaultSuggestion({ description: first });
  suggest(suggestions);
});

chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  const url = await app.resolve(text);
  if (!url) return chrome.runtime.openOptionsPage();
  if (disposition === "currentTab") return chrome.tabs.update({ url });
  return chrome.tabs.create({ url, active: disposition === "newForegroundTab" });
});

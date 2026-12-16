import { createApp } from "./app.js";

const { local, session } = chrome.storage;
const app = createApp({ local, session, fetch: (...args) => fetch(...args) });
const $ = id => document.getElementById(id);

function statusText(status) {
  if (!status) return "No repositories loaded yet.";
  const at = new Date(status.at).toLocaleString();
  if (status.error) return `${at}: ${status.error}`;
  const hint = status.private ? "" : " No private ones: the token may still need an owner's approval.";
  const from = status.owners?.length ? ` from ${status.owners.join(", ")}` : "";
  return `${at}: ${status.total} repositories${from}, ${status.private} private.${hint}`;
}

async function show() {
  const { settings = {}, status } = await local.get(["settings", "status"]);
  $("token").value = "";
  $("token").placeholder = settings.token ? "Saved. Leave empty to keep it." : "";
  $("status").textContent = statusText(status);
}

$("form").addEventListener("submit", async event => {
  event.preventDefault();
  const { settings = {} } = await local.get("settings");
  await local.set({ settings: { token: $("token").value.trim() || settings.token || "" } });
  $("status").textContent = "Loading repositories…";
  await app.refresh().catch(() => {});
  await show();
});

show();

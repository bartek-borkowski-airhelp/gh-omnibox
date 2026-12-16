import { createGithub } from "./github.js";
import { parse, rankPulls, rankRepos } from "./match.js";

const REPOS_TTL = 24 * 3600e3;
const PULLS_TTL = 5 * 60e3;
const LOOKUP_DELAY = 300;
const RETRY_AFTER = 60e3;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createApp({ local, session, fetch, now = Date.now, delay = wait }) {
  const running = new Map();
  let latest = 0;
  // Last repository text typed in this address bar session, before any row was picked.
  let typed = "";

  function start() {
    typed = "";
  }

  const read = async (area, key) => (await area.get(key))[key];
  const settings = async () => ({ org: "", token: "", ...(await read(local, "settings")) });

  // Calls with the same key share one request.
  function once(key, work) {
    if (!running.has(key)) running.set(key, work().finally(() => running.delete(key)));
    return running.get(key);
  }

  function refresh() {
    return settings().then(({ org, token }) => once(`repos ${org} ${token}`, async () => {
      try {
        if (!org || !token) throw new Error("Enter an organization and a token.");
        const list = await createGithub({ fetch, token, org }).repos();
        await local.set({
          repos: { org, at: now(), list },
          status: { at: now(), total: list.length, private: list.filter(r => r.private).length },
        });
        return list;
      } catch (error) {
        await local.set({ status: { at: now(), error: error.message } });
        throw error;
      }
    }));
  }

  // Cached list when there is one, however old. Empty when nothing can be loaded.
  async function repos({ org, token }) {
    const cached = await read(local, "repos");
    const status = await read(local, "status");
    const mayLoad = token && !(status?.error && now() - status.at < RETRY_AFTER);
    if (cached?.org === org) {
      if (mayLoad && now() - cached.at > REPOS_TTL) refresh().catch(() => {});
      return cached.list;
    }
    return mayLoad ? refresh().catch(() => []) : [];
  }

  // Ranked matches, with the repository picked earlier for this exact text first.
  async function findRepos(name, config) {
    const matches = rankRepos(name, await repos(config));
    const key = name.toLowerCase();
    if (matches[0]?.name.toLowerCase() === key) return matches;
    const picked = (await read(local, "picks"))?.[config.org]?.[key];
    const found = matches.find(r => r.name === picked);
    return found ? [found, ...matches.filter(r => r !== found)] : matches;
  }

  // Remembers `repo` for the typed text when it was picked over the top match.
  async function learn(from, repo, config) {
    if (!from || from.toLowerCase() === repo.toLowerCase()) return;
    const matches = await findRepos(from, config);
    if (matches[0]?.name === repo || !matches.some(r => r.name === repo)) return;
    const picks = (await read(local, "picks")) ?? {};
    await local.set({ picks: { ...picks, [config.org]: { ...picks[config.org], [from.toLowerCase()]: repo } } });
  }

  async function pulls(github, org, repo) {
    const key = `pulls ${org}/${repo}`;
    const cached = await read(session, key);
    if (cached && now() - cached.at <= PULLS_TTL) return cached.list;
    return once(key, async () => {
      const list = await github.pulls(repo);
      await session.set({ [key]: { at: now(), list } });
      return list;
    });
  }

  const pullRow = (repo, { number, title }) => ({
    content: `${repo} #${number}`,
    label: `${repo} › #${number}${title ? ` ${title}` : ""}`,
  });

  async function rows(text) {
    const turn = ++latest;
    const outdated = () => turn !== latest;
    const { name, query, number, hasSpace } = parse(text);
    if (!hasSpace) typed = name;
    const config = await settings();
    const { org, token } = config;
    const matches = org ? await findRepos(name, config) : [];
    if (outdated()) return null;

    // Firefox hides a row whose content equals the typed text.
    const repoRow = repo => ({ content: repo.name === name ? `${repo.name}/` : repo.name, label: repo.name });
    if (!hasSpace) return matches.map(repoRow);
    if (!matches.length) return [];

    const repo = matches[0].name;
    const github = createGithub({ fetch, token, org });
    const recent = token ? await pulls(github, org, repo).catch(() => []) : [];
    if (outdated()) return null;
    if (!query) return [repoRow(matches[0]), ...recent.map(p => pullRow(repo, p))];

    const found = number === null ? rankPulls(query, recent) : recent.filter(p => p.number === number);
    if (found.length) return found.map(p => pullRow(repo, p));

    const untitled = number === null ? [] : [pullRow(repo, { number })];
    if (!token) return untitled;
    await delay(LOOKUP_DELAY);
    if (outdated()) return null;
    try {
      const remote = number === null ? await github.searchPulls(repo, query) : [await github.pull(repo, number)].filter(Boolean);
      return outdated() ? null : remote.map(p => pullRow(repo, p));
    } catch {
      return outdated() ? null : untitled;
    }
  }

  async function resolve(text) {
    latest++;
    const from = typed;
    typed = "";
    const { name, query, number } = parse(text);
    const config = await settings();
    const { org, token } = config;
    if (!org) return null;
    const base = `https://github.com/${encodeURIComponent(org)}`;
    if (!name) return base;

    const repo = (await findRepos(name, config))[0]?.name;
    if (!repo) return `https://github.com/search?q=${encodeURIComponent(`org:${org} ${name}`)}&type=repositories`;
    // A picked row carries the full name.
    if (repo === name) await learn(from, repo, config);
    const repoUrl = `${base}/${encodeURIComponent(repo)}`;
    if (!query) return repoUrl;
    if (number !== null) return `${repoUrl}/pull/${number}`;

    if (token) {
      const github = createGithub({ fetch, token, org });
      const top = rankPulls(query, await pulls(github, org, repo).catch(() => []))[0]
        ?? (await github.searchPulls(repo, query).catch(() => []))[0];
      if (top) return `${repoUrl}/pull/${top.number}`;
    }
    return `${repoUrl}/pulls?q=${encodeURIComponent(`is:pr ${query}`)}`;
  }

  return { start, rows, resolve, refresh };
}

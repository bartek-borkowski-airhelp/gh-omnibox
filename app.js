import { createGithub } from "./github.js";
import { parse, rankPulls, rankRepos } from "./match.js";

const REPOS_TTL = 24 * 3600e3;
const PULLS_TTL = 5 * 60e3;
const LOOKUP_DELAY = 300;
const RETRY_AFTER = 60e3;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const fullName = repo => `${repo.owner}/${repo.name}`;

// Adds the text that identifies each repository: its name, or owner/name when owners share that name.
function withIds(repos) {
  const count = new Map();
  for (const { name } of repos) count.set(name.toLowerCase(), (count.get(name.toLowerCase()) ?? 0) + 1);
  return repos.map(repo => ({ ...repo, id: count.get(repo.name.toLowerCase()) > 1 ? fullName(repo) : repo.name }));
}

export function createApp({ local, session, fetch, now = Date.now, delay = wait }) {
  const running = new Map();
  let latest = 0;
  // Last repository text typed in this address bar session, before any row was picked.
  let typed = "";

  function start() {
    typed = "";
  }

  const read = async (area, key) => (await area.get(key))[key];
  const readToken = async () => (await read(local, "settings"))?.token ?? "";

  // Calls with the same key share one request.
  function once(key, work) {
    if (!running.has(key)) running.set(key, work().finally(() => running.delete(key)));
    return running.get(key);
  }

  async function refresh() {
    const token = await readToken();
    return once(`repos ${token}`, async () => {
      try {
        if (!token) throw new Error("Enter a token.");
        const list = await createGithub({ fetch, token }).repos();
        await local.set({
          repoList: { at: now(), list },
          status: {
            at: now(),
            total: list.length,
            private: list.filter(r => r.private).length,
            owners: [...new Set(list.map(r => r.owner))].sort(),
          },
        });
        return list;
      } catch (error) {
        await local.set({ status: { at: now(), error: error.message } });
        throw error;
      }
    });
  }

  // Cached list when there is one, however old. Empty when nothing can be loaded.
  async function loadRepos() {
    const cached = await read(local, "repoList");
    const status = await read(local, "status");
    const mayLoad = !(status?.error && now() - status.at < RETRY_AFTER);
    if (!cached) return mayLoad ? refresh().catch(() => []) : [];
    if (mayLoad && now() - cached.at > REPOS_TTL) refresh().catch(() => {});
    return cached.list;
  }

  // Ranked matches, with the repository picked earlier for this exact text first.
  async function findRepos(name, repos) {
    const key = name.toLowerCase();
    const matches = rankRepos(name, withIds(repos), key.includes("/") ? fullName : undefined);
    if (matches[0]?.id.toLowerCase() === key) return matches;
    const picked = (await read(local, "picks"))?.[key];
    const found = matches.find(r => fullName(r) === picked);
    return found ? [found, ...matches.filter(r => r !== found)] : matches;
  }

  // Remembers `repo` for the typed text when it was picked over the top match.
  async function learn(from, repo, repos) {
    if (!from || from.toLowerCase() === repo.id.toLowerCase()) return;
    const matches = await findRepos(from, repos);
    if (matches[0]?.id === repo.id || !matches.some(r => r.id === repo.id)) return;
    const picks = (await read(local, "picks")) ?? {};
    await local.set({ picks: { ...picks, [from.toLowerCase()]: fullName(repo) } });
  }

  async function pulls(github, repo) {
    const key = `pulls ${fullName(repo)}`;
    const cached = await read(session, key);
    if (cached && now() - cached.at <= PULLS_TTL) return cached.list;
    return once(key, async () => {
      const list = await github.pulls(repo);
      await session.set({ [key]: { at: now(), list } });
      return list;
    });
  }

  const pullRow = (repo, { number, title }) => ({
    content: `${repo.id} #${number}`,
    label: `${repo.id} › #${number}${title ? ` ${title}` : ""}`,
  });

  async function rows(text) {
    const turn = ++latest;
    const outdated = () => turn !== latest;
    const { name, query, number, hasSpace } = parse(text);
    if (!hasSpace) typed = name;
    const token = await readToken();
    const matches = token ? await findRepos(name, await loadRepos()) : [];
    if (outdated()) return null;

    // The browser hides a row whose content equals the typed text.
    const repoRow = ({ id }) => ({ content: id === name ? `${id}/` : id, label: id });
    if (!hasSpace) return matches.map(repoRow);
    if (!matches.length) return [];

    const repo = matches[0];
    const github = createGithub({ fetch, token });
    const recent = await pulls(github, repo).catch(() => []);
    if (outdated()) return null;
    if (!query) return [repoRow(repo), ...recent.map(p => pullRow(repo, p))];

    const found = number === null ? rankPulls(query, recent) : recent.filter(p => p.number === number);
    if (found.length) return found.map(p => pullRow(repo, p));

    await delay(LOOKUP_DELAY);
    if (outdated()) return null;
    try {
      const remote = number === null ? await github.searchPulls(repo, query) : [await github.pull(repo, number)].filter(Boolean);
      return outdated() ? null : remote.map(p => pullRow(repo, p));
    } catch {
      if (outdated()) return null;
      return number === null ? [] : [pullRow(repo, { number })];
    }
  }

  // URL for Enter, or null when no token is set.
  async function resolve(text) {
    latest++;
    const from = typed;
    typed = "";
    const { name, query, number } = parse(text);
    const token = await readToken();
    if (!token) return null;

    const repos = await loadRepos();
    const owners = new Set(repos.map(r => r.owner));
    const onlyOwner = owners.size === 1 ? [...owners][0] : null;
    if (!name) return `https://github.com/${onlyOwner ? encodeURIComponent(onlyOwner) : "repos"}`;

    const repo = (await findRepos(name, repos))[0];
    if (!repo) {
      const search = onlyOwner ? `user:${onlyOwner} ${name}` : name;
      return `https://github.com/search?q=${encodeURIComponent(search)}&type=repositories`;
    }
    // A picked row carries the full identifier.
    if (repo.id === name) await learn(from, repo, repos);
    const repoUrl = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
    if (!query) return repoUrl;
    if (number !== null) return `${repoUrl}/pull/${number}`;

    const github = createGithub({ fetch, token });
    const top = rankPulls(query, await pulls(github, repo).catch(() => []))[0]
      ?? (await github.searchPulls(repo, query).catch(() => []))[0];
    return top ? `${repoUrl}/pull/${top.number}` : `${repoUrl}/pulls?q=${encodeURIComponent(`is:pr ${query}`)}`;
  }

  return { start, rows, resolve, refresh };
}

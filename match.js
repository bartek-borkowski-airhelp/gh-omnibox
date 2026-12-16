export function parse(text) {
  const trimmed = text.trimStart();
  const space = trimmed.indexOf(" ");
  const hasSpace = space >= 0;
  const name = (hasSpace ? trimmed.slice(0, space) : trimmed).replace(/\/$/, "");
  const query = hasSpace ? trimmed.slice(space + 1).trim() : "";
  const digits = /^#?(\d+)$/.exec(query);
  return { name, query, number: digits ? Number(digits[1]) : null, hasSpace };
}

// Letters skipped when `query` appears in `target` in order, or null when it does not.
function gaps(query, target) {
  let pos = -1;
  let start = -1;
  for (const c of query) {
    pos = target.indexOf(c, pos + 1);
    if (pos < 0) return null;
    if (start < 0) start = pos;
  }
  return pos - start + 1 - query.length;
}

const isWordStart = (target, at) => at === 0 || /[^a-z0-9]/.test(target[at - 1]);

// Lower is better, null means no match.
function repoScore(query, target) {
  if (target === query) return 0;
  if (target.startsWith(query)) return 1;
  let at = target.indexOf(query);
  if (at >= 0) {
    for (; at >= 0; at = target.indexOf(query, at + 1)) if (isWordStart(target, at)) return 2;
    return 3;
  }
  const skipped = gaps(query, target);
  return skipped === null ? null : 4 + skipped;
}

export function rankRepos(name, repos) {
  const query = name.toLowerCase();
  if (!query) return [];
  return repos
    .map(repo => ({ repo, score: repoScore(query, repo.name.toLowerCase()) }))
    .filter(({ score }) => score !== null)
    .map(x => ({ ...x, last: x.repo.archived && x.score !== 0 ? 1 : 0 }))
    .sort((a, b) =>
      a.last - b.last || a.score - b.score ||
      a.repo.name.length - b.repo.name.length || a.repo.name.localeCompare(b.repo.name))
    .map(({ repo }) => repo);
}

function wordScore(word, title) {
  const at = title.indexOf(word);
  if (at >= 0) return isWordStart(title, at) ? 0 : 1;
  const found = title.split(/\s+/).map(t => gaps(word, t)).filter(g => g !== null);
  return found.length ? 2 + Math.min(...found) : null;
}

export function rankPulls(query, pulls) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return pulls
    .map(pull => ({ pull, scores: words.map(w => wordScore(w, pull.title.toLowerCase())) }))
    .filter(({ scores }) => !scores.includes(null))
    .map(({ pull, scores }) => ({ pull, score: scores.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => a.score - b.score)
    .map(({ pull }) => pull);
}

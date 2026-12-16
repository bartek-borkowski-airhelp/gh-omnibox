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

// True at each index where a word starts: after a separator, or at a camelCase capital.
const wordStarts = name => [...name].map((c, i) =>
  /[a-z0-9]/i.test(c) && (i === 0 || /[^a-z0-9]/i.test(name[i - 1]) || (/[A-Z]/.test(c) && /[a-z0-9]/.test(name[i - 1]))));

// Fewest letters of `query` outside a group, where a group is a run that begins at a word start.
// With no such letters, also the fewest groups. Infinity when the letters do not appear in order.
function align(query, target, starts) {
  const memo = new Map();
  const better = (a, b) => (a.stray - b.stray || a.groups - b.groups) <= 0 ? a : b;
  function go(i, from, inGroup) {
    if (i === query.length) return { stray: 0, groups: 0 };
    const key = `${i} ${from} ${inGroup}`;
    if (memo.has(key)) return memo.get(key);
    let best = { stray: Infinity, groups: Infinity };
    for (let at = from; at < target.length; at++) {
      if (target[at] !== query[i]) continue;
      const joins = inGroup && at === from;
      const opens = !joins && starts[at];
      const rest = go(i + 1, at + 1, joins || opens);
      best = better(best, { stray: rest.stray + (joins || opens ? 0 : 1), groups: rest.groups + (opens ? 1 : 0) });
    }
    memo.set(key, best);
    return best;
  }
  return go(0, 0, false);
}

// [tier, detail], lower is better. null means no match.
function repoScore(query, name) {
  const target = name.toLowerCase();
  const starts = wordStarts(name);
  if (target === query) return [0, 0];
  if (target.startsWith(query)) return [1, 0];
  for (let at = target.indexOf(query); at >= 0; at = target.indexOf(query, at + 1)) if (starts[at]) return [2, 0];

  const letters = query.replace(/[^a-z0-9]/g, "");
  const { stray, groups } = letters ? align(letters, target, starts) : { stray: Infinity };
  const initials = [...target].filter((_, i) => starts[i]).join("");
  if (letters && gaps(letters, initials) !== null) return [3, 0];
  if (stray === 0) return [4, groups];
  if (target.includes(query)) return [5, 0];
  return stray === Infinity ? null : [6, stray];
}

export function rankRepos(name, repos, nameOf = repo => repo.name) {
  const query = name.toLowerCase();
  if (!query) return [];
  return repos
    .map(repo => ({ repo, score: repoScore(query, nameOf(repo)) }))
    .filter(({ score }) => score !== null)
    .map(x => ({ ...x, last: x.repo.archived && x.score[0] !== 0 ? 1 : 0 }))
    .sort((a, b) =>
      a.last - b.last || a.score[0] - b.score[0] || a.score[1] - b.score[1] ||
      nameOf(a.repo).length - nameOf(b.repo).length || nameOf(a.repo).localeCompare(nameOf(b.repo)))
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

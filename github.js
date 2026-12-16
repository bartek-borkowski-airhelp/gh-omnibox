const API = "https://api.github.com";
const PULLS_QUERY = `query($org: String!, $repo: String!) {
  repository(owner: $org, name: $repo) {
    pullRequests(first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number title } }
  }
}`;

function problem(status) {
  if (status === 401) return "GitHub rejected the token. It may be wrong or expired.";
  if (status === 403 || status === 429) return "GitHub refused the request: missing access or too many requests.";
  if (status === 404) return "GitHub found nothing: check the organization name and the token's access.";
  return `GitHub returned an error (${status}).`;
}

export function createGithub({ fetch, token, org }) {
  async function call(path, { params = {}, body, allow404 = false } = {}) {
    const url = new URL(API + path);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await fetch(url.href, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (allow404 && response.status === 404) return null;
    if (!response.ok) throw new Error(problem(response.status));
    return response.json();
  }
  const repoPath = repo => `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}`;
  const toPull = ({ number, title }) => ({ number, title });

  return {
    async repos() {
      const all = [];
      for (let page = 1; ; page++) {
        const batch = await call(`/orgs/${encodeURIComponent(org)}/repos`, { params: { per_page: 100, page } });
        all.push(...batch.map(r => ({ name: r.name, archived: r.archived, private: r.private })));
        if (batch.length < 100) return all;
      }
    },
    async pulls(repo) {
      const { data, errors } = await call("/graphql", { body: { query: PULLS_QUERY, variables: { org, repo } } });
      if (!data?.repository) throw new Error(errors?.[0]?.message ?? "GitHub returned no pull requests.");
      return data.repository.pullRequests.nodes.map(toPull);
    },
    async pull(repo, number) {
      const found = await call(`${repoPath(repo)}/pulls/${number}`, { allow404: true });
      return found && toPull(found);
    },
    async searchPulls(repo, query) {
      const q = `${query} repo:${org}/${repo} is:pr in:title`;
      const { items } = await call("/search/issues", { params: { q, per_page: 20 } });
      return items.map(toPull);
    },
  };
}

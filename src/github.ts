// Loads a public GitHub repo in the browser: 2 REST calls (repo + tree), everything else from raw.githubusercontent.com.

export type Repo = { owner: string; name: string; branch: string; description: string; stars: number; paths: string[]; readmePath: string | null; truncated: boolean };

export function parseRepo(input: string): { owner: string; name: string } | null {
  const s = input.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i) || s.match(/^([\w.-]+)\/([\w.-]+)$/);
  return m ? { owner: m[1], name: m[2] } : null;
}

const SKIP_DIR = /(^|\/)(node_modules|vendor|dist|build|out|\.next|\.git|coverage|__pycache__|\.venv|venv|target|site-packages|\.idea|\.vscode|public\/assets|third_party|bower_components)\//i;
const SKIP_FILE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|poetry\.lock|Cargo\.lock|\.min\.(js|css)|\.map|\.snap)$/i;
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|swift|rb|php|cs|c|cc|cpp|h|hpp|vue|svelte|astro|sql|prisma|graphql|sh|ipynb|dart|scala|lua|ex|exs|sol)$/i;
const CONF = /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|Cargo\.toml|go\.mod|Gemfile|Dockerfile|docker-compose\.ya?ml|vercel\.json|netlify\.toml|\.env\.example|[\w.-]+\.config\.(js|ts|mjs)|schema\.prisma|manifest\.json|wrangler\.toml|app\.json|pom\.xml|build\.gradle)$/i;
const CI = /^\.github\/workflows\/.+\.ya?ml$/i;

export function isIndexable(p: string): boolean {
  return !SKIP_DIR.test(p) && !SKIP_FILE.test(p) && (CODE.test(p) || CONF.test(p) || CI.test(p));
}

/** Order files so the most telling ones get indexed first under the budget. */
export function rankPaths(paths: string[]): string[] {
  const score = (p: string) => {
    let s = 0;
    if (CONF.test(p)) s -= 50;
    if (/(^|\/)(src|app|api|lib|server|backend|pages|routes|core|agent|models?)\//i.test(p)) s -= 20;
    if (/(test|spec|__tests__|e2e)/i.test(p)) s += 10;
    if (/(example|demo|sample|fixture|mock|docs?)\//i.test(p)) s += 25;
    s += p.split('/').length * 2;
    return s;
  };
  return [...paths].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

async function gh(path: string, token?: string): Promise<any> {
  const r = await fetch(`https://api.github.com${path}`, { headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  if (r.status === 404) throw new Error('Repo not found (it must be public).');
  if (r.status === 403 || r.status === 429) throw new Error('GitHub rate limit hit (60 requests/hour without a token). Try again later or add a token.');
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return r.json();
}

export async function loadRepo(owner: string, name: string, token?: string): Promise<Repo> {
  const [meta, tree] = await Promise.all([ // HEAD = the default branch, so neither call has to wait for the other
    gh(`/repos/${owner}/${name}`, token),
    gh(`/repos/${owner}/${name}/git/trees/HEAD?recursive=1`, token),
  ]);
  const branch = meta.default_branch as string;
  const paths = (tree.tree as { path: string; type: string; size?: number }[]).filter((t) => t.type === 'blob' && (t.size ?? 0) < 400_000).map((t) => t.path);
  const readmePath = paths.filter((p) => /^readme(\.(md|markdown|rst|txt))?$/i.test(p))[0] ?? paths.find((p) => /(^|\/)readme\.md$/i.test(p)) ?? null;
  return { owner: meta.owner.login, name: meta.name, branch, description: meta.description ?? '', stars: meta.stargazers_count ?? 0, paths, readmePath, truncated: !!tree.truncated };
}

export async function fetchRaw(repo: Repo, path: string): Promise<string> {
  const url = `https://raw.githubusercontent.com/${repo.owner}/${repo.name}/${encodeURIComponent(repo.branch)}/${path.split('/').map(encodeURIComponent).join('/')}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`could not fetch ${path} (${r.status})`);
  let text = await r.text();
  if (path.endsWith('.ipynb')) {
    try { text = (JSON.parse(text).cells ?? []).map((c: any) => (Array.isArray(c.source) ? c.source.join('') : c.source)).join('\n\n'); } catch { /* keep raw */ }
  }
  return text;
}

export function blobUrl(repo: Repo, path: string, line?: number): string {
  return `https://github.com/${repo.owner}/${repo.name}/blob/${encodeURIComponent(repo.branch)}/${path.split('/').map(encodeURIComponent).join('/')}${line ? `#L${line}` : ''}`;
}

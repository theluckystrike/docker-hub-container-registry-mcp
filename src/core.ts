import type { FetchText } from './types.js';

export const REPO = 'docker-hub-container-registry-mcp';
export const BASE_URL = 'https://hub.docker.com/v2';
export const BUNDLE_URL = `https://mcp.zovo.one/buy/bundle?src=gh.${REPO}`;
export const CHECK_URL = 'https://www.mcpstamp.com/check/';
export const SERVICES_URL = 'https://www.mcpstamp.com/services/#audit';
export const FREE_SERVERS_URL = 'https://www.mcpstamp.com/free-servers/';

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

interface RawSearchRepo {
  repo_name?: string;
  short_description?: string;
  star_count?: number;
  pull_count?: number;
  is_official?: boolean;
  is_automated?: boolean;
}

interface RawRepo {
  user?: string;
  namespace?: string;
  name: string;
  repository_type?: string;
  status_description?: string;
  description?: string;
  is_private?: boolean;
  is_automated?: boolean;
  star_count?: number;
  pull_count?: number;
  last_updated?: string;
  last_modified?: string;
  date_registered?: string;
}

interface RawImageManifest {
  architecture?: string;
  os?: string;
  variant?: string | null;
  digest?: string;
  size?: number;
  status?: string;
  last_pushed?: string;
  last_pulled?: string;
}

interface RawTag {
  name: string;
  full_size?: number;
  last_updated?: string;
  tag_last_pushed?: string;
  tag_last_pulled?: string;
  digest?: string;
  tag_status?: string;
  content_type?: string;
  images?: RawImageManifest[];
}

export function parseRepoRef(repository: string): { namespace: string; name: string } {
  const clean = repository.trim().replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/');
  if (parts.length === 1 && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(parts[0])) {
    return { namespace: 'library', name: parts[0] };
  }
  if (
    parts.length === 2 &&
    /^[a-z0-9][a-z0-9._-]{0,127}$/.test(parts[0]) &&
    /^[a-z0-9][a-z0-9._-]{0,127}$/.test(parts[1])
  ) {
    return { namespace: parts[0], name: parts[1] };
  }
  throw new InputError(`Invalid Docker Hub repository "${repository}". Use "nginx" or "namespace/repo" (lowercase).`);
}

function sanitizeTag(tag: string): string {
  const clean = tag.trim();
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(clean)) {
    throw new InputError(`Invalid image tag "${tag}". Example: "latest", "1.27-alpine".`);
  }
  return clean;
}

function summarizeTag(t: RawTag) {
  const platforms = (t.images ?? []).map((img) => ({
    os: img.os ?? 'linux',
    architecture: img.architecture ?? 'unknown',
    variant: img.variant ?? null,
    digest: img.digest ?? null,
    size_bytes: img.size ?? 0,
    status: img.status ?? null,
    last_pushed: img.last_pushed ?? null,
  }));
  return {
    name: t.name,
    full_size_bytes: t.full_size ?? 0,
    last_updated: t.last_updated ?? t.tag_last_pushed ?? null,
    digest: t.digest ?? platforms[0]?.digest ?? null,
    tag_status: t.tag_status ?? null,
    architectures: [...new Set(platforms.map((p) => (p.variant ? `${p.os}/${p.architecture}/${p.variant}` : `${p.os}/${p.architecture}`)))],
    platforms,
  };
}

export async function searchRepositories(
  fetchText: FetchText,
  args: { query: string; page?: number; limit?: number }
): Promise<Record<string, unknown> & { summary: string }> {
  const q = args.query.trim();
  if (q.length < 2) throw new InputError('query must be at least 2 characters.');
  const page = Math.max(args.page ?? 1, 1);
  const pageSize = Math.min(Math.max(args.limit ?? 15, 1), 50);
  const url = `${BASE_URL}/search/repositories/?query=${encodeURIComponent(q)}&page=${page}&page_size=${pageSize}`;
  const raw = await fetchText(url, { cacheTtl: 900 });
  const parsed = JSON.parse(raw) as { count?: number; results?: RawSearchRepo[] };
  const results = (parsed.results ?? []).map((r) => ({
    repo_name: r.repo_name ?? '',
    short_description: r.short_description ?? '',
    star_count: r.star_count ?? 0,
    pull_count: r.pull_count ?? 0,
    is_official: Boolean(r.is_official),
    is_automated: Boolean(r.is_automated),
  }));

  return {
    summary: `Found ${(parsed.count ?? results.length).toLocaleString('en-US')} Docker Hub repositories for "${q}" (returning ${results.length}; top match: ${results[0]?.repo_name ?? 'none'}).`,
    query: q,
    total_matches: parsed.count ?? results.length,
    page,
    returned_count: results.length,
    repositories: results,
    source: url,
  };
}

export async function getRepositoryInfo(
  fetchText: FetchText,
  args: { repository: string }
): Promise<Record<string, unknown> & { summary: string }> {
  const { namespace, name } = parseRepoRef(args.repository);
  const url = `${BASE_URL}/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/`;
  const raw = await fetchText(url, { cacheTtl: 1800 });
  const r = JSON.parse(raw) as RawRepo;

  return {
    summary: `${namespace}/${name} (${(r.pull_count ?? 0).toLocaleString('en-US')} pulls, ${(r.star_count ?? 0).toLocaleString('en-US')} stars, last updated ${r.last_updated ?? 'unknown'}).`,
    namespace: r.namespace ?? namespace,
    name: r.name ?? name,
    is_official: (r.namespace ?? namespace) === 'library',
    description: r.description ?? null,
    status: r.status_description ?? null,
    star_count: r.star_count ?? 0,
    pull_count: r.pull_count ?? 0,
    last_updated: r.last_updated ?? null,
    last_modified: r.last_modified ?? null,
    date_registered: r.date_registered ?? null,
    hub_url:
      (r.namespace ?? namespace) === 'library'
        ? `https://hub.docker.com/_/${name}`
        : `https://hub.docker.com/r/${namespace}/${name}`,
    source: url,
  };
}

export async function listImageTags(
  fetchText: FetchText,
  args: { repository: string; name_filter?: string; page?: number; limit?: number }
): Promise<Record<string, unknown> & { summary: string }> {
  const { namespace, name } = parseRepoRef(args.repository);
  const page = Math.max(args.page ?? 1, 1);
  const pageSize = Math.min(Math.max(args.limit ?? 20, 1), 50);
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (args.name_filter?.trim()) params.set('name', args.name_filter.trim());
  const url = `${BASE_URL}/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/tags/?${params.toString()}`;
  const raw = await fetchText(url, { cacheTtl: 600 });
  const parsed = JSON.parse(raw) as { count?: number; results?: RawTag[] };
  const tags = (parsed.results ?? []).map(summarizeTag);

  return {
    summary: `${namespace}/${name} has ${(parsed.count ?? tags.length).toLocaleString('en-US')} matching tags (returning ${tags.length}; first: ${tags[0]?.name ?? 'none'}).`,
    repository: `${namespace}/${name}`,
    total_tags: parsed.count ?? tags.length,
    page,
    returned_count: tags.length,
    tags,
    source: url,
  };
}

export async function getTagDetails(
  fetchText: FetchText,
  args: { repository: string; tag: string }
): Promise<Record<string, unknown> & { summary: string }> {
  const { namespace, name } = parseRepoRef(args.repository);
  const tag = sanitizeTag(args.tag);
  const url = `${BASE_URL}/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/tags/${encodeURIComponent(tag)}`;
  const raw = await fetchText(url, { cacheTtl: 900 });
  const parsed = JSON.parse(raw) as RawTag;
  const info = summarizeTag(parsed);

  return {
    summary: `${namespace}/${name}:${info.name} supports ${info.architectures.length} platform(s) (${info.architectures.join(', ') || 'unspecified'}), digest ${info.digest ?? 'n/a'}.`,
    repository: `${namespace}/${name}`,
    ...info,
    source: url,
  };
}

export async function listOfficialImages(
  fetchText: FetchText,
  args: { page?: number; limit?: number }
): Promise<Record<string, unknown> & { summary: string }> {
  const page = Math.max(args.page ?? 1, 1);
  const pageSize = Math.min(Math.max(args.limit ?? 20, 1), 50);
  const url = `${BASE_URL}/repositories/library/?page=${page}&page_size=${pageSize}`;
  const raw = await fetchText(url, { cacheTtl: 3600 });
  const parsed = JSON.parse(raw) as { count?: number; results?: RawRepo[] };
  const images = (parsed.results ?? []).map((r) => ({
    name: r.name,
    description: r.description ?? null,
    star_count: r.star_count ?? 0,
    pull_count: r.pull_count ?? 0,
    last_updated: r.last_updated ?? null,
    hub_url: `https://hub.docker.com/_/${r.name}`,
  }));

  return {
    summary: `Docker Hub lists ${(parsed.count ?? images.length).toLocaleString('en-US')} Official Images in the library namespace (page ${page}, returning ${images.length}).`,
    total_official_images: parsed.count ?? images.length,
    page,
    returned_count: images.length,
    images,
    source: url,
  };
}

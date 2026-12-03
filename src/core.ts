import type { FetchText } from './types.js';

export const REPO = 'docker-hub-container-registry-mcp';
export const BASE_URL = 'https://hub.docker.com/v2';
export const AUTH_URL = 'https://auth.docker.io/token';
export const REGISTRY_URL = 'https://registry-1.docker.io/v2';
export const OFFICIAL_CATALOG_URL = 'https://api.github.com/repos/docker-library/official-images/contents/library';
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

interface OciManifestEntry {
  digest?: string;
  size?: number;
  mediaType?: string;
  platform?: { architecture?: string; os?: string; variant?: string };
  annotations?: Record<string, string>;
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

function isRateLimited(e: unknown): boolean {
  return e instanceof Error && /HTTP 429|HTTP 403/.test(e.message);
}

async function getRegistryToken(fetchText: FetchText, namespace: string, name: string): Promise<string> {
  const url = `${AUTH_URL}?service=registry.docker.io&scope=repository:${encodeURIComponent(namespace)}/${encodeURIComponent(name)}:pull`;
  const raw = await fetchText(url, { cacheTtl: 180 });
  const parsed = JSON.parse(raw) as { token?: string; access_token?: string };
  const token = parsed.token ?? parsed.access_token;
  if (!token) throw new Error('Unable to obtain anonymous Docker Registry pull token');
  return token;
}

async function fetchOfficialCatalog(fetchText: FetchText): Promise<Array<{ name: string; html_url: string }>> {
  const raw = await fetchText(OFFICIAL_CATALOG_URL, {
    cacheTtl: 3600,
    accept: 'application/vnd.github+json',
  });
  const items = JSON.parse(raw) as Array<{ name: string; type?: string; html_url?: string }>;
  return items
    .filter((i) => i.name && (!i.type || i.type === 'file'))
    .map((i) => ({ name: i.name, html_url: i.html_url ?? `https://hub.docker.com/_/${i.name}` }));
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
  try {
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
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const catalog = await fetchOfficialCatalog(fetchText);
    const needle = q.toLowerCase();
    const matched = catalog.filter((i) => i.name.toLowerCase().includes(needle));
    const offset = (page - 1) * pageSize;
    const slice = matched.slice(offset, offset + pageSize).map((i) => ({
      repo_name: i.name,
      short_description: `Docker Official Image for ${i.name}.`,
      star_count: null,
      pull_count: null,
      is_official: true,
      is_automated: false,
      hub_url: `https://hub.docker.com/_/${i.name}`,
    }));
    return {
      summary: `Found ${matched.length} matching Docker Official Images for "${q}" via official-images catalog fallback (returning ${slice.length}).`,
      query: q,
      total_matches: matched.length,
      page,
      returned_count: slice.length,
      repositories: slice,
      source: OFFICIAL_CATALOG_URL,
    };
  }
}

export async function getRepositoryInfo(
  fetchText: FetchText,
  args: { repository: string }
): Promise<Record<string, unknown> & { summary: string }> {
  const { namespace, name } = parseRepoRef(args.repository);
  const url = `${BASE_URL}/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/`;
  try {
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
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const token = await getRegistryToken(fetchText, namespace, name);
    const regUrl = `${REGISTRY_URL}/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/tags/list`;
    const raw = await fetchText(regUrl, { cacheTtl: 900, headers: { Authorization: `Bearer ${token}` } });
    const parsed = JSON.parse(raw) as { name?: string; tags?: string[] };
    const tags = parsed.tags ?? [];
    return {
      summary: `${namespace}/${name} is active on Docker Registry with ${tags.length.toLocaleString('en-US')} published tags (OCI registry fallback).`,
      namespace,
      name,
      is_official: namespace === 'library',
      status: 'active',
      total_tags: tags.length,
      sample_tags: tags.slice(-10).reverse(),
      hub_url:
        namespace === 'library'
          ? `https://hub.docker.com/_/${name}`
          : `https://hub.docker.com/r/${namespace}/${name}`,
      source: regUrl,
    };
  }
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
  try {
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
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const token = await getRegistryToken(fetchText, namespace, name);
    const regUrl = `${REGISTRY_URL}/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/tags/list`;
    const raw = await fetchText(regUrl, { cacheTtl: 900, headers: { Authorization: `Bearer ${token}` } });
    const parsed = JSON.parse(raw) as { tags?: string[] };
    let allTags = [...(parsed.tags ?? [])].reverse();
    if (args.name_filter?.trim()) {
      const needle = args.name_filter.trim().toLowerCase();
      allTags = allTags.filter((t) => t.toLowerCase().includes(needle));
    }
    const offset = (page - 1) * pageSize;
    const slice = allTags.slice(offset, offset + pageSize).map((t) => ({ name: t }));
    return {
      summary: `${namespace}/${name} has ${allTags.length.toLocaleString('en-US')} matching tags via OCI Registry (returning ${slice.length}; first: ${slice[0]?.name ?? 'none'}).`,
      repository: `${namespace}/${name}`,
      total_tags: allTags.length,
      page,
      returned_count: slice.length,
      tags: slice,
      source: regUrl,
    };
  }
}

export async function getTagDetails(
  fetchText: FetchText,
  args: { repository: string; tag: string }
): Promise<Record<string, unknown> & { summary: string }> {
  const { namespace, name } = parseRepoRef(args.repository);
  const tag = sanitizeTag(args.tag);
  const url = `${BASE_URL}/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/tags/${encodeURIComponent(tag)}`;
  try {
    const raw = await fetchText(url, { cacheTtl: 900 });
    const parsed = JSON.parse(raw) as RawTag;
    const info = summarizeTag(parsed);

    return {
      summary: `${namespace}/${name}:${info.name} supports ${info.architectures.length} platform(s) (${info.architectures.join(', ') || 'unspecified'}), digest ${info.digest ?? 'n/a'}.`,
      repository: `${namespace}/${name}`,
      ...info,
      source: url,
    };
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const token = await getRegistryToken(fetchText, namespace, name);
    const regUrl = `${REGISTRY_URL}/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/manifests/${encodeURIComponent(tag)}`;
    const raw = await fetchText(regUrl, {
      cacheTtl: 900,
      accept:
        'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json',
      headers: { Authorization: `Bearer ${token}` },
    });
    const parsed = JSON.parse(raw) as { mediaType?: string; manifests?: OciManifestEntry[]; config?: { digest?: string; size?: number } };
    const platforms = (parsed.manifests ?? [])
      .filter((m) => m.platform && m.platform.architecture !== 'unknown')
      .map((m) => ({
        os: m.platform?.os ?? 'linux',
        architecture: m.platform?.architecture ?? 'unknown',
        variant: m.platform?.variant ?? null,
        digest: m.digest ?? null,
        size_bytes: m.size ?? 0,
        created: m.annotations?.['org.opencontainers.image.created'] ?? null,
      }));
    const architectures = [
      ...new Set(platforms.map((p) => (p.variant ? `${p.os}/${p.architecture}/${p.variant}` : `${p.os}/${p.architecture}`))),
    ];
    const digest = platforms[0]?.digest ?? parsed.config?.digest ?? null;
    return {
      summary: `${namespace}/${name}:${tag} supports ${architectures.length} platform(s) (${architectures.join(', ') || 'single-arch'}) via OCI Registry, primary digest ${digest ?? 'n/a'}.`,
      repository: `${namespace}/${name}`,
      name: tag,
      media_type: parsed.mediaType ?? null,
      digest,
      architectures,
      platforms,
      source: regUrl,
    };
  }
}

export async function listOfficialImages(
  fetchText: FetchText,
  args: { page?: number; limit?: number }
): Promise<Record<string, unknown> & { summary: string }> {
  const page = Math.max(args.page ?? 1, 1);
  const pageSize = Math.min(Math.max(args.limit ?? 20, 1), 50);
  const url = `${BASE_URL}/repositories/library/?page=${page}&page_size=${pageSize}`;
  try {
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
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const catalog = await fetchOfficialCatalog(fetchText);
    const offset = (page - 1) * pageSize;
    const images = catalog.slice(offset, offset + pageSize).map((i) => ({
      name: i.name,
      hub_url: `https://hub.docker.com/_/${i.name}`,
      manifest_url: i.html_url,
    }));
    return {
      summary: `Docker Official Images catalog lists ${catalog.length.toLocaleString('en-US')} images (page ${page}, returning ${images.length}).`,
      total_official_images: catalog.length,
      page,
      returned_count: images.length,
      images,
      source: OFFICIAL_CATALOG_URL,
    };
  }
}

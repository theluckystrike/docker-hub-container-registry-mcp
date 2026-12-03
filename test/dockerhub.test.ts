import { describe, expect, it } from 'vitest';
import {
  getRepositoryInfo,
  getTagDetails,
  InputError,
  listImageTags,
  listOfficialImages,
  parseRepoRef,
  searchRepositories,
} from '../src/core.js';
import { normalizeProtocolVersion } from '../src/worker.js';
import { TOOL_INFO } from '../src/tools.js';
import type { FetchText } from '../src/types.js';

const SEARCH_JSON = JSON.stringify({
  count: 297200,
  results: [
    { repo_name: 'nginx', short_description: 'Official build of Nginx.', star_count: 21438, pull_count: 13654538231, is_official: true, is_automated: false },
  ],
});

const REPO_JSON = JSON.stringify({
  namespace: 'library',
  name: 'nginx',
  description: 'Official build of Nginx.',
  status_description: 'active',
  star_count: 21443,
  pull_count: 13674510205,
  last_updated: '2026-11-26T01:52:28Z',
});

const TAGS_JSON = JSON.stringify({
  count: 1437,
  results: [
    {
      name: 'latest',
      full_size: 63900654,
      last_updated: '2026-11-24T07:50:21Z',
      digest: 'sha256:abc123',
      tag_status: 'active',
      images: [
        { os: 'linux', architecture: 'amd64', variant: null, digest: 'sha256:amd64digest', size: 63900654, status: 'active' },
        { os: 'linux', architecture: 'arm64', variant: 'v8', digest: 'sha256:arm64digest', size: 61000000, status: 'active' },
      ],
    },
  ],
});

const TAG_DETAIL_JSON = JSON.stringify({
  name: 'latest',
  full_size: 63900654,
  last_updated: '2026-11-24T07:50:21Z',
  digest: 'sha256:abc123',
  tag_status: 'active',
  images: [
    { os: 'linux', architecture: 'amd64', variant: null, digest: 'sha256:amd64digest', size: 63900654, status: 'active' },
    { os: 'linux', architecture: 'arm64', variant: 'v8', digest: 'sha256:arm64digest', size: 61000000, status: 'active' },
  ],
});

const OFFICIAL_JSON = JSON.stringify({
  count: 181,
  results: [
    { name: 'nginx', description: 'Official build of Nginx.', star_count: 21443, pull_count: 13674510205, last_updated: '2026-11-26T01:52:28Z' },
  ],
});

const mockFetch: FetchText = async (url) => {
  if (url.includes('/search/repositories/')) return SEARCH_JSON;
  if (url.endsWith('/repositories/library/nginx/')) return REPO_JSON;
  if (url.includes('/tags/?')) return TAGS_JSON;
  if (url.endsWith('/tags/latest')) return TAG_DETAIL_JSON;
  if (url.includes('/repositories/library/?')) return OFFICIAL_JSON;
  throw new Error('HTTP 404');
};

describe('docker-hub-container-registry-mcp', () => {
  it('registers all 5 tools', () => {
    expect(TOOL_INFO).toHaveLength(5);
  });

  it('defaults single-segment repo names to library namespace', () => {
    expect(parseRepoRef('nginx')).toEqual({ namespace: 'library', name: 'nginx' });
    expect(parseRepoRef('bitnami/redis')).toEqual({ namespace: 'bitnami', name: 'redis' });
  });

  it('rejects invalid repository reference', () => {
    expect(() => parseRepoRef('BAD/UPPER')).toThrow(InputError);
  });

  it('searches Docker Hub repositories', async () => {
    const res = await searchRepositories(mockFetch, { query: 'nginx' });
    expect(res.total_matches).toBe(297200);
    expect((res.repositories as Array<{ repo_name: string }>)[0].repo_name).toBe('nginx');
  });

  it('rejects short search query', async () => {
    await expect(searchRepositories(mockFetch, { query: 'a' })).rejects.toThrow(InputError);
  });

  it('fetches repository metadata and official flag', async () => {
    const res = await getRepositoryInfo(mockFetch, { repository: 'nginx' });
    expect(res.is_official).toBe(true);
    expect(res.star_count).toBe(21443);
  });

  it('lists image tags with optional name filter', async () => {
    const res = await listImageTags(mockFetch, { repository: 'nginx', name_filter: 'latest' });
    expect(res.total_tags).toBe(1437);
    expect(res.source).toContain('name=latest');
  });

  it('fetches multi-arch tag details and digests', async () => {
    const res = await getTagDetails(mockFetch, { repository: 'nginx', tag: 'latest' });
    expect(res.architectures).toEqual(['linux/amd64', 'linux/arm64/v8']);
    expect(res.digest).toBe('sha256:abc123');
  });

  it('rejects invalid image tag', async () => {
    await expect(getTagDetails(mockFetch, { repository: 'nginx', tag: '../bad' })).rejects.toThrow(InputError);
  });

  it('lists Docker Official Images in library namespace', async () => {
    const res = await listOfficialImages(mockFetch, { page: 1, limit: 10 });
    expect(res.total_official_images).toBe(181);
    expect(res.returned_count).toBe(1);
  });

  it('falls back to OCI Registry v2 when Docker Hub returns HTTP 429', async () => {
    const fallbackFetch: FetchText = async (url) => {
      if (url.includes('hub.docker.com/v2/')) throw new Error('HTTP 429');
      if (url.includes('auth.docker.io/token')) return JSON.stringify({ token: 'anon-tok' });
      if (url.includes('/manifests/latest')) {
        return JSON.stringify({
          mediaType: 'application/vnd.oci.image.index.v1+json',
          manifests: [
            { digest: 'sha256:ocidigest1', size: 12345, platform: { os: 'linux', architecture: 'amd64' } },
          ],
        });
      }
      if (url.includes('/tags/list')) return JSON.stringify({ name: 'library/nginx', tags: ['1.27', 'latest'] });
      throw new Error('HTTP 404');
    };
    const tagRes = await getTagDetails(fallbackFetch, { repository: 'nginx', tag: 'latest' });
    expect(tagRes.digest).toBe('sha256:ocidigest1');
    expect(tagRes.architectures).toEqual(['linux/amd64']);
    const repoRes = await getRepositoryInfo(fallbackFetch, { repository: 'nginx' });
    expect(repoRes.total_tags).toBe(2);
  });

  it('normalizes future MCP protocol version headers cleanly', () => {
    const req = new Request('https://example.com/mcp', {
      method: 'POST',
      headers: { 'mcp-protocol-version': '2026-07-28' },
    });
    expect(normalizeProtocolVersion(req).headers.get('mcp-protocol-version')).not.toBe('2026-07-28');
  });
});

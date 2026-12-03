// Tool registry shared by the stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  getRepositoryInfo,
  getTagDetails,
  InputError,
  listImageTags,
  listOfficialImages,
  REPO,
  searchRepositories,
} from './core.js';
import type { FetchText } from './types.js';

export const VERSION = '1.0.0';

export const META = {
  alias: 'docker-hub-container-registry',
  metaDescription:
    'Live Docker Hub API v2 for container repository search, image metadata, tag listings, multi-arch digests, and official images over MCP.',
  intro:
    'Live Docker Hub container intelligence for DevOps, platform security, base-image selection, digest pinning, and multi-arch auditing.',
};

export const TOOL_INFO = [
  {
    name: 'search_repositories',
    blurb: 'Search Docker Hub container repositories by keyword with star and pull counts.',
  },
  {
    name: 'get_repository_info',
    blurb: 'Fetch pull counts, stars, update timestamps, and description for a Docker Hub image.',
  },
  {
    name: 'list_image_tags',
    blurb: 'List published tags for a Docker Hub repository with optional substring filter and architectures.',
  },
  {
    name: 'get_tag_details',
    blurb: 'Inspect multi-arch OS/architecture manifests, SHA-256 digests, and compressed sizes for a tag.',
  },
  {
    name: 'list_official_images',
    blurb: 'Browse Docker Official Images from the library namespace with pull and star counts.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: Record<string, unknown> & { summary: string }) {
  return {
    content: [{ type: 'text' as const, text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${e instanceof InputError ? 'Error' : 'Upstream Docker Hub API error'}: ${msg}` }],
  };
}

const wrap = <A>(fn: (a: A) => Promise<Record<string, unknown> & { summary: string }>) => async (a: A) => {
  try {
    return ok(await fn(a));
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText: FetchText): McpServer {
  const server = new McpServer({ name: REPO, version: VERSION });

  server.registerTool(
    'search_repositories',
    {
      title: 'Search Docker Hub repositories',
      description: 'Search Docker Hub container images by keyword and return matching repositories with pull and star counts.',
      inputSchema: {
        query: z.string().min(2).describe('Search keyword (e.g. "nginx", "postgres", "redis").'),
        page: z.number().int().min(1).max(100).optional().describe('Results page number (default 1).'),
        limit: z.number().int().min(1).max(50).optional().describe('Maximum repositories to return (default 15).'),
      },
      annotations: { title: 'Search Docker Hub repositories', ...RO },
    },
    wrap((a: any) => searchRepositories(fetchText, a))
  );

  server.registerTool(
    'get_repository_info',
    {
      title: 'Get Docker Hub repository metadata',
      description: 'Fetch pull totals, star count, status, and timestamps for a Docker Hub image (defaults to library namespace for official images).',
      inputSchema: {
        repository: z.string().min(1).describe('Repository name (e.g. "nginx", "library/postgres", "bitnami/redis").'),
      },
      annotations: { title: 'Get Docker Hub repository metadata', ...RO },
    },
    wrap((a: any) => getRepositoryInfo(fetchText, a))
  );

  server.registerTool(
    'list_image_tags',
    {
      title: 'List Docker Hub image tags',
      description: 'List published tags for a Docker Hub repository with optional tag substring filter and supported architectures.',
      inputSchema: {
        repository: z.string().min(1).describe('Repository name (e.g. "nginx", "library/node").'),
        name_filter: z.string().optional().describe('Optional tag substring filter (e.g. "alpine", "22-slim").'),
        page: z.number().int().min(1).max(100).optional().describe('Results page number (default 1).'),
        limit: z.number().int().min(1).max(50).optional().describe('Maximum tags to return (default 20).'),
      },
      annotations: { title: 'List Docker Hub image tags', ...RO },
    },
    wrap((a: any) => listImageTags(fetchText, a))
  );

  server.registerTool(
    'get_tag_details',
    {
      title: 'Get Docker Hub image tag manifests and digests',
      description: 'Inspect multi-arch OS/architecture manifests, SHA-256 digests, sizes, and push timestamps for a specific tag.',
      inputSchema: {
        repository: z.string().min(1).describe('Repository name (e.g. "nginx", "library/python").'),
        tag: z.string().min(1).describe('Image tag (e.g. "latest", "alpine").'),
      },
      annotations: { title: 'Get Docker Hub image tag manifests and digests', ...RO },
    },
    wrap((a: any) => getTagDetails(fetchText, a))
  );

  server.registerTool(
    'list_official_images',
    {
      title: 'List Docker Hub Official Images',
      description: 'Browse verified Docker Official Images in the library namespace with pull counts and update dates.',
      inputSchema: {
        page: z.number().int().min(1).max(50).optional().describe('Results page number (default 1).'),
        limit: z.number().int().min(1).max(50).optional().describe('Maximum official images to return (default 20).'),
      },
      annotations: { title: 'List Docker Hub Official Images', ...RO },
    },
    wrap((a: any) => listOfficialImages(fetchText, a))
  );

  return server;
}

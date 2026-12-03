# Docker Hub container registry MCP server

Live Docker Hub API v2 access for container repository search, image metadata, tag listings, multi-arch SHA-256 digest inspection, and Docker Official Images over Model Context Protocol (MCP). DevOps and security teams can audit container base images and pin digests with zero API keys and zero sign-up. It connects right away.

## Hosted endpoint

Point any Streamable HTTP MCP client at the free hosted Cloudflare Worker endpoint.

```text
https://docker-hub-container-registry-mcp.lipmichal.workers.dev/mcp
```

## Available tools

| Tool | Purpose |
| --- | --- |
| `search_repositories` | Search Docker Hub repositories by keyword with star counts, pull counts, and official status |
| `get_repository_info` | Fetch pull totals, stars, description, and update timestamps for a container image |
| `list_image_tags` | List published tags for a repository with optional substring filter and architectures |
| `get_tag_details` | Inspect multi-arch OS/architecture manifests, SHA-256 digests, and compressed sizes |
| `list_official_images` | Browse Docker Official Images from the `library` namespace |

## Client configuration

Add the remote URL to Claude Desktop, Cursor, or VS Code MCP settings.

```json
{
  "mcpServers": {
    "docker-hub-container-registry": {
      "url": "https://docker-hub-container-registry-mcp.lipmichal.workers.dev/mcp"
    }
  }
}
```

## Run locally over stdio

You can also run the server locally on Node 20 or newer over stdio.

```bash
npm install
npm run build
npm start
```

## Compliance and reliability

Every upstream request queries `hub.docker.com/v2/` with a polite `User-Agent` header (`mcpstamp-dockerhub/1.0 (hello@mcpstamp.com)`) and automatic retry on transient network or 5xx errors. Cloudflare edge caching applies only to HTTP 2xx responses, so upstream faults don't linger in cache. All five tools declare read-only, non-destructive, idempotent, open-world annotations, and the Worker negotiates protocol version `2026-07-28` down to the SDK version cleanly.

## More MCP Servers and Readiness Check

This server belongs to the public MCP directory maintained by MCPStamp and Zovo.

- [Free live-data MCP directory](https://www.mcpstamp.com/free-servers/) with hosted keyless endpoints and client setup guides.
- [Free MCP readiness checker](https://www.mcpstamp.com/check/) to score any MCP server for Claude, ChatGPT, and registry submission.
- [MCP Readiness Audit ($490)](https://www.mcpstamp.com/services/#audit) for teams shipping a production server who want a hands-on security, schema, and store review.
- [Zovo Pro MCP Bundle ($39 one-time)](https://mcp.zovo.one/buy/bundle?src=gh.docker-hub-container-registry-mcp) with hosted commercial servers and priority endpoints.

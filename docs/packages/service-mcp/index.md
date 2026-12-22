---
title: service-mcp
description: Kalisio MCP hub exposing the commands of applications and services as MCP tools
---

# service-mcp

_Kalisio MCP hub exposing the commands of applications and services as MCP tools_

The hub serves a single MCP endpoint (Streamable HTTP, stateless) aggregating **providers**, each one being a commands service of `@kalisio/feathers-commands` whose key prefixes the names of its tools:

- a **distributed provider** is a Kalisio application distributing its commands service, eg `api/commands`, through [feathers-distributed](https://github.com/kalisio/feathers-ekosystem/tree/master/packages/feathers-distributed). Discovered commands services are registered under the key of their application, eg `kano/api/commands`,
- an **OpenAPI provider** is a service described by an [OpenAPI](https://spec.openapis.org/oas/v3.0.3) definition, eg [service-kfs](../service-kfs/), declared by configuration. The hub creates a commands service whose commands are the operations of the service, eg `kfs_getFeatures`.

For each request the hub:

1. requires at least an access token, either a bearer token in the `Authorization` header or a token per provider in `<Provider key>-Authorization` headers, eg `Kano-Authorization` (see [Usage](#usage)), otherwise answers 401 so that MCP clients authenticate,
2. on `tools/list`, asks each application for the commands of the caller (`find` on its commands service with the caller token as `params.authentication`), so that the application filters them with its own permissions,
3. on `tools/call`, routes the call to the application decoded from the tool name, eg `kano_showLayer` is the `showLayer` command of kano, then executes it through the remote commands service with the caller token, so that the application validates the input, authenticates and authorises the call with its own rules,
4. truncates large results and writes an audit log entry.

The hub keeps no command, neither verifies access tokens nor manages permissions, which are left to applications and services.

```mermaid
flowchart LR
  agent["AI agent<br/>MCP client<br/>user access token from the app login"]

  subgraph hub["MCP hub · POST /mcp"]
    direction TB
    token["1. require Authorization or Kano-Authorization, Kfs-Authorization… headers<br/>401 otherwise, never verified here"]
    server["2. new MCP server per request<br/>stateless Streamable HTTP"]
    listTools["3a. tools/list<br/>find on every app in parallel → kano_showLayer…"]
    callTool["3b. tools/call kano_showLayer<br/>decode prefix → create showLayer on kano"]
    limit["4. truncate result, audit log"]
    providers[("providers<br/>kano → kano/api/commands<br/>kfs → openapi/kfs/commands")]
    openapi["openapi/kfs/commands<br/>one command per operation<br/>loaded on first use"]
    token --> server
    server --> listTools
    server --> callTool
    callTool --> limit
  end

  kano["kano<br/>api/commands<br/>own hooks: token + permissions, validation"]
  other["other app<br/>api/commands<br/>same contract"]
  kfs["kfs<br/>OGC API Features<br/>GET /definition, /collections…"]

  agent -- "JSON-RPC" --> token
  limit -- "tools, result" --> agent
  listTools -- "find + caller token" --> kano
  listTools -- "find + caller token" --> other
  callTool -- "create + caller token" --> kano
  callTool -- "kfs_getFeatures" --> openapi
  openapi -- "HTTP + caller or service token" --> kfs
  kano -. "feathers-distributed discovery" .-> providers
  other -. "feathers-distributed discovery" .-> providers
  kfs -. "providers.OpenApi config + OpenAPI definition" .-> providers
```

Applications announce their commands service over feathers-distributed, while services described by an OpenAPI definition are declared by configuration (dotted arrows). Listing tools asks every provider with the caller token, so that each user only sees what an application allows, while calling a tool goes to the single provider named by the tool prefix. The commands of an OpenAPI provider are executed by the hub as HTTP requests to the service.

Commands of an application targeting the client, eg all the commands of kano, are executed in a browser window of the user rather than by the hub or the application server. As a user might open the application in several windows, the application sends them to the **target window** of the user only (see the [target client](https://github.com/kalisio/feathers-ekosystem/tree/master/packages/feathers-commands) of feathers-commands): the window opened last, or the one the user hands over to AI agents, eg with the **Hand over to AI agents** entry of kano. The configuration of the hub and the access token do not change when windows are opened or closed, and a call fails immediately with an `Unavailable` error when no window of the user is open, instead of waiting for the timeout of the application.

## Usage

The hub serves the MCP endpoint on `POST /mcp`, eg `http://localhost:8080/mcp` when running it locally with `pnpm dev` from the package folder, the providers being set up by the [environment variables](#configuration), eg `KFS_URL`.

Any MCP client supporting the Streamable HTTP transport can connect to it, as long as it can send access tokens in HTTP headers: the hub does not implement the MCP OAuth flow, it simply forwards the tokens to applications and services. The token is usually the access token of the user in the Kalisio application, eg the JWT stored in the local storage of the browser after login, under the key set by `apiJwt` in the application configuration (`feathers-jwt` by default). Tools are then the ones this user is allowed to use, prefixed by the provider key, eg `kano_showLayer` or `kfs_getFeatures`. Requests without any token are rejected with a `401` status, which makes MCP clients like Claude Code try the OAuth flow and fail, unless no provider forwards the token of the caller, eg when all providers use service tokens: no token is then required.

With [Claude Code](https://docs.claude.com/en/docs/claude-code/mcp), add the hub as an HTTP server:

```bash
claude mcp add --transport http planet http://localhost:8080/mcp --header "Authorization: Bearer $KALISIO_PLANET_JWT"
```

The server is added to the local scope by default, ie the current project for yourself only, use `--scope user` to make it available in all your projects. To share it with a team instead, declare it in the `.mcp.json` file of a project, the token being read from an environment variable of each user so that it is not stored in the repository:

```json
{
  "mcpServers": {
    "planet": {
      "type": "http",
      "url": "http://localhost:8080/mcp",
      "headers": {
        "Authorization": "Bearer ${KALISIO_PLANET_JWT}"
      }
    }
  }
}
```

The bearer token of the `Authorization` header is forwarded to every provider. As applications and services usually do not accept the same token, eg a user token for kano and a gateway token for kfs, prefer giving the token of each provider explicitly in the `<Provider key>-Authorization` header, with the same `Bearer <token>` value as the `Authorization` header, eg `Kano-Authorization` or `Kfs-Authorization`: it is then forwarded to this provider instead of the bearer token, which becomes optional. Service tokens set by configuration, eg `KFS_TOKEN`, are not replaced. With Claude Code, add a header per provider:

```bash
claude mcp add --transport http planet http://localhost:8080/mcp \
  --header "Kano-Authorization: Bearer $KALISIO_KANO_JWT" \
  --header "Kfs-Authorization: Bearer $KALISIO_KFS_JWT" \
  --header "Kazarr-Authorization: Bearer $KALISIO_KAZARR_JWT"
```

Run `claude mcp list` or the `/mcp` command in Claude Code to check the connection, tools being available as `mcp__planet__<tool>`, eg `mcp__planet__kfs_getFeatures`.

::: tip
Access tokens expire: when tools fail with an authentication error, get a new token and update the header, eg by removing the server with `claude mcp remove planet` and adding it again, or by restarting Claude Code after updating the environment variable used in `.mcp.json`.
:::

## OpenAPI providers

OpenAPI providers are declared under `providers.OpenApi` in the configuration, keyed by the provider key, similarly to the proxies of [service-geokoder](../service-geokoder/). If a value is false-ish the provider won't be instanciated, otherwise it holds the provider options:

```js
module.exports = {
  providers: {
    OpenApi: {
      kfs: {
        // Base URL of the service
        url: 'https://api.kalisio.com/kfs',
        // Path of the OpenAPI definition, defaults to /definition as in Kalisio services,
        // or its absolute URL if served elsewhere, eg 'https://raw.githubusercontent.com/kalisio/kfs/master/config/api-definition.json'
        definition: '/definition',
        // IDs of the operations to include and/or exclude, all of them by default
        include: ['describeCollections', 'getFeatures', 'getApiDefinition'],
        exclude: ['getApiDefinition'],
        // Forward the access token of the caller as bearer token, true by default
        forwardToken: false,
        // Added to requests, eg a service token as query parameter or as bearer token
        query: { jwt: 'service-token' },
        headers: {},
        // Delay in milliseconds to wait for the responses of the service, 30s by default
        timeout: 30000,
        // Delay in milliseconds before requesting again a service which cannot be reached, 60s by default
        retryDelay: 60000
      }
    }
  }
}
```

The definition can be served elsewhere than by the service, eg when the one it publishes is outdated: the credentials of the provider, ie the token of the caller, `query` and `headers`, are then only sent if the definition URL has the same origin as the service URL, so that service tokens do not leak to another host.

A provider whose service cannot be reached, eg its host cannot be resolved, the connection is refused or its definition is not received within the timeout, is considered as unavailable until the retry delay is elapsed: it provides no tools, its tools return an `Unavailable` error and the healthcheck reports it with `available: false`. Other errors, eg an invalid token, do not make it unavailable.

Commands are created with the OpenAPI utilities of [feathers-commands](https://kalisio.github.io/feathers-ekosystem/packages/feathers-commands), each operation becoming a command named after its operation ID, eg `kfs_getFeatures`:

- its description is made of the summary and the description of the operation,
- its effects depend on the HTTP method, `GET` being `read`, `DELETE` being `destructive` and other methods `write`,
- its input holds the parameters of the operation named after them, plus a `body` property for a JSON request body,
- characters rejected by some MCP clients in parameter names, ie other than letters, digits, `_`, `.` and `-`, are removed, eg `$limit` is exposed as `limit`. The service is still requested with the original name,
- query parameters use the form style, eg an array `bbox` not exploded is sent as `bbox=1,2,3,4` and an object `properties` as `status=active&country=FR`, or `$sort` as `$sort[code]=1` with the `deepObject` style,
- an HTTP error of the service is mapped to the matching Feathers error, eg `NotFound`.

The definition is loaded on first use, ie the first `tools/list` or `tools/call`, with the same authentication as operations, as it might require the access token of a caller and the service might not be available when the hub starts. It is assumed to be static so that it is not loaded again, unless loading failed.

::: warning
The access token of the caller is forwarded to the service by default, only declare services trusted with it, otherwise set `forwardToken` to `false` and use a service token.
:::

## Configuration

| Variable | Description | Default |
|---|---|---|
| `PORT` | Port of the hub | `8080` |
| `DISTRIBUTION_TIMEOUT` | Timeout of remote commands service calls in ms | `30000` |
| `MAX_RESULT_LENGTH` | Maximum number of characters of a tool result | `100000` |
| `KFS_URL` | Base URL of [service-kfs](../service-kfs/), eg `https://api.kalisio.com/kfs`, declaring the `kfs` OpenAPI provider when set | - |
| `KFS_TOKEN` | Service token of the `kfs` OpenAPI provider sent as `jwt` query parameter instead of the caller token, if any | - |
| `KAZARR_URL` | Base URL of [kazarr](https://github.com/kalisio/kazarr), eg `https://api.kalisio.com/kazarr`, declaring the `kazarr` OpenAPI provider when set | - |
| `KAZARR_TOKEN` | Service token of the `kazarr` OpenAPI provider sent as `jwt` query parameter instead of the caller token, if any | - |
| `KROSS_URL` | Base URL of [service-kross](../service-kross/), eg `https://api.kalisio.com/kross`, declaring the `kross` OpenAPI provider when set | - |
| `KROSS_TOKEN` | Service token of the `kross` OpenAPI provider sent as `jwt` query parameter instead of the caller token, if any | - |
| `GEOKODER_URL` | Base URL of [service-geokoder](../service-geokoder/), eg `https://api.kalisio.com/geocoder`, declaring the `geokoder` OpenAPI provider when set | - |
| `GEOKODER_TOKEN` | Service token of the `geokoder` OpenAPI provider sent as `jwt` query parameter instead of the caller token, if any | - |

Distribution can also be configured with the usual feathers-distributed environment variables, eg `PUBLICATION_DELAY`.

`GET /healthcheck` lists the providers with their type, `distributed` or `openapi`, OpenAPI providers also telling whether their service is `available`.


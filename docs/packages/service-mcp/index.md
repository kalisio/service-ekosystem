---
title: service-mcp
description: Kalisio MCP hub exposing the commands of applications and services as MCP tools
---

# service-mcp

_Kalisio MCP hub exposing the commands of applications and services as MCP tools_

The hub serves a single MCP endpoint (Streamable HTTP, stateless) aggregating **providers**. A provider is a Kalisio application distributing its commands service, eg `api/commands` registered with `@kalisio/feathers-commands`, through [feathers-distributed](https://github.com/kalisio/feathers-ekosystem/tree/master/packages/feathers-distributed). Discovered commands services are registered under the key of their application, eg `kano/api/commands`, which prefixes the names of its tools.

For each request the hub:

1. requires a bearer access token, otherwise answers 401 so that MCP clients authenticate,
2. on `tools/list`, asks each application for the commands of the caller (`find` on its commands service with the caller token as `params.authentication`), so that the application filters them with its own permissions,
3. on `tools/call`, routes the call to the application decoded from the tool name, eg `kano_showLayer` is the `showLayer` command of kano, then executes it through the remote commands service with the caller token, so that the application validates the input, authenticates and authorises the call with its own rules,
4. truncates large results and writes an audit log entry.

The hub keeps no command, neither verifies access tokens nor manages permissions, which are left to applications.

```mermaid
flowchart LR
  agent["AI agent<br/>MCP client<br/>user access token from the app login"]

  subgraph hub["MCP hub · POST /mcp"]
    direction TB
    token["1. require Bearer token<br/>401 otherwise, never verified here"]
    server["2. new MCP server per request<br/>stateless Streamable HTTP"]
    listTools["3a. tools/list<br/>find on every app in parallel → kano_showLayer…"]
    callTool["3b. tools/call kano_showLayer<br/>decode prefix → create showLayer on kano"]
    limit["4. truncate result, audit log"]
    providers[("providers<br/>kano → kano/api/commands")]
    token --> server
    server --> listTools
    server --> callTool
    callTool --> limit
  end

  kano["kano<br/>api/commands<br/>own hooks: token + permissions, validation"]
  other["other app<br/>api/commands<br/>same contract"]

  agent -- "JSON-RPC" --> token
  limit -- "tools, result" --> agent
  listTools -- "find + caller token" --> kano
  listTools -- "find + caller token" --> other
  callTool -- "create + caller token" --> kano
  kano -. "feathers-distributed discovery" .-> providers
  other -. "feathers-distributed discovery" .-> providers
```

Applications announce their commands service over feathers-distributed (dotted arrows). Listing tools asks every application with the caller token, so that each user only sees what an application allows, while calling a tool goes to the single application named by the tool prefix.

## Configuration

| Variable | Description | Default |
|---|---|---|
| `PORT` | Port of the hub | `8187` |
| `DISTRIBUTION_TIMEOUT` | Timeout of remote commands service calls in ms | `30000` |
| `MAX_RESULT_LENGTH` | Maximum number of characters of a tool result | `100000` |

Distribution can also be configured with the usual feathers-distributed environment variables, eg `PUBLICATION_DELAY`.

`GET /api/healthcheck` lists the discovered providers.


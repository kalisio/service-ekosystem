# service-mcp

_Kalisio MCP hub exposing the commands of applications and services as MCP tools_

The hub serves a single MCP endpoint (Streamable HTTP, stateless) aggregating **providers**. A provider is a Kalisio application distributing its commands service, eg `api/commands` registered with `@kalisio/feathers-commands`, through [feathers-distributed](https://github.com/kalisio/feathers-ekosystem/tree/master/packages/feathers-distributed). Discovered commands services are registered under the key of their application, eg `kano/api/commands`, which prefixes the names of its tools.

For each request the hub:

1. requires a bearer access token, otherwise answers 401 so that MCP clients authenticate,
2. on `tools/list`, asks each application for the commands of the caller (`find` on its commands service with the caller token as `params.authentication`), so that the application filters them with its own permissions,
3. on `tools/call`, routes the call to the application decoded from the tool name, eg `kano_showLayer` is the `showLayer` command of kano, then executes it through the remote commands service with the caller token, so that the application validates the input, authenticates and authorises the call with its own rules,
4. truncates large results and writes an audit log entry.

The hub keeps no command, neither verifies access tokens nor manages permissions, which are left to applications.

## Configuration

| Variable | Description | Default |
|---|---|---|
| `PORT` | Port of the hub | `8187` |
| `DISTRIBUTION_TIMEOUT` | Timeout of remote commands service calls in ms | `30000` |
| `MAX_RESULT_LENGTH` | Maximum number of characters of a tool result | `100000` |

Distribution can also be configured with the usual feathers-distributed environment variables, eg `PUBLICATION_DELAY`.

`GET /api/healthcheck` lists the discovered providers.

## License

Licensed under the [MIT license](LICENSE.md).

Copyright (c) 2026-present [KALISIO](https://github.com/kalisio)

import _ from 'lodash'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { requireCallerTokens } from './authentication.js'
import { listCallerToolDefinitions, callTool } from './tools.js'

// Access token of the caller, given by the HTTP route as request.auth to the transport
function getAccessToken (extra) {
  return _.get(extra, 'authInfo.token')
}

// Tokens of the caller for some providers, given by the HTTP route as request.auth to the transport
function getCallerProviderTokens (extra) {
  return _.get(extra, 'authInfo.extra.providerTokens', {})
}

// MCP server forwarding the token of the caller to providers, or the token the caller gave for a provider.
// Listing tools asks each application for the commands of the caller, calling a tool is routed from its name.
function createMcpServer (app) {
  const mcpConfig = app.get('mcp')
  const providers = app.get('providersRegistry')
  const server = new Server({ name: mcpConfig.name, version: mcpConfig.version }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async (request, extra) => ({
    tools: await listCallerToolDefinitions(providers, getAccessToken(extra), {
      providerTokens: getCallerProviderTokens(extra),
      logger: app.logger
    })
  }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => callTool(providers, request.params.name, request.params.arguments, {
    accessToken: getAccessToken(extra),
    providerTokens: getCallerProviderTokens(extra),
    limits: app.get('limits'),
    audit: (entry) => app.logger.info('MCP tool call', { audit: entry })
  }))
  return server
}

function sendJsonRpcError (response, status, message) {
  response.status(status)
  if (status === 401) response.set('WWW-Authenticate', 'Bearer')
  response.json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null })
}

// Stateless Streamable HTTP endpoint so that the hub can be scaled horizontally. As recommended by the SDK
// each request is served by a new server and transport, a shared server would mix up the JSON-RPC IDs of concurrent clients.
export function setupMcpRoute (app) {
  const { path } = app.get('mcp')
  app.post(path, async (request, response) => {
    try {
      // A token is required as soon as a provider forwards the token of the caller, otherwise MCP clients
      // would try to authenticate with OAuth, which is not supported, eg when all providers use service tokens
      const tokenRequired = _.some(Array.from(app.get('providersRegistry').values()), 'forwardsCallerToken')
      // Read by the transport and given to request handlers as extra.authInfo
      const { accessToken, providerTokens } = requireCallerTokens(request.headers, tokenRequired)
      request.auth = { token: accessToken, clientId: 'unknown', scopes: [], extra: { providerTokens } }
    } catch (error) {
      // Tells MCP clients to authenticate
      return sendJsonRpcError(response, 401, error.message)
    }
    const server = createMcpServer(app)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    response.on('close', () => {
      transport.close()
      server.close()
    })
    try {
      await server.connect(transport)
      await transport.handleRequest(request, response, request.body)
    } catch (error) {
      app.logger.error('Cannot handle MCP request', error)
      if (!response.headersSent) sendJsonRpcError(response, 500, 'Internal server error')
    }
  })
  // Sessions and server-sent streams are not supported in stateless mode
  const methodNotAllowed = (request, response) => sendJsonRpcError(response, 405, 'Method not allowed')
  app.get(path, methodNotAllowed)
  app.delete(path, methodNotAllowed)
}

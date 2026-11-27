import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { feathers } from '@feathersjs/feathers'
import express from '@feathersjs/express'
import errors from '@feathersjs/errors'
import { AuthenticationBase } from '@feathersjs/authentication'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createCommandRegistry } from '@kalisio/feathers-commands'
import { registerCommandsService } from '@kalisio/feathers-commands/server'
import { createServer } from '../src/server.js'
import { limitResult } from '../src/tools.js'
import { getBearerToken, requireBearerToken } from '../src/authentication.js'

const secret = 'test-secret'
const authentication = { secret, entity: null, authStrategies: [], jwtOptions: { header: { typ: 'JWT' }, audience: 'kalisio', issuer: 'kalisio', algorithm: 'HS256', expiresIn: '1h' } }
const silentLogger = { info () {}, warn () {}, error () {}, verbose () {} }

// A Kalisio application exposing its commands service, which authenticates the forwarded token
// and applies its own permissions: only managers can run destructive commands
async function createApplication () {
  const app = feathers()
  app.set('authentication', authentication)
  const authenticationService = new AuthenticationBase(app, 'authentication')
  const registry = createCommandRegistry([{
    name: 'listLayers',
    description: 'List the layers of a collection',
    effects: 'read',
    inputSchema: { type: 'object', properties: { collection: { type: 'string' } }, required: ['collection'] },
    execute: async (input, { params }) => ({ collection: input.collection, userId: params.userId, layers: ['a', 'b'] })
  }, {
    name: 'removeLayer',
    description: 'Remove a layer',
    effects: 'destructive',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } } },
    execute: async (input) => ({ removed: input.name })
  }, {
    name: 'big',
    description: 'Return a large result',
    effects: 'read',
    execute: async () => 'x'.repeat(500)
  }])
  registerCommandsService(app, { registry, path: 'api/commands' })
  // The application checks the caller with its own hooks, as its authentication and authorisation hooks would do
  async function authenticate (context) {
    const accessToken = context.params.authentication && context.params.authentication.accessToken
    if (!accessToken) throw new errors.NotAuthenticated('Not authenticated')
    const claims = await authenticationService.verifyAccessToken(accessToken)
    context.params.userId = claims.userId
    context.params.isManager = claims.manager === true
  }
  const isAllowed = (params, effects) => params.isManager || effects !== 'destructive'
  app.service('api/commands').hooks({
    before: {
      all: [authenticate],
      create: [async (context) => {
        const descriptor = registry.get(context.data.name)
        if (descriptor && !isAllowed(context.params, descriptor.effects)) throw new errors.Forbidden('Only managers can run destructive commands')
      }]
    },
    after: {
      find: [async (context) => {
        context.result = context.result.filter(command => isAllowed(context.params, command.effects))
      }]
    }
  })
  await app.setup()
  return { app, authenticationService }
}

// Proxy acting as a feathers-distributed remote service: params are serialized and flagged as remote
function createRemoteService (service) {
  const serialize = (params) => JSON.parse(JSON.stringify(params))
  return {
    find: (params = {}) => service.find(Object.assign({ fromRemote: true }, serialize(params))),
    create: (data, params = {}) => service.create(serialize(data), Object.assign({ fromRemote: true }, serialize(params)))
  }
}

describe('service-mcp', () => {
  let hub, hubUrl, authenticationService

  async function connect (claims) {
    return connectWithToken(await authenticationService.createAccessToken(claims))
  }

  async function connectWithToken (accessToken) {
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${hubUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${accessToken}` } } }))
    return client
  }

  beforeAll(async () => {
    const application = await createApplication()
    authenticationService = application.authenticationService
    hub = await createServer({
      port: 0,
      limits: { maxResultLength: 100 }
    }, { listen: false, logger: silentLogger })
    hub.server = await hub.listen(0)
    hubUrl = `http://localhost:${hub.server.address().port}`
    // Simulate the discovery of the application commands service, then of a failing one
    hub.use('kano/api/commands', createRemoteService(application.app.service('api/commands')))
    hub.emit('service', { key: 'kano', path: 'kano/api/commands' })
    hub.use('down/api/commands', { find: async () => { throw new errors.Unavailable('Down') } })
    hub.emit('service', { key: 'down', path: 'down/api/commands' })
  })

  afterAll(async () => {
    await hub.teardown()
  })

  it('reports discovered providers', async () => {
    const response = await fetch(`${hubUrl}/api/healthcheck`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ providers: [{ key: 'kano', path: 'kano/api/commands' }, { key: 'down', path: 'down/api/commands' }] })
  })

  it('requires an access token', async () => {
    const response = await fetch(`${hubUrl}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer')
    expect((await fetch(`${hubUrl}/mcp`)).status).toBe(405)
  })

  it('lists the tools allowed by applications to the caller', async () => {
    const manager = await connect({ sub: 'u1', userId: 'u1', manager: true })
    const managerTools = (await manager.listTools()).tools
    expect(managerTools.map(tool => tool.name)).toEqual(['kano_listLayers', 'kano_removeLayer', 'kano_big'])
    expect(managerTools[1].annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false })
    await manager.close()
    const client = await connect({ sub: 'u2', userId: 'u2' })
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['kano_listLayers', 'kano_big'])
    const unknown = await client.callTool({ name: 'kano_unknown', arguments: {} })
    expect(unknown.isError).toBe(true)
    // Tools are routed from their name, the application tells if the command exists
    expect(unknown.content[0].text).toBe('NotFound: Command unknown does not exist')
    const unknownProvider = await client.callTool({ name: 'other_listLayers', arguments: {} })
    expect(unknownProvider.content[0].text).toBe('NotFound: Unknown tool other_listLayers')
    await client.close()
  })

  it('forwards the caller token to the application', async () => {
    const client = await connect({ sub: 'u1', userId: 'u1' })
    const listed = await client.callTool({ name: 'kano_listLayers', arguments: { collection: 'stations' } })
    expect(JSON.parse(listed.content[0].text)).toEqual({ collection: 'stations', userId: 'u1', layers: ['a', 'b'] })
    await client.close()
  })

  it('lets applications reject tokens and calls', async () => {
    const forged = new AuthenticationBase(express(feathers()), 'authentication', Object.assign({}, authentication, { secret: 'other' }))
    const forgedClient = await connectWithToken(await forged.createAccessToken({ sub: 'u1', userId: 'u1' }))
    expect((await forgedClient.listTools()).tools).toEqual([])
    const rejected = await forgedClient.callTool({ name: 'kano_listLayers', arguments: { collection: 'stations' } })
    expect(rejected.content[0].text).toMatch(/^NotAuthenticated/)
    await forgedClient.close()
    const client = await connect({ sub: 'u2', userId: 'u2' })
    const forbidden = await client.callTool({ name: 'kano_removeLayer', arguments: { name: 'a' } })
    expect(forbidden.content[0].text).toBe('Forbidden: Only managers can run destructive commands')
    await client.close()
  })

  it('reports invalid input and large results', async () => {
    const client = await connect({ sub: 'u1', userId: 'u1' })
    const invalid = await client.callTool({ name: 'kano_listLayers', arguments: {} })
    expect(invalid.content[0].text).toContain('BadRequest')
    const big = await client.callTool({ name: 'kano_big', arguments: {} })
    expect(big.content[0].text).toContain('[truncated')
    await client.close()
  })

  it('limits results and parses bearer tokens', () => {
    expect(limitResult('abc', 0)).toBe('abc')
    expect(limitResult('abcdef', 3)).toMatch(/^abc\n\[truncated/)
    expect(getBearerToken('bearer x')).toBe('x')
    expect(getBearerToken(undefined)).toBe(null)
    expect(() => requireBearerToken('Basic x')).toThrow('An access token is required')
  })
})

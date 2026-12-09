import _ from 'lodash'
import fs from 'node:fs'
import http from 'node:http'
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createServer } from '../src/server.js'
import { createOpenApiCommands } from '@kalisio/feathers-commands/server'

// Definition of the KFS service
const kfsDefinition = fs.readFileSync(new URL('./fixtures/kfs-definition.json', import.meta.url), 'utf8')
const silentLogger = { info () {}, warn () {}, error () {}, verbose () {} }

// Stub of the KFS service recording the requests it receives
function createKfsStub () {
  const stub = { requests: [], definitionStatus: 200 }
  stub.server = http.createServer((request, response) => {
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      const url = new URL(request.url, 'http://localhost')
      stub.requests.push({ method: request.method, url, headers: request.headers, body: body ? JSON.parse(body) : undefined })
      const send = (status, data) => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(_.isString(data) ? data : JSON.stringify(data))
      }
      if (url.pathname === '/kfs/definition') {
        return (stub.definitionStatus === 200 ? send(200, kfsDefinition) : send(stub.definitionStatus, { name: 'NotAuthenticated', message: 'Not authenticated' }))
      }
      if (url.pathname === '/kfs/collections/missing') return send(404, { name: 'NotFound', message: 'Cannot find layer for collection missing' })
      if (url.pathname === '/kfs/healthcheck') return send(503, 'Unavailable')
      send(200, { path: url.pathname })
    })
  })
  return stub
}

describe('openapi', () => {
  let stub, stubUrl, hub, hubUrl

  async function connect (accessToken, headers = {}) {
    const client = new Client({ name: 'test', version: '1.0.0' })
    const requestInit = { headers: _.assign({ authorization: `Bearer ${accessToken}` }, headers) }
    await client.connect(new StreamableHTTPClientTransport(new URL(`${hubUrl}/mcp`), { requestInit }))
    return client
  }

  beforeAll(async () => {
    stub = createKfsStub()
    await new Promise(resolve => stub.server.listen(0, resolve))
    stubUrl = `http://localhost:${stub.server.address().port}`
    hub = await createServer({
      port: 0,
      distribution: null,
      providers: {
        OpenApi: {
          // Forward the caller token
          kfs: { url: `${stubUrl}/kfs/` },
          // Service token as query parameter
          kfsq: { url: `${stubUrl}/kfs`, include: ['describeCollection'], forwardToken: false, query: { jwt: 'service-token' } },
          // Service token as bearer token
          kfsh: { url: `${stubUrl}/kfs`, include: ['getHealthcheck', 'getLandingPage'], exclude: ['getLandingPage'], forwardToken: false, headers: { Authorization: 'Bearer service-token' } },
          disabled: false
        }
      }
    }, { listen: false, logger: silentLogger })
    hub.server = await hub.listen(0)
    hubUrl = `http://localhost:${hub.server.address().port}`
  })

  afterAll(async () => {
    await hub.teardown()
    await new Promise(resolve => stub.server.close(resolve))
  })

  beforeEach(() => {
    stub.requests = []
    stub.definitionStatus = 200
  })

  it('creates commands from the operations of the KFS definition', () => {
    const commands = _.keyBy(createOpenApiCommands(JSON.parse(kfsDefinition)), 'name')
    expect(_.keys(commands)).toEqual(['getLandingPage', 'getHealthcheck', 'getApiDefinition', 'getRequirementsClasses',
      'describeCollections', 'describeCollection', 'getFeatures', 'searchFeatures', 'getFeature',
      'describeContextCollection', 'getContextFeatures', 'getContextFeature'])
    expect(commands.getLandingPage).toMatchObject({ description: 'landing page of this API. The landing page provides links to the API definition, the Conformance statements and the metadata about the feature data in this dataset.', effects: 'read', inputSchema: { type: 'object' } })
    expect(commands.searchFeatures.effects).toBe('write')
    expect(commands.searchFeatures.inputSchema.required).toEqual(['collectionId', 'body'])
    const inputSchema = commands.getFeatures.inputSchema
    expect(inputSchema.required).toEqual(['collectionId'])
    expect(_.keys(inputSchema.properties)).toEqual(['collectionId', 'limit', 'offset', 'bbox', 'bbox-crs', 'datetime', 'sortby', 'filter', 'filter-lang', 'properties'])
    expect(inputSchema.properties.bbox).toMatchObject({ type: 'array', items: { type: 'number' }, description: expect.stringContaining('bounding box') })
    expect(_.map(createOpenApiCommands(JSON.parse(kfsDefinition), { include: ['getFeature', 'unknown'] }), 'name')).toEqual(['getFeature'])
  })

  it('loads definitions on first use and again on failure', async () => {
    expect(await (await fetch(`${hubUrl}/healthcheck`)).json()).toEqual({
      providers: [
        { key: 'kfs', path: 'openapi/kfs/commands', type: 'openapi' },
        { key: 'kfsq', path: 'openapi/kfsq/commands', type: 'openapi' },
        { key: 'kfsh', path: 'openapi/kfsh/commands', type: 'openapi' }
      ]
    })
    stub.definitionStatus = 401
    const client = await connect('caller-token')
    expect((await client.listTools()).tools).toEqual([])
    // Definitions are requested like operations
    const definitionRequests = _.sortBy(stub.requests, request => request.url.search)
    expect(definitionRequests).toHaveLength(3)
    expect(definitionRequests[0].headers.authorization).toBe('Bearer caller-token')
    expect(definitionRequests[1].headers.authorization).toBe('Bearer service-token')
    expect(definitionRequests[2].url.searchParams.get('jwt')).toBe('service-token')
    expect(definitionRequests[2].headers.authorization).toBeUndefined()
    stub.definitionStatus = 200
    const tools = (await client.listTools()).tools
    expect(tools.map(tool => tool.name)).toEqual(['kfs_getLandingPage', 'kfs_getHealthcheck', 'kfs_getApiDefinition', 'kfs_getRequirementsClasses',
      'kfs_describeCollections', 'kfs_describeCollection', 'kfs_getFeatures', 'kfs_searchFeatures', 'kfs_getFeature',
      'kfs_describeContextCollection', 'kfs_getContextFeatures', 'kfs_getContextFeature', 'kfsq_describeCollection', 'kfsh_getHealthcheck'])
    expect(_.find(tools, { name: 'kfs_getFeatures' }).annotations).toMatchObject({ readOnlyHint: true })
    // Definitions are static and not loaded again
    stub.requests = []
    await client.listTools()
    expect(stub.requests).toEqual([])
    await client.close()
  })

  it('executes operations with the caller token', async () => {
    const client = await connect('caller-token')
    await client.listTools()
    const result = await client.callTool({
      name: 'kfs_getFeatures',
      arguments: { collectionId: 'hubeau stations', limit: 2, bbox: [-5.14, 41.33, 9.56, 51.09], sortby: ['-time', '+name'], properties: { status: 'active' } }
    })
    expect(JSON.parse(result.content[0].text)).toEqual({ path: '/kfs/collections/hubeau%20stations/items' })
    let request = _.last(stub.requests)
    expect(request.method).toBe('GET')
    expect(Object.fromEntries(request.url.searchParams)).toEqual({ limit: '2', bbox: '-5.14,41.33,9.56,51.09', sortby: '-time,+name', status: 'active' })
    expect(request.headers.authorization).toBe('Bearer caller-token')
    const filter = { op: 'gt', args: [{ property: 'temperature' }, 20] }
    await client.callTool({ name: 'kfs_searchFeatures', arguments: { collectionId: 'layer', body: filter } })
    request = _.last(stub.requests)
    expect(request.method).toBe('POST')
    expect(request.body).toEqual(filter)
    await client.callTool({ name: 'kfs_getContextFeature', arguments: { context: 'org', collectionId: 'layer', featureId: '1' } })
    expect(_.last(stub.requests).url.pathname).toBe('/kfs/collections/org/layer/items/1')
    await client.close()
  })

  it('executes operations with the token given for the provider', async () => {
    for (const headers of [{ 'Kfs-Authorization': 'Bearer kfs-token' }, { 'kfs-authorization': 'bearer kfs-token' }]) {
      const client = await connect('caller-token', headers)
      await client.listTools()
      await client.callTool({ name: 'kfs_getFeatures', arguments: { collectionId: 'layer' } })
      expect(_.last(stub.requests).headers.authorization).toBe('Bearer kfs-token')
      // Service tokens are not replaced
      await client.callTool({ name: 'kfsh_getHealthcheck', arguments: {} })
      expect(_.last(stub.requests).headers.authorization).toBe('Bearer service-token')
      await client.close()
    }
  })

  it('reports invalid input and service errors', async () => {
    const client = await connect('caller-token')
    const invalid = await client.callTool({ name: 'kfs_getFeatures', arguments: { limit: 0 } })
    expect(invalid.content[0].text).toMatch(/^BadRequest: Invalid input for command getFeatures/)
    const missing = await client.callTool({ name: 'kfs_describeCollection', arguments: { collectionId: 'missing' } })
    expect(missing.content[0].text).toBe('NotFound: Cannot find layer for collection missing')
    const unavailable = await client.callTool({ name: 'kfs_getHealthcheck', arguments: {} })
    expect(unavailable.content[0].text).toBe('Unavailable: Unavailable')
    await client.close()
  })

  it('uses the service token', async () => {
    const client = await connect('caller-token')
    await client.callTool({ name: 'kfsq_describeCollection', arguments: { collectionId: 'layer' } })
    expect(_.last(stub.requests).url.searchParams.get('jwt')).toBe('service-token')
    expect(_.last(stub.requests).headers.authorization).toBeUndefined()
    await client.callTool({ name: 'kfsh_getHealthcheck', arguments: {} })
    expect(_.last(stub.requests).headers.authorization).toBe('Bearer service-token')
    const excluded = await client.callTool({ name: 'kfsh_getFeatures', arguments: { collectionId: 'layer' } })
    expect(excluded.content[0].text).toBe('NotFound: Command getFeatures does not exist')
    await client.close()
  })
})

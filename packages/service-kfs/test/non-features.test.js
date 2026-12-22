import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import _ from 'lodash'
import path from 'path'
import config from 'config'
import request from 'superagent'
import { fileURLToPath } from 'url'
import distribution, { finalize } from '@kalisio/feathers-distributed'
import { kdk } from '@kalisio/kdk/core.api.js'
import { createServer } from '../src/server.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// Specific key so that we don't collide with the services distributed by other tests
const key = 'kfs-test-non-features'
const cote = {
  helloInterval: 2000,
  checkInterval: 4000,
  nodeTimeout: 5000,
  masterTimeout: 6000
}
const location = { type: 'Point', coordinates: [6.2, 49.4] }
const events = [
  { name: 'Event 1', state: 'opened', level: 1, closedAt: null, location },
  { name: 'Event 2', state: 'opened', level: 2, closedAt: null, location },
  { name: 'Event 3', state: 'closed', level: 3, closedAt: '2026-01-01T00:00:00.000Z', location },
  { name: 'Exercise', state: 'closed', level: 4, closedAt: '2026-01-01T00:00:00.000Z', location }
]

// Non-features service exposed without the properties option, ie attributes are stored at root level
describe('kfs non-features service', () => {
  let kapp, eventsService, server, itemsUrl

  async function waitForService () {
    for (let i = 0; i < 100; i++) {
      const response = await request.get(itemsUrl).ok(() => true)
      if (response.status === 200) return
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    throw new Error('Remote service is not available')
  }

  function expectEvents (response, names) {
    expect(response.body.numberMatched).toBe(names.length)
    expect(_.map(response.body.features, 'properties.name').sort()).toEqual(names)
  }

  beforeAll(async () => {
    kapp = kdk()
    await kapp.configure(distribution({
      cote,
      publicationDelay: 3000,
      key,
      services: (service) => service.path.includes('events'),
      remoteServiceOptions: () => ['modelName', 'paginate']
    }))
    await kapp.db.connect()
    await kapp.createService('events', {
      modelsPath: path.join(__dirname, 'models'),
      servicesPath: path.join(__dirname, 'services'),
      paginate: { default: 10 }
    })
    eventsService = kapp.getService('events')
    // Ensure we don't have remaining data from an interrupted run
    await eventsService.Model.deleteMany({})
    await eventsService.create(events)

    config.services = (serviceName) => {
      if (serviceName === 'events') return { query: { geoJson: true } }
    }
    server = await createServer({
      port: 0,
      distribution: { ...config.distribution, remoteServices: (service) => service.key === key }
    })
    itemsUrl = `http://localhost:${server.address().port}${server.app.get('apiPath')}/collections/events/items`
    await waitForService()
  }, 60000)

  afterAll(async () => {
    if (server) await server.close()
    finalize(kapp)
    if (eventsService) await eventsService.Model.drop()
    await kapp.db.disconnect()
  })

  it('get items as features', async () => {
    const response = await request.get(itemsUrl)
    expectEvents(response, ['Event 1', 'Event 2', 'Event 3', 'Exercise'])
    response.body.features.forEach(feature => {
      expect(feature.geometry).toEqual(location)
      expect(feature.state).toBeUndefined()
      expect(feature.properties.state).toBeDefined()
    })
  })

  it('simple and cql filters are consistent', async () => {
    let response = await request.get(itemsUrl).query({ state: 'opened' })
    expectEvents(response, ['Event 1', 'Event 2'])
    response = await request.post(itemsUrl).send({ op: 'eq', args: [{ property: 'state' }, 'opened'] })
    expectEvents(response, ['Event 1', 'Event 2'])
  })

  it('cql json expressions', async () => {
    let response = await request.post(itemsUrl).send({ op: 'gte', args: [{ property: 'level' }, 3] })
    expectEvents(response, ['Event 3', 'Exercise'])
    response = await request.post(itemsUrl).send({ op: 'in', args: [{ property: 'level' }, [1, 4]] })
    expectEvents(response, ['Event 1', 'Exercise'])
    response = await request.post(itemsUrl).send({
      op: 'and',
      args: [
        { op: 'eq', args: [{ property: 'state' }, 'closed'] },
        { op: 'not', args: [{ op: 'like', args: [{ property: 'name' }, 'Event%'] }] }
      ]
    })
    expectEvents(response, ['Exercise'])
  })

  it('cql text expressions', async () => {
    let response = await request.get(itemsUrl).query({ filter: 'state LIKE \'open%\'' })
    expectEvents(response, ['Event 1', 'Event 2'])
    response = await request.get(itemsUrl).query({ filter: 'closedAt IS NULL' })
    expectEvents(response, ['Event 1', 'Event 2'])
    response = await request.get(itemsUrl).query({ filter: 'closedAt IS NOT NULL' })
    expectEvents(response, ['Event 3', 'Exercise'])
    // Null for any event if not searched at the right level
    response = await request.get(itemsUrl).query({ filter: 'state IS NULL' })
    expectEvents(response, [])
  })
})

import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'
import { createDataDir, removeDataDir, duckdbProviders, startServer, stopServer, post, polygon } from './helpers.js'

const names = (collection) => collection.features.map(feature => feature.properties.name).sort()

describe('kross:intersect', () => {
  let dataDir, squares, server, app, baseUrl

  const intersect = (body) => post(`${baseUrl}/intersect`, body)
  const geometryOverlay = (geometry) => ({ type: 'geometry', value: geometry })
  const cqlOverlay = (query, dataset = 'squares') => ({ type: 'cql2-json', value: { dataset, query } })

  beforeAll(async () => {
    ({ dataDir, squares } = await createDataDir());
    ({ server, app, baseUrl } = await startServer({ providers: duckdbProviders(squares) }))
  })

  afterAll(async () => {
    await stopServer(server)
    removeDataDir(dataDir)
  })

  describe('geometry overlay', () => {
    it('intersects a geometry', async () => {
      const response = await intersect({ output: { dataset: 'squares' }, overlay: geometryOverlay(polygon(0.5, 0.5, 1, 1)) })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          geometry: polygon(0, 0, 2, 2),
          // BIGINT values are serialized as strings
          properties: { name: 'Alpha', code: 1, population: '10000000000' },
          kross: { source: 'squares' }
        }]
      })
    })

    it('intersects a geometry spanning multiple features', async () => {
      const collection = await (await intersect({ output: { dataset: 'squares' }, overlay: geometryOverlay(polygon(1, 1, 3, 1.5)) })).json()
      expect(names(collection)).toEqual(['Alpha', 'Beta'])
    })

    it('returns output dataset properties', async () => {
      const collection = await (await intersect({ output: { dataset: 'squares-names' }, overlay: geometryOverlay(polygon(1, 1, 3, 1.5)) })).json()
      expect(collection.features.map(feature => feature.properties)).toEqual(expect.arrayContaining([{ name: 'Alpha' }, { name: 'Beta' }]))
      collection.features.forEach(feature => expect(feature.kross).toEqual({ source: 'squares-names' }))
    })

    it('returns an empty collection without intersection', async () => {
      const response = await intersect({ output: { dataset: 'squares' }, overlay: geometryOverlay(polygon(50, 50, 51, 51)) })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ type: 'FeatureCollection', features: [] })
    })
  })

  describe('CQL2 overlay', () => {
    it('intersects features matching a filter', async () => {
      const collection = await (await intersect({
        output: { dataset: 'squares' },
        overlay: cqlOverlay({ op: '=', args: [{ property: 'name' }, 'Beta'] })
      })).json()
      // Beta touches Alpha along x = 2
      expect(names(collection)).toEqual(['Alpha', 'Beta'])
    })

    it('intersects features from another source', async () => {
      const collection = await (await intersect({
        output: { dataset: 'squares-names' },
        overlay: cqlOverlay({ op: 'in', args: [{ property: 'code' }, [3]] })
      })).json()
      expect(collection.features).toHaveLength(1)
      expect(collection.features[0].properties).toEqual({ name: 'Gamma' })
    })

    it('returns an empty collection when no feature matches the filter', async () => {
      const collection = await (await intersect({
        output: { dataset: 'squares' },
        overlay: cqlOverlay({ op: '=', args: [{ property: 'name' }, 'Unknown'] })
      })).json()
      expect(collection.features).toEqual([])
    })
  })

  describe('limit', () => {
    const overlay = geometryOverlay(polygon(0, 0, 12, 12))

    it('returns all features by default', async () => {
      const collection = await (await intersect({ output: { dataset: 'squares' }, overlay })).json()
      expect(collection.features).toHaveLength(3)
    })

    it('limits results', async () => {
      expect((await (await intersect({ output: { dataset: 'squares' }, overlay, limit: 1 })).json()).features).toHaveLength(1)
      expect((await (await intersect({ output: { dataset: 'squares' }, overlay, limit: '2' })).json()).features).toHaveLength(2)
    })

    it('rejects invalid limits', async () => {
      for (const limit of [0, -1, 'abc']) {
        const response = await intersect({ output: { dataset: 'squares' }, overlay, limit })
        expect(response.status).toBe(400)
        expect((await response.json()).message).toBe('Intersection expects a positive limit')
      }
    })
  })

  describe('output properties', () => {
    const overlay = geometryOverlay(polygon(0.5, 0.5, 1, 1))

    it('returns the requested properties', async () => {
      const collection = await (await intersect({ output: { dataset: 'squares-names', project: ['code'] }, overlay })).json()
      expect(collection.features.map(feature => feature.properties)).toEqual([{ code: 1 }])
    })

    it('rejects anything but the properties of the dataset', async () => {
      for (const property of ['unknown', '1 + 1 AS x', '(SELECT 1) AS x']) {
        const response = await intersect({ output: { dataset: 'squares', project: ['name', property] }, overlay })
        expect(response.status).toBe(400)
        expect((await response.json()).message).toBe(`Unknown property ${property} in dataset squares`)
      }
    })
  })

  describe('output geometry', () => {
    const overlay = geometryOverlay(polygon(0.5, 0.5, 1, 1))
    const output = (options) => ({ dataset: 'squares-names', ...options })

    it('returns the requested geometry', async () => {
      const getGeometry = async (options) => (await (await intersect({ output: output(options), overlay })).json()).features[0].geometry
      expect(await getGeometry({})).toEqual(polygon(0, 0, 2, 2))
      expect(await getGeometry({ geometry: 'full' })).toEqual(polygon(0, 0, 2, 2))
      expect(await getGeometry({ geometry: 'none' })).toBeNull()
      const clipped = await getGeometry({ geometry: 'clip' })
      expect(clipped.coordinates[0]).toEqual(expect.arrayContaining(polygon(0.5, 0.5, 1, 1).coordinates[0]))
      // Numeric strings are accepted
      for (const tolerance of [0.1, '0.1']) {
        expect((await getGeometry({ geometry: 'simplify', tolerance })).coordinates[0]).toHaveLength(5)
      }
    })

    it('rejects invalid output geometries', async () => {
      for (const geometry of ['unknown', null, 1]) {
        const response = await intersect({ output: output({ geometry }), overlay })
        expect(response.status).toBe(400)
        expect((await response.json()).message).toBe('Intersection expects an output geometry among full, simplify, clip, none')
      }
    })

    it('rejects invalid tolerances', async () => {
      for (const tolerance of [0, -1, 'abc', null]) {
        const response = await intersect({ output: output({ geometry: 'simplify', tolerance }), overlay })
        expect(response.status).toBe(400)
        expect((await response.json()).message).toBe('Intersection expects a positive output tolerance')
      }
    })
  })

  describe('errors', () => {
    it('logs provider errors and returns an empty collection', async () => {
      const error = vi.spyOn(app.logger, 'error').mockImplementation(() => {})
      try {
        const response = await intersect({ output: { dataset: 'unknown' }, overlay: geometryOverlay(polygon(0, 0, 1, 1)) })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ type: 'FeatureCollection', features: [] })
        expect(error).toHaveBeenCalledOnce()
      } finally {
        error.mockRestore()
      }
    })

    // Input validation is not implemented yet, see TODO in src/routes.js
    it.todo('rejects requests without output')
    it.todo('rejects requests without overlay')
    it.todo('rejects invalid overlay types and values')
  })

  it('profiles queries', async () => {
    for (const profile of ['explain', 'analyze']) {
      const response = await intersect({ output: { dataset: 'squares' }, overlay: geometryOverlay(polygon(0, 0, 1, 1)), profile })
      expect(response.status).toBe(200)
      expect((await response.json()).features).toEqual([])
    }
  })
})

describe('kross:intersect:paginate', () => {
  let dataDir, server, baseUrl

  const overlay = { type: 'geometry', value: polygon(0, 0, 12, 12) }
  const intersect = (body) => post(`${baseUrl}/intersect`, { output: { dataset: 'squares' }, overlay, ...body })

  beforeAll(async () => {
    const data = await createDataDir()
    dataDir = data.dataDir;
    ({ server, baseUrl } = await startServer({
      providers: duckdbProviders(data.squares),
      paginate: { default: { intersect: 1 }, max: { intersect: 2 } }
    }))
  })

  afterAll(async () => {
    await stopServer(server)
    removeDataDir(dataDir)
  })

  it('applies the default limit', async () => {
    expect((await (await intersect({})).json()).features).toHaveLength(1)
  })

  it('caps the limit', async () => {
    expect((await (await intersect({ limit: 10 })).json()).features).toHaveLength(2)
  })
})

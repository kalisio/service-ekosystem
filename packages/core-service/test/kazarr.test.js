import http from 'node:http'
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest'
import {
  createKazarrProvider,
  extractCollectionProperties,
  toKazarrPolygon,
  toQueryString
} from '../src/providers/kazarr.js'

const square = (minX, minY, maxX, maxY) => ({
  type: 'Polygon',
  coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]]
})

// Minimal Kazarr mock: lists datasets and records extraction requests
function createKazarrMock () {
  const requests = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      const url = new URL(req.url, 'http://localhost')
      requests.push({ method: req.method, url, body: body ? JSON.parse(body) : undefined })
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'GET' && url.pathname === '/datasets') {
        res.end(JSON.stringify({ datasets: ['meteo/arome', 'meteo/arpege'] }))
      } else if (req.method === 'POST' && url.pathname === '/datasets/meteo/arome/extract') {
        res.end(JSON.stringify({
          type: 'FeatureCollection',
          properties: {
            times: ['2026-12-10T12:00:00'],
            shape: [3],
            variables: { t2m: { units: 'K', GRIB_paramId: 167, bounds: { min: 280, max: 281 } } }
          },
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [0.5, 0.5] }, properties: { id: 0, t2m: 280 } },
            { type: 'Feature', geometry: { type: 'Point', coordinates: [1.5, 0.5] }, properties: { id: 1, t2m: 281 } },
            { type: 'Feature', geometry: { type: 'Point', coordinates: [0.5, 1.5] }, properties: { id: 2, t2m: null } }
          ]
        }))
      } else {
        res.statusCode = 404
        res.end(JSON.stringify({ detail: { message: 'Dataset not found' } }))
      }
    })
  })
  return { server, requests }
}

describe('core-service:providers:kazarr', () => {
  let mock, url, provider

  beforeAll(async () => {
    mock = createKazarrMock()
    await new Promise(resolve => mock.server.listen(0, resolve))
    url = `http://localhost:${mock.server.address().port}`
    provider = await createKazarrProvider({ config: { url, token: 'secret', extract: { interp_spatial: false } } })
    await provider.ready()
  })

  afterAll(async () => {
    if (provider) await provider.close()
    if (mock) await new Promise(resolve => mock.server.close(resolve))
  })

  beforeEach(() => {
    mock.requests.length = 0
  })

  it('returns null without configuration', async () => {
    expect(await createKazarrProvider({})).toBeNull()
  })

  it('requires an url', async () => {
    await expect(createKazarrProvider({ config: {} })).rejects.toThrow(/url/)
  })

  it('starts even if Kazarr is not reachable', async () => {
    const unreachable = await createKazarrProvider({ config: { url: 'http://localhost:1', timeout: 1000 } })
    expect(await unreachable.capabilities({ operation: 'intersect' })).toEqual([])
    expect(unreachable.hasDataset('meteo/arome')).toBe(false)
  })

  it('creates a kazarr provider listing datasets from Kazarr', async () => {
    expect(provider.name).toBe('Kazarr')
    expect(provider.isDefault).toBe(true)
    expect(await provider.capabilities({ operation: 'intersect' })).toEqual(['kazarr:meteo/arome', 'kazarr:meteo/arpege'])
    expect(await provider.capabilities({ operation: 'forward' })).toEqual([])
    expect(provider.hasDataset('meteo/arome')).toBe(true)
    expect(provider.hasDataset('communes')).toBe(false)
    expect(provider.hasDataset('')).toBe(false)
  })

  it('uses datasets from the configuration', async () => {
    const configured = await createKazarrProvider({ config: { url, datasets: ['meteo/arome'], isDefault: false } })
    expect(configured.isDefault).toBe(false)
    expect(await configured.capabilities({ operation: 'intersect' })).toEqual(['kazarr:meteo/arome'])
    expect(mock.requests).toHaveLength(0)
  })

  it('intersects a dataset with a polygon', async () => {
    const results = await provider.intersect({
      output: { dataset: 'meteo/arome', variable: 't2m', time: '2026-12-10T12:00:00Z', format: 'raw', geometry: 'none', tolerance: 0.1 },
      overlay: { type: 'geometry', value: square(0, 0, 2, 2) },
      limit: 2
    })
    expect(results).toHaveLength(2)
    expect(results[0]).toEqual({
      source: 'meteo/arome',
      feature: {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        properties: {
          id: 0,
          t2m: 280,
          times: ['2026-12-10T12:00:00'],
          variables: { t2m: { units: 'K', bounds: { min: 280, max: 281 } } }
        }
      }
    })
    const [request] = mock.requests
    expect(request.method).toBe('POST')
    expect(request.url.pathname).toBe('/datasets/meteo/arome/extract')
    expect(request.url.searchParams.get('variable')).toBe('t2m')
    expect(request.url.searchParams.get('time')).toBe('2026-12-10T12:00:00Z')
    expect(request.url.searchParams.get('format')).toBe('geojson')
    expect(request.url.searchParams.get('interp_spatial')).toBe('false')
    expect(request.url.searchParams.get('jwt')).toBe('secret')
    for (const key of ['dataset', 'geometry', 'tolerance']) expect(request.url.searchParams.has(key)).toBe(false)
    expect(request.body).toEqual({ polygon: square(0, 0, 2, 2) })
  })

  it('sends multiple overlay geometries as a FeatureCollection', async () => {
    const islands = { type: 'MultiPolygon', coordinates: [square(4, 4, 5, 5).coordinates, square(6, 6, 7, 7).coordinates] }
    await provider.intersect({
      output: { dataset: 'meteo/arome', variable: 't2m' },
      overlay: {
        type: 'geometry',
        value: { type: 'GeometryCollection', geometries: [square(0, 0, 1, 1), square(1, 0, 2, 1), islands] }
      }
    })
    // Adjacent polygons are kept apart, and the parts of a MultiPolygon together
    expect(mock.requests[0].body.polygon).toEqual({
      type: 'FeatureCollection',
      features: [square(0, 0, 1, 1), square(1, 0, 2, 1), islands]
        .map((geometry) => ({ type: 'Feature', properties: {}, geometry }))
    })
  })

  it('rejects invalid intersections', async () => {
    const overlay = { type: 'geometry', value: square(0, 0, 1, 1) }
    await expect(provider.intersect({ output: { variable: 't2m' }, overlay })).rejects.toThrow(/dataset/)
    await expect(provider.intersect({ output: { dataset: 'meteo/arome' }, overlay })).rejects.toThrow(/variable/)
    await expect(provider.intersect({
      output: { dataset: 'meteo/arome', variable: 't2m' },
      overlay: { type: 'geometry', value: { type: 'Point', coordinates: [0, 0] } }
    })).rejects.toThrow(/Polygon/)
    await expect(provider.intersect({
      output: { dataset: 'meteo/arome', variable: 't2m' },
      overlay: { type: 'cql2-json', value: { dataset: 'communes', query: {} } }
    })).rejects.toThrow(/cql2-json/)
    expect(mock.requests).toHaveLength(0)
  })

  it('forwards Kazarr errors', async () => {
    await expect(provider.intersect({
      output: { dataset: 'unknown', variable: 't2m' },
      overlay: { type: 'geometry', value: square(0, 0, 1, 1) }
    })).rejects.toThrow(/404: Dataset not found/)
  })

  it('converts GeoJSON objects to Kazarr polygons', () => {
    expect(toKazarrPolygon(null)).toBeNull()
    expect(toKazarrPolygon({ type: 'LineString', coordinates: [[0, 0], [1, 1]] })).toBeNull()
    expect(toKazarrPolygon({ type: 'Feature', geometry: square(0, 0, 1, 1) })).toEqual(square(0, 0, 1, 1))
    const islands = { type: 'MultiPolygon', coordinates: [square(0, 0, 1, 1).coordinates, square(2, 2, 3, 3).coordinates] }
    expect(toKazarrPolygon(islands)).toEqual(islands)
    expect(toKazarrPolygon({ type: 'FeatureCollection', features: [] })).toBeNull()
    expect(toKazarrPolygon({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: square(0, 0, 1, 1) }, { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] } }]
    })).toEqual(square(0, 0, 1, 1))
  })

  it('extracts collection properties', () => {
    expect(extractCollectionProperties(null)).toEqual({})
    expect(extractCollectionProperties({ properties: { shape: [2], spatial_reduce: { method: 'mean' } } }))
      .toEqual({ spatial_reduce: { method: 'mean' } })
    expect(extractCollectionProperties({
      properties: { variables: { t2m: { units: 'K', GRIB_units: 'K', GRIB_paramId: 167 }, tp: { long_name: 'Total precipitation' } } }
    })).toEqual({ variables: { t2m: { units: 'K' }, tp: { long_name: 'Total precipitation' } } })
  })

  it('builds query strings', () => {
    expect(toQueryString({ variables: ['a', 'b'], time: undefined, interp_spatial_params: { padding: 1 }, level: 0 }))
      .toBe('variables=a&variables=b&interp_spatial_params=padding%3A1&level=0')
  })
})

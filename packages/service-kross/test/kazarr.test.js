import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest'
import { DuckDBInstance } from '@duckdb/node-api'
import { createServer } from '../src/server.js'

const polygon = (minX, minY, maxX, maxY) => ({
  type: 'Polygon',
  coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]]
})

// Two 2x2 squares side by side: A covers [0,2]x[0,2], B covers [2,4]x[0,2]
async function createDataset (filepath) {
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  await connection.run('INSTALL spatial; LOAD spatial;')
  await connection.run(`
    CREATE TABLE squares AS
    SELECT name, geom,
      struct_pack(xmin := ST_XMin(geom), ymin := ST_YMin(geom), xmax := ST_XMax(geom), ymax := ST_YMax(geom)) AS geom_bbox
    FROM (VALUES
      ('A', ST_GeomFromText('POLYGON((0 0, 2 0, 2 2, 0 2, 0 0))')),
      ('B', ST_GeomFromText('POLYGON((2 0, 4 0, 4 2, 2 2, 2 0))'))
    ) AS t(name, geom)`)
  await connection.run(`COPY squares TO '${filepath}' (FORMAT parquet)`)
  connection.closeSync()
  instance.closeSync()
}

// Kazarr mock returning a point at the center of each polygon it receives
function createKazarrMock () {
  const requests = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      const url = new URL(req.url, 'http://localhost')
      res.setHeader('Content-Type', 'application/json')
      if (url.pathname === '/datasets') {
        res.end(JSON.stringify({ datasets: ['meteo/arome'] }))
        return
      }
      const { polygon } = JSON.parse(body)
      requests.push({ url, polygon })
      const geometries = polygon.type === 'FeatureCollection' ? polygon.features.map(feature => feature.geometry) : [polygon]
      const polygons = geometries.flatMap(({ type, coordinates }) => type === 'Polygon' ? [coordinates] : coordinates)
      const variable = url.searchParams.get('variable')
      res.end(JSON.stringify({
        type: 'FeatureCollection',
        features: polygons.map(([ring], id) => {
          const xs = ring.map(([x]) => x)
          const ys = ring.map(([, y]) => y)
          const center = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
          return { type: 'Feature', geometry: { type: 'Point', coordinates: center }, properties: { id, [variable]: id } }
        })
      }))
    })
  })
  return { server, requests }
}

describe('kross:kazarr', () => {
  let server, baseUrl, dataDir, kazarr

  async function intersect (body) {
    return (await fetch(`${baseUrl}/intersect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })).json()
  }

  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kross-'))
    const url = path.join(dataDir, 'squares.parquet')
    await createDataset(url)
    kazarr = createKazarrMock()
    await new Promise(resolve => kazarr.server.listen(0, resolve))
    server = await createServer({
      port: 8461,
      providers: {
        DuckDB: {
          datasets: { squares: { url, geometry: 'geom', properties: ['name'] } }
        },
        Kazarr: { url: `http://localhost:${kazarr.server.address().port}` }
      }
    })
    baseUrl = `http://localhost:8461${server.app.get('apiPath')}`
  })

  afterAll(async () => {
    await server.app.teardown()
    server.close()
    await new Promise(resolve => kazarr.server.close(resolve))
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  beforeEach(() => {
    kazarr.requests.length = 0
  })

  it('lists Kazarr sources', async () => {
    const { sources } = await (await fetch(`${baseUrl}/capabilities/intersect`)).json()
    expect(sources).toContain('kazarr:meteo/arome')
  })

  it('intersects a Kazarr dataset with a geometry overlay', async () => {
    const collection = await intersect({
      output: { dataset: 'meteo/arome', variable: 't2m' },
      overlay: { type: 'geometry', value: polygon(0, 0, 1, 1) }
    })
    expect(collection.features).toHaveLength(1)
    expect(collection.features[0].geometry).toEqual({ type: 'Point', coordinates: [0.5, 0.5] })
    expect(collection.features[0].kross).toEqual({ source: 'meteo/arome' })
    expect(kazarr.requests[0].polygon).toEqual(polygon(0, 0, 1, 1))
  })

  it('intersects a Kazarr dataset with a DuckDB overlay', async () => {
    const collection = await intersect({
      output: { dataset: 'meteo/arome', variable: 't2m' },
      overlay: { type: 'cql2-json', value: { dataset: 'squares', query: { op: '=', args: [{ property: 'name' }, 'B'] } } }
    })
    expect(kazarr.requests[0].polygon).toEqual(polygon(2, 0, 4, 2))
    expect(collection.features.map(feature => feature.geometry.coordinates)).toEqual([[3, 1]])
  })

  it('sends all the DuckDB overlay features to Kazarr', async () => {
    const collection = await intersect({
      output: { dataset: 'meteo/arome', variable: 't2m' },
      overlay: { type: 'cql2-json', value: { dataset: 'squares', query: { op: 'in', args: [{ property: 'name' }, ['A', 'B']] } } }
    })
    // A and B share a boundary so that they have to be kept as separate features
    expect(kazarr.requests[0].polygon.type).toBe('FeatureCollection')
    expect(kazarr.requests[0].polygon.features.map(feature => feature.geometry.type)).toEqual(['Polygon', 'Polygon'])
    expect(collection.features.map(feature => feature.geometry.coordinates).sort()).toEqual([[1, 1], [3, 1]])
  })
})

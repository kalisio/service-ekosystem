import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest'
import { DuckDBInstance } from '@duckdb/node-api'
import { createServer } from '../src/server.js'

const polygon = (minX, minY, maxX, maxY) => ({
  type: 'Polygon',
  coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]]
})

// Two 2x2 squares side by side: A covers [0,2]x[0,2], B covers [2,4]x[0,2]
// The DuckDB provider expects a geometry column and a 'geom_bbox' struct column (GeoParquet 1.1 covering)
async function createDataset (filepath) {
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  await connection.run('INSTALL spatial; LOAD spatial;')
  await connection.run(`
    CREATE TABLE squares AS
    SELECT name, code, geom,
      struct_pack(xmin := ST_XMin(geom), ymin := ST_YMin(geom), xmax := ST_XMax(geom), ymax := ST_YMax(geom)) AS geom_bbox
    FROM (VALUES
      ('A', 1, ST_GeomFromText('POLYGON((0 0, 2 0, 2 2, 0 2, 0 0))')),
      ('B', 2, ST_GeomFromText('POLYGON((2 0, 4 0, 4 2, 2 2, 2 0))'))
    ) AS t(name, code, geom)`)
  await connection.run(`COPY squares TO '${filepath}' (FORMAT parquet)`)
  connection.closeSync()
  instance.closeSync()
}

describe('kross:duckdb', () => {
  let server, baseUrl, dataDir

  async function intersect (body) {
    return fetch(`${baseUrl}/intersect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
  }

  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kross-'))
    const url = path.join(dataDir, 'squares.parquet')
    await createDataset(url)
    server = await createServer({
      port: 8460,
      providers: {
        DuckDB: {
          datasets: {
            squares: { url, geometry: 'geom', properties: ['name', 'code'] },
            'squares-names': { url, geometry: 'geom', properties: ['name'] }
          }
        }
      }
    })
    baseUrl = `http://localhost:8460${server.app.get('apiPath')}`
  })

  afterAll(async () => {
    await server.app.teardown()
    server.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  it('lists sources with the provider prefix', async () => {
    const response = await fetch(`${baseUrl}/capabilities/intersect`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sources: ['duckdb:squares', 'duckdb:squares-names'] })
  })

  it('rejects unknown operations', async () => {
    expect((await fetch(`${baseUrl}/capabilities/union`)).status).toBe(400)
  })

  it('rejects invalid limits', async () => {
    expect((await intersect({ output: { dataset: 'squares' }, limit: -1 })).status).toBe(400)
  })

  it('intersects a geometry overlay', async () => {
    const response = await intersect({
      output: { dataset: 'squares' },
      overlay: { type: 'geometry', value: polygon(0.5, 0.5, 1, 1) }
    })
    expect(response.status).toBe(200)
    const collection = await response.json()
    expect(collection.type).toBe('FeatureCollection')
    expect(collection.features).toHaveLength(1)
    const [feature] = collection.features
    expect(feature.properties).toEqual({ name: 'A', code: 1 })
    expect(feature.geometry).toEqual(polygon(0, 0, 2, 2))
    expect(feature.kross).toEqual({ source: 'squares' })
  })

  it('intersects an overlay spanning multiple features', async () => {
    const collection = await (await intersect({
      output: { dataset: 'squares' },
      overlay: { type: 'geometry', value: polygon(1, 1, 3, 1.5) }
    })).json()
    expect(collection.features.map(feature => feature.properties.name).sort()).toEqual(['A', 'B'])
    // Bounding box prefilter keeps features that do not intersect out
    expect(collection.features.every(feature => feature.kross.source === 'squares')).toBe(true)
  })

  it('returns nothing outside of features', async () => {
    const collection = await (await intersect({
      output: { dataset: 'squares' },
      overlay: { type: 'geometry', value: polygon(50, 50, 51, 51) }
    })).json()
    expect(collection.features).toHaveLength(0)
  })

  it('intersects a CQL2 filtered overlay', async () => {
    const collection = await (await intersect({
      output: { dataset: 'squares' },
      overlay: { type: 'cql2-json', value: { dataset: 'squares', query: { op: '=', args: [{ property: 'name' }, 'B'] } } }
    })).json()
    // B touches A along x = 2
    expect(collection.features.map(feature => feature.properties.name).sort()).toEqual(['A', 'B'])
  })

  it('limits results', async () => {
    const collection = await (await intersect({
      output: { dataset: 'squares' },
      overlay: { type: 'geometry', value: polygon(1, 1, 3, 1.5) },
      limit: 1
    })).json()
    expect(collection.features).toHaveLength(1)
  })

  it('logs errors and returns nothing with an unknown output source', async () => {
    const error = vi.spyOn(server.app.logger, 'error')
    const response = await intersect({
      output: { dataset: 'unknown' },
      overlay: { type: 'geometry', value: polygon(0, 0, 1, 1) }
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ type: 'FeatureCollection', features: [] })
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})

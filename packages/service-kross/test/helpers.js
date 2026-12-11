import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { createServer } from '../src/server.js'

export const polygon = (minX, minY, maxX, maxY) => ({
  type: 'Polygon',
  coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]]
})

// Three squares: Alpha covers [0,2]x[0,2], Beta covers [2,4]x[0,2] (touching Alpha), Gamma covers [10,12]x[10,12]
// The DuckDB provider expects a 'geom' geometry column and a 'geom_bbox' struct column (GeoParquet 1.1 covering),
// population is a BIGINT to check serialization
export async function createDataDir () {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kross-'))
  const squares = path.join(dataDir, 'squares.parquet')
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  try {
    await connection.run('INSTALL spatial; LOAD spatial;')
    await connection.run(`
      CREATE TABLE squares AS
      SELECT name, code, population, geom,
        struct_pack(xmin := ST_XMin(geom), ymin := ST_YMin(geom), xmax := ST_XMax(geom), ymax := ST_YMax(geom)) AS geom_bbox
      FROM (VALUES
        ('Alpha', 1, 10000000000::BIGINT, ST_GeomFromText('POLYGON((0 0, 2 0, 2 2, 0 2, 0 0))')),
        ('Beta', 2, 20::BIGINT, ST_GeomFromText('POLYGON((2 0, 4 0, 4 2, 2 2, 2 0))')),
        ('Gamma', 3, 30::BIGINT, ST_GeomFromText('POLYGON((10 10, 12 10, 12 12, 10 12, 10 10))'))
      ) AS t(name, code, population, geom)`)
    await connection.run(`COPY squares TO '${squares}' (FORMAT parquet)`)
  } finally {
    connection.closeSync()
    instance.closeSync()
  }
  return { dataDir, squares }
}

export function removeDataDir (dataDir) {
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
}

export function duckdbProviders (squares) {
  return {
    DuckDB: {
      datasets: {
        squares: { url: squares, geometry: 'geom', properties: ['name', 'code', 'population'] },
        'squares-names': { url: squares, geometry: 'geom', properties: ['name'] }
      }
    }
  }
}

// Start a server overriding the given configuration keys
export async function startServer (config) {
  const server = await createServer(config)
  const { app } = server
  const baseUrl = `http://localhost:${server.address().port}${app.get('apiPath')}`
  return { server, app, baseUrl }
}

export async function stopServer (server) {
  if (server) await server.app.teardown()
}

export function post (url, body) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, beforeAll, afterAll, afterEach, expect, vi } from 'vitest'
import { DuckDBInstance, DuckDBConnection } from '@duckdb/node-api'
import {
  createDuckDBProvider,
  createS3SecretStatement,
  getDatasetRelation,
  getIntersectQuery
} from '../src/providers/duckdb.js'

const polygon = (minX, minY, maxX, maxY) => ({
  type: 'Polygon',
  coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]]
})

// Three squares: A covers [0,2]x[0,2], B covers [2,4]x[0,2], C covers [10,12]x[10,12]
// The provider expects a 'geom' geometry column and a 'geom_bbox' struct column (GeoParquet 1.1 covering)
async function createParquetDataset (filepath) {
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  await connection.run('INSTALL spatial; LOAD spatial;')
  await connection.run(`
    CREATE TABLE squares AS
    SELECT name, code, geom,
      struct_pack(xmin := ST_XMin(geom), ymin := ST_YMin(geom), xmax := ST_XMax(geom), ymax := ST_YMax(geom)) AS geom_bbox
    FROM (VALUES
      ('Alpha', 1, ST_GeomFromText('POLYGON((0 0, 2 0, 2 2, 0 2, 0 0))')),
      ('Beta', 2, ST_GeomFromText('POLYGON((2 0, 4 0, 4 2, 2 2, 2 0))')),
      ('Alpha Prime', 3, ST_GeomFromText('POLYGON((10 10, 12 10, 12 12, 10 12, 10 10))'))
    ) AS t(name, code, geom)`)
  await connection.run(`COPY squares TO '${filepath}' (FORMAT parquet)`)
  // A square covering [30,32]x[30,32] whose bottom edge has a vertex 0.01 off and another one 0.00001 off the resulting edge
  await connection.run(`
    COPY (
      SELECT 'Wavy' AS name, geom,
        struct_pack(xmin := ST_XMin(geom), ymin := ST_YMin(geom), xmax := ST_XMax(geom), ymax := ST_YMax(geom)) AS geom_bbox
      FROM (SELECT ST_GeomFromText('POLYGON((30 30, 30.5 30.00501, 31 30.01, 32 30, 32 32, 30 32, 30 30))') AS geom)
    ) TO '${path.join(path.dirname(filepath), 'wavy.parquet')}' (FORMAT parquet)`)
  connection.closeSync()
  instance.closeSync()
}

// Two points read through GDAL (ST_Read)
function createGeoJSONDataset (filepath) {
  fs.writeFileSync(filepath, JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { label: 'Station Alpha' }, geometry: { type: 'Point', coordinates: [1, 1] } },
      { type: 'Feature', properties: { label: 'Station Gamma' }, geometry: { type: 'Point', coordinates: [20, 20] } }
    ]
  }))
}

describe('core-service:providers:duckdb:sql', () => {
  it('builds the S3 secret', () => {
    const sql = createS3SecretStatement({
      endpoint: 's3.fr-par.scw.cloud',
      region: 'fr-par',
      accessKeyId: 'key',
      secretAccessKey: "se'cret",
      urlStyle: 'path',
      useSsl: true
    })
    expect(sql).toBe("CREATE OR REPLACE SECRET kross_s3 (TYPE s3, KEY_ID 'key', SECRET 'se''cret', REGION 'fr-par', ENDPOINT 's3.fr-par.scw.cloud', URL_STYLE 'path', USE_SSL true)")
  })

  it('builds the S3 secret with a provider and skips empty values', () => {
    const sql = createS3SecretStatement({ provider: 'credential_chain', region: '', endpoint: null, sessionToken: undefined })
    expect(sql).toBe('CREATE OR REPLACE SECRET kross_s3 (TYPE s3, PROVIDER credential_chain)')
  })

  it('builds dataset relations', () => {
    expect(getDatasetRelation({ url: 's3://bucket/data.parquet' })).toBe("read_parquet('s3://bucket/data.parquet')")
    expect(getDatasetRelation({ url: 's3://bucket/data/*.PARQUET' })).toBe("read_parquet('s3://bucket/data/*.PARQUET')")
    expect(getDatasetRelation({ url: 's3://bucket/data.geojson' })).toBe("ST_Read('s3://bucket/data.geojson')")
    expect(getDatasetRelation({ url: 'data.bin', format: 'parquet' })).toBe("read_parquet('data.bin')")
    expect(getDatasetRelation({ url: "l'x.gpkg" })).toBe("ST_Read('l''x.gpkg')")
    expect(getDatasetRelation({ relation: 'my_view', url: 'ignored.parquet' })).toBe('my_view')
    expect(() => getDatasetRelation({ url: 'data.csv', format: 'csv' })).toThrow('Unsupported dataset format csv')
  })

  it('builds intersect queries', () => {
    const all = getIntersectQuery({ url: 'data.parquet', geometry: 'geom' }, { clip: false })
    expect(all).toContain('SELECT d.* EXCLUDE ("geom"), ST_AsGeoJSON(d."geom") AS kross_geometry')
    expect(all).toContain("FROM read_parquet('data.parquet') AS d, input")
    expect(all).toContain('WHERE ST_Intersects(d."geom", input.g)')
    expect(all).toContain('LIMIT $2')

    const subset = getIntersectQuery({ url: 'data.parquet', geometry: 'geom', properties: ['name', 'co"de'] }, { clip: true })
    expect(subset).toContain('SELECT d."name", d."co""de", ST_AsGeoJSON(ST_Intersection(d."geom", input.g)) AS kross_geometry')
  })
})

describe('core-service:providers:duckdb', () => {
  let dataDir, provider

  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-service-duckdb-'))
    const squares = path.join(dataDir, 'squares.parquet')
    const stations = path.join(dataDir, 'stations.geojson')
    await createParquetDataset(squares)
    createGeoJSONDataset(stations)
    provider = await createDuckDBProvider({
      config: {
        settings: { threads: 2 },
        // Dummy credentials, only checks the secret is valid SQL
        s3: { region: 'fr-par', accessKeyId: 'key', secretAccessKey: 'secret', urlStyle: 'path' },
        datasets: {
          squares: { url: squares, geometry: 'geom', properties: ['name', 'code'], geocode: 'name' },
          // Same data without geocode property, should be skipped by forward geocoding
          'squares-nogeocode': { url: squares, geometry: 'geom', properties: ['name'] },
          wavy: { url: path.join(dataDir, 'wavy.parquet'), geometry: 'geom', properties: ['name'] },
          stations: { url: stations, geometry: 'geom', properties: ['label'], geocode: 'label' }
        }
      }
    })
  })

  afterAll(async () => {
    if (provider) await provider.close()
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
  })

  it('returns null without configuration', async () => {
    expect(await createDuckDBProvider({})).toBeNull()
  })

  it('creates a duckdb provider with a minimal configuration', async () => {
    const minimal = await createDuckDBProvider({ config: {} })
    expect(minimal).toBeTruthy()
    expect(minimal.capabilities({ operation: 'forward' })).toEqual([])
    await minimal.close()
  })

  it('creates a duckdb provider', () => {
    expect(provider).toBeTruthy()
    expect(provider.name).toBe('DuckDB')
  })

  it('lists capabilities', () => {
    expect(provider.capabilities({ operation: 'forward' })).toEqual(['duckdb:squares', 'duckdb:squares-nogeocode', 'duckdb:wavy', 'duckdb:stations'])
  })

  describe('forward geocoding', () => {
    it('searches all datasets with a geocode property', async () => {
      const results = await provider.forwardGeocode({ search: 'alpha' })
      expect(results).toHaveLength(3)
      expect(results.map(r => r.source).sort()).toEqual(['duckdb:squares', 'duckdb:squares', 'duckdb:stations'])
      expect(results.map(r => r.match).sort()).toEqual(['Alpha', 'Alpha Prime', 'Station Alpha'])
    })

    it('returns GeoJSON features', async () => {
      const results = await provider.forwardGeocode({ search: 'beta' })
      expect(results).toHaveLength(1)
      const [result] = results
      expect(result).toMatchObject({ source: 'duckdb:squares', match: 'Beta', matchProp: 'properties.name' })
      expect(result.feature).toEqual({
        type: 'Feature',
        geometry: polygon(2, 0, 4, 2),
        properties: { name: 'Beta', code: 2 }
      })
    })

    it('filters sources', async () => {
      const results = await provider.forwardGeocode({ search: 'alpha', filter: 'duckdb:stations' })
      expect(results).toHaveLength(1)
      expect(results[0].feature).toEqual({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [1, 1] },
        properties: { label: 'Station Alpha' }
      })
    })

    it('skips sources without geocode property', async () => {
      expect(await provider.forwardGeocode({ search: 'alpha', filter: 'duckdb:squares-nogeocode' })).toEqual([])
    })

    it('returns nothing without match', async () => {
      expect(await provider.forwardGeocode({ search: 'unknown' })).toEqual([])
      expect(await provider.forwardGeocode({ search: 'alpha', filter: 'unknown' })).toEqual([])
    })

    it('is aliased as forward', async () => {
      expect(await provider.forward({ search: 'beta' })).toEqual(await provider.forwardGeocode({ search: 'beta' }))
    })
  })

  describe('reverse geocoding', () => {
    it('finds covering features', async () => {
      const results = await provider.reverseGeocode({ lat: 1, lon: 3, filter: 'duckdb:squares' })
      expect(results).toHaveLength(1)
      expect(results[0].source).toBe('duckdb:squares')
      expect(results[0].feature.properties).toEqual({ name: 'Beta', code: 2 })
    })

    it('searches all sources', async () => {
      // Point (1, 1) is covered by square A (in both square datasets) and matches station Alpha
      const results = await provider.reverseGeocode({ lat: 1, lon: 1 })
      expect(results.map(r => r.source).sort()).toEqual(['duckdb:squares', 'duckdb:squares-nogeocode', 'duckdb:stations'])
    })

    it('returns nothing outside of features', async () => {
      expect(await provider.reverseGeocode({ lat: 50, lon: 50 })).toEqual([])
    })

    it('is aliased as reverse', async () => {
      expect(await provider.reverse({ lat: 1, lon: 3 })).toEqual(await provider.reverseGeocode({ lat: 1, lon: 3 }))
    })
  })

  describe('intersection output properties', () => {
    const overlay = { type: 'geometry', value: polygon(0.5, 0.5, 1, 1) }
    const intersect = (project) => provider.intersect({ output: { dataset: 'squares-nogeocode', project }, overlay })

    it('returns the requested properties', async () => {
      for (const [project, properties] of [
        [['code', 'name'], { code: 1, name: 'Alpha' }],
        ['code', { code: 1 }],
        ['*', { name: 'Alpha', code: 1 }],
        [['*'], { name: 'Alpha', code: 1 }],
        [[], {}]
      ]) {
        const results = await intersect(project)
        expect(results.map(r => r.feature.properties)).toEqual([properties])
      }
    })

    it('rejects anything but the properties of the dataset', async () => {
      for (const property of ['unknown', '1 + 1 AS x', '(SELECT 1) AS x', 'name, code', 'name --', '"name"', '*', 'output.*', 'geom', '__proto__', 'constructor', '', null, 1, ['name']]) {
        await expect(intersect(['name', property])).rejects.toThrow('Unknown property')
        expect(() => provider.checkOutput({ dataset: 'squares', project: ['name', property] })).toThrow('Unknown property')
      }
    })

    it('checks output options', () => {
      expect(() => provider.checkOutput({ dataset: 'squares', project: ['name'] })).not.toThrow()
      expect(() => provider.checkOutput({ dataset: 'squares' })).not.toThrow()
      expect(() => provider.checkOutput({ dataset: 'unknown', project: ['name'] })).not.toThrow()
    })
  })

  describe('intersection output geometry', () => {
    const intersect = async (output, value = polygon(1, 1, 3, 1.5)) => {
      const results = await provider.intersect({ output: { dataset: 'squares', ...output }, overlay: { type: 'geometry', value } })
      return Object.fromEntries(results.map(({ feature }) => [feature.properties.name, feature]))
    }
    const bounds = ({ coordinates }) => {
      const [xs, ys] = [0, 1].map(i => coordinates[0].map(position => position[i]))
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    }

    it('returns the full geometry by default', async () => {
      expect(await intersect({ geometry: 'full' })).toEqual(await intersect({}))
    })

    it('omits the geometry', async () => {
      expect(await intersect({ geometry: 'none' })).toEqual({
        Alpha: { type: 'Feature', geometry: null, properties: { name: 'Alpha', code: 1 } },
        Beta: { type: 'Feature', geometry: null, properties: { name: 'Beta', code: 2 } }
      })
    })

    it('clips the geometry by the overlay', async () => {
      const { Alpha, Beta } = await intersect({ geometry: 'clip' })
      expect(bounds(Alpha.geometry)).toEqual([1, 1, 2, 1.5])
      expect(bounds(Beta.geometry)).toEqual([2, 1, 3, 1.5])
    })

    it('clips the geometry by an invalid overlay', async () => {
      // Self-intersecting bow tie
      const bowTie = { type: 'Polygon', coordinates: [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]] }
      const { Alpha } = await intersect({ geometry: 'clip' }, bowTie)
      expect(Alpha.geometry.type).toBe('MultiPolygon')
    })

    it('clips the geometry by the features of a dataset', async () => {
      const results = await provider.intersect({
        output: { dataset: 'squares', geometry: 'clip' },
        overlay: { type: 'cql2-json', value: { dataset: 'squares', query: { op: '=', args: [{ property: 'code' }, 3] } } }
      })
      expect(results).toHaveLength(1)
      expect(bounds(results[0].feature.geometry)).toEqual([10, 10, 12, 12])
    })

    it('simplifies the geometry', async () => {
      const overlay = polygon(31, 31, 31.5, 31.5)
      const wavy = await intersect({ dataset: 'wavy' }, overlay)
      const byDefault = await intersect({ dataset: 'wavy', geometry: 'simplify' }, overlay)
      const simplified = await intersect({ dataset: 'wavy', geometry: 'simplify', tolerance: 0.1 }, overlay)
      expect(wavy.Wavy.geometry.coordinates[0]).toHaveLength(7)
      expect(byDefault.Wavy.geometry.coordinates[0]).toHaveLength(6)
      expect(simplified.Wavy.geometry.coordinates[0]).toHaveLength(5)
    })

    it('rejects invalid options', async () => {
      await expect(intersect({ geometry: 'unknown' })).rejects.toThrow('Unsupported output geometry unknown')
      for (const tolerance of [0, -1, NaN, '0.1) --']) {
        await expect(intersect({ geometry: 'simplify', tolerance })).rejects.toThrow('Invalid simplification tolerance')
      }
    })
  })

  describe('intersection', () => {
    it('intersects a geometry', async () => {
      const results = await provider.intersect({
        output: { dataset: 'squares' },
        overlay: { type: 'geometry', value: polygon(0.5, 0.5, 1, 1) }
      })
      expect(results).toHaveLength(1)
      expect(results[0].source).toBe('squares')
      expect(results[0].feature).toEqual({
        type: 'Feature',
        geometry: polygon(0, 0, 2, 2),
        properties: { name: 'Alpha', code: 1 }
      })
    })

    it('intersects a geometry spanning multiple features', async () => {
      const results = await provider.intersect({
        output: { dataset: 'squares' },
        overlay: { type: 'geometry', value: polygon(1, 1, 3, 1.5) }
      })
      expect(results.map(r => r.feature.properties.name).sort()).toEqual(['Alpha', 'Beta'])
    })

    it('returns nothing outside of features', async () => {
      const results = await provider.intersect({
        output: { dataset: 'squares' },
        overlay: { type: 'geometry', value: polygon(50, 50, 51, 51) }
      })
      expect(results).toEqual([])
    })

    it('intersects a CQL2 filtered overlay', async () => {
      const results = await provider.intersect({
        output: { dataset: 'squares' },
        overlay: {
          type: 'cql2-json',
          value: { dataset: 'squares', query: { op: '=', args: [{ property: 'name' }, 'Beta'] } }
        }
      })
      // Beta touches Alpha along x = 2
      expect(results.map(r => r.feature.properties.name).sort()).toEqual(['Alpha', 'Beta'])
    })

    it('profiles queries', async () => {
      const options = {
        output: { dataset: 'squares' },
        overlay: { type: 'geometry', value: polygon(0.5, 0.5, 1, 1) }
      }
      expect(await provider.intersect({ ...options, profile: 'explain' })).toEqual([])
      expect(await provider.intersect({ ...options, profile: 'analyze' })).toEqual([])
    })
  })

  describe('connections', () => {
    let opened, closed

    beforeAll(() => {
      opened = 0
      closed = 0
      const connect = DuckDBInstance.prototype.connect
      vi.spyOn(DuckDBInstance.prototype, 'connect').mockImplementation(async function () {
        opened++
        return connect.call(this)
      })
      const closeSync = DuckDBConnection.prototype.closeSync
      vi.spyOn(DuckDBConnection.prototype, 'closeSync').mockImplementation(function () {
        closed++
        return closeSync.call(this)
      })
    })

    afterEach(() => {
      opened = 0
      closed = 0
    })

    afterAll(() => {
      vi.restoreAllMocks()
    })

    it('releases connections after successful queries', async () => {
      await provider.forwardGeocode({ search: 'alpha' })
      await provider.reverseGeocode({ lat: 1, lon: 1 })
      await provider.intersect({ output: { dataset: 'squares' }, overlay: { type: 'geometry', value: polygon(0.5, 0.5, 1, 1) } })
      expect(opened).toBeGreaterThan(0)
      expect(closed).toBe(opened)
    })

    it.skip('releases connections after failed queries', async () => {
      const broken = await createDuckDBProvider({
        config: { datasets: { missing: { url: path.join(dataDir, 'missing.parquet'), geometry: 'geom', properties: ['name'], geocode: 'name' } } }
      })
      try {
        opened = 0
        closed = 0
        expect(await broken.forwardGeocode({ search: 'alpha' })).toEqual([])
        expect(await broken.reverseGeocode({ lat: 1, lon: 1 })).toEqual([])
        await expect(broken.intersect({ output: { dataset: 'missing' }, overlay: { type: 'geometry', value: polygon(0, 0, 1, 1) } })).rejects.toThrow()
        expect(opened).toBe(3)
        expect(closed).toBe(opened)
      } finally {
        await broken.close()
      }
    })

    it('releases the setup connection when initialization fails', async () => {
      await expect(createDuckDBProvider({ config: { settings: { unknown_setting: 1 } } })).rejects.toThrow()
      expect(opened).toBe(1)
      expect(closed).toBe(opened)
    })
  })
})

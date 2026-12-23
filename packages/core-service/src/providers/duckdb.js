import _ from 'lodash'
import makeDebug from 'debug'
import { DuckDBInstance } from '@duckdb/node-api'
import { filterSources, quoteIdentifier, quoteLiteral, cql2sql, toJsonSchema } from '../utils.js'

const debug = makeDebug('core-service:providers:duckdb')

// Maps our configuration keys to DuckDB S3 secret parameters,
// see https://duckdb.org/docs/stable/core_extensions/httpfs/s3api
const S3_SECRET_KEYS = {
  accessKeyId: 'KEY_ID',
  secretAccessKey: 'SECRET',
  sessionToken: 'SESSION_TOKEN',
  region: 'REGION',
  endpoint: 'ENDPOINT',
  urlStyle: 'URL_STYLE',
  useSsl: 'USE_SSL',
  scope: 'SCOPE'
}

// How the geometry of the output features is returned by an intersection:
// as is, simplified, clipped by the overlay, or not at all
export const OUTPUT_GEOMETRY_MODE = ['full', 'simplify', 'clip', 'none']
// Default simplification tolerance in the units of the dataset CRS, ie about 10m for WGS84 degrees
export const DEFAULT_SIMPLIFY_TOLERANCE = 0.0001

export function createS3SecretStatement (s3) {
  const parameters = ['TYPE s3']
  if (s3.provider) parameters.push(`PROVIDER ${s3.provider}`)
  _.forOwn(S3_SECRET_KEYS, (parameter, key) => {
    const value = s3[key]
    if (_.isNil(value) || value === '') return
    parameters.push(`${parameter} ${_.isBoolean(value) ? value : quoteLiteral(value)}`)
  })
  return `CREATE OR REPLACE SECRET kross_s3 (${parameters.join(', ')})`
}

// Build the SQL FROM expression reading a dataset
export function getDatasetRelation (dataset) {
  if (dataset.relation) return dataset.relation
  const format = dataset.format || (/\.parquet$/i.test(dataset.url) ? 'parquet' : 'gdal')
  switch (format) {
    case 'parquet':
      return `read_parquet(${quoteLiteral(dataset.url)})`
    case 'gdal':
      return `ST_Read(${quoteLiteral(dataset.url)})`
    default:
      throw new Error(`Unsupported dataset format ${format}`)
  }
}

// Build the intersection query of a dataset, parameters are:
// $1: input geometry as GeoJSON, $2: limit
export function getIntersectQuery (dataset, { clip }) {
  const geometry = `d.${quoteIdentifier(dataset.geometry)}`
  const properties = _.isEmpty(dataset.properties)
    ? `d.* EXCLUDE (${quoteIdentifier(dataset.geometry)})`
    : dataset.properties.map(property => `d.${quoteIdentifier(property)}`).join(', ')
  const output = clip ? `ST_Intersection(${geometry}, input.g)` : geometry
  return `WITH input AS (SELECT ST_GeomFromGeoJSON($1::VARCHAR) AS g)
SELECT ${properties}, ST_AsGeoJSON(${output}) AS kross_geometry
FROM ${getDatasetRelation(dataset)} AS d, input
WHERE ST_Intersects(${geometry}, input.g)
LIMIT $2`
}

function toFeature (row) {
  const geometry = row.geom
  return {
    type: 'Feature',
    geometry: _.isString(geometry) ? JSON.parse(geometry) : geometry,
    properties: _.omit(row, ['geom'])
  }
}

function toGeometry (row) {
  const geometry = row.geom
  return _.isString(geometry) ? JSON.parse(geometry) : geometry
}

function toGeometryCollection (rows) {
  if (_.isEmpty(rows)) return {}
  return rows.length > 1
    ? { type: 'GeometryCollection', geometries: rows.map((row) => toGeometry(row)) }
    : toGeometry(rows[0])
}

function getOverlayQuery (dataset, overlay, { outputAsGeoJSON = false } = {}) {
  const sql = []
  const params = []

  sql.push('SELECT')
  sql.push('  ST_XMin(ST_Extent(geom)) as xmin')
  sql.push(', ST_XMax(ST_Extent(geom)) as xmax')
  sql.push(', ST_YMin(ST_Extent(geom)) as ymin')
  sql.push(', ST_YMax(ST_Extent(geom)) as ymax')
  if (overlay.type === 'cql2-json') {
    const { sql: filterSql, params: filterParams } = cql2sql(overlay.value.query)
    sql.push(`, ${outputAsGeoJSON ? 'ST_AsGeoJSON(' : ''}overlay.${dataset.geometry}${outputAsGeoJSON ? ')' : ''} AS geom`)
    sql.push(`FROM ${getDatasetRelation(dataset)} AS overlay`)
    sql.push(`WHERE ${filterSql}`)
    params.push(...filterParams)
  } else if (overlay.type === 'geometry') {
    sql.push(', geom')
    sql.push('FROM (SELECT ST_GeomFromGeoJSON($1::VARCHAR) AS geom)')
    params.push(JSON.stringify(overlay.value))
  }

  return { sql, params }
}

// Build the SQL expression of the geometry of the output features
function getOutputGeometry (dataset, { geometry = 'full', tolerance = DEFAULT_SIMPLIFY_TOLERANCE }) {
  const column = `output.${dataset.geometry}`
  switch (geometry) {
    case 'full':
      return `ST_AsGeoJSON(${column})`
    case 'simplify':
      // The tolerance is part of the statement, make sure it is a number
      if (!_.isFinite(tolerance) || tolerance <= 0) throw new Error(`Invalid simplification tolerance ${tolerance}`)
      return `ST_AsGeoJSON(ST_SimplifyPreserveTopology(${column}, ${tolerance}))`
    case 'clip':
      // Unlike ST_Intersects, ST_Intersection fails on invalid geometries
      return `ST_AsGeoJSON(ST_Intersection(ST_MakeValid(${column}), ST_MakeValid(overlay.geom)))`
    case 'none':
      return 'NULL'
    default:
      throw new Error(`Unsupported output geometry ${geometry}`)
  }
}

// Get the properties requested by the user, only the columns of the dataset are allowed
// as identifiers can't be given as prepared statement parameters, '*' stands for all of them
function getProjectedProperties (dataset, { project }) {
  const properties = _.castArray(project)
  if (_.isEqual(properties, ['*'])) return Object.keys(dataset.schema.properties)
  properties.forEach((property) => {
    if (!_.isString(property) || !Object.hasOwn(dataset.schema.properties, property)) {
      throw new Error(`Unknown property ${property} in dataset ${dataset.name}`)
    }
  })
  return properties
}

function getOutputQuery (dataset, output) {
  const sql = []
  const params = []

  sql.push('SELECT')
  sql.push(`  ${getOutputGeometry(dataset, output)} AS geom`)
  if (output.project) {
    getProjectedProperties(dataset, output).forEach((prop) => { sql.push(`, output.${quoteIdentifier(prop)}`) })
  } else {
    dataset.properties.forEach((prop) => { sql.push(`, ${prop}`) })
  }
  sql.push(`FROM ${getDatasetRelation(dataset)} AS output`)

  return { sql, params }
}

function getForwardGeocodeQuery (dataset, search) {
  const sql = []
  const params = []

  sql.push('SELECT')
  sql.push(`  ST_AsGeoJSON(output.${dataset.geometry}) AS geom`)
  dataset.properties.forEach((prop) => { sql.push(`, ${prop}`) })
  sql.push(`FROM ${getDatasetRelation(dataset)} AS output`)
  sql.push(`WHERE ${dataset.geocode} ILIKE ?`)
  params.push(`%${search}%`)

  return { sql, params }
}

function getReverseGeocodeQuery (dataset, lat, lon) {
  const sql = []
  const params = []

  // sql.push('EXPLAIN')
  // sql.push('EXPLAIN ANALYZE')
  sql.push('SELECT')
  sql.push(`  ST_AsGeoJSON(output.${dataset.geometry}) AS geom`)
  dataset.properties.forEach((prop) => { sql.push(`, ${prop}`) })
  sql.push(`FROM ${getDatasetRelation(dataset)} AS output`)
  sql.push(`WHERE ST_Covers(${dataset.geometry}, ST_Point(?, ?))`)
  params.push(lon, lat)

  return { sql, params }
}

function indentSql (lines, indent) {
  return indent ? lines.map((line) => `${' '.repeat(indent)}${line}`) : lines
}

export async function createDuckDBProvider ({ config, app = {} }) {
  if (!config) return null
  // Make sure we deal with plain objects and not node-config ones
  const { settings = {}, s3, datasets: datasetsConfig = {} } = _.cloneDeep(config)

  const datasets = _.map(datasetsConfig, (dataset, name) => ({ geometry: 'geometry', ...dataset, name }))
  debug(`DuckDB provider: found ${datasets.length} datasets`, _.map(datasets, 'name'))
  // These are just dataset names prefixed with duckb:
  const sources = datasets.map((dataset) => ({ name: `duckdb:${dataset.name}`, dataset }))

  const instance = await DuckDBInstance.create(':memory:')
  // Extensions and secrets are bound to the instance so that we setup them once
  const connection = await instance.connect()
  const sql = [
    'INSTALL AND LOAD spatial;',
    'INSTALL AND LOAD httpfs;'
  ]
  // Now that extensions have been loaded, apply settings, some might depend on extensions
  sql.push(...Object.entries(settings).map(([key, value]) => `SET ${key} = '${String(value)}';`))
  debug(`Initializing DuckDB using:\n${indentSql(sql, 2).join('\n')}`)
  try {
    await connection.run(sql.join('\n'))
    if (s3) await connection.run(createS3SecretStatement(s3))

    // Build schemas for datasets
    for (const dataset of datasets) {
      const reader = await connection.runAndReadAll(`DESCRIBE SELECT * FROM ${getDatasetRelation(dataset)}`)
      const columns = reader
        .getRowObjects()
        .filter(row => (row.column_name !== dataset.geometry && row.column_name !== `${dataset.geometry}_bbox`))
        .map(row => ({
          name: row.column_name,
          type: row.column_type
        }))

      dataset.schema = toJsonSchema({ url: dataset.url, columns })
    }
  } catch (error) {
    instance.closeSync()
    throw error
  } finally {
    connection.closeSync()
  }

  // A few helpers
  // -------------

  function datasetByName (name) {
    return name ? datasets.find((d) => d.name === name) : undefined
  }

  // One connection per query so that queries can run concurrently, always released
  async function runQuery (sql, params) {
    const fullSql = Array.isArray(sql) ? sql.join('\n') : sql
    debug(fullSql)

    const connection = await instance.connect()
    try {
      const reader = await connection.runAndReadAll(fullSql, params)
      return reader.getRowObjects()
    } finally {
      connection.closeSync()
    }
  }

  return {
    name: 'DuckDB',

    capabilities ({ operation }) {
      // geocoding operations, expect provider:sourceName
      if (operation === 'forward' || operation === 'reverse') { return sources.map(source => source.name) }
      if (operation === 'intersect') { return datasets.map(dataset => ({ name: dataset.name, schema: dataset.schema })) }
    },

    hasDataset (name) {
      return datasetByName(name) !== undefined
    },

    // async listCollections () {
    //   return datasets
    // },

    async extractOverlay (overlay) {
      const sql = []
      const params = []

      const dataset = datasetByName(_.get(overlay, 'value.dataset'))

      const { sql: overlaySql, params: overlayParams } = getOverlayQuery(dataset, overlay, { outputAsGeoJSON: true })
      sql.push(...overlaySql)
      params.push(...overlayParams)

      const rows = await runQuery(sql, params)
      return toGeometryCollection(rows)
    },

    // Throws if the output options are not valid for the dataset, so that the error can be reported to the user
    checkOutput (output) {
      const dataset = datasetByName(_.get(output, 'dataset'))
      if (dataset && output.project) getProjectedProperties(dataset, output)
    },

    async intersect ({ output, overlay, limit, profile }) {
      const sql = []
      const params = []

      const overlayDataset = datasetByName(_.get(overlay, 'value.dataset'))
      const outputDataset = datasetByName(_.get(output, 'dataset'))

      const { sql: overlaySql, params: overlayParams } = getOverlayQuery(overlayDataset, overlay)
      const { sql: outputSql, params: outputParams } = getOutputQuery(outputDataset, output)

      if (profile === 'explain') sql.push('EXPLAIN')
      else if (profile === 'analyze') sql.push('EXPLAIN ANALYZE')
      sql.push('WITH overlay AS (')
      sql.push(...indentSql(overlaySql, 2))
      sql.push(')')
      sql.push(...outputSql)
      sql.push('JOIN overlay')
      // FIXME: use dataset eometry column to build bbox props
      sql.push('   ON output.geom_bbox.xmin <= overlay.xmax')
      sql.push('  AND output.geom_bbox.xmax >= overlay.xmin')
      sql.push('  AND output.geom_bbox.ymin <= overlay.ymax')
      sql.push('  AND output.geom_bbox.ymax >= overlay.ymin')
      sql.push('  AND ST_Intersects(output.geom, overlay.geom)')
      params.push(...overlayParams, ...outputParams)
      if (output.query) {
        const { sql: filterSql, params: filterParams } = cql2sql(output.query)
        sql.push(`WHERE ${filterSql}`)
        params.push(...filterParams)
      }
      if (limit) sql.push(`LIMIT ${limit}`)

      const rows = await runQuery(sql, params)
      if (profile) {
        debug(rows.map(row => row.explain_value).join(''))
        return []
      }
      return rows.map(row => ({ feature: toFeature(row), source: output.dataset }))
    },

    async close () {
      instance.closeSync()
    },

    async forwardGeocode ({ search, filter, limit, viewbox }) {
      const matchingSources = filterSources(sources, filter)
      debug(`Requesting ${matchingSources.length} matching sources`, _.map(matchingSources, 'name'))

      const queries = []
      for (const source of matchingSources) {
        if (!source.dataset.geocode) {
          debug(`Skipping source ${source.name} since no 'geocode' property is set`)
          continue
        }

        queries.push((async () => {
          const { sql, params } = getForwardGeocodeQuery(source.dataset, search)
          const rows = await runQuery(sql, params)
          return rows.map(row => ({
            source: source.name,
            match: row[source.dataset.geocode],
            matchProp: 'properties.' + source.dataset.geocode,
            feature: toFeature(row)
          }))
        })())
      }

      try {
        const results = await Promise.allSettled(queries)
        return results
          .filter(r => r.status === 'fulfilled')
          .flatMap(r => r.value)
      } catch (error) {
        debug(error)
      }
      return []
    },

    async reverseGeocode ({ lat, lon, filter, distance, limit }) {
      const matchingSources = filterSources(sources, filter)
      debug(`Requesting ${matchingSources.length} matching sources`, _.map(matchingSources, 'name'))

      const queries = []
      for (const source of matchingSources) {
        queries.push((async () => {
          const { sql, params } = getReverseGeocodeQuery(source.dataset, lat, lon)
          const rows = await runQuery(sql, params)
          return rows.map(row => ({
            source: source.name,
            feature: toFeature(row)
          }))
        })())
      }

      try {
        const results = await Promise.allSettled(queries)
        return results
          .filter(r => r.status === 'fulfilled')
          .flatMap(r => r.value)
      } catch (error) {
        debug(error)
      }
      return []
    },

    async forward (options) { return this.forwardGeocode(options) },
    async reverse (options) { return this.reverseGeocode(options) }
  }
}

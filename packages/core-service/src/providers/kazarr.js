import _ from 'lodash'
import makeDebug from 'debug'

const debug = makeDebug('core-service:providers:kazarr')

// Output parameters that are not forwarded to Kazarr, either handled by the provider itself
// or meaningless for grid points (geometry and its simplification tolerance)
const RESERVED_OUTPUT_KEYS = ['dataset', 'geometry', 'tolerance']
// Properties to keep from FeatureCollection properties returned by kazarr
const KEEP_GLOBAL_PROPERTIES = ['times', 'time_reduce', 'spatial_reduce', 'variables']

// Collect the polygonal geometries of any GeoJSON object (geometry, feature, collections),
// others are ignored
function collectPolygons (input, polygons = []) {
  if (!_.isPlainObject(input)) return polygons
  switch (input.type) {
    case 'Feature':
      return collectPolygons(input.geometry, polygons)
    case 'FeatureCollection':
      _.forEach(input.features, (feature) => collectPolygons(feature, polygons))
      return polygons
    case 'GeometryCollection':
      _.forEach(input.geometries, (geometry) => collectPolygons(geometry, polygons))
      return polygons
    case 'Polygon':
    case 'MultiPolygon':
      if (!_.isEmpty(input.coordinates)) polygons.push(_.pick(input, ['type', 'coordinates']))
      return polygons
    default:
      return polygons
  }
}

// Kazarr extracts data within a Polygon, a MultiPolygon or a FeatureCollection of them,
// returns null if the input does not contain any polygon.
// Multiple geometries are not gathered into a single MultiPolygon as it would be invalid
// when they share boundaries (eg neighbouring municipalities)
export function toKazarrPolygon (input) {
  const polygons = collectPolygons(input)
  if (_.isEmpty(polygons)) return null
  return polygons.length === 1
    ? polygons[0]
    : {
        type: 'FeatureCollection',
        features: polygons.map((geometry) => ({ type: 'Feature', properties: {}, geometry }))
      }
}

// Build Kazarr query string, arrays are repeated (eg variables=a&variables=b)
// as expected by FastAPI, objects are serialized as key:value pairs (eg interp_spatial_params)
export function toQueryString (params) {
  const query = new URLSearchParams()
  _.forOwn(params, (value, key) => {
    if (_.isNil(value)) return
    const values = Array.isArray(value) ? value : [value]
    values.forEach((item) => {
      if (_.isPlainObject(item)) query.append(key, _.map(item, (v, k) => `${k}:${v}`).join(','))
      else query.append(key, String(item))
    })
  })
  return query.toString()
}

// Extract the collection-wide properties to be added to each feature,
// GRIB specific attributes of the variables (eg GRIB_paramId) are removed as they are only noise for clients
export function extractCollectionProperties (collection) {
  const globalProperties = _.pick(_.get(collection, 'properties'), KEEP_GLOBAL_PROPERTIES)
  if (_.isPlainObject(globalProperties.variables)) {
    globalProperties.variables = _.mapValues(globalProperties.variables,
      (attributes) => _.omitBy(attributes, (value, key) => _.startsWith(key, 'GRIB_')))
  }
  return globalProperties
}

export async function createKazarrProvider ({ config, app = {} }) {
  if (!config) return null
  // Make sure we deal with plain objects and not node-config ones
  const {
    url,
    token,
    headers = {},
    timeout = 60000,
    isDefault = true,
    // Optional static list of datasets (array of names, or object whose values are default extraction parameters),
    // otherwise they are retrieved from Kazarr at startup
    datasets: datasetsConfig,
    // Optional folder to search for datasets in when retrieving them from Kazarr
    searchPath,
    // Optional interval (ms) to refresh the datasets retrieved from Kazarr
    refreshInterval = 0,
    // Default extraction parameters for all datasets (eg interp_spatial), can be overriden per dataset or per request
    extract: extractDefaults = {}
  } = _.cloneDeep(config)
  if (!url) throw new Error('Kazarr provider requires an url')
  const baseUrl = _.trimEnd(url, '/')

  debug(`Initializing Kazarr using: ${baseUrl}`)

  async function request (path, { method = 'GET', query = {}, body } = {}) {
    // When behind the gateway the token is given as a 'jwt' query parameter
    const queryString = toQueryString(token ? { ...query, jwt: token } : query)
    debug(`${method} ${baseUrl}${path}`, query)
    const response = await fetch(`${baseUrl}${path}${queryString ? `?${queryString}` : ''}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json', ...headers } : headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout)
    })
    if (!response.ok) {
      let detail = await response.text()
      try {
        const json = JSON.parse(detail)
        detail = _.get(json, 'detail.message') || _.get(json, 'message') || _.get(json, 'detail') || detail
        if (!_.isString(detail)) detail = JSON.stringify(detail)
      } catch (error) {
        // Not JSON, keep raw text
      }
      throw new Error(`Kazarr request ${method} ${path} failed with status ${response.status}: ${detail}`)
    }
    return response.json()
  }

  let datasets = {}
  let loading = Promise.resolve()
  let refreshTimer = null

  async function loadDatasets () {
    try {
      const response = await request('/datasets', { query: { search_path: searchPath } })
      const names = _.get(response, 'datasets', [])
      datasets = _.zipObject(names, names.map(() => ({})))
      debug(`Kazarr provider: found ${names.length} datasets`, names)
    } catch (error) {
      // Do not prevent the service from working if Kazarr is not available, previous datasets are kept
      const message = `Unable to retrieve Kazarr datasets: ${error.message}`
      if (_.get(app, 'logger')) app.logger.error(message)
      else debug(message)
    }
  }

  if (datasetsConfig) {
    datasets = Array.isArray(datasetsConfig)
      ? _.zipObject(datasetsConfig, datasetsConfig.map(() => ({})))
      : datasetsConfig
  } else {
    // Datasets are retrieved in background so that an unavailable Kazarr does not block the service startup
    loading = loadDatasets()
    if (refreshInterval > 0) {
      refreshTimer = setInterval(() => { loading = loadDatasets() }, refreshInterval)
      refreshTimer.unref()
    }
  }

  return {
    name: 'Kazarr',
    isDefault,

    // Wait for the datasets to be retrieved from Kazarr, if any
    async ready () {
      await loading
    },

    async capabilities ({ operation }) {
      if (operation !== 'intersect') return []
      await loading
      return _.keys(datasets).map(name => `kazarr:${name}`)
    },

    hasDataset (name) {
      return !!name && _.has(datasets, name)
    },

    // Extract the grid points of a Kazarr dataset lying inside the overlay polygon(s).
    // Apart from 'dataset', the output object holds the Kazarr extraction parameters, eg:
    // { dataset: 'meteo-france/arome', variable: 't2m', time: '2026-12-10T12:00:00Z', spatial_reduce: 'mean' }
    async intersect ({ output = {}, overlay = {}, limit }) {
      const dataset = _.get(output, 'dataset')
      if (!dataset) throw new Error('Kazarr intersection requires an output dataset')
      if (overlay.type !== 'geometry') {
        throw new Error(`Kazarr intersection does not support overlay of type ${overlay.type}, a geometry is expected`)
      }
      const polygon = toKazarrPolygon(overlay.value)
      if (!polygon) throw new Error('Kazarr intersection requires a Polygon or MultiPolygon overlay')

      const query = {
        ...extractDefaults,
        ..._.get(datasets, dataset, {}),
        ..._.omit(output, RESERVED_OUTPUT_KEYS),
        // Features are expected by the service
        format: 'geojson'
      }
      if (!query.variable) throw new Error('Kazarr intersection requires an output variable')

      const collection = await request(`/datasets/${dataset}/extract`, {
        method: 'POST',
        query,
        body: { polygon }
      })
      const features = _.get(collection, 'features', [])
      const globalProperties = extractCollectionProperties(collection)
      return _.take(features, limit || features.length).map(feature => {
        // Values of the feature (eg the extracted variable) take precedence over global properties
        feature.properties = { ...globalProperties, ...feature.properties }
        return { source: dataset, feature }
      })
    },

    async close () {
      if (refreshTimer) clearInterval(refreshTimer)
      refreshTimer = null
    }
  }
}

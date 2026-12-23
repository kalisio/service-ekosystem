import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import _ from 'lodash'
import makeDebug from 'debug'
import errors from '@feathersjs/errors'
import { OUTPUT_GEOMETRY_MODE } from '@kalisio/core-service/providers'
import { Providers } from './providers.js'
// import { toGeometry } from './utils.js'

const debug = makeDebug('kross:routes')
const __dirname = path.dirname(fileURLToPath(import.meta.url))

const OPERATIONS = ['intersect']

// Express 4 does not forward rejected promises to the error handler
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

export default async function (app) {
  const packageInfo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json')))
  const apiPath = app.get('apiPath')
  const paginate = app.get('paginate')

  app.get(`${apiPath}/healthcheck`, (req, res) => {
    debug(`${req.method} ${req.originalUrl}`)
    const response = {
      name: 'service-kross',
      // Allow to override version number for custom build
      version: (process.env.VERSION ? process.env.VERSION : packageInfo.version)
    }
    if (process.env.BUILD_NUMBER) {
      response.buildNumber = process.env.BUILD_NUMBER
    }
    res.json(response)
  })

  app.get(`${apiPath}/definition`, (req, res) => {
    debug(`${req.method} ${req.originalUrl}`)
    res.sendFile(path.join(__dirname, '..', 'openapi.json'))
  })

  app.get(`${apiPath}/capabilities/:operation`, asyncHandler(async (req, res) => {
    const operation = req.params.operation
    if (!OPERATIONS.includes(operation)) throw new errors.BadRequest(`Unsupported operation ${operation}`)
    const providers = Providers.get(app).filter(provider => typeof provider[operation] === 'function')
    const results = await Promise.allSettled(providers.map(provider => provider.capabilities({ operation })))
    const sources = []
    results.forEach((result) => {
      if (result.status !== 'fulfilled') app.logger.error(result.reason.toString())
      // Sources are listed in the providers order
      else sources.push(...result.value)
    })
    res.json({ sources })
  }))

  app.post(`${apiPath}/intersect`, asyncHandler(async (req, res) => {
    debug(`${req.method} ${req.originalUrl}`)
    const body = req.body || {}

    // TODO: validate input parameters

    // body needs an 'output'
    // output must contain a 'dataset'
    // output may contain a 'query' that would be a cql2-json filter to fiter output features
    // output may contain a 'geometry' telling how to return the geometry of output features, with a 'tolerance' to simplify it
    // output may contain additional filtering parameters for the provider to perform intersection post process computations
    // body needs an 'overlay'
    // overlay must contain 'type' that can be 'cql2-json' or 'geometry'
    // overlay must contain 'value' that must match the type

    const options = { ...body }

    if (_.has(body, 'limit')) options.limit = _.toInteger(body.limit)
    else options.limit = _.get(paginate, 'default.intersect', 1000)
    if (!(options.limit > 0)) throw new errors.BadRequest('Intersection expects a positive limit')
    if (_.has(paginate, 'max.intersect')) options.limit = Math.min(options.limit, _.get(paginate, 'max.intersect'))

    const geometry = _.get(body, 'output.geometry')
    if (!_.isUndefined(geometry) && !OUTPUT_GEOMETRY_MODE.includes(geometry)) {
      throw new errors.BadRequest(`Intersection expects an output geometry among ${OUTPUT_GEOMETRY_MODE.join(', ')}`)
    }
    if (_.has(body, 'output.tolerance')) {
      const tolerance = _.toNumber(body.output.tolerance)
      if (!_.isFinite(tolerance) || tolerance <= 0) throw new errors.BadRequest('Intersection expects a positive output tolerance')
      options.output = { ...body.output, tolerance }
    }

    debug(options)

    // Lookup which providers are required
    // if multiple, use getOverlay on first and intersect on second
    // otherwise just intersect

    const overlayDataset = _.get(options, 'overlay.value.dataset', '')
    const outputDataset = _.get(options, 'output.dataset', '')
    const overlayProvider = overlayDataset ? Providers.get(app).find((p) => p.hasDataset(overlayDataset)) : null
    let outputProvider = Providers.get(app).find((p) => p.hasDataset(outputDataset))
    if (outputDataset && !outputProvider) {
      // Find default provider
      outputProvider = Providers.get(app).find((p) => p.isDefault)
    }

    if (outputProvider && typeof outputProvider.checkOutput === 'function') {
      try {
        outputProvider.checkOutput(options.output)
      } catch (error) {
        throw new errors.BadRequest(error.message)
      }
    }

    debug(`/intersect: ${overlayProvider?.name ?? 'null'} x ${outputProvider?.name ?? 'null'}`)

    // TODO: outputProvider must support intersect operation
    // TODO: overlayProvider must support extractOverlay operation (if != from outputProvider)

    const features = []
    if ((overlayProvider === outputProvider) || (outputProvider && !overlayDataset)) {
      // Overlay provider is output provider, it can handle both operations internally
      // OR overlay has no dataset
      try {
        const results = await outputProvider.intersect(options)
        results.forEach(({ source, feature }) => {
          feature.kross = { source }
          features.push(feature)
        })
      } catch (error) {
        app.logger.error(error)
      }
    } else {
      // Overlay provider is different from output provider, need separate operations
      const overlay = { type: 'geometry', value: {} }
      try {
        overlay.value = await overlayProvider.extractOverlay(options.overlay)
        // debug(overlay.value)
        const results = await outputProvider.intersect({ ..._.omit(options, 'overlay'), overlay })
        results.forEach(({ source, feature }) => {
          feature.kross = { source }
          features.push(feature)
        })
      } catch (error) {
        app.logger.error(error)
      }
    }

    res.json({ type: 'FeatureCollection', features: _.take(features, options.limit) })
  }))
}

import _ from 'lodash'
import winston from 'winston'
import compress from 'compression'
import cors from 'cors'
import helmet from 'helmet'
import { feathers } from '@feathersjs/feathers'
import configuration from '@feathersjs/configuration'
import express, { json, errorHandler, notFound } from '@feathersjs/express'
import distribution, { finalize } from '@kalisio/feathers-distributed'
import { createDistributedProviders, createOpenApiProviders } from './providers/index.js'
import { setupMcpRoute } from './mcp.js'

export async function createServer (config = {}, options = {}) {
  const app = express(feathers())
  app.configure(configuration())
  _.forOwn(config, (value, key) => app.set(key, value))

  app.logger = options.logger || winston.createLogger({
    level: (process.env.NODE_ENV === 'development' ? 'verbose' : 'info'),
    transports: [new winston.transports.Console(app.get('logs').Console)]
  })

  // Registry of the providers indexed by key, whatever their type
  const providers = new Map()
  app.set('providersRegistry', providers)
  // Providers are the commands services of applications discovered through distribution
  const stopDistributedProviders = createDistributedProviders(app, providers)
  // Providers can also be services described by an OpenAPI definition declared by configuration
  createOpenApiProviders(app, providers)
  const distributionConfig = app.get('distribution')
  if (distributionConfig) app.configure(distribution(distributionConfig))

  app.use(cors(app.get('cors')))
  app.use(helmet(app.get('helmet')))
  app.use(compress(app.get('compression')))
  app.use(json())

  const apiPath = app.get('apiPath')
  app.get(`${apiPath}/healthcheck`, (request, response) => {
    response.json({ providers: _.map(Array.from(providers.values()), provider => provider.getStatus()) })
  })
  setupMcpRoute(app)
  app.use(notFound())
  app.use(errorHandler({ logger: app.logger }))

  app.teardown = async function () {
    stopDistributedProviders()
    providers.clear()
    if (distributionConfig) finalize(app)
    if (app.server) await new Promise(resolve => app.server.close(resolve))
  }

  if (options.listen !== false) {
    app.server = await app.listen(app.get('port'))
    app.logger.info(`MCP hub listening on port ${app.get('port')}`)
  }
  return app
}

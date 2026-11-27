const winston = require('winston')
const commonHooks = require('feathers-hooks-common')

const port = process.env.PORT || 8187
const apiPath = process.env.API_PREFIX || '/api'

module.exports = {
  port,
  apiPath,
  mcp: {
    path: process.env.MCP_PATH || '/mcp',
    name: 'kalisio',
    version: '0.0.0'
  },
  // Applications distribute their commands service, eg 'api/commands', which is consumed by the hub as a provider
  distribution: {
    key: 'mcp',
    // Distribute no services, simply consume the commands services of applications
    services: (service) => false,
    remoteServices: (service) => /(^|\/)commands$/.test(service.path),
    // Commands services of applications usually share the same path
    remoteServicePath: (service) => `${service.key}/${service.path}`,
    // We don't care about events
    distributedEvents: [],
    // Remote services are only used internally
    hooks: {
      before: { all: [commonHooks.disallow('external')] }
    },
    healthcheckPath: apiPath + '/distribution/',
    timeout: parseInt(process.env.DISTRIBUTION_TIMEOUT || 30000)
  },
  limits: {
    // Results larger than this number of characters are truncated
    maxResultLength: parseInt(process.env.MAX_RESULT_LENGTH || 100000)
  },
  logs: {
    Console: {
      format: winston.format.combine(winston.format.colorize(), winston.format.simple()),
      level: (process.env.NODE_ENV === 'development' ? 'verbose' : 'info')
    }
  }
}

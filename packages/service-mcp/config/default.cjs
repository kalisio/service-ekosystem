const winston = require('winston')
const commonHooks = require('feathers-hooks-common')

const port = process.env.PORT || 8080
// No API prefix by default as the hub only serves the MCP endpoint and its healthcheck
const apiPath = process.env.API_PREFIX || ''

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
  providers: {
    // Services described by an OpenAPI definition, each operation being exposed as a tool prefixed by the key, eg kfs_getFeatures.
    // If value is false-ish it won't be instanciated, if it is an object it holds the provider options:
    // - url: base URL of the service
    // - definition: path of the OpenAPI definition, defaults to /definition, or its absolute URL if served elsewhere, eg when outdated
    // - include/exclude: IDs of the operations to include and/or exclude, all of them by default
    // - forwardToken: forward the access token of the caller as bearer token, true by default
    // - headers and query: added to requests, eg a service token
    // - timeout: delay in milliseconds to wait for the responses of the service, 30s by default
    // - retryDelay: delay in milliseconds before requesting again a service which cannot be reached, eg not deployed or not responding, 60s by default
    OpenApi: {
      knowledge: process.env.KNOWLEDGE_URL && {
        url: process.env.KNOWLEDGE_URL,
        // Served by FastAPI
        definition: '/openapi.json',
        // Use the service token if any, otherwise the token of the caller
        forwardToken: !process.env.KNOWLEDGE_TOKEN,
        query: process.env.KNOWLEDGE_TOKEN ? { jwt: process.env.KNOWLEDGE_TOKEN } : {}
      },
      kfs: process.env.KFS_URL && {
        url: process.env.KFS_URL,
        // Use the service token if any, otherwise the token of the caller
        forwardToken: !process.env.KFS_TOKEN,
        query: process.env.KFS_TOKEN ? { jwt: process.env.KFS_TOKEN } : {}
      },
      kazarr: process.env.KAZARR_URL && {
        url: process.env.KAZARR_URL,
        // Served by FastAPI
        definition: '/openapi.json',
        // Use the service token if any, otherwise the token of the caller
        forwardToken: !process.env.KAZARR_TOKEN,
        query: process.env.KAZARR_TOKEN ? { jwt: process.env.KAZARR_TOKEN } : {}
      },
      kross: process.env.KROSS_URL && {
        url: process.env.KROSS_URL,
        // Use the service token if any, otherwise the token of the caller
        forwardToken: !process.env.KROSS_TOKEN,
        query: process.env.KROSS_TOKEN ? { jwt: process.env.KROSS_TOKEN } : {}
      },
      geokoder: process.env.GEOKODER_URL && {
        url: process.env.GEOKODER_URL,
        // Use the service token if any, otherwise the token of the caller
        forwardToken: !process.env.GEOKODER_TOKEN,
        query: process.env.GEOKODER_TOKEN ? { jwt: process.env.GEOKODER_TOKEN } : {}
      }
      // Other: { url: 'https://some.url/api', definition: '/openapi.json', include: ['search'], forwardToken: false, headers: { Authorization: 'Bearer eyblablabla' } }
    }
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

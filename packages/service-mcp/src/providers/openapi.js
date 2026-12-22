import _ from 'lodash'
import makeDebug from 'debug'
import errors from '@feathersjs/errors'
import { sendOpenApiRequest, registerOpenApiCommandsService } from '@kalisio/feathers-commands/server'
import { createDistributedProvider } from './distributed.js'
import { exposeParameters, restoreParameters } from './parameters.js'

const debug = makeDebug('mcp:providers:openapi')

// Codes of network errors meaning that the service cannot be reached, eg because it is not deployed on the platform
const UNREACHABLE_ERROR_CODES = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']

// Fetch fails with a TypeError whose cause holds the network error, HTTP errors being raised as Feathers errors.
// A service not responding to the request of its definition in time is also considered as unreachable.
function isUnreachableError (error) {
  return _.includes(UNREACHABLE_ERROR_CODES, _.get(error, 'cause.code')) || (_.get(error, 'name') === 'Timeout')
}

// Request of the OpenAPI definition: a path relative to the service URL, eg /definition, or an absolute URL, eg when the definition
// published by the service is outdated. Credentials of the provider, ie the caller token, query and headers, are only sent to the service itself,
// not to a definition served elsewhere.
function getDefinitionRequest (proxy) {
  if (!/^https?:\/\//i.test(proxy.definition)) return { options: proxy, path: proxy.definition }
  const definitionUrl = new URL(proxy.definition)
  if (definitionUrl.origin === new URL(proxy.url).origin) return { options: _.assign({}, proxy, { url: proxy.definition }), path: '' }
  return { options: { url: proxy.definition, forwardToken: false, timeout: proxy.timeout }, path: '' }
}

// Provider of a service described by an OpenAPI definition, its commands service being created on first use
// as the definition might require the access token of a caller or the service might not be available on startup.
// The definition is assumed to be static so that it is not loaded again afterwards.
// When the service cannot be reached, eg because it is not deployed on the platform, the provider is considered
// as unavailable until the retry delay is elapsed: it provides no tools and is not requested meanwhile.
function createOpenApiProvider (app, key, proxy, retryDelay) {
  const path = `openapi/${key}/commands`
  let loading = null
  let unavailableUntil = 0

  function isAvailable () {
    return Date.now() >= unavailableUntil
  }

  function getService (params) {
    if (!isAvailable()) return Promise.reject(new errors.Unavailable(`Provider ${key} is not available`))
    if (!loading) {
      const definitionRequest = getDefinitionRequest(proxy)
      loading = sendOpenApiRequest(definitionRequest.options, { path: definitionRequest.path }, _.get(params, 'authentication.accessToken'))
        .then(definition => registerOpenApiCommandsService(app, definition, _.assign({ path }, proxy)))
        .catch(error => {
          // Try again on next use, or after the retry delay if the service cannot be reached
          loading = null
          if (isUnreachableError(error)) {
            unavailableUntil = Date.now() + retryDelay
            debug(`Provider ${key} @ ${proxy.url} cannot be reached (${_.get(error, 'cause.code', error.message)}), retrying in ${retryDelay}ms`)
            throw new errors.Unavailable(`Provider ${key} is not available`)
          }
          throw error
        })
    }
    return loading
  }

  const provider = createDistributedProvider({
    key,
    path,
    type: 'openapi',
    // Not forwarded when a service token is used instead
    forwardsCallerToken: proxy.forwardToken,
    // Parameters of operations might have names rejected by MCP clients, eg $limit, so that they are exposed with another name
    service: {
      find: async (params) => _.map(await (await getService(params)).find(params), exposeParameters),
      create: async (data, params) => {
        const service = await getService(params)
        const command = await service.get(data.name)
        return service.create(_.assign({}, data, { arguments: restoreParameters(command, data.arguments) }), params)
      }
    }
  })

  return _.assign({}, provider, {
    // An unavailable provider simply provides no tools
    async listCommands (accessToken) {
      try {
        return await provider.listCommands(accessToken)
      } catch (error) {
        if (!isAvailable()) return []
        throw error
      }
    },
    getStatus () {
      return _.assign(provider.getStatus(), { available: isAvailable() })
    }
  })
}

// Delay before requesting again a service which cannot be reached, in milliseconds
const DEFAULT_RETRY_DELAY = 60000

// Add the providers declared by configuration to the registry, a map indexed by key shared with other types of providers.
// If a value is false-ish it won't be instanciated, eg
// OpenApi: { kfs: { url: 'https://api.kalisio.com/kfs', definition: '/definition', exclude: ['getApiDefinition'], forwardToken: false, query: { jwt: 'token' }, timeout: 30000, retryDelay: 60000 } }
export function createOpenApiProviders (app, providers) {
  const config = _.get(app.get('providers'), 'OpenApi', {})
  _.forEach(_.keys(config), key => {
    if (!config[key]) return
    const proxy = {
      url: config[key].url,
      definition: _.get(config[key], 'definition', '/definition'),
      include: config[key].include,
      exclude: config[key].exclude,
      forwardToken: _.get(config[key], 'forwardToken', true),
      // Delay to wait for the responses of the service, the default one of feathers-commands if not set
      timeout: config[key].timeout,
      // Remove symbols from configuration objects
      headers: _.assign({}, config[key].headers),
      query: _.assign({}, config[key].query)
    }
    debug(`New provider ${key} @ ${proxy.url}`)
    providers.set(key, createOpenApiProvider(app, key, proxy, _.get(config[key], 'retryDelay', DEFAULT_RETRY_DELAY)))
  })
}

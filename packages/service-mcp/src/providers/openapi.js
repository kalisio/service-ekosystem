import _ from 'lodash'
import makeDebug from 'debug'
import { sendOpenApiRequest, registerOpenApiCommandsService } from '@kalisio/feathers-commands/server'
import { createDistributedProvider } from './distributed.js'

const debug = makeDebug('mcp:providers:openapi')

// Provider of a service described by an OpenAPI definition, its commands service being created on first use
// as the definition might require the access token of a caller or the service might not be available on startup.
// The definition is assumed to be static so that it is not loaded again afterwards.
function createOpenApiProvider (app, key, proxy) {
  const path = `openapi/${key}/commands`
  let loading = null

  function getService (params) {
    if (!loading) {
      loading = sendOpenApiRequest(proxy, { path: proxy.definition }, _.get(params, 'authentication.accessToken'))
        .then(definition => registerOpenApiCommandsService(app, definition, _.assign({ path }, proxy)))
        .catch(error => {
          // Try again on next use
          loading = null
          throw error
        })
    }
    return loading
  }

  return createDistributedProvider({
    key,
    path,
    type: 'openapi',
    service: {
      find: async (params) => (await getService(params)).find(params),
      create: async (data, params) => (await getService(params)).create(data, params)
    }
  })
}

// Add the providers declared by configuration to the registry, a map indexed by key shared with other types of providers.
// If a value is false-ish it won't be instanciated, eg
// OpenApi: { kfs: { url: 'https://api.kalisio.com/kfs', definition: '/definition', exclude: ['getApiDefinition'], forwardToken: false, query: { jwt: 'token' } } }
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
      // Remove symbols from configuration objects
      headers: _.assign({}, config[key].headers),
      query: _.assign({}, config[key].query)
    }
    debug(`New provider ${key} @ ${proxy.url}`)
    providers.set(key, createOpenApiProvider(app, key, proxy))
  })
}

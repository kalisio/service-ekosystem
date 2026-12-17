import _ from 'lodash'

// Commands services published by applications, eg 'api/commands' but not 'api/client-commands'
const COMMANDS_SERVICE_PATH_REGEXP = /(^|\/)commands$/

function isCommandsService (serviceDescriptor) {
  return COMMANDS_SERVICE_PATH_REGEXP.test(_.get(serviceDescriptor, 'path', ''))
}

// Calls to the remote commands service on behalf of the caller forward its access token,
// so that the application authenticates, validates and authorises the call itself
function getCallerParams (accessToken) {
  return accessToken ? { authentication: { strategy: 'jwt', accessToken } } : {}
}

// A provider is an application publishing its commands service. The hub keeps no command:
// they are listed by the application on behalf of each caller and executed by name.
// Applications authenticate the caller so that its token is forwarded, unless the provider uses its own token, eg a service token.
export function createDistributedProvider (settings) {
  const { key, path, service, type = 'distributed', forwardsCallerToken = true } = settings
  if (!service) throw new Error(`Provider ${key} requires its commands service`)
  return {
    key,
    path,
    forwardsCallerToken,
    // Commands the application allows to the caller
    async listCommands (accessToken) {
      return service.find(getCallerParams(accessToken))
    },
    async execute (name, input, accessToken) {
      const response = await service.create({ name, arguments: input }, getCallerParams(accessToken))
      return _.get(response, 'result')
    },
    getStatus () {
      return { key, path, type }
    }
  }
}

// Maintain the providers of the registry, a map indexed by key shared with other types of providers,
// according to the commands services discovered by feathers-distributed,
// which emits 'service' and 'service-removed' when remote services come and go.
// Returns the function to stop listening to discovered services.
export function createDistributedProviders (app, providers) {
  function addProvider (serviceDescriptor) {
    if (!isCommandsService(serviceDescriptor)) return
    if (providers.has(serviceDescriptor.key)) {
      if (providers.get(serviceDescriptor.key).path !== serviceDescriptor.path) {
        app.logger.warn(`Commands service ${serviceDescriptor.path} ignored as provider ${serviceDescriptor.key} already exists`)
      }
      return
    }
    const provider = createDistributedProvider({ key: serviceDescriptor.key, path: serviceDescriptor.path, service: app.service(serviceDescriptor.path) })
    providers.set(provider.key, provider)
    app.logger.info(`Commands provider ${provider.key} discovered on ${serviceDescriptor.path}`)
  }

  function removeProvider (serviceDescriptor) {
    if (!isCommandsService(serviceDescriptor) || !providers.has(serviceDescriptor.key)) return
    // Take care to not remove a provider using the same key but not provided by this service, eg declared by configuration
    if (providers.get(serviceDescriptor.key).path !== serviceDescriptor.path) return
    providers.delete(serviceDescriptor.key)
    app.logger.info(`Commands provider ${serviceDescriptor.key} removed`)
  }

  app.on('service', addProvider)
  app.on('service-removed', removeProvider)
  return function stopDistributedProviders () {
    app.removeListener('service', addProvider)
    app.removeListener('service-removed', removeProvider)
  }
}

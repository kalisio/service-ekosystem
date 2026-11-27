import _ from 'lodash'

// Commands services published by applications, eg 'api/commands' but not 'api/client-commands'
const COMMANDS_SERVICE_PATH_REGEXP = /(^|\/)commands$/

export function isCommandsService (serviceDescriptor) {
  return COMMANDS_SERVICE_PATH_REGEXP.test(_.get(serviceDescriptor, 'path', ''))
}

// Remote services are registered under the key of their application to avoid collisions between applications,
// eg the 'api/commands' service of kano becomes 'kano/api/commands'
export function getRemoteServicePath (serviceDescriptor) {
  return `${serviceDescriptor.key}/${serviceDescriptor.path}`
}

// Calls to the remote commands service on behalf of the caller forward its access token,
// so that the application authenticates, validates and authorises the call itself
export function getCallerParams (accessToken) {
  return accessToken ? { authentication: { strategy: 'jwt', accessToken } } : {}
}

// A provider is an application publishing its commands service. The hub keeps no command:
// they are listed by the application on behalf of each caller and executed by name.
export function createProvider (settings) {
  const { key, path, service } = settings
  if (!service) throw new Error(`Provider ${key} requires its commands service`)
  return {
    key,
    path,
    // Commands the application allows to the caller
    async listCommands (accessToken) {
      return service.find(getCallerParams(accessToken))
    },
    async execute (name, input, accessToken) {
      const response = await service.create({ name, arguments: input }, getCallerParams(accessToken))
      return _.get(response, 'result')
    },
    getStatus () {
      return { key, path }
    }
  }
}

// Maintain the providers of an app according to the commands services discovered by feathers-distributed,
// which emits 'service' and 'service-removed' when remote services come and go
export function setupProviders (app, options = {}) {
  const providers = new Map()

  function addProvider (serviceDescriptor) {
    if (!isCommandsService(serviceDescriptor) || providers.has(serviceDescriptor.key)) return
    const provider = createProvider({ key: serviceDescriptor.key, path: serviceDescriptor.path, service: app.service(serviceDescriptor.path) })
    providers.set(provider.key, provider)
    if (options.logger) options.logger.info(`Commands provider ${provider.key} discovered on ${serviceDescriptor.path}`)
  }

  function removeProvider (serviceDescriptor) {
    if (!isCommandsService(serviceDescriptor) || !providers.has(serviceDescriptor.key)) return
    providers.delete(serviceDescriptor.key)
    if (options.logger) options.logger.info(`Commands provider ${serviceDescriptor.key} removed`)
  }

  app.on('service', addProvider)
  app.on('service-removed', removeProvider)
  return {
    providers,
    addProvider,
    removeProvider,
    stop () {
      app.removeListener('service', addProvider)
      app.removeListener('service-removed', removeProvider)
      providers.clear()
    }
  }
}

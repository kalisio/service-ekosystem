import { describe, it, expect } from 'vitest'
import { feathers } from '@feathersjs/feathers'
import { createProvider, setupProviders, isCommandsService, getRemoteServicePath } from '../src/providers.js'

function createCommandsService () {
  return {
    async find (params) {
      return [{ name: 'x.a', description: 'A', effects: 'read', inputSchema: { type: 'object', properties: {} }, params }]
    },
    async create (data, params) {
      return { name: data.name, result: { arguments: data.arguments, params } }
    }
  }
}

describe('providers', () => {
  it('matches commands services', () => {
    expect(isCommandsService({ path: 'api/commands' })).toBe(true)
    expect(isCommandsService({ path: 'commands' })).toBe(true)
    expect(isCommandsService({ path: 'api/client-commands' })).toBe(false)
    expect(isCommandsService({})).toBe(false)
    expect(getRemoteServicePath({ key: 'kano', path: 'api/commands' })).toBe('kano/api/commands')
    expect(() => createProvider({ key: 'x' })).toThrow()
  })
  it('forwards the caller access token to the application', async () => {
    const provider = createProvider({ key: 'x', path: 'x/api/commands', service: createCommandsService() })
    const authentication = { strategy: 'jwt', accessToken: 'token' }
    expect((await provider.listCommands('token'))[0].params).toEqual({ authentication })
    expect(await provider.execute('x.a', { value: 1 }, 'token')).toEqual({ arguments: { value: 1 }, params: { authentication } })
    expect((await provider.execute('x.a', {})).params).toEqual({})
    expect(provider.getStatus()).toEqual({ key: 'x', path: 'x/api/commands' })
  })
  it('follows discovered commands services', () => {
    const app = feathers()
    const logs = []
    const providersSetup = setupProviders(app, { logger: { info: (message) => logs.push(message) } })
    app.use('kano/api/commands', createCommandsService())
    app.use('kano/api/client-commands', createCommandsService())
    app.emit('service', { key: 'kano', path: 'kano/api/client-commands' })
    app.emit('service', { key: 'kano', path: 'kano/api/commands' })
    app.emit('service', { key: 'kano', path: 'kano/api/commands' })
    expect(Array.from(providersSetup.providers.keys())).toEqual(['kano'])
    app.emit('service-removed', { key: 'kano', path: 'kano/api/client-commands' })
    app.emit('service-removed', { key: 'other', path: 'other/api/commands' })
    expect(providersSetup.providers.size).toBe(1)
    app.emit('service-removed', { key: 'kano', path: 'kano/api/commands' })
    expect(providersSetup.providers.size).toBe(0)
    expect(logs).toHaveLength(2)
    providersSetup.stop()
    app.emit('service', { key: 'kano', path: 'kano/api/commands' })
    expect(providersSetup.providers.size).toBe(0)
  })
})

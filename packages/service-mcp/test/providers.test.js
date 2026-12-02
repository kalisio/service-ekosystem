import { describe, it, expect } from 'vitest'
import { feathers } from '@feathersjs/feathers'
import { createDistributedProvider, createDistributedProviders } from '../src/providers/index.js'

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
  it('forwards the caller access token to the application', async () => {
    expect(() => createDistributedProvider({ key: 'x' })).toThrow()
    const provider = createDistributedProvider({ key: 'x', path: 'x/api/commands', service: createCommandsService() })
    const authentication = { strategy: 'jwt', accessToken: 'token' }
    expect((await provider.listCommands('token'))[0].params).toEqual({ authentication })
    expect(await provider.execute('x.a', { value: 1 }, 'token')).toEqual({ arguments: { value: 1 }, params: { authentication } })
    expect((await provider.execute('x.a', {})).params).toEqual({})
    expect(provider.getStatus()).toEqual({ key: 'x', path: 'x/api/commands', type: 'distributed' })
  })
  it('follows discovered commands services', () => {
    const app = feathers()
    const logs = []
    app.logger = { info: (message) => logs.push(message) }
    const providers = new Map()
    const stopDistributedProviders = createDistributedProviders(app, providers)
    app.use('kano/api/commands', createCommandsService())
    app.use('kano/api/client-commands', createCommandsService())
    app.emit('service', { key: 'kano', path: 'kano/api/client-commands' })
    app.emit('service', { key: 'kano', path: 'kano/api/commands' })
    app.emit('service', { key: 'kano', path: 'kano/api/commands' })
    expect(Array.from(providers.keys())).toEqual(['kano'])
    app.emit('service-removed', { key: 'kano', path: 'kano/api/client-commands' })
    app.emit('service-removed', { key: 'other', path: 'other/api/commands' })
    expect(providers.size).toBe(1)
    app.emit('service-removed', { key: 'kano', path: 'kano/api/commands' })
    expect(providers.size).toBe(0)
    expect(logs).toHaveLength(2)
    stopDistributedProviders()
    app.emit('service', { key: 'kano', path: 'kano/api/commands' })
    expect(providers.size).toBe(0)
  })
  it('keeps providers declared with the same key', () => {
    const app = feathers()
    const warnings = []
    app.logger = { info () {}, warn: (message) => warnings.push(message) }
    const providers = new Map()
    const stopDistributedProviders = createDistributedProviders(app, providers)
    const declaredProvider = createDistributedProvider({ key: 'kfs', path: 'openapi/kfs/commands', service: createCommandsService() })
    providers.set('kfs', declaredProvider)
    app.use('kfs/api/commands', createCommandsService())
    app.emit('service', { key: 'kfs', path: 'kfs/api/commands' })
    app.emit('service-removed', { key: 'kfs', path: 'kfs/api/commands' })
    expect(providers.get('kfs')).toBe(declaredProvider)
    expect(warnings).toEqual(['Commands service kfs/api/commands ignored as provider kfs already exists'])
    stopDistributedProviders()
  })
})

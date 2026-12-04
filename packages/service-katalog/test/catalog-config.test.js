import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import _ from 'lodash'
import { createServer } from '../src/server.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const configDir = path.resolve(__dirname, '../config')
const localConfigDir = path.join(__dirname, 'fixtures', 'local-config')

// The configuration is loaded once per process, so load it in a child process to get the local config applied
function loadConfiguration (configDirs) {
  const script = 'process.stdout.write(JSON.stringify(require("@feathersjs/configuration")()().catalog))'
  const output = execFileSync(process.execPath, ['-e', script], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, NODE_CONFIG_DIR: configDirs.join(path.delimiter), NODE_ENV: 'test' }
  })
  return JSON.parse(output.toString())
}

describe('Katalog catalog configuration tests', () => {
  it('builds the catalog from the definition files', () => {
    const catalog = loadConfiguration([configDir])
    expect(catalog.layers.length).toBeGreaterThan(0)
    expect(catalog.categories.length).toBeGreaterThan(0)
    expect(catalog.sublegends.length).toBeGreaterThan(0)
    const businessCategory = _.find(catalog.categories, { name: 'Categories.BUSINESS_LAYERS' })
    expect(businessCategory.icon).toBe('las la-briefcase')
  })

  it('lets a local config customize the catalog definitions', () => {
    const defaultCatalog = loadConfiguration([configDir])
    const catalog = loadConfiguration([configDir, localConfigDir])
    // Nothing is lost
    expect(catalog.layers.length).toBe(defaultCatalog.layers.length)
    expect(catalog.categories.length).toBe(defaultCatalog.categories.length)
    expect(catalog.sublegends.length).toBe(defaultCatalog.sublegends.length)
    // But the customized definitions are updated
    const businessCategory = _.find(catalog.categories, { name: 'Categories.BUSINESS_LAYERS' })
    expect(businessCategory.icon).toBe('las la-plane')
    expect(businessCategory.options.filter.tags).toEqual({ $in: ['business', 'nfp'] })
    expect(businessCategory.i18n.en.Categories.BUSINESS_LAYERS).toBe('Aeronautical data')
    const k2Layer = _.find(catalog.layers, { name: 'Layers.K2' })
    expect(k2Layer.tags).toEqual(['terrain', 'custom'])
  })

  describe('Server', () => {
    let app

    beforeAll(async () => {
      // Only customize categories as they are kept in memory, layers are written to the database shared with other tests
      const catalog = _.cloneDeep({
        layers: require('../config/layers.cjs'),
        categories: require('../config/categories.cjs'),
        sublegends: require('../config/sublegends.cjs')
      })
      _.set(_.find(catalog.categories, { name: 'Categories.BUSINESS_LAYERS' }), 'icon', 'las la-plane')
      const server = await createServer({ port: 0, distribution: false, catalog })
      app = server.app
    }, 60000)

    afterAll(async () => {
      if (app) await app.teardown()
    })

    it('serves the configured catalog instead of rebuilding it', async () => {
      const response = await app.getService('catalog').find({ query: { type: 'Category' } })
      const categories = Array.isArray(response) ? response : response.data
      const businessCategory = _.find(categories, { name: 'Categories.BUSINESS_LAYERS' })
      expect(businessCategory.icon).toBe('las la-plane')
    })
  })
})

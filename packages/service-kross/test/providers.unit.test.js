import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'
import { Providers } from '../src/providers.js'
import { createDataDir, removeDataDir, duckdbProviders } from './helpers.js'

// A minimal application exposing the given providers configuration
function createApp (providers) {
  return { get: (key) => ({ providers })[key], logger: { error: vi.fn() } }
}

describe('kross:providers', () => {
  let dataDir, squares

  beforeAll(async () => {
    ({ dataDir, squares } = await createDataDir())
  })

  afterAll(() => {
    removeDataDir(dataDir)
  })

  it('has no providers before initialization', () => {
    expect(Providers.get(createApp({}))).toEqual([])
  })

  it('does not create providers without configuration', async () => {
    for (const providers of [undefined, {}, { DuckDB: null }]) {
      const app = createApp(providers)
      await Providers.initialize(app)
      expect(Providers.get(app)).toEqual([])
      expect(app.logger.error).not.toHaveBeenCalled()
    }
  })

  it('creates the DuckDB provider from configuration', async () => {
    const app = createApp(duckdbProviders(squares))
    await Providers.initialize(app)
    expect(app.logger.error).not.toHaveBeenCalled()
    const providers = Providers.get(app)
    expect(providers.map(provider => provider.name)).toEqual(['DuckDB'])
    expect(providers[0].capabilities({ operation: 'intersect' })).toEqual([
      {
        name: 'squares',
        schema: {
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          properties: {
            code: {
              type: 'integer'
            },
            name: {
              type: 'string'
            },
            population: {
              type: 'integer'
            }
          },
          title: 'squares.parquet',
          type: 'object'
        }
      },
      {
        name: 'squares-names',
        schema: {
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          properties: {
            code: {
              type: 'integer'
            },
            name: {
              type: 'string'
            },
            population: {
              type: 'integer'
            }
          },
          title: 'squares.parquet',
          type: 'object'
        }
      }
    ])

    const close = vi.spyOn(providers[0], 'close')
    await Providers.close(app)
    expect(close).toHaveBeenCalledOnce()
    expect(Providers.get(app)).toEqual([])
  })

  it('logs providers failing to initialize', async () => {
    const app = createApp({ DuckDB: { settings: { unknown_setting: 1 } } })
    await Providers.initialize(app)
    expect(Providers.get(app)).toEqual([])
    expect(app.logger.error).toHaveBeenCalledOnce()
  })
})

import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
import { defineConfig, mergeConfig } from 'vitest/config'
import { baseConfig } from '../../vitest.base-config.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

// Linked libraries are resolved to their sources
const conditions = ['development', 'module', 'node', 'import', 'default']

export default mergeConfig(baseConfig, defineConfig({
  root: __dirname,
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  test: {
    name: 'service-mcp',
    include: ['test/**/*.test.js'],
    env: {
      NODE_CONFIG_DIR: './config'
    }
  }
}))

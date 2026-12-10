import _ from 'lodash'
import makeDebug from 'debug'
// import { filterSources, quoteIdentifier, quoteLiteral, cql2sql } from '../utils.js'

const debug = makeDebug('core-service:providers:kazarr')

export async function createKazarrProvider ({ config, app = {} }) {
  if (!config) return null
  // Make sure we deal with plain objects and not node-config ones
  const { isDefault = true } = _.cloneDeep(config)

  debug(`Initializing Kazarr using: ${config}`)

  return {
    name: 'Kazarr',
    isDefault,

    // capabilities ({ operation }) {
    //   return []
    // },

    hasDataset (name) {
      return false
    },

    // async extractOverlay (overlay) {
    //   return []
    // },

    async intersect ({ output, overlay, limit, profile }) {
      return []
    },

    async close () {
    }

    // async forwardGeocode ({ search, filter, limit, viewbox }) {
    //   return []
    // },

    // async reverseGeocode ({ lat, lon, filter, distance, limit }) {
    //   return []
    // },

    // async forward (options) { return this.forwardGeocode(options) },
    // async reverse (options) { return this.reverseGeocode(options) }
  }
}

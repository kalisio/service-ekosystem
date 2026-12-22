import { hooks as kdkCoreHooks } from '@kalisio/kdk/core.api.js'
import { hooks as kdkMapHooks } from '@kalisio/kdk/map.api.js'

// Items are stored with their attributes at root level,
// they are only moved to feature properties once the query has been performed
const asGeoJson = kdkMapHooks.asGeoJson({
  geometryProperty: 'location',
  properties: true,
  allowNullGeometries: true
})

export default {
  before: {
    find: [kdkMapHooks.marshallSpatialQuery, kdkCoreHooks.marshallComparisonQuery],
    get: [kdkMapHooks.marshallGeoJsonQuery]
  },

  after: {
    find: [asGeoJson],
    get: [asGeoJson]
  }
}

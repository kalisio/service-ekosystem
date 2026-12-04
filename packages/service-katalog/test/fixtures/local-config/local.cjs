// Customizes the catalog the same way a deployment local.cjs does, eg changing a category and a layer
const _ = require('lodash')
const categories = require('../../../config/categories.cjs')
const layers = require('../../../config/layers.cjs')

const businessCategory = _.find(categories, { name: 'Categories.BUSINESS_LAYERS' })
_.set(businessCategory, 'options.filter.tags', { $in: ['business', 'nfp'] })
_.set(businessCategory, 'i18n.en.Categories.BUSINESS_LAYERS', 'Aeronautical data')
_.set(businessCategory, 'icon', 'las la-plane')

const k2Layer = _.find(layers, { name: 'Layers.K2' })
_.set(k2Layer, 'tags', ['terrain', 'custom'])

module.exports = {
  catalog: {
    categories,
    layers
  }
}

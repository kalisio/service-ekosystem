const path = require('node:path')
const { globSync } = require('glob')
const { loadLayers } = require('@kalisio/kdk-map-api/config')
const { domain, gatewayUrl, wmtsUrl, tmsUrl, wmsUrl, wcsUrl, k2Url, s3Url } = require('./urls.cjs')

// Load every layer by default
if (!process.env.LAYERS_FILTER) process.env.LAYERS_FILTER = '*'

const layerFiles = globSync(path.join(__dirname, 'layers/**/*.cjs').replace(/\\/g, '/'))

module.exports = loadLayers(layerFiles, { domain, gatewayUrl, wmtsUrl, tmsUrl, wmsUrl, wcsUrl, k2Url, s3Url })

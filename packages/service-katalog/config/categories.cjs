const path = require('node:path')
const { globSync } = require('glob')
const { loadCategories } = require('@kalisio/kdk-map-api/config')
const { domain, gatewayUrl, wmtsUrl, tmsUrl, wmsUrl, wcsUrl, k2Url, s3Url } = require('./urls.cjs')

const categoryFiles = globSync(path.join(__dirname, 'categories/**/*.cjs').replace(/\\/g, '/'))

module.exports = loadCategories(categoryFiles, { domain, gatewayUrl, wmtsUrl, tmsUrl, wmsUrl, wcsUrl, k2Url, s3Url })

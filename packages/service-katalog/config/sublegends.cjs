const path = require('node:path')
const { globSync } = require('glob')
const { loadSublegends } = require('@kalisio/kdk-map-api/config')

const sublegendFiles = globSync(path.join(__dirname, 'sublegends/**/*.cjs').replace(/\\/g, '/'))

module.exports = loadSublegends(sublegendFiles)

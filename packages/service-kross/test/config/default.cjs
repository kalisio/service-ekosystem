const path = require('node:path')

// Use default service config
const config = require(path.join(__dirname, '../..', 'config/default.cjs'))

// Listen on a random port so that test files can run concurrently
config.port = 0
// Do not use any provider by default, tests configure their own datasets
config.providers = {}
// Simply changes outputs so we don't pollute logs, etc.
config.logs.DailyRotateFile.dirname = path.join(__dirname, '..', 'logs')

module.exports = config

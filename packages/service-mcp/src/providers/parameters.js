import _ from 'lodash'

// Some MCP clients, eg the ones relying on the Anthropic API, reject tools whose parameter names hold other characters
// than letters, digits, underscores, dots and hyphens, which are removed, eg $limit => limit
function toExposedName (name) {
  return _.replace(name, /[^a-zA-Z0-9_.-]/g, '')
}

// Command with the parameters of its input renamed so that it can be used as tool by any MCP client
export function exposeParameters (command) {
  const inputSchema = _.assign({}, command.inputSchema)
  if (inputSchema.properties) inputSchema.properties = _.mapKeys(inputSchema.properties, (schema, name) => toExposedName(name))
  if (inputSchema.required) inputSchema.required = _.map(inputSchema.required, toExposedName)
  return _.assign({}, command, { inputSchema })
}

// Input of a command with the original names of its parameters, which can also be used as is
export function restoreParameters (command, input) {
  const originalNames = _.keyBy(_.keys(_.get(command, 'inputSchema.properties')), toExposedName)
  return _.mapKeys(input, (value, name) => _.get(originalNames, [name], name))
}

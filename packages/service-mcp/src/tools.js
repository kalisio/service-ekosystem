import _ from 'lodash'
import { toToolDefinition, fromToolName } from '@kalisio/feathers-commands'
import { getProviderAccessToken } from './authentication.js'

// Tool definitions the caller can see, each application listing its commands on behalf of the caller.
// An application failing to answer, eg because it rejects the token, provides no tools.
// Each provider is called with the token the caller gave for it if any, see providerTokens option, otherwise with the access token.
export async function listCallerToolDefinitions (providers, accessToken, options = {}) {
  const { providerTokens, logger } = options
  const providersDefinitions = await Promise.all(_.map(Array.from(providers.values()), async provider => {
    let commands
    try {
      commands = await provider.listCommands(getProviderAccessToken(provider.key, accessToken, providerTokens))
    } catch (error) {
      if (logger) logger.warn(`Cannot list commands of provider ${provider.key} for caller: ${error.message}`)
      return []
    }
    return _.compact(_.map(commands, command => {
      try {
        return toToolDefinition(provider.key, command)
      } catch (error) {
        if (logger) logger.warn(`Cannot expose command ${command.name} of provider ${provider.key} as tool: ${error.message}`)
        return null
      }
    }))
  }))
  return _.flatten(providersDefinitions)
}

function limitResult (text, maxResultLength) {
  if (!maxResultLength || text.length <= maxResultLength) return text
  return _.truncate(text, { length: maxResultLength, omission: '' }) + `\n[truncated: result has ${text.length} characters, limit is ${maxResultLength}]`
}

function toErrorResult (error) {
  return { isError: true, content: [{ type: 'text', text: `${error.name || 'Error'}: ${error.message}` }] }
}

// Call a tool on behalf of the caller: the tool name is decoded to route the call to its provider,
// which validates the input and applies its own permissions with the forwarded caller token, then result limits and audit
export async function callTool (providers, toolName, input, context) {
  const { accessToken, providerTokens, limits = {}, audit } = context
  const toolReference = fromToolName(toolName, Array.from(providers.keys()))
  const startTime = Date.now()
  const auditEntry = {
    tool: toolName,
    provider: _.get(toolReference, 'providerKey'),
    command: _.get(toolReference, 'commandName')
  }
  try {
    if (!toolReference) {
      const error = new Error(`Unknown tool ${toolName}`)
      error.name = 'NotFound'
      throw error
    }
    const provider = providers.get(toolReference.providerKey)
    const result = await provider.execute(toolReference.commandName, _.assign({}, input), getProviderAccessToken(provider.key, accessToken, providerTokens))
    const text = _.isUndefined(result) ? 'OK' : (_.isString(result) ? result : JSON.stringify(result))
    if (audit) audit(_.assign(auditEntry, { outcome: 'success', durationMs: Date.now() - startTime }))
    return { content: [{ type: 'text', text: limitResult(text, limits.maxResultLength) }] }
  } catch (error) {
    if (audit) audit(_.assign(auditEntry, { outcome: 'error', error: error.name, message: error.message, durationMs: Date.now() - startTime }))
    return toErrorResult(error)
  }
}

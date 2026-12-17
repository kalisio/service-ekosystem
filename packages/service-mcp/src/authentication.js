import _ from 'lodash'
import errors from '@feathersjs/errors'

const { NotAuthenticated } = errors

// Header holding the token of a provider like the Authorization header, eg Kfs-Authorization for the kfs provider,
// except the standard Proxy-Authorization header used to authenticate with a proxy
const PROVIDER_AUTHORIZATION_HEADER_REGEXP = /^(.+)-authorization$/
const STANDARD_AUTHORIZATION_HEADERS = ['proxy-authorization']

function getBearerToken (authorizationHeader) {
  const match = /^Bearer\s+(\S+)$/i.exec(_.toString(authorizationHeader))
  return _.get(match, '[1]', null)
}

// Tokens given by the caller for some providers, eg Kfs-Authorization: Bearer <token> for the kfs provider.
// Returns an object indexed by provider key.
function getProviderTokens (headers) {
  const providerTokens = {}
  _.forOwn(headers, (headerValue, headerName) => {
    const name = _.toLower(headerName)
    if (_.includes(STANDARD_AUTHORIZATION_HEADERS, name)) return
    const match = PROVIDER_AUTHORIZATION_HEADER_REGEXP.exec(name)
    if (!match) return
    const providerToken = getBearerToken(headerValue)
    if (providerToken) providerTokens[match[1]] = providerToken
  })
  return providerTokens
}

// Tokens of the caller: the bearer token of the Authorization header, forwarded to providers by default,
// and the tokens given for some providers in <Provider key>-Authorization headers, eg Kano-Authorization or Kfs-Authorization.
// The hub does not verify access tokens, it only requires at least one to forward it to applications and services
// which authenticate and authorise the caller with their own rules, unless not required, eg when providers only use service tokens.
export function requireCallerTokens (headers, required = true) {
  const accessToken = getBearerToken(_.get(headers, 'authorization'))
  const providerTokens = getProviderTokens(headers)
  if (required && !accessToken && _.isEmpty(providerTokens)) throw new NotAuthenticated('An access token is required')
  return { accessToken, providerTokens }
}

// Token to be forwarded to a provider: its own token if the caller gave one, otherwise the bearer token if any
export function getProviderAccessToken (providerKey, accessToken, providerTokens) {
  return _.get(providerTokens, _.toLower(providerKey), accessToken)
}

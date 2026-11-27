import _ from 'lodash'
import errors from '@feathersjs/errors'

const { NotAuthenticated } = errors

export function getBearerToken (authorizationHeader) {
  const match = /^Bearer\s+(\S+)$/i.exec(_.toString(authorizationHeader))
  return _.get(match, '[1]', null)
}

// The hub does not verify access tokens, it only requires one to forward it to applications
// which authenticate and authorise the caller with their own rules
export function requireBearerToken (authorizationHeader) {
  const accessToken = getBearerToken(authorizationHeader)
  if (!accessToken) throw new NotAuthenticated('An access token is required')
  return accessToken
}

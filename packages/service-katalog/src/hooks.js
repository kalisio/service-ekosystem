// Application hooks that run for every service
import { hooks as coreHooks } from '@kalisio/kdk-core-api'

// Object IDs are serialized as strings when services are called remotely (eg through feathers-distributed),
// so that we need to convert them back as usually done by an app-level hook in Kalisio applications,
// otherwise queries like { _id: { $in: [...] } } will not match anything
export function processObjectIDs (hook) {
  // Skip built-in Feathers services like authentication
  if (typeof hook.service.getPath !== 'function') return hook
  return coreHooks.processObjectIDs(hook)
}

export default {
  before: {
    all: [processObjectIDs],
    find: [],
    get: [],
    create: [],
    update: [],
    patch: [],
    remove: []
  },

  after: {
    all: [],
    find: [],
    get: [],
    create: [],
    update: [],
    patch: [],
    remove: []
  },

  error: {
    all: [],
    find: [],
    get: [],
    create: [],
    update: [],
    patch: [],
    remove: []
  }
}

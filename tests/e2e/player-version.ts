import type { Request } from '@playwright/test'

const version = 20802001

// YouTube's pages name the version of their video player in an inline script.
export const playerVersion = `<script>var ytcfg = {"STS":${version}}</script>`

// YouTube refuses player lookups that leave that version out.
export function playerReply(request: Request, json: object) {
  const sent = request.postDataJSON().playbackContext?.contentPlaybackContext.signatureTimestamp
  return { json: sent === version ? json : { playabilityStatus: { status: 'UNPLAYABLE' } } }
}

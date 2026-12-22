import { SIDES } from './sides.js'

const SECONDS = 1000
const MINUTES = 60 * SECONDS

const GEMINI_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

const MIN_SECRET_LENGTH = 32

export function loadConfig(env) {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set')
  return {
    port: Number(env.PORT ?? 8080),
    gemini: {
      url: env.GEMINI_URL || GEMINI_URL,
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || 'gemini-4-live-translate',
    },
    lines: parseLines(env.LINES),
    limits: {
      callMs: minutes(env, 'CALL_MINUTES', 60),
      quietMs: minutes(env, 'QUIET_MINUTES', 5),
      waitingMs: minutes(env, 'WAITING_MINUTES', 30),
      rejoinMs: minutes(env, 'REJOIN_MINUTES', 1),
      joinMs: 10 * SECONDS,
      rejectDelayMs: 1 * SECONDS,
      heartbeatMs: 5 * SECONDS,
      messageGapMs: 2500,
      setupMs: 10 * SECONDS,
      retryDelayMs: 500,
      retries: 5,
      drainMs: 5 * SECONDS,
      checkMs: 2 * MINUTES,
    },
  }
}

function minutes(env, name, fallback) {
  const value = Number(env[name] || fallback)
  if (!(value > 0)) throw new Error(`${name} must be a positive number of minutes`)
  return value * MINUTES
}

// Errors here must never quote LINES: it holds the private links.
function parseLines(text) {
  let lines
  try {
    lines = JSON.parse(text)
  } catch {
    throw new Error('LINES is not set or is not valid JSON')
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error('LINES must be a list with at least one line')
  }
  const secrets = new Set()
  for (const line of lines) {
    if (!line?.name) throw new Error('Every line in LINES needs a name')
    for (const side of SIDES) {
      const secret = line[side]
      if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
        throw new Error(
          `Line "${line.name}" needs a "${side}" secret of at least ${MIN_SECRET_LENGTH} characters`,
        )
      }
      if (secrets.has(secret)) throw new Error(`Line "${line.name}" reuses a secret`)
      secrets.add(secret)
    }
  }
  return lines.map(({ name, ru, en }) => ({ name, ru, en }))
}

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import { Call } from './call.js'
import { runCheck } from './check.js'
import { createPage } from './page.js'
import { SIDES } from './sides.js'

const MAX_MESSAGE_BYTES = 64 * 1024
const MAX_REJECT_DELAY_MS = 10_000

export async function startServer(config, { log }) {
  const { limits } = config
  const links = indexLinks(config.lines)
  const calls = new Map() // by line name
  let rejectingUntil = 0

  const http = createServer(createPage())
  const sockets = new WebSocketServer({ server: http, maxPayload: MAX_MESSAGE_BYTES })

  sockets.on('connection', (socket, request) => {
    const phone = createPhone(socket)
    keepAlive(socket, phone, limits.heartbeatMs)
    const joinTimer = setTimeout(() => socket.terminate(), limits.joinMs)
    socket.on('error', () => {}) // always followed by 'close'
    socket.on('close', () => clearTimeout(joinTimer))

    // The first message must show a private link. Nothing else happens before that.
    socket.once('message', (data, isBinary) => {
      clearTimeout(joinTimer)
      const message = isBinary ? null : parseMessage(data)
      if (!message) return socket.close(1007)
      const link = message.type === 'join' && links.get(hash(message.secret))
      if (!link) return reject(phone)
      if (request.url === '/check') {
        const browser = request.headers['user-agent']
        const { line, side } = link
        const logCheck = (entry) => log({ ...entry, line, side })
        return runCheck(socket, phone, { limits, vpn: message.vpn, browser, log: logCheck })
      }
      joinCall(socket, phone, link, message)
    })
  })

  // Wrong links wait in one queue, so guessing in parallel is no faster.
  function reject(phone) {
    log({ event: 'link-rejected' })
    const now = Date.now()
    const queued = Math.max(rejectingUntil, now) + limits.rejectDelayMs
    rejectingUntil = Math.min(queued, now + MAX_REJECT_DELAY_MS)
    setTimeout(() => phone.end('bad-link'), rejectingUntil - now)
  }

  function joinCall(socket, phone, { line, side }, { mode, phone: phoneId, resume }) {
    if (resume && !calls.has(line)) return phone.end('over')
    const call = calls.get(line) ?? startCall(line)
    socket.on('close', () => call.leave(side, phone))
    socket.on('message', (data, isBinary) => {
      if (phone.ended) return
      if (isBinary) return call.hear(side, data)
      const message = parseMessage(data)
      if (!message) return socket.close(1007)
      call.receive(side, message)
    })
    call.join(side, phone, { phoneId, preferredMode: mode, resume })
  }

  function startCall(line) {
    const call = new Call({
      gemini: config.gemini,
      limits,
      onEnd: () => calls.delete(line),
      log: (entry) => log({ ...entry, line }),
    })
    calls.set(line, call)
    return call
  }

  await new Promise((resolve, reject) => {
    http.once('error', reject)
    http.listen(config.port, resolve)
  })

  return {
    port: http.address().port,
    async stop() {
      for (const call of calls.values()) call.end('server-stopped')
      for (const socket of sockets.clients) socket.terminate()
      http.closeAllConnections()
      await new Promise((resolve) => http.close(resolve))
    },
  }
}

function createPhone(socket) {
  return {
    ended: false,
    send: (message) => socket.send(JSON.stringify(message)),
    sendAudio: (pcm) => socket.send(pcm),
    end(reason) {
      this.ended = true
      this.send({ type: 'ended', reason })
      socket.close(1000)
    },
  }
}

// Interference in Russia can freeze a connection without closing it, so both ends
// need to notice: the browser misses ticks, and the server misses pongs.
function keepAlive(socket, phone, intervalMs) {
  let missed = 0
  socket.on('pong', () => (missed = 0))
  const timer = setInterval(() => {
    if (missed >= 3) return socket.terminate()
    missed += 1
    socket.ping()
    phone.send({ type: 'tick' })
  }, intervalMs)
  socket.on('close', () => clearInterval(timer))
}

// Secrets are looked up by hash so that lookup time says nothing about them.
function indexLinks(lines) {
  const links = new Map()
  for (const line of lines) {
    for (const side of SIDES) links.set(hash(line[side]), { line: line.name, side })
  }
  return links
}

const hash = (secret) => createHash('sha256').update(String(secret)).digest('hex')

function parseMessage(data) {
  try {
    const message = JSON.parse(data)
    return typeof message === 'object' ? message : null
  } catch {
    return null
  }
}

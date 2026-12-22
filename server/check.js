import { randomBytes } from 'node:crypto'

const CHUNK_MS = 100
const CHUNK_BYTES = 4800 // 100 ms of translated audio

// Sends as much data as a call would, both ways, and logs how much got through.
// It exists because some Russian networks freeze foreign connections after about 16 KB.
export function runCheck(socket, phone, { limits, vpn, browser, log }) {
  const startedAt = Date.now()
  let completed = false
  let bytesFromPhone = 0
  let bytesToPhone = 0
  let longestGapMs = 0
  let lastHeardAt = startedAt
  let pingedAt = 0
  let roundTripMs = null
  let report = {}

  socket.on('message', (data, isBinary) => {
    longestGapMs = Math.max(longestGapMs, Date.now() - lastHeardAt)
    lastHeardAt = Date.now()
    if (isBinary) bytesFromPhone += data.length
    else report = readReport(data) ?? report
  })
  socket.on('pong', () => {
    if (pingedAt) roundTripMs = Date.now() - pingedAt
  })
  const pinging = setInterval(() => {
    pingedAt = Date.now()
    socket.ping()
  }, 5000)
  const sending = setInterval(() => {
    phone.sendAudio(randomBytes(CHUNK_BYTES))
    bytesToPhone += CHUNK_BYTES
  }, CHUNK_MS)
  const finishing = setTimeout(() => {
    completed = true
    phone.send({ type: 'done' })
    socket.close(1000)
  }, limits.checkMs)

  phone.send({ type: 'started', seconds: Math.round(limits.checkMs / 1000) })
  socket.on('close', (code) => {
    clearInterval(pinging)
    clearInterval(sending)
    clearTimeout(finishing)
    log({
      event: 'check-finished',
      completed,
      vpn: vpn === 'on' || vpn === 'off' ? vpn : 'unknown',
      seconds: Math.round((Date.now() - startedAt) / 1000),
      bytesToPhone,
      bytesPhoneReceived: report.receivedBytes ?? 0,
      phoneLongestGapMs: report.longestGapMs ?? null,
      bytesFromPhone,
      serverLongestGapMs: Math.max(longestGapMs, Date.now() - lastHeardAt),
      roundTripMs,
      closeCode: code,
      browser: String(browser).slice(0, 200),
    })
  })
}

function readReport(data) {
  try {
    const { type, receivedBytes, longestGapMs } = JSON.parse(data)
    if (type !== 'report') return null
    return { receivedBytes: Number(receivedBytes), longestGapMs: Number(longestGapMs) }
  } catch {
    return null
  }
}

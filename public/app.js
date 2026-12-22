import { PhoneAudio } from './audio.js'
import { Connection } from './connection.js'
import { guessSide, readSecret } from './link.js'
import { STRINGS } from './strings.js'

const $ = (id) => document.getElementById(id)
const secret = readSecret()
const phoneId = crypto.randomUUID() // tells this page apart from another phone on the same side
const LAST_WORDS_MS = 300 // the microphone runs a little behind the speaker

let side = guessSide(secret)
let text = STRINGS[side]
let notice = secret ? '' : text.noLink // shown on the start screen
let noticeHint = ''
let audio = null
let connection = null
let wakeLock = null
let state = 'start' // start, connecting, waiting, active, reconnecting (the other side), lost (us)
let mode = 'hands-free'
let speaking = false // in press-to-talk
let finishing = null // timer that lets the last words through after 'Done'
let chimeWhenJoined = false
let translationWorking = true

const inCall = () => state !== 'start'

// ---- Call ----

async function startCall() {
  setState('connecting')
  translationWorking = true
  chimeWhenJoined = false
  stopSpeaking()
  try {
    audio = await PhoneAudio.open(sendSpeech)
  } catch (error) {
    if (error.name === 'NotAllowedError') return showStart(text.micBlocked, text.micBlockedHint)
    const noMicrophone = ['NotFoundError', 'NotReadableError'].includes(error.name)
    return showStart(noMicrophone ? text.micMissing : text.ended.lost)
  }
  $('transcript').replaceChildren()
  keepAwake()
  connection = new Connection({
    joinMessage: () => ({ secret, phone: phoneId, mode: localStorage.getItem('mode') }),
    onMessage: receive,
    onAudio: (pcm) => audio.play(pcm),
    onLost: () => {
      stopSpeaking()
      setState('lost')
    },
    onGaveUp: () => finishCall('lost'),
  })
}

function sendSpeech(pcm) {
  if (state !== 'active' || audio?.playing) return
  if (mode === 'press-to-talk' && !speaking && !finishing) return
  connection.sendAudio(pcm)
}

function toggleSpeaking() {
  if (speaking) {
    speaking = false
    finishing = setTimeout(() => {
      finishing = null
      connection?.send({ type: 'stop' })
    }, LAST_WORDS_MS)
  } else {
    stopSpeaking()
    speaking = true
    connection.send({ type: 'speak' })
  }
}

function stopSpeaking() {
  speaking = false
  clearTimeout(finishing)
  finishing = null
}

function receive(message) {
  switch (message.type) {
    case 'welcome':
      useSide(message.side)
      $('transcript').replaceChildren()
      message.transcript.forEach(showMessage)
      translationWorking = true
      break
    case 'state':
      if (message.state === 'waiting') chimeWhenJoined = true
      if (message.state === 'active' && chimeWhenJoined) {
        chimeWhenJoined = false
        audio.chime()
      }
      setState(message.state)
      break
    case 'mode':
      if (mode !== message.mode) stopSpeaking()
      mode = message.mode
      break
    case 'transcript':
      showMessage(message.message)
      break
    case 'translation':
      translationWorking = message.working
      break
    case 'ended':
      return finishCall(message.reason)
  }
  render()
}

function finishCall(reason) {
  stopSpeaking()
  connection?.close()
  connection = null
  audio?.close()
  audio = null
  wakeLock?.release()
  wakeLock = null
  // The transcript stays on screen until the next call starts.
  showStart(text.ended[reason] ?? text.ended.lost)
}

async function keepAwake() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen')
  } catch {
    // Not allowed right now, for example in battery saver. The call still works.
  }
}

// ---- Screen ----

function showStart(message, hint = '') {
  notice = message
  noticeHint = hint
  setState('start')
}

function setState(next) {
  state = next
  render()
}

function useSide(next) {
  side = next
  text = STRINGS[side]
}

// What to say for the current situation: [status, hint, mood]
function describe() {
  if (state === 'start') return [notice, noticeHint, '']
  if (state === 'connecting') return [text.connecting, '', '']
  if (state === 'waiting') return [text.waiting, text.waitingHint, '']
  if (state === 'lost') return [text.reconnecting, '', 'trouble']
  if (state === 'reconnecting') return [text.otherReconnecting, '', 'trouble']
  if (!translationWorking) return [text.noTranslation, '', 'trouble']
  if (audio?.playing) return [text.listen, '', 'listen']
  if (mode === 'press-to-talk' && !speaking) return [text.ready, '', '']
  return [text.talk, '', 'talk']
}

function render() {
  const [status, hint, mood] = describe()
  const pressToTalk = state === 'active' && mode === 'press-to-talk'
  document.documentElement.lang = side
  document.body.dataset.screen = state
  document.body.dataset.mood = mood
  setText($('status'), status)
  setText($('hint'), hint)

  const main = $('main')
  main.hidden = !secret || (inCall() && !pressToTalk)
  main.disabled = pressToTalk && !speaking && (audio.playing || !translationWorking)
  main.classList.toggle('speaking', pressToTalk && speaking)
  setText(main, !inCall() ? text.call : speaking ? text.finished : text.pressToTalk)

  $('end').hidden = !inCall() || state === 'connecting'
  setText($('end'), text.end)

  $('transcript').dataset.empty = inCall() ? text.keepOpen : ''

  $('modes').hidden = side !== 'en' || !['active', 'waiting'].includes(state)
  for (const button of $('modes').children) {
    setText(button, STRINGS.en.modes[button.dataset.mode])
    button.setAttribute('aria-pressed', button.dataset.mode === mode)
  }
}

// Leaves unchanged text alone, so screen readers don't repeat it.
function setText(element, value) {
  if (element.textContent !== value) element.textContent = value
}

function showMessage({ id, mine, text: words }) {
  let item = document.getElementById(`message-${id}`)
  if (!item) {
    item = document.createElement('li')
    item.id = `message-${id}`
    item.classList.toggle('mine', mine)
    const who = document.createElement('b')
    who.textContent = mine ? text.mine : text.theirs
    item.append(who, document.createElement('span'))
    $('transcript').prepend(item) // newest on top
  }
  item.lastChild.textContent = words
}

// ---- Events ----

$('main').addEventListener('click', () => {
  if (!inCall()) return startCall()
  toggleSpeaking()
  render()
})

$('end').addEventListener('click', () => {
  connection?.send({ type: 'end' })
  finishCall('hung-up')
})

$('modes').addEventListener('click', ({ target }) => {
  const chosen = target.dataset.mode
  if (!chosen) return
  localStorage.setItem('mode', chosen)
  connection.send({ type: 'mode', mode: chosen })
})

document.addEventListener('visibilitychange', () => {
  if (document.hidden || !audio) return
  audio.resume()
  keepAwake()
})

window.addEventListener('hashchange', () => location.reload())

// Playback ends without an event, so the "speak / listen" status is refreshed regularly.
setInterval(() => state === 'active' && render(), 150)

function linkManifest() {
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.href = `manifest-${side}.webmanifest`
  document.head.append(link)
}

linkManifest()
render()

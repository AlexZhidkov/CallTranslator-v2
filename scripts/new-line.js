// Creates the secrets for a new line. Usage: npm run new-line -- family https://your-app-address
import { randomBytes } from 'node:crypto'

const [name, address = 'http://localhost:8080'] = process.argv.slice(2)
if (!name) {
  console.error('Usage: npm run new-line -- <name> [app address]')
  process.exit(1)
}
const secret = (side) => `${side}-${randomBytes(32).toString('base64url')}`
const line = { name, ru: secret('ru'), en: secret('en') }
const base = address.replace(/\/+$/, '')

console.log(`Add this to the list in LINES:

${JSON.stringify(line)}

Private links. Anyone who has one can use the app, so share them only with that side:

Russian side:  ${base}/#${line.ru}
English side:  ${base}/#${line.en}

Optional connection check for the Russian side:

VPN on:   ${base}/check.html?vpn=on#${line.ru}
VPN off:  ${base}/check.html?vpn=off#${line.ru}`)

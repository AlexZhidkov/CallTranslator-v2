// The private link's secret is in the part of the address after '#', which browsers
// never send to a server. It is remembered so that a home screen icon works too.
export function readSecret() {
  const fromAddress = decodeURIComponent(location.hash.slice(1))
  if (fromAddress) localStorage.setItem('secret', fromAddress)
  return fromAddress || localStorage.getItem('secret')
}

// Only a first guess, used until the server says which side this is.
export function guessSide(secret) {
  if (/^(ru|en)-/.test(secret ?? '')) return secret.slice(0, 2)
  return navigator.language.startsWith('ru') ? 'ru' : 'en'
}

# Relay all audio through one small server

Browsers connect only to our own server, over an ordinary secure WebSocket, and the server talks to Gemini. Gemini isn't offered in Russia, so the Russian side can't connect to it directly, and WebRTC is a riskier bet from Russian networks than normal web traffic. Translation already takes longer than the relay adds.

## Considered options

- **WebRTC with a hosted media service:** lower delay, but another service that must be reachable from Russia, plus far more code.
- **Firebase Hosting for the page:** a second address that must also be reachable, and audio would still need a server.
- **Cloudflare in front, or a Cloudflare tunnel to a home server:** connections through Cloudflare have been cut off in Russia after about 16 KB.

## Consequences

- Calls live in the memory of one server instance, so it can't be scaled out, and a restart ends any call in progress.
- Nothing depends on Cloud Run, so the same server can move to another machine that has a public address.

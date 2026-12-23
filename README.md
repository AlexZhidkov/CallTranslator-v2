# Call Translator

A private voice call between Russian speakers and English speakers. Each side hears and reads the other in its own language.

One small Node.js server serves the page and passes audio between the two phones and [Gemini Live Translate](https://ai.google.dev/gemini-api/docs/live-api/live-translate). There is no database, login or build step, and no speech or transcript is stored by this app.

- Terms used in the code: [GLOSSARY.md](GLOSSARY.md)
- Why it's built this way: [docs/adr](docs/adr)

## Using it

1. Each side opens its own private link in Chrome and taps **Call**. They can save it with **Add to Home screen**.
2. Whoever is first waits. A chime plays when the other side joins.
3. The English side can switch between hands-free and press-to-talk during the call.

Someone who speaks Russian on the English side can just speak Russian. It is passed through.

Keep the page open during a call. Android stops the microphone when it's hidden.

## Running it locally

You need Node.js 22 or newer and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
npm install
cp .env.example .env
npm run new-line -- family     # put the output in .env
npm run dev
```

Open the two links in two separate browser profiles. Use headphones, or the two will hear each other. Phones need an HTTPS address to use the microphone, so test those on the deployed app.

`npm test` needs no key and costs nothing: it runs the real server against a local stand-in for Gemini.

## Deploying to Cloud Run

Choose a project with billing enabled and a [region](https://cloud.google.com/run/docs/locations) where [Gemini is available](https://ai.google.dev/gemini-api/docs/available-regions):

```bash
export PROJECT=your-project-id REGION=asia-southeast1
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com secretmanager.googleapis.com --project $PROJECT
```

Store the two secrets. Each command waits for you to paste the value, then press Enter and Ctrl+D:

```bash
tr -d '\n' | gcloud secrets create gemini-api-key --data-file=- --project $PROJECT
tr -d '\n' | gcloud secrets create lines --data-file=- --project $PROJECT
```

Let the app read them, using a service account that can do nothing else:

```bash
gcloud iam service-accounts create call-translator --project $PROJECT
for SECRET in gemini-api-key lines; do
  gcloud secrets add-iam-policy-binding $SECRET --project $PROJECT \
    --member "serviceAccount:call-translator@$PROJECT.iam.gserviceaccount.com" \
    --role roles/secretmanager.secretAccessor
done
```

Let Google's build service build the app:

```bash
NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
gcloud projects add-iam-policy-binding $PROJECT --condition=None \
  --member "serviceAccount:$NUMBER-compute@developer.gserviceaccount.com" --role roles/run.builder
```

Deploy. Run this again after any change:

```bash
gcloud run deploy call-translator --source . --project $PROJECT --region $REGION \
  --service-account call-translator@$PROJECT.iam.gserviceaccount.com \
  --allow-unauthenticated --min-instances 0 --max-instances 1 --timeout 3600 --memory 512Mi \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest,LINES=lines:latest
```

Keep `--max-instances 1`: calls live in memory, so both sides must reach the same instance.

### Replacing a link or adding a line

Run `npm run new-line`, add a new version of the `lines` secret with the full updated list, and deploy again. Old links stop working once the new version is running.

```bash
tr -d '\n' | gcloud secrets versions add lines --data-file=- --project $PROJECT
```

### Free and paid Gemini

A key from a Google project without billing uses the free tier, where Google may use the audio to improve its products. To move to the paid tier, enable billing for that project or change the key.

## Reading the logs

`gcloud projects list` shows the project ID if you've forgotten it. Times below are in your local time zone.

What happened in recent calls:

```bash
export PROJECT=your-project-id
gcloud logging read 'jsonPayload.event:*' --project $PROJECT --freshness=1d --order=asc \
  --format='table(timestamp.date(tz=LOCAL), jsonPayload.event, jsonPayload.side, jsonPayload.speaker, jsonPayload.mode, jsonPayload.code, jsonPayload.reason)'
```

| Event | Meaning |
|---|---|
| `server-started` | The server started. This is normal after a quiet period or a deploy. |
| `link-rejected` | Someone used a wrong or replaced link. |
| `side-joined` | A side joined, or came back after a drop. |
| `call-started` | Both sides are there. |
| `side-dropped` | A side lost its connection. It has a minute to return. |
| `gemini-closed` | Gemini closed a connection unexpectedly. `speaker` is the side being translated. |
| `call-ended` | The call is over, and `reason` says why. |

How long each phone stayed connected, and how many bytes it sent and received:

```bash
gcloud logging read 'httpRequest.status=101' --project $PROJECT --freshness=1d --order=asc \
  --format='table(timestamp.date(tz=LOCAL), httpRequest.latency, httpRequest.requestSize, httpRequest.responseSize)'
```

Warnings and errors:

```bash
gcloud logging read 'resource.type="cloud_run_revision" AND severity>=WARNING' --project $PROJECT --freshness=1d --order=asc \
  --format='table(timestamp.date(tz=LOCAL), severity, textPayload, httpRequest.status)'
```

For older calls, use a longer period, such as `--freshness=7d`. The logs don't show why a side dropped or how long translations took.

The app logs no speech, transcripts or private links, but Cloud Run's full request logs include IP addresses. Don't paste them into a public issue.

## Checking the connection from Russia (optional)

`npm run new-line` also prints two check links. The page sends about two minutes of call-sized data both ways and writes the result to the server log:

```bash
gcloud logging read 'jsonPayload.event="check-finished"' --project $PROJECT --limit 5
```

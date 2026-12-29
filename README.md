# AURA V9

AURA V9 is an Android-app-first personal AI assistant. The repository contains the app's local UI assets and a Node.js/Express API backend. The backend is not intended to host a separate public website.

## Current features
- Login-only access by default (bcrypt password hashing); registration stays closed unless `AURA_ALLOW_REGISTRATION=true` is explicitly set in private host settings.
- Chat history and new-chat controls.
- AI provider configuration through server environment variables.
- Language-matching instructions for Tamil, Tanglish, English, Hindi, Telugu, Malayalam, Kannada and other languages supported by the chosen model.
- Browser/native speech input/output and a two-way **Better Call** in-app AI voice conversation (not a phone-network call).
- Image-generation API endpoint with server-side quotas: Free 3/day; ₹79 plan 10/month; ₹199 plan 20/month; ₹500 plan 50/month. Actual generation requires `HF_TOKEN`.
- PDF text extraction in the browser (PDF.js); the user explicitly chooses when to send extracted text to AURA.
- Video transcript helper: user supplies captions/transcript for AURA to analyse.
- PWA manifest, icon and basic static-shell service worker.
- AURA visual effects and music search shortcuts.

## Run locally
1. Install Node.js.
2. Run `npm install`.
3. Copy `.env.example` values into your local environment (do not commit real secrets).
4. Configure `OPENAI_API_KEY`, `OPENAI_MODEL`, and optionally `OPENAI_BASE_URL`.
5. Configure `HF_TOKEN` for image generation and optionally `HF_IMAGE_MODEL`.
6. For Ollama on a separate host, set `OLLAMA_URL` to its reachable HTTPS endpoint.
5. Run `npm start`.
6. Open `http://localhost:3000`.

If no cloud API key is configured, chat uses Ollama only when `OLLAMA_URL` points to a reachable Ollama server. A cloud host cannot reach Ollama running on your phone or personal laptop via `127.0.0.1`.

## Deploy
- Build command: `npm install`
- Start command: `npm start`
- Set provider credentials only in the host's private environment-variable settings.
- Open `/api/test` to check that the server responds.

## Important limitations before public launch
- This is still a prototype and needs a production security review, persistent managed database, stronger abuse controls, and testing before public launch.
- User and conversation data currently lives in `aura-data.json`. Use a managed database and persistent storage before relying on long-term history.
- Better Call uses native/browser speech recognition and speech synthesis for an in-app AI voice conversation. It is not a normal telephone call.
- PDF.js extracts selectable text from PDFs. Scanned/image-only PDFs need OCR and are not supported by this reader yet. Up to 80 pages and 18,000 characters are sent when the user chooses Ask AURA.
- Video analysis currently uses transcript/captions pasted by the user. AURA does not automatically retrieve YouTube captions or analyse arbitrary video streams.
- Background 'Hey Aura' wake-word service is not implemented. It requires an explicit opt-in native Android foreground microphone service and wake-word engine/key. Always-on listening must show a persistent notification and be stoppable by the user.
- Paid image plan prices/limits are defined, but payment checkout and subscription activation are not configured. Paid entitlements must not be enabled until a compliant payment provider and verified webhook are configured by the account owner/guardian.
- Real telephone-network calling is not implemented. It requires a telephony provider, verified caller identity, user consent, and provider credentials; the current Better Call is app-only voice chat.
- Features have not been certified through a production security audit or full Android device test.

## Privacy
Do not upload confidential documents or sensitive personal information until the production-security and data-storage limitations above are addressed.

## Android APK build (prepared)

The repository includes a Capacitor configuration and a manual GitHub Actions workflow at **Actions → Build AURA V9 Android APK → Run workflow**. The app UI is packaged inside the APK; no public website or website domain is required. The app still needs an HTTPS API backend for account login, chat and saved history.

1. Enter the HTTPS URL of the deployed AURA V9 **API backend** (not a website URL) when starting the workflow.
2. Wait for the Android build to finish.
3. Open the workflow run and download the `AURA-V9-Android-debug` artifact.
4. Extract the artifact ZIP to obtain `app-debug.apk`.

The workflow packages the app's local UI files into the Android APK and routes `/api/*` requests to the backend URL supplied at build time. A real deployed HTTPS API backend is required for online AI features; do not use a guessed or expired URL. The Express server responds as an API service and no longer serves the app's HTML pages as a website.

This produces a **debug/testing APK**, not a Play Store release. A signed release build, native microphone/wake-word service, floating overlay, contacts integration and full device testing are separate tasks. Browser Speech Recognition may not be available in Android WebView, so Better Call must be tested and may need a native speech plugin.

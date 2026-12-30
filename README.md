# AURA V9

AURA V9 is an Android-app-first personal AI assistant with a Node.js/Express API backend.

## Current implementation
- Login-only access by default with bcrypt password hashing; public registration is closed unless explicitly enabled by a private server setting.
- AI chat with OpenAI-compatible Chat Completions API support through private server environment variables, plus optional Ollama fallback.
- Language-matching instructions for Tamil, Tanglish, English, Hindi, Telugu, Malayalam, Kannada and other model-supported languages.
- Chat history, new-chat and clear-history controls.
- Better Call in-app voice conversation using native Android speech recognition when available, with browser speech fallback. It is not a telephone-network call.
- PDF.js text extraction plus on-device Tesseract OCR fallback for scanned pages; extracted text is sent only when the user chooses Ask AURA.
- SQLite-backed application data store with one-time migration from the legacy JSON file; attach a persistent Render disk and set `AURA_DATA_DIR=/var/data` to survive redeploys.
- Dragon/Aurora visual effects and music search shortcuts.
- Image generation has been intentionally removed from the product.

## Configure the AI backend
1. Install Node.js and run `npm install`.
2. Set `OPENAI_API_KEY` in the hosting provider's private environment-variable settings. Never place the key in Android app files, GitHub commits, or chat messages.
3. Optionally set `OPENAI_MODEL` (default: `gpt-4o-mini`) and `OPENAI_BASE_URL` (default: `https://api.openai.com/v1`).
4. Optionally configure `OLLAMA_URL` and `OLLAMA_MODEL` for a reachable Ollama server.
5. Run `npm start`; check `/api/test` and authenticated `/api/features/status`.

A hosted backend cannot reach Ollama running on a user's phone or laptop through localhost. OpenAI API billing is separate from a ChatGPT subscription.

## Android APK
The GitHub Actions workflow **Build AURA V9 Android APK** builds a debug/testing APK. It packages the local app UI and routes API calls to the HTTPS backend URL supplied to the workflow. Download the `AURA-V9-Android-debug` artifact and extract `app-debug.apk`.

A debug APK is not a signed production release. A signed release requires a properly protected signing key and release build configuration.

## Known limitations — do not treat as completed
- The background “Hey Aura” wake-word service and floating popup are not implemented. Always-on listening is not enabled without an explicit, user-visible native foreground microphone service and Android permission/notification review. They require a native Android foreground microphone service, explicit user permission, persistent notification, clear stop control, and Android background-policy testing.
- Better Call requires real-device microphone, recognition, and speech-output testing; availability depends on Android speech services and device configuration.
- OCR runs on the device/browser, needs the Tesseract CDN and language data to load, and is limited to the first 20 PDF pages per import. Recognition quality depends on scan clarity and language.
- SQLite is persistent only when its directory is on durable storage. On Render, attach a persistent disk mounted at `/var/data` and set `AURA_DATA_DIR=/var/data`; without that, the host filesystem may be ephemeral.
- Data currently uses local JSON-file storage. It is not a managed, multi-instance production database and may be lost on ephemeral hosting. Persistent managed storage is required before public launch.
- Real telephone-network calling is not implemented. Better Call is in-app voice chat only.
- A basic source-level hardening pass is included (security headers, smaller JSON body limit, chat throttling, input length limit, and provider timeout), but this is not a professional production security audit.
- Better Call and OCR still require real-device testing. A successful CI APK build does not prove runtime behavior on a physical phone.
- OpenAI API credentials, billing, and hosting configuration must be supplied and managed by the account owner/guardian. Do not share API keys.

## Privacy
Avoid uploading confidential documents or sensitive personal information until persistent storage, security review, and deployment controls have been completed.

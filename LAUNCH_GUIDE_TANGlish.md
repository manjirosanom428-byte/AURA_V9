# AURA V9 — Website + Android launch guide (Tanglish)

## Ippo project-la irukkura improvements
- PWA manifest + AURA V9 SVG icon.
- Service worker static page cache; API requests offline cache pannaadhu.
- AI backend supports a cloud OpenAI-compatible chat-completions API through server environment variables, with local Ollama fallback.
- Browser-based Better Call two-way AI voice conversation prototype (Chrome/Web Speech API + microphone permission).
- PDF text extraction and explanation; up to 80 pages / 18,000 characters, selectable-text PDFs only.
- Video transcript helper: paste captions/transcript and ask AURA to explain or summarise.
- Hollow Purple overlay exists in the chat UI; this is a visual effect, not a real AI model feature.

## Website deploy (phone browser)
1. ZIP extract panni project files-ai GitHub repo `AURA_V9`-la upload/update pannu.
2. GitHub-la `.env`, real API keys, `aura-data.json`, passwords upload panna koodadhu. `.env.example` template mattum safe.
3. Render dashboard → New + → Web Service → GitHub repo connect.
4. Build command: `npm install`; Start command: `npm start`.
5. Render Environment settings-la `OPENAI_API_KEY` add pannu; `OPENAI_MODEL` = `gpt-4o-mini` (or account-ku available-aana compatible model), `OPENAI_BASE_URL` = `https://api.openai.com/v1`. API key-ku billing/usage limits provider side-la configure pannu. Key-ai chat-la share pannaadhe.
6. Deploy aana URL-la `/api/test` open panni `AURA V9 API is working!` varudha paaru. App-la register/login test pannu; then chat test pannu.

## Login setup (important)
- Vercel serves the frontend; browser API requests are routed to the Render backend at `https://aura-v9-2.onrender.com`.
- In Render → Environment, set `AURA_ADMIN_USERNAME` and `AURA_ADMIN_PASSWORD` privately to create the first login account on startup. Use a unique password of 8–128 characters. Never commit or share this password.
- Set `OPENAI_API_KEY` privately in Render to enable cloud AI replies. The login can work without this key, but chat will not work until an AI provider is configured.
- Keep the Render persistent disk mounted at `/var/data` and set `AURA_DATA_DIR=/var/data` so account and chat data survive restarts.
- Vercel deployment protection is a separate dashboard setting; set production deployment protection to public if users should open the app without a Vercel team login.

## Data persistence / security caveats
- Current app stores users/conversations in `aura-data.json`; Render filesystem may reset across deploy/restarts unless persistent disk configured. For real users, move to managed database before relying on history.
- Current auth flow is a prototype, not production-grade session security. Do not use sensitive/private data. Add secure sessions, rate limiting, validation, CSRF protections where appropriate, and database migration before public launch.
- If no `OPENAI_API_KEY` is set, server falls back to Ollama at `127.0.0.1:11434`; on cloud that usually fails unless Ollama is hosted on the same machine. Set the cloud provider variables for hosted chat.

## Install website on Android
1. Website must be deployed over HTTPS.
2. Android Chrome-la site URL open pannu → menu (⋮) → `Install app` / `Add to Home screen` if offered.
3. Idhu PWA/home-screen app. Signed native APK illa; offline mode-la AI/API work aagaadhu.

## Native Android APK
- This ZIP still does not contain a completed native Android APK or Android Studio project. APK build requires a separate Capacitor/native Android project and Android build tooling (or a trusted cloud build service), followed by device testing and signing.
- Native background wake-word, contacts permission + call flow, confirmed call-connection detection, Quick Settings tile, and native call controls require native Android implementation and user-granted permissions. They are NOT implemented by this web/PWA update.

## Not yet complete
Native Android APK and Android Studio/Capacitor project; always-on wake word/background listening; floating overlay; real contact lookup and confirmed telephone-call connection status; Android Quick Settings tile; OCR for scanned PDFs; automatic YouTube caption retrieval/video stream analysis; durable database and secure production sessions. These require native code or additional services, permissions, deployment configuration, and device testing.

## Current feature limits
- Better Call is an AI voice conversation in a supported browser, not a phone call. It needs HTTPS, microphone permission, and browser Speech Recognition support. Auto language selection is approximate.
- PDF reader extracts selectable text locally in the browser; scanned/image-only PDFs need OCR. The extracted text is sent only after the user taps Ask AURA.
- Video helper analyses transcript/captions that the user pastes; it does not automatically fetch YouTube captions.
- Current login/API authorization and JSON-file storage are prototype-grade. Do not use sensitive data or publicly launch until secure sessions, authorization, rate limiting and durable database storage are implemented.

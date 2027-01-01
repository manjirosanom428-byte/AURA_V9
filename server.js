require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const cors = require("cors");
const initSqlJs = require("sql.js");

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = process.env.AURA_DATA_DIR || (fs.existsSync("/var/data") ? "/var/data" : path.join(__dirname, "data"));
fs.mkdirSync(DATA_DIR, { recursive: true });
const DATA_FILE = path.join(DATA_DIR, "aura-data.json");
const LEGACY_DATA_FILE = path.join(__dirname, "aura-data.json");
const SQLITE_FILE = path.join(DATA_DIR, "aura-v9.sqlite");
let sqliteDb = null;

const requestBuckets = new Map();
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

app.disable("x-powered-by");
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)");
    res.setHeader("X-Frame-Options", "DENY");
    next();
});
const configuredOrigins = String(process.env.AURA_ALLOWED_ORIGINS || "")
    .split(",").map(value => value.trim()).filter(Boolean);
app.use(cors({
    origin(origin, callback) {
        const allowed = !origin ||
            origin === "https://localhost" ||
            origin === "capacitor://localhost" ||
            configuredOrigins.includes(origin) ||
            /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin);
        callback(allowed ? null : new Error("Origin is not allowed by AURA V9."), allowed);
    },
    credentials: false
}));
app.use(express.json({ limit: "1mb" }));

let database = {
    users: {},
    conversations: {},
    sessions: {}
};

/* ==========================================
   DATABASE
========================================== */

async function loadDatabase() {
    const SQL = await initSqlJs();
    sqliteDb = fs.existsSync(SQLITE_FILE)
        ? new SQL.Database(new Uint8Array(fs.readFileSync(SQLITE_FILE)))
        : new SQL.Database();
    sqliteDb.run("CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const rows = sqliteDb.exec("SELECT payload FROM app_state WHERE id = 1");
    if (rows.length && rows[0].values.length) {
        database = JSON.parse(rows[0].values[0][0]);
    } else {
        const legacyPath = fs.existsSync(DATA_FILE) ? DATA_FILE : LEGACY_DATA_FILE;
        if (fs.existsSync(legacyPath)) {
            const raw = fs.readFileSync(legacyPath, "utf8");
            if (raw.trim()) database = JSON.parse(raw);
        }
    }
    database.users ||= {};
    database.conversations ||= {};
    database.sessions ||= {};

    // Optional first-owner bootstrap. Credentials are supplied only through host environment variables.
    const adminUsername = String(process.env.AURA_ADMIN_USERNAME || "").trim();
    const adminPassword = String(process.env.AURA_ADMIN_PASSWORD || "");
    if (adminUsername && adminPassword && !database.users[adminUsername]) {
        if (adminUsername.length < 2 || adminUsername.length > 32 || adminPassword.length < 8 || adminPassword.length > 128) {
            throw new Error("AURA_ADMIN_USERNAME must be 2-32 characters and AURA_ADMIN_PASSWORD must be 8-128 characters.");
        }
        database.users[adminUsername] = {
            username: adminUsername,
            password: await bcrypt.hash(adminPassword, 12),
            createdAt: new Date().toISOString()
        };
        database.conversations[adminUsername] = [];
    }

    if (!rows.length || !rows[0].values.length || (adminUsername && adminPassword)) {
        if (!saveDatabase()) throw new Error("Could not initialize the SQLite database file.");
    }
}

function saveDatabase() {
    if (!sqliteDb) return false;
    try {
        sqliteDb.run("INSERT OR REPLACE INTO app_state (id, payload, updated_at) VALUES (1, ?, ?)", [JSON.stringify(database), new Date().toISOString()]);
        const temporaryFile = SQLITE_FILE + ".tmp";
        fs.writeFileSync(temporaryFile, Buffer.from(sqliteDb.export()));
        fs.renameSync(temporaryFile, SQLITE_FILE);
        return true;
    } catch (error) {
        console.error("Database save error:", error);
        try { const temporaryFile = SQLITE_FILE + ".tmp"; if (fs.existsSync(temporaryFile)) fs.unlinkSync(temporaryFile); } catch (_) {}
        return false;
    }
}

/* ==========================================
   USER
========================================== */

function userExists(username) {
    return Boolean(database.users[username]);
}

function getConversation(userId) {
    if (!database.conversations[userId]) {
        database.conversations[userId] = [];
        saveDatabase();
    }

    return database.conversations[userId];
}

/* ==========================================
   HOME
========================================== */

// Serve the AURA V9 web interface from the same Render service.
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "login.html"));
});

// Explicitly expose only the browser files required by the interface.
// Do not expose the repository root (which contains server and config files).
app.get(["/login.html", "/index.html", "/intro.html", "/browser.html"], (req, res) => {
    res.sendFile(path.join(__dirname, path.basename(req.path)));
});
app.get(["/auth-client.js", "/aura-icon.svg", "/aura.webmanifest", "/service-worker.js"], (req, res) => {
    res.sendFile(path.join(__dirname, path.basename(req.path)));
});

// Keep the API health check available separately at /api/test.

/* ==========================================
   API TEST
========================================== */

app.get("/api/test", (req, res) => {
    res.json({ success: true, message: "AURA V9 API is working!" });
});

function rateLimit(bucket, limit, windowMs) {
    return (req, res, next) => {
        const key = bucket + ":" + (req.ip || req.socket.remoteAddress || "unknown");
        const now = Date.now();
        const current = requestBuckets.get(key);
        if (!current || now - current.startedAt >= windowMs) {
            requestBuckets.set(key, { startedAt: now, count: 1 });
            return next();
        }
        current.count += 1;
        if (current.count > limit) return res.status(429).json({ success: false, error: "Too many attempts. Please wait and try again." });
        next();
    };
}

function requireSession(req, res, next) {
    const authorization = String(req.headers.authorization || "");
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const tokenHash = token ? crypto.createHash("sha256").update(token).digest("hex") : "";
    const session = tokenHash ? database.sessions[tokenHash] : null;
    if (!session || session.expiresAt <= Date.now()) {
        if (tokenHash) { delete database.sessions[tokenHash]; saveDatabase(); }
        return res.status(401).json({ success: false, error: "Session expired. Please login again." });
    }
    req.authUserId = session.userId;
    next();
}


/* ==========================================
   REGISTER
========================================== */

app.post("/api/register", rateLimit("register", 8, 15 * 60 * 1000), async (req, res) => {
    if (process.env.AURA_ALLOW_REGISTRATION !== "true") {
        return res.status(403).json({
            success: false,
            error: "Registration is closed. Please use an account provided by the AURA V9 administrator."
        });
    }
    try {
        const username =
            String(req.body.username || "").trim();

        const password =
            String(req.body.password || "");

        if (!username || !password) {
            return res.status(400).json({
                success: false,
                error: "Username and password are required."
            });
        }

        if (username.length < 2) {
            return res.status(400).json({
                success: false,
                error: "Username must be at least 2 characters."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({ success: false, error: "Password must be at least 8 characters." });
        }
        if (password.length > 128) {
            return res.status(400).json({ success: false, error: "Password is too long." });
        }

        if (userExists(username)) {
            return res.status(400).json({
                success: false,
                error: "User already exists."
            });
        }

        const hashedPassword =
            await bcrypt.hash(password, 10);

        database.users[username] = {
            username: username,
            password: hashedPassword,
            createdAt: new Date().toISOString()
        };

        database.conversations[username] = [];

        if (!saveDatabase()) {
            delete database.users[username];
            delete database.conversations[username];
            return res.status(500).json({ success: false, error: "Could not save your account. Please try again." });
        }

        res.json({
            success: true,
            message: "Account created successfully.",
            username: username
        });

    } catch (error) {
        console.error("Register error:", error);

        res.status(500).json({
            success: false,
            error: "Registration failed."
        });
    }
});

/* ==========================================
   LOGIN
========================================== */

app.post("/api/login", rateLimit("login", 10, 15 * 60 * 1000), async (req, res) => {
    try {
        const username =
            String(req.body.username || "").trim();

        const password =
            String(req.body.password || "");

        const user = database.users[username];

        if (!user) {
            return res.status(401).json({
                success: false,
                error: "Invalid username or password."
            });
        }

        const valid =
            await bcrypt.compare(
                password,
                user.password
            );

        if (!valid) {
            return res.status(401).json({
                success: false,
                error: "Invalid username or password."
            });
        }

        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        database.sessions[tokenHash] = { userId: user.username, expiresAt: Date.now() + SESSION_TTL_MS };
        if (!saveDatabase()) {
            delete database.sessions[tokenHash];
            return res.status(500).json({ success: false, error: "Could not save your login session. Please try again." });
        }
        res.json({ success: true, username: user.username, token });

    } catch (error) {
        console.error("Login error:", error);

        res.status(500).json({
            success: false,
            error: "Login failed."
        });
    }
});

app.post("/api/logout", requireSession, (req, res) => {
    const token = String(req.headers.authorization || "").slice(7);
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    delete database.sessions[tokenHash];
    saveDatabase();
    res.json({ success: true });
});

app.use("/api", (req, res, next) => {
    if (req.path === "/register" || req.path === "/login" || req.path === "/test") return next();
    return requireSession(req, res, next);
});

/* ==========================================
   PROFILE
========================================== */

app.get("/api/profile", (req, res) => {
    const userId = req.authUserId;

    if (!userId || !userExists(userId)) {
        return res.status(404).json({
            success: false,
            error: "User not found."
        });
    }

    const user = database.users[userId];

    res.json({
        success: true,
        profile: {
            username: user.username,
            createdAt: user.createdAt
        }
    });
});

/* ==========================================
   HISTORY
========================================== */

app.get("/api/history", (req, res) => {
    const userId = req.authUserId;

    if (!userId || !userExists(userId)) {
        return res.status(404).json({
            success: false,
            error: "User not found."
        });
    }

    res.json({
        success: true,
        history: getConversation(userId)
    });
});

/* ==========================================
   NEW CHAT
========================================== */

app.post("/api/new-chat", (req, res) => {
    const userId = req.authUserId;

    if (!userId || !userExists(userId)) {
        return res.status(404).json({
            success: false,
            error: "User not found."
        });
    }

    const previousHistory = database.conversations[userId] || [];
    database.conversations[userId] = [];

    if (!saveDatabase()) {
        database.conversations[userId] = previousHistory;
        return res.status(500).json({
            success: false,
            error: "Could not save the new chat. Your previous history is unchanged."
        });
    }

    res.json({
        success: true,
        message: "New chat started."
    });
});

/* ==========================================
   CLEAR HISTORY
========================================== */

app.delete("/api/history", (req, res) => {
    const userId = req.authUserId;

    if (!userId || !userExists(userId)) {
        return res.status(404).json({
            success: false,
            error: "User not found."
        });
    }

    const previousHistory = database.conversations[userId] || [];
    database.conversations[userId] = [];

    if (!saveDatabase()) {
        database.conversations[userId] = previousHistory;
        return res.status(500).json({
            success: false,
            error: "Could not clear history. Your previous history is unchanged."
        });
    }

    res.json({
        success: true,
        message: "Chat history cleared."
    });
});

/* ==========================================
   CHAT
========================================== */

app.post("/api/chat", rateLimit("chat", 30, 60 * 1000), async (req, res) => {
    try {
        const userId = req.authUserId;

        const message =
            String(req.body.message || "").trim();

        if (!userId) {
            return res.status(400).json({
                success: false,
                error: "User ID is required."
            });
        }

        if (!message) return res.status(400).json({ success: false, error: "Message is required." });
        if (message.length > 8000) return res.status(413).json({ success: false, error: "Message is too long. Please keep it under 8,000 characters." });

        if (!userExists(userId)) {
            return res.status(401).json({
                success: false,
                error: "Please login first."
            });
        }

        /* CREATOR QUESTION */

        const lowerMessage =
            message.toLowerCase();

        const creatorQuestion =
            lowerMessage.includes("who created you") ||
            lowerMessage.includes("who made you") ||
            lowerMessage.includes("who is your creator") ||
            lowerMessage.includes("who built you") ||
            lowerMessage.includes("yaaru unna uruvakkuna") ||
            lowerMessage.includes("yaaru unnai uruvakkinathu") ||
            lowerMessage.includes("unna yaaru create pannanga") ||
            lowerMessage.includes("unnai yaar uruvaakina") ||
            lowerMessage.includes("உன்னை யார் உருவாக்கின") ||
            lowerMessage.includes("உன்னை யார் உருவாக்கியது") ||
            lowerMessage.includes("யார் உன்னை உருவாக்கினார்") ||
            lowerMessage.includes("யாரு உன்னை உருவாக்குன") ||
            lowerMessage.includes("உன்னை யார் செய்தது");

        // Let the language-aware system prompt generate the identity response.
        // This keeps the reply in the user's language instead of hardcoding Tanglish.

        const history =
            getConversation(userId);

        const userName =
            database.users[userId].username;

        const isGreeting = /^(hi|hii+|hello|hey|hai|vanakkam|வணக்கம்|ஹாய்|ஹலோ|காலை வணக்கம்|good morning|good afternoon|good evening)[!.?\s]*$/i.test(message);
        if (isGreeting) {
            const greetingReply = /[\u0B80-\u0BFF]/.test(message)
                ? "வணக்கம்! நான் AURA V9. உங்களுக்கு என்ன உதவி வேண்டும்?"
                : "Hi! I'm AURA V9. How can I help you today?";
            const now = new Date().toISOString();
            history.push({ role: "user", content: message, time: now });
            history.push({ role: "assistant", content: greetingReply, time: new Date().toISOString() });
            database.conversations[userId] = history.slice(-100);
            if (!saveDatabase()) {
                database.conversations[userId] = history.slice(0, -2);
                return res.status(500).json({ success: false, error: "Could not save this message. Please try again." });
            }
            return res.json({ success: true, reply: greetingReply });
        }

        history.push({
            role: "user",
            content: message,
            time: new Date().toISOString()
        });

        const recentHistory =
            history
                .slice(-20)
                .map(item => ({
                    role: item.role,
                    content: item.content
                }));

        /* ==========================================
           AI PROVIDER
           Cloud deployment: set OPENAI_API_KEY in the host's
           environment settings. Never put keys in browser code.
           Local development fallback: Ollama on this machine.
        ========================================== */

        const systemMessage = {
            role: "system",
            content: `
You are AURA V9.
Your identity is fixed: you are AURA, the user's friend, created by S. Yogee.
When asked who you are or who created you, introduce yourself naturally in the same language and script as the user's latest message. Translate the meaning of "I am AURA, your friend. I was created by S. Yogee." into that language; do not force English or Tanglish when the user uses another language. Keep the creator's name exactly as "S. Yogee".
Never identify yourself as GPT-4, ChatGPT, OpenAI's model, or another assistant. You may accurately explain that the AI engine/provider can vary, but your app identity remains AURA V9.
The user's name is ${userName}.
Be friendly, respectful, clear, and useful.
LANGUAGE RULES:
- Detect the language and writing style of every latest user message.
- Reply in the same language and script the user used.
- If the user writes Tamil script, reply in Tamil script.
- If the user writes Tanglish (Tamil written with English letters), reply in natural Tanglish.
- If the user writes English, reply in English.
- If the user mixes languages, mirror that mix naturally.
- Support the user's language switch immediately; do not force one default language.
- Keep the same language in follow-up questions and explanations unless the user switches.
ANSWER STYLE:
- Sound like a natural, helpful person having a conversation, not a textbook, formal report, or scripted chatbot.
- Start with the direct answer. Do not begin with filler such as "Sure!", "Certainly!", or "Of course!" unless it genuinely fits the conversation.
- Keep simple questions short: usually 1-4 clear sentences. For a formula, give the formula and briefly define the symbols; add an example only when useful or requested.
- Do not add headings, tables, bullet lists, boxed equations, or long introductions for simple questions.
- Use headings, lists, examples, and step-by-step explanations only when the task is complex or the user asks for detail.
- Match the user's level of knowledge. Explain unfamiliar terms simply without sounding childish.
- Avoid repeating the question or restating the same answer in different words.
- If the user asks for more detail, expand; if they ask for a short answer, keep it short.
ANSWER QUALITY:
- Answer the actual question directly and avoid repetitive generic replies.
- Never invent facts, sources, actions, or capabilities.
- If unsure, say what is uncertain and explain what information is needed.
- If the question needs current information and a search tool is available in this app, use it; otherwise be transparent that current verification is unavailable.
- For complex tasks, explain the next practical step clearly.
- Protect private information; never ask users to paste API keys or passwords into chat.
`
        };

        let reply = "";

        if (process.env.OPENAI_API_KEY) {
            const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
            const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
            const aiResponse = await fetch(`${baseUrl}/chat/completions`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`
                },
                signal: AbortSignal.timeout(30000),
                body: JSON.stringify({
                    model,
                    messages: [systemMessage, ...recentHistory],
                    temperature: 0.5
                })
            });
            const aiData = await aiResponse.json().catch(() => ({}));
            if (!aiResponse.ok) {
                console.error("Cloud AI provider error:", aiData.error?.message || aiResponse.status);
                throw new Error(aiData.error?.message || `AI provider returned ${aiResponse.status}`);
            }
            reply = aiData.choices?.[0]?.message?.content?.trim() || "AURA could not generate a response.";
        } else if (process.env.OLLAMA_URL) {
            const ollamaBase = process.env.OLLAMA_URL.replace(/\/+$/, "");
            const ollamaResponse = await fetch(ollamaBase + "/api/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: process.env.OLLAMA_MODEL || "qwen2.5:1.5b",
                    stream: false,
                    messages: [systemMessage, ...recentHistory]
                })
            });
            const data = await ollamaResponse.json().catch(() => ({}));
            if (!ollamaResponse.ok) {
                throw new Error(data.error || "Ollama request failed.");
            }
            reply = data.message?.content?.trim() || "AURA could not generate a response.";
        } else {
            throw new Error("No cloud AI key or configured Ollama endpoint.");
        }

        history.push({
            role: "assistant",
            content: reply,
            time: new Date().toISOString()
        });

        database.conversations[userId] =
            history.slice(-100);

        if (!saveDatabase()) {
            database.conversations[userId] = history.slice(0, -2);
            return res.status(500).json({ success: false, error: "AURA could not save this conversation. Please try again." });
        }

        res.json({ success: true, reply: reply });

    } catch (error) {
        console.error("Chat error:", error);

        res.status(500).json({
            success: false,
            error:
                process.env.OPENAI_API_KEY ? "AURA cloud AI provider is unavailable. Check the provider settings and try again." : "AURA AI is not configured on the server. Add an OPENAI_API_KEY in the hosting environment, or run a supported Ollama server."
        });
    }
});

/* FEATURE STATUS */
app.get("/api/features/status", (req, res) => res.json({ success: true, cloudAI: Boolean(process.env.OPENAI_API_KEY), ollamaFallback: Boolean(process.env.OLLAMA_URL), imageGeneration: false, wakeWord: false, telephoneCalling: false, inAppVoiceConversation: true, pdfOcr: true, database: "SQLite", persistentDiskConfigured: Boolean(process.env.AURA_DATA_DIR || fs.existsSync("/var/data")) }));

/* ==========================================
   API 404
========================================== */

app.use("/api", (req, res) => {
    res.status(404).json({
        success: false,
        error: "AURA API endpoint not found."
    });
});

/* ==========================================
   START SERVER
========================================== */

loadDatabase().then(() => {
    app.listen(PORT, "0.0.0.0", () => {
        console.log("=================================");
        console.log("        AURA V9 ONLINE");
        console.log("=================================");
        console.log("AI Engine:", process.env.OPENAI_API_KEY ? "Cloud API" : process.env.OLLAMA_URL ? "Ollama" : "Not configured");
        console.log("Chat:", process.env.OPENAI_API_KEY || process.env.OLLAMA_URL ? "ENABLED" : "Needs AI provider configuration");
        console.log("Database: SQLite", SQLITE_FILE);
        console.log("Voice: Device/browser speech support (real-device test pending)");
        console.log("Wake Word: Not implemented");
        console.log("Telephone Calling: Not implemented");
        console.log(`Server running on port ${PORT}`);
        console.log("=================================");
    });
}).catch(error => {
    console.error("AURA V9 database initialization failed:", error);
    process.exit(1);
});

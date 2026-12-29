require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = process.env.AURA_DATA_DIR || __dirname;
fs.mkdirSync(DATA_DIR, { recursive: true });
const DATA_FILE = path.join(DATA_DIR, "aura-data.json");

const requestBuckets = new Map();
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

app.use(cors({ origin: ["https://localhost", "capacitor://localhost"], credentials: true }));
app.use(express.json({ limit: "10mb" }));

let database = {
    users: {},
    conversations: {},
    sessions: {}
};

/* ==========================================
   DATABASE
========================================== */

function loadDatabase() {
    try {
        if (fs.existsSync(DATA_FILE)) {
            const raw = fs.readFileSync(DATA_FILE, "utf8");

            if (raw.trim()) {
                database = JSON.parse(raw);
            }
        }

        database.users ||= {};
        database.conversations ||= {};
        database.sessions ||= {};
    } catch (error) {
        console.error("Database load error:", error);

        database = {
            users: {},
            conversations: {},
            sessions: {}
        };
    }
}

function saveDatabase() {
    const temporaryFile = DATA_FILE + ".tmp";
    try {
        fs.writeFileSync(temporaryFile, JSON.stringify(database, null, 2), "utf8");
        fs.renameSync(temporaryFile, DATA_FILE);
        return true;
    } catch (error) {
        console.error("Database save error:", error);
        try { if (fs.existsSync(temporaryFile)) fs.unlinkSync(temporaryFile); } catch (_) {}
        return false;
    }
}

loadDatabase();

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

app.get("/", (req, res) => {
    res.json({
        success: true,
        service: "AURA V9 API",
        message: "AURA V9 Android app backend is online."
    });
});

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
    // AURA V9 is login-only by default. Enable public registration explicitly
    // only during a controlled onboarding window using a private host setting.
    if (process.env.AURA_ALLOW_REGISTRATION !== "true") {
        return res.status(403).json({
            success: false,
            error: "Registration is closed. Please use your existing AURA V9 login."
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

app.post("/api/chat", async (req, res) => {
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

        if (!message) {
            return res.status(400).json({
                success: false,
                error: "Message is required."
            });
        }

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
            lowerMessage.includes("who is your creator");

        if (creatorQuestion) {
            return res.json({
                success: true,
                reply: "S. Yogee created me."
            });
        }

        const history =
            getConversation(userId);

        const userName =
            database.users[userId].username;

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
You are AURA V9, the user's personal AI assistant.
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
                body: JSON.stringify({
                    model,
                    messages: [systemMessage, ...recentHistory],
                    temperature: 0.7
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

        saveDatabase();

        res.json({
            success: true,
            reply: reply
        });

    } catch (error) {
        console.error("Chat error:", error);

        res.status(500).json({
            success: false,
            error:
                process.env.OPENAI_API_KEY ? "AURA cloud AI provider is unavailable. Check the provider settings and try again." : "AURA AI is not configured on the server. Add an OPENAI_API_KEY in the hosting environment, or run a supported Ollama server."
        });
    }
});

/* IMAGE GENERATION AND SERVER-SIDE QUOTAS */
const IMAGE_PLANS = { free:{label:'Free',priceINR:0,limit:3,period:'day'}, starter:{label:'Starter',priceINR:79,limit:10,period:'month'}, plus:{label:'Plus',priceINR:199,limit:20,period:'month'}, pro:{label:'Pro',priceINR:500,limit:50,period:'month'} };
function getImagePlan(user){const s=user.subscription||{};return s.status==='active'&&IMAGE_PLANS[s.plan]&&s.plan!=='free'?s.plan:'free';}
function getImageUsage(user){const planKey=getImagePlan(user),plan=IMAGE_PLANS[planKey],now=new Date(),localParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now),localDate=Object.fromEntries(localParts.map(p=>[p.type,p.value])),periodKey=plan.period==='day'?localDate.year+'-'+localDate.month+'-'+localDate.day:localDate.year+'-'+localDate.month;if(!user.imageUsage||user.imageUsage.periodKey!==periodKey||user.imageUsage.plan!==planKey){user.imageUsage={periodKey,plan:planKey,count:0};saveDatabase();}return{planKey,plan,used:user.imageUsage.count,remaining:Math.max(0,plan.limit-user.imageUsage.count),periodKey};}
app.get('/api/plans',(req,res)=>res.json({success:true,plans:Object.entries(IMAGE_PLANS).map(([id,p])=>({id,...p})),paymentStatus:'not_configured'}));
app.get('/api/images/usage',(req,res)=>{const user=database.users[req.authUserId];if(!user)return res.status(404).json({success:false,error:'User not found.'});const u=getImageUsage(user);res.json({success:true,plan:u.planKey,label:u.plan.label,limit:u.plan.limit,period:u.plan.period,used:u.used,remaining:u.remaining,periodKey:u.periodKey,imageProviderReady:Boolean(process.env.HF_TOKEN)});});
app.post('/api/images/generate',rateLimit('image',5,60000),async(req,res)=>{const user=database.users[req.authUserId];if(!user)return res.status(404).json({success:false,error:'User not found.'});const prompt=String(req.body.prompt||'').trim();if(prompt.length<3||prompt.length>500)return res.status(400).json({success:false,error:'Image prompt must be between 3 and 500 characters.'});if(!process.env.HF_TOKEN)return res.status(503).json({success:false,error:'Image generation is not configured. Add HF_TOKEN in hosting environment settings.'});const u=getImageUsage(user);if(u.remaining<=0)return res.status(429).json({success:false,error:u.plan.period==='day'?'Today’s 3 free images are used. Try again tomorrow.':'Your monthly image allowance is used. It resets next month.',usage:{plan:u.planKey,used:u.used,limit:u.plan.limit,period:u.plan.period}});user.imageUsage.count++;if(!saveDatabase()){user.imageUsage.count--;return res.status(500).json({success:false,error:'Could not reserve image quota.'});}try{const{InferenceClient}=require('@huggingface/inference');const client=new InferenceClient(process.env.HF_TOKEN);const blob=await client.textToImage({model:process.env.HF_IMAGE_MODEL||'black-forest-labs/FLUX.1-schnell',inputs:prompt});const buf=Buffer.from(await blob.arrayBuffer());res.json({success:true,image:'data:'+(blob.type||'image/png')+';base64,'+buf.toString('base64'),usage:{plan:u.planKey,used:user.imageUsage.count,limit:u.plan.limit,remaining:Math.max(0,u.plan.limit-user.imageUsage.count),period:u.plan.period}});}catch(error){user.imageUsage.count=Math.max(0,user.imageUsage.count-1);saveDatabase();console.error('Image generation error:',error.message||error);res.status(502).json({success:false,error:'Image provider failed. Check HF_TOKEN, model access and availability.'});}});
app.get('/api/features/status',(req,res)=>res.json({success:true,cloudAI:Boolean(process.env.OPENAI_API_KEY),ollamaFallback:Boolean(process.env.OLLAMA_URL),imageGeneration:Boolean(process.env.HF_TOKEN),wakeWord:false,telephoneCalling:false,inAppVoiceConversation:true}));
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

app.listen(
    PORT,
    "0.0.0.0",
    () => {

        console.log("=================================");
        console.log("        AURA V9 ONLINE");
        console.log("=================================");
        console.log("AI Engine:", process.env.OPENAI_API_KEY ? "Cloud API" : process.env.OLLAMA_URL ? "Ollama" : "Not configured");
        console.log("Chat:", process.env.OPENAI_API_KEY || process.env.OLLAMA_URL ? "ENABLED" : "Needs AI provider configuration");
        console.log("Image Generation:", process.env.HF_TOKEN ? "ENABLED" : "Needs HF_TOKEN configuration");
        console.log("Video Understanding: Transcript-based helper");
        console.log("Voice: Device/browser speech support");
        console.log("Wake Word: Not implemented");
        console.log("Telephone Calling: Not implemented");
        console.log(`Server running on port ${PORT}`);
        console.log("=================================");
    }
);

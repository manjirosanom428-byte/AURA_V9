const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const port = 3187;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-v9-test-"));
const child = spawn(process.execPath, ["server.js"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(port),
    AURA_DATA_DIR: dataDir,
    OPENAI_API_KEY: "",
    OLLAMA_URL: "",
    HF_TOKEN: ""
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let logs = "";
child.stdout.on("data", chunk => { logs += chunk.toString(); });
child.stderr.on("data", chunk => { logs += chunk.toString(); });

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error("AURA server exited early. " + logs);
    try {
      const response = await fetch(base + "/api/test");
      if (response.ok) return;
    } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("AURA server did not start. " + logs);
}

async function request(route, options = {}) {
  return fetch(base + route, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
}

(async () => {
  try {
    await waitForServer();

    const health = await request("/api/test");
    assert.equal(health.status, 200);
    assert.equal((await health.json()).success, true);

    const unauthenticated = await request("/api/profile");
    assert.equal(unauthenticated.status, 401);

    const invalidRegistration = await request("/api/register", {
      method: "POST",
      body: JSON.stringify({ username: "a", password: "short" })
    });
    assert.equal(invalidRegistration.status, 400);

    const username = "smoke-" + Date.now();
    const registration = await request("/api/register", {
      method: "POST",
      body: JSON.stringify({ username, password: "TestPassword123!" })
    });
    assert.equal(registration.status, 200);
    assert.equal((await registration.json()).success, true);

    const login = await request("/api/login", {
      method: "POST",
      body: JSON.stringify({ username, password: "TestPassword123!" })
    });
    assert.equal(login.status, 200);
    const loginData = await login.json();
    assert.ok(loginData.token);

    const authHeaders = { Authorization: "Bearer " + loginData.token };
    const profile = await request("/api/profile", { headers: authHeaders });
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).profile.username, username);

    const plans = await request("/api/plans", { headers: authHeaders });
    assert.equal(plans.status, 200);
    const planData = await plans.json();
    assert.equal(planData.success, true);
    assert.equal(planData.paymentStatus, "not_configured");
    assert.equal(planData.plans.find(plan => plan.id === "free").limit, 3);

    const featureStatus = await request("/api/features/status", { headers: authHeaders });
    assert.equal(featureStatus.status, 200);
    const features = await featureStatus.json();
    assert.equal(features.success, true);
    assert.equal(features.wakeWord, false);
    assert.equal(features.telephoneCalling, false);
    assert.equal(features.inAppVoiceConversation, true);

    const creatorReply = await request("/api/chat", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ message: "Who created you?" })
    });
    assert.equal(creatorReply.status, 200);
    assert.equal((await creatorReply.json()).reply, "S. Yogee created me.");

    const history = await request("/api/history", { headers: authHeaders });
    assert.equal(history.status, 200);
    assert.equal((await history.json()).success, true);

    const newChat = await request("/api/new-chat", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({})
    });
    assert.equal(newChat.status, 200);
    assert.equal((await newChat.json()).success, true);

    const emptyHistory = await request("/api/history", { headers: authHeaders });
    assert.deepEqual((await emptyHistory.json()).history, []);

    const usage = await request("/api/images/usage", { headers: authHeaders });
    assert.equal(usage.status, 200);
    const usageData = await usage.json();
    assert.equal(usageData.limit, 3);
    assert.equal(usageData.remaining, 3);
    assert.equal(usageData.imageProviderReady, false);

    const image = await request("/api/images/generate", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ prompt: "A calm aurora over a mountain lake" })
    });
    assert.equal(image.status, 503);

    const logout = await request("/api/logout", {
      method: "POST",
      headers: authHeaders
    });
    assert.equal(logout.status, 200);

    const expiredSession = await request("/api/profile", { headers: authHeaders });
    assert.equal(expiredSession.status, 401);

    console.log("AURA V9 API smoke tests passed: health, validation, registration, login, session auth, profile, plans, free image quota, provider configuration handling, logout.");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    child.kill("SIGTERM");
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})();

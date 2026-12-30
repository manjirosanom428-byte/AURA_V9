const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

(async () => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-v9-test-"));
  const child = spawn(process.execPath, ["server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      AURA_DATA_DIR: dataDir,
      OPENAI_API_KEY: "",
      OLLAMA_URL: ""
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  let logs = "";
  child.stdout.on("data", chunk => { logs += chunk.toString(); });
  child.stderr.on("data", chunk => { logs += chunk.toString(); });

  async function request(route, options = {}) {
    return fetch(base + route, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
  }

  try {
    let ready = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (child.exitCode !== null) throw new Error("AURA server exited early. " + logs);
      try {
        const response = await request("/api/test");
        if (response.ok) { ready = true; break; }
      } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.equal(ready, true, "AURA server should start");

    const health = await request("/api/test");
    assert.equal(health.status, 200);
    assert.equal((await health.json()).success, true);

    const blockedProfile = await request("/api/profile");
    assert.equal(blockedProfile.status, 401, "Private API must require login");

    const invalidRegistration = await request("/api/register", {
      method: "POST",
      body: JSON.stringify({ username: "a", password: "short" })
    });
    assert.equal(invalidRegistration.status, 400, "Registration validation should reject invalid input");

    const username = "smoke-" + Date.now();
    const password = "TestPassword123!";
    const registration = await request("/api/register", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });
    assert.equal(registration.status, 200);
    assert.equal((await registration.json()).success, true);

    const duplicate = await request("/api/register", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });
    assert.equal(duplicate.status, 400, "Duplicate usernames must be rejected");

    const login = await request("/api/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });
    assert.equal(login.status, 200);
    const loginData = await login.json();
    assert.ok(loginData.token, "Login should return a session token");

    const authHeaders = { Authorization: "Bearer " + loginData.token };
    const profile = await request("/api/profile", { headers: authHeaders });
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).profile.username, username);

    const featuresResponse = await request("/api/features/status", { headers: authHeaders });
    assert.equal(featuresResponse.status, 200);
    const features = await featuresResponse.json();
    assert.equal(features.success, true);
    assert.equal(features.imageGeneration, false);
    assert.equal(features.wakeWord, false);
    assert.equal(features.telephoneCalling, false);
    assert.equal(features.inAppVoiceConversation, true);

    const greeting = await request("/api/chat", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ message: "Vanakkam" })
    });
    assert.equal(greeting.status, 200);
    assert.match((await greeting.json()).reply, /AURA V9/);

    const historyResponse = await request("/api/history", { headers: authHeaders });
    assert.equal(historyResponse.status, 200);
    const history = (await historyResponse.json()).history;
    assert.equal(history.length, 2, "Greeting and reply should be saved");
    assert.equal(history[0].content, "Vanakkam");

    const newChat = await request("/api/new-chat", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({})
    });
    assert.equal(newChat.status, 200);

    const emptyHistory = await request("/api/history", { headers: authHeaders });
    assert.deepEqual((await emptyHistory.json()).history, []);

    const logout = await request("/api/logout", {
      method: "POST",
      headers: authHeaders
    });
    assert.equal(logout.status, 200);

    const expiredSession = await request("/api/profile", { headers: authHeaders });
    assert.equal(expiredSession.status, 401);

    console.log("AURA V9 smoke tests passed: health, auth guard, registration validation, duplicate protection, login, profile, feature flags, Tamil greeting/history, new chat, logout.");
  } catch (error) {
    console.error(error);
    console.error(logs);
    process.exitCode = 1;
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", resolve);
      setTimeout(resolve, 2000);
    });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})();

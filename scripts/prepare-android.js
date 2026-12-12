const fs = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const webDir = path.join(root, "www");
const backendUrl = String(process.env.AURA_API_URL || "").trim().replace(/\/+$/, "");

if (!backendUrl || !/^https:\/\//i.test(backendUrl)) {
  throw new Error("Set AURA_API_URL to the HTTPS URL of the deployed AURA V9 backend.");
}

fs.rmSync(webDir, { recursive: true, force: true });
fs.mkdirSync(webDir, { recursive: true });

for (const file of ["index.html", "login.html", "intro.html", "aura-icon.svg", "aura.webmanifest", "service-worker.js", "auth-client.js"]) {
  fs.copyFileSync(path.join(root, file), path.join(webDir, file));
}

const config = `(function () {
  const apiBase = ${JSON.stringify(backendUrl)};
  const originalFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    let url = typeof input === "string" ? input : (input instanceof URL ? input.href : input.url);
    if (typeof url === "string" && /^\\/api(?:\\/|$)/.test(url)) {
      const target = apiBase + url;
      input = input instanceof Request ? new Request(target, input) : target;
    }
    return originalFetch(input, init);
  };
})();\n`;

fs.writeFileSync(path.join(webDir, "aura-config.js"), config, "utf8");

// Ship PDF.js locally: Android WebView may not reliably load third-party CDN scripts.
const pdfJsSource = path.join(root, "node_modules", "pdfjs-dist", "build", "pdf.min.js");
if (!fs.existsSync(pdfJsSource)) throw new Error("PDF.js dependency is missing; install pdfjs-dist before preparing Android assets.");
fs.copyFileSync(pdfJsSource, path.join(webDir, "pdf.min.js"));
const pdfWorkerSource = path.join(root, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.js");
if (!fs.existsSync(pdfWorkerSource)) throw new Error("PDF.js worker is missing; install pdfjs-dist before preparing Android assets.");
fs.copyFileSync(pdfWorkerSource, path.join(webDir, "pdf.worker.min.js"));

for (const file of ["index.html", "login.html", "intro.html"]) {
  const target = path.join(webDir, file);
  let html = fs.readFileSync(target, "utf8");
  if (!html.includes("aura-config.js")) {
    html = html.replace("</head>", '  <script src="./aura-config.js"></script>\n</head>');
  }
  fs.writeFileSync(target, html, "utf8");
}

console.log("Prepared local AURA V9 web assets for Android. API endpoint:", backendUrl);

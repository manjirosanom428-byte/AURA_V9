(function () {
  const originalFetch = window.fetch.bind(window);
  const apiBase = String(window.AURA_API_BASE || "https://aura-v9-2.onrender.com").replace(/\/+$/, "");
  window.fetch = function (input, init) {
    const rawUrl = typeof input === "string" ? input : (input && input.url) || "";
    let parsed;
    try { parsed = new URL(rawUrl, window.location.href); } catch (_) {}
    if (!parsed || !parsed.pathname.startsWith("/api/")) return originalFetch(input, init);
    const target = apiBase + parsed.pathname + parsed.search;
    const sourceHeaders = input instanceof Request ? input.headers : undefined;
    const headers = new Headers((init && init.headers) || sourceHeaders || {});
    const isPublicEndpoint = ["/api/login", "/api/register", "/api/test"].includes(parsed.pathname);
    const token = localStorage.getItem("auraToken");
    if (!isPublicEndpoint && token) headers.set("Authorization", "Bearer " + token);
    const nextInit = Object.assign({}, init || {}, { headers, credentials: "omit" });
    return originalFetch(target, nextInit).then(function (response) {
      if (response.status === 401 && !isPublicEndpoint && !/\/api\/logout$/.test(parsed.pathname)) {
        localStorage.removeItem("auraUser");
        localStorage.removeItem("auraToken");
        if (!/login\.html$/.test(window.location.pathname)) window.location.replace("./login.html");
      }
      return response;
    });
  };
}());
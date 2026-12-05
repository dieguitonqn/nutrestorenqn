import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = new URL("../", import.meta.url);
const source = await readFile(new URL("src/pwa/service-worker.js", root), "utf8");
const offlinePage = await readFile(new URL("public/offline.html", root), "utf8");
const origin = "https://tienda.example";

function workerHarness() {
  const listeners = new Map(); const stores = new Map(); const precached = []; const requests = [];
  let fetchResult = async () => new Response("NETWORK"); let skipped = 0; let claimed = 0; let failInstall = false;
  const cacheApi = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async addAll(assets) {
          if (failInstall) throw new Error("Asset download failed");
          for (const request of assets) {
            const pathname = new URL(request.url).pathname; precached.push(pathname);
            store.set(pathname, new Response(pathname === "/offline.html" ? offlinePage : "ICON"));
          }
        },
        async match(url) { return store.get(new URL(url, origin).pathname)?.clone(); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };
  const worker = {
    location: { origin }, clients: { async claim() { claimed++; } }, async skipWaiting() { skipped++; },
    addEventListener(type, callback) { listeners.set(type, callback); },
  };
  class BrowserRequest extends Request { constructor(url, options) { super(new URL(url, origin), options); } }
  vm.runInNewContext(source.replaceAll("__PWA_BUILD_VERSION__", "test-version"), {
    self: worker, caches: cacheApi, URL, Request: BrowserRequest, Response,
    fetch: async (request, options) => { requests.push({ request, options }); return fetchResult(request, options); },
  });
  async function dispatch(type, details = {}) {
    const pending = []; let response;
    listeners.get(type)({ ...details, waitUntil(promise) { pending.push(promise); }, respondWith(promise) { response = promise; } });
    await Promise.all(pending);
    return response ? await response : undefined;
  }
  const request = (pathname, options = {}) => ({ url: new URL(pathname, origin).href, method: "GET", mode: "cors", headers: new Headers(), ...options });
  return {
    dispatch, request, stores, precached, requests,
    network(callback) { fetchResult = callback; }, failInstall() { failInstall = true; },
    get skipped() { return skipped; }, get claimed() { return claimed; },
  };
}

test("manifest supports standalone installation and every PNG icon has the declared size", async () => {
  const manifestSource = await readFile(new URL("src/app/manifest.ts", root), "utf8");
  const code = ts.transpileModule(manifestSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const context = { exports: {} }; vm.runInNewContext(code, context);
  const manifest = context.exports.default();
  assert.equal(manifest.display, "standalone"); assert.equal(manifest.scope, "/"); assert.equal(manifest.start_url, "/");
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));
  for (const icon of [...manifest.icons, { src: "/icons/apple-touch-icon.png", sizes: "180x180" }]) {
    const png = await readFile(new URL(`public${icon.src}`, root));
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
});

test("installation caches only the neutral offline page and public icons, without forcing activation", async () => {
  const h = workerHarness(); await h.dispatch("install");
  assert.equal(h.skipped, 0); assert.equal(h.precached.length, 6);
  assert.ok(h.precached.includes("/offline.html"));
  for (const pathname of h.precached) {
    assert.ok(pathname === "/offline.html" || pathname.endsWith(".png") || pathname.endsWith(".svg"));
    await readFile(new URL(`public${pathname}`, root));
  }
});

test("failed installation removes its partial cache and keeps the previous version", async () => {
  const h = workerHarness(); h.stores.set("nutre-store-pwa-old", new Map()); h.failInstall();
  await assert.rejects(h.dispatch("install"), /Asset download failed/);
  assert.deepEqual([...h.stores.keys()], ["nutre-store-pwa-old"]);
});

test("activation deletes only old caches belonging to this app", async () => {
  const h = workerHarness(); await h.dispatch("install");
  h.stores.set("nutre-store-pwa-old", new Map()); h.stores.set("another-app", new Map());
  await h.dispatch("activate");
  assert.equal(h.claimed, 1); assert.ok(!h.stores.has("nutre-store-pwa-old")); assert.ok(h.stores.has("another-app"));
});

test("order mutations, APIs, PDFs, external and authenticated requests bypass the worker", async () => {
  const h = workerHarness(); await h.dispatch("install");
  const requests = [
    h.request("/api/orders", { method: "POST" }),
    h.request("/api/admin/orders/o1", { method: "PATCH" }),
    h.request("/api/admin/orders/o1/payment-proofs", { method: "POST" }),
    h.request("/api/orders"), h.request("/api/store-settings"),
    h.request("/api/receipts/secret", { mode: "navigate" }), h.request("/api/confirmations/secret", { mode: "navigate" }),
    h.request("/api/admin/orders/o1/payment-proofs/secret"),
    h.request("/icons/icon-192.png", { headers: new Headers({ authorization: "Bearer test-only" }) }),
    h.request("https://other.example/icon.png"), h.request("/_next/static/app.js"),
  ];
  for (const request of requests) assert.equal(await h.dispatch("fetch", { request }), undefined);
  assert.equal(h.requests.length, 0);
});

test("online catalog and private dashboard use fresh network responses without saving HTML", async () => {
  const h = workerHarness(); await h.dispatch("install");
  const before = [...h.stores.values()][0].size;
  h.network(async () => new Response("PRIVATE ORDER DETAILS"));
  for (const pathname of ["/", "/dashboard", "/dashboard/login"]) {
    const response = await h.dispatch("fetch", { request: h.request(pathname, { mode: "navigate" }) });
    assert.equal(await response.text(), "PRIVATE ORDER DETAILS");
  }
  assert.equal([...h.stores.values()][0].size, before);
  assert.ok(h.requests.every(({ options }) => options.cache === "no-store"));
});

test("offline navigation shows only the neutral offline page, never cached order data", async () => {
  const h = workerHarness(); await h.dispatch("install");
  h.network(async () => { throw new TypeError("Offline"); });
  for (const pathname of ["/", "/dashboard?order=PRIVATE"]) {
    const response = await h.dispatch("fetch", { request: h.request(pathname, { mode: "navigate" }) });
    assert.equal(response.status, 503); assert.equal(response.headers.get("cache-control"), "no-store");
    const html = await response.text(); assert.match(html, /Estás sin conexión/); assert.ok(!html.includes("PRIVATE"));
  }
});

test("HTTP errors are preserved rather than reported as an offline connection", async () => {
  const h = workerHarness(); await h.dispatch("install"); h.network(async () => new Response("Server error", { status: 500 }));
  const response = await h.dispatch("fetch", { request: h.request("/", { mode: "navigate" }) });
  assert.equal(response.status, 500); assert.equal(await response.text(), "Server error");
});

test("public icons remain available offline and activation requires an explicit update message", async () => {
  const h = workerHarness(); await h.dispatch("install"); h.network(async () => { throw new TypeError("Offline"); });
  const response = await h.dispatch("fetch", { request: h.request("/nutre-store-nqn-favicon.svg?v=5") });
  assert.equal(await response.text(), "ICON"); assert.equal(h.requests.length, 0);
  await h.dispatch("message", { data: { type: "OTHER" } }); assert.equal(h.skipped, 0);
  await h.dispatch("message", { data: { type: "SKIP_WAITING" } }); assert.equal(h.skipped, 1);
});

test("each build generates a new worker version without changing the source template", async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), "nutre-pwa-"));
  try {
    for (const folder of ["scripts", "src/pwa", "public"]) await mkdir(path.join(temporary, folder), { recursive: true });
    await copyFile(new URL("src/pwa/service-worker.js", root), path.join(temporary, "src/pwa/service-worker.js"));
    await copyFile(new URL("scripts/build-pwa.mjs", root), path.join(temporary, "scripts/build-pwa.mjs"));
    const script = pathToFileURL(path.join(temporary, "scripts/build-pwa.mjs")).href;
    await import(`${script}?first`); const first = await readFile(path.join(temporary, "public/sw.js"), "utf8");
    await import(`${script}?second`); const second = await readFile(path.join(temporary, "public/sw.js"), "utf8");
    assert.notEqual(first, second); assert.ok(!second.includes("__PWA_BUILD_VERSION__"));
    assert.equal(await readFile(path.join(temporary, "src/pwa/service-worker.js"), "utf8"), source);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

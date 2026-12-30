
// Regression test for https://github.com/RomikMakavana/tiptap-pagination-plus/issues/37
//
// Runs the editor in headless Chrome/Chromium (set CHROME_PATH to override the
// browser location). The fixture and the library are compiled with the
// project's own TypeScript and served over HTTP with an import map, so the
// test needs no dependencies beyond the ones already installed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, "..");

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const candidate of ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("No Chrome/Chromium found. Set CHROME_PATH.");
}

// Build an import map for every bare package specifier reachable from node_modules.
function browserImportMap() {
  const imports = {};
  const nm = path.join(root, "node_modules");
  const packages = [];
  for (const name of readdirSync(nm)) {
    if (name.startsWith("@")) {
      for (const sub of readdirSync(path.join(nm, name))) packages.push(name + "/" + sub);
    } else if (!name.startsWith(".")) {
      packages.push(name);
    }
  }
  const entryOf = (value) => {
    if (!value) return undefined;
    if (typeof value === "string") return value;
    return entryOf(value.import) || entryOf(value.default) || entryOf(value.browser) || entryOf(value.require);
  };
  for (const pkg of packages) {
    const pkgDir = path.join(nm, pkg);
    const metaPath = path.join(pkgDir, "package.json");
    if (!existsSync(metaPath)) continue;
    const meta = JSON.parse(readFileSync(metaPath, "utf8"));
    const base = "/node_modules/" + pkg + "/";
    if (meta.exports && typeof meta.exports === "object" && !Array.isArray(meta.exports)) {
      for (const [key, value] of Object.entries(meta.exports)) {
        const entry = entryOf(value);
        if (!entry || !entry.endsWith(".js")) continue;
        if (key === ".") imports[pkg] = base + entry.replace(/^\.\//, "");
        else if (key.startsWith("./") && !key.includes("*")) imports[pkg + key.slice(1)] = base + entry.replace(/^\.\//, "");
      }
    }
    if (!imports[pkg]) {
      const entry = meta.module || meta.main || "index.js";
      imports[pkg] = base + String(entry).replace(/^\.\//, "");
    }
  }
  return imports;
}

// tsc keeps extensionless relative specifiers, which browsers cannot resolve.
function addRelativeExtensions(dir) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) {
      addRelativeExtensions(file);
    } else if (file.endsWith(".js")) {
      const source = readFileSync(file, "utf8").replace(/(from\s+|import\s*\(\s*)(["'])(\.\.?\/[^"']+)\2/g, (match, lead, quote, spec) => {
        if (path.extname(spec)) return match;
        return lead + quote + spec + ".js" + quote;
      });
      writeFileSync(file, source);
    }
  }
}

const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".map": "application/json", ".html": "text/html" };

let outDir;
let server;
let chrome;
let profileDir;
let cdp;
let sessionId;

function startServer() {
  server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/") {
      const map = { imports: browserImportMap() };
      res.writeHead(200, { "content-type": "text/html" });
      res.end('<!doctype html><html><head><script type="importmap">' + JSON.stringify(map) + '<\/script></head><body><script type="module" src="/test/issue-37-fixture.js"><\/script></body></html>');
      return;
    }
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (url.pathname.startsWith("/test/") || url.pathname.startsWith("/src/")) file = path.join(outDir, decodeURIComponent(url.pathname));
    try {
      if (statSync(file).isDirectory()) file = path.join(file, "index.js");
      if (!statSync(file).isFile()) throw new Error("not a file");
      res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
      res.end(readFileSync(file));
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else {
        for (const listener of this.listeners) listener(msg);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
}

async function launchChrome() {
  profileDir = mkdtempSync(path.join(tmpdir(), "issue-37-chrome-"));
  chrome = spawn(chromePath(), [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--remote-debugging-port=0",
    "--user-data-dir=" + profileDir,
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error("Timed out waiting for Chrome")), 30000);
    chrome.stderr.on("data", (chunk) => {
      buffer += chunk;
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chrome.on("exit", (code) => reject(new Error("Chrome exited with code " + code + ": " + buffer)));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  return new CDP(ws);
}

async function evaluate(expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

before(async () => {
  outDir = mkdtempSync(path.join(root, "node_modules", ".issue-37-"));
  execFileSync(path.join(root, "node_modules", ".bin", "tsc"), [
    "-p", path.join(here, "tsconfig.json"),
    "--outDir", outDir,
  ], { cwd: root, stdio: "inherit" });
  addRelativeExtensions(outDir);
  const port = await startServer();
  cdp = await launchChrome();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  ({ sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }));
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Log.enable", {}, sessionId).catch(() => {});
  cdp.listeners.push((msg) => {
    if (msg.method === "Runtime.exceptionThrown") console.error("page exception", msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") console.error("console", msg.params.args.map((a) => a.value ?? a.description).join(" "));
  });
  const loaded = new Promise((resolve) => {
    cdp.listeners.push((msg) => {
      if (msg.sessionId === sessionId && msg.method === "Page.loadEventFired") resolve();
    });
  });
  await cdp.send("Page.navigate", { url: "http://127.0.0.1:" + port + "/" }, sessionId);
  await loaded;
  const ok = await evaluate("(async () => { for (let i = 0; i < 100 && !window.issue37; i++) await new Promise(r => setTimeout(r, 50)); return !!window.issue37; })()");
  if (!ok) throw new Error("Fixture did not load");
});

after(async () => {
  try { await cdp?.send("Browser.close"); } catch {}
  chrome?.kill();
  server?.close();
  if (outDir) rmSync(outDir, { recursive: true, force: true });
  if (profileDir) rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("dispatching a transaction to an unmounted editor does not throw", async () => {
  const result = await evaluate("window.issue37.unmountedDispatch()");
  assert.equal(result.error, null);
  assert.equal(result.text, "xhello");
});

test("transactions while unmounted keep pagination decorations valid", async () => {
  const result = await evaluate("window.issue37.unmountedDispatchKeepsDecorationsMapped()");
  assert.equal(result.error, null);
  assert.equal(result.grew, true);
});

test("pagination still updates after the editor is mounted again", async () => {
  const result = await evaluate("window.issue37.remountStillPaginates()");
  assert.ok(result.breaks > 1, "expected multiple page breaks, got " + result.breaks);
});

test("dispatching while mounted still paginates", async () => {
  const result = await evaluate("window.issue37.mountedDispatchStillPaginates()");
  assert.equal(result.error, null);
  assert.ok(result.breaks > 1, "expected multiple page breaks, got " + result.breaks);
});

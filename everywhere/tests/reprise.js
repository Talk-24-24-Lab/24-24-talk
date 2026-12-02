/* 24/24 ONE WORLD — test de la reprise d'écran (Playwright + Chromium, aucun accès réseau extérieur).
   Problème corrigé : en revenant sur l'appli, Android recharge souvent la page et TALK repartait sur l'accueil.
   Ici on simule ce rechargement (page.reload) et on vérifie qu'on retombe dans la discussion / l'onglet d'avant.
   Lancement : node everywhere/tests/reprise.js   (code de sortie 1 si un contrôle échoue) */
const path = require("path");
const fs = require("fs");
const http = require("http");
let pw;
try { pw = require("playwright"); } catch (e) { pw = require(require("child_process").execSync("npm root -g").toString().trim() + "/playwright"); }
const { chromium } = pw;

const SITE = process.env.OW_SITE ? path.resolve(process.env.OW_SITE) : path.resolve(__dirname, "../..");
const BASE = "/24-24-talk/";
const FAKE = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json", ".webmanifest": "application/manifest+json", ".webp": "image/webp" };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (!u.pathname.startsWith(BASE)) { res.writeHead(404); return res.end(); }
  let p = path.join(SITE, decodeURIComponent(u.pathname.slice(BASE.length)));
  if (!p.startsWith(SITE)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end("404"); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});

let failed = 0;
function rec(name, ok, detail) { if (!ok) failed++; console.log((ok ? "OK   " : "ÉCHEC") + "  " + name + (detail ? "  — " + detail : "")); }
async function step(name, fn) { try { const r = await fn(); rec(name, r === undefined ? true : r.ok, r && r.detail); } catch (e) { rec(name, false, String(e && e.message || e).split("\n")[0]); } }

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const URL_TALK = "http://localhost:" + server.address().port + BASE + "index.html";
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 851 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
  await ctx.addInitScript(() => {
    window.__EW_NO_SRI = true;
    try { localStorage.setItem("fake_contacts", "1"); localStorage.setItem("lc_net_joined", "1"); localStorage.setItem("lc_onboarded", "1"); } catch (e) {}
  });
  await ctx.route(/^https?:\/\/(?!localhost)/, (r) => (/supabase-js/.test(r.request().url())
    ? r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }) : r.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const inChat = () => page.evaluate(() => {
    const v = document.getElementById("net");
    const log = document.getElementById("netLog");
    return !!(v && v.classList.contains("active") && log && /Bonjour depuis Tokyo/.test(log.textContent));
  });
  const activeTab = () => page.evaluate(() => { const b = document.querySelector("nav.tabs button.active"); return b ? b.dataset.view : null; });

  await page.goto(URL_TALK);

  await step("Ouverture de la discussion avec @kenji", async () => {
    await page.waitForSelector("#tileMsg", { timeout: 15000 });
    await page.click("#tileMsg");
    await page.waitForSelector('#net button.net-conv[data-id="aaaaaaaa-0000-4000-8000-000000000001"]', { timeout: 15000 });
    await page.click('#net button.net-conv[data-id="aaaaaaaa-0000-4000-8000-000000000001"]');
    await page.waitForFunction(() => /Bonjour depuis Tokyo/.test((document.getElementById("netLog") || {}).textContent || ""), null, { timeout: 15000 });
    return { ok: await inChat() };
  });

  await step("Retour sur l'appli (page rechargée par Android) : on retombe dans la discussion, pas sur l'accueil", async () => {
    await page.reload();
    try { await page.waitForFunction(() => /Bonjour depuis Tokyo/.test((document.getElementById("netLog") || {}).textContent || ""), null, { timeout: 8000 }); } catch (e) { /* vérifié juste après */ }
    const ok = await inChat();
    return { ok, detail: ok ? "" : "onglet affiché : " + (await activeTab()) };
  });

  await step("Discussion quittée (retour à la liste) puis rechargement : on reste sur la liste, la discussion ne se rouvre pas", async () => {
    await page.goBack(); // geste « retour » d'Android : ferme la discussion
    await page.waitForSelector("#net button.net-conv", { timeout: 8000 });
    await page.reload();
    await page.waitForSelector("#net.active button.net-conv", { timeout: 8000 });
    await page.waitForTimeout(1500);
    const chat = await inChat();
    return { ok: !chat && (await activeTab()) === "net" };
  });

  await step("Onglet Traduire puis rechargement : on retombe sur Traduire", async () => {
    await page.click('nav.tabs button[data-view="tr"]', { force: true }).catch(() => page.evaluate(() => document.querySelector('nav.tabs button[data-view="tr"]').click()));
    await page.reload();
    await page.waitForTimeout(1500);
    const t = await activeTab();
    return { ok: t === "tr", detail: "onglet : " + t };
  });

  await step("Accueil choisi puis rechargement : on reste sur l'accueil", async () => {
    await page.evaluate(() => document.querySelector('nav.tabs button[data-view="home"]').click());
    await page.reload();
    await page.waitForTimeout(1500);
    const t = await activeTab();
    return { ok: t === "home", detail: "onglet : " + t };
  });

  await step("Reprise périmée (plus de 2 h) : on repart de l'accueil", async () => {
    await page.evaluate(() => localStorage.setItem("ow_reprise", JSON.stringify({ tab: "net", conv: "aaaaaaaa-0000-4000-8000-000000000001", mode: "msg", at: Date.now() - 3 * 3600e3 })));
    await page.reload();
    await page.waitForTimeout(2500);
    const t = await activeTab();
    return { ok: t === "home" && !(await inChat()), detail: "onglet : " + t };
  });

  rec("Aucune erreur JavaScript dans la page", errors.length === 0, errors.slice(0, 3).join(" | "));
  await browser.close();
  server.close();
  console.log(failed ? "\n" + failed + " contrôle(s) en échec" : "\nTous les contrôles sont conformes");
  process.exit(failed ? 1 : 0);
})();

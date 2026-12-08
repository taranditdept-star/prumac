// PRUMAC Connect service worker.
//
// Three caches, deliberately separate:
//
//   SHELL  — versioned. The handful of files that are NOT content-hashed
//            (/offline, /login, the manifest, the icons). Wiped per build.
//   ASSETS — NOT versioned. Everything under /_next/static, whose filenames
//            contain a content hash: a cache hit is always the right bytes, so
//            keeping the previous build's files costs storage and nothing else.
//            Wiping these per deploy is what left a saved page rendering "The
//            app didn't load" — the HTML was there, its scripts were not.
//   PAGES  — NOT versioned. The driver's own screens. Cleared only on sign-out,
//            so a shared handset hands nothing to the next person.
//
// Nothing here may wait forever. A request with no deadline is what left the
// launch splash up for 45 minutes.

const SHELL = "prumac-shell-v11";
const ASSETS = "prumac-assets";
const PAGES = "prumac-pages";
const KEEP = [SHELL, ASSETS, PAGES];

const NAV_TIMEOUT_MS = 5000;
/** Extra wait for a slow page when there is no saved copy to show instead. */
const NAV_PATIENCE_MS = 25000;
const ASSET_TIMEOUT_MS = 8000;
/**
 * A script or stylesheet the open page is waiting for. 8 seconds was killing
 * them on slow links (answering 504), which left the page drawn but dead:
 * every button did nothing. Slow must still arrive; only truly stuck gives up.
 */
const PAGE_ASSET_TIMEOUT_MS = 60000;
/** Background downloads at a time, so they never starve the open page. */
const WARM_CONCURRENCY = 3;
const WARM_TIMEOUT_MS = 8000;
/** Total time one warm run may take, so it never outlives the worker. */
const WARM_BUDGET_MS = 45000;
const WARM_MARKER = "/__prumac-warm";
const WARM_MAX_AGE_MS = 30 * 60 * 1000;
const MAX_WARM_PAGES = 16;
/** Roughly two builds' worth of chunks. Old ones are pruned oldest-first. */
const ASSET_LIMIT = 700;

const OFFLINE_URL = "/offline";
// "/" is a 307 to /login or /home. A redirected response cannot be replayed for
// a navigation — the browser aborts the load — so it is never precached.
const APP_SHELL = [OFFLINE_URL, "/login", "/manifest.json", "/icons/icon-192.png", "/icons/icon-512.png"];

// The floor: what every driver needs whether or not their home screen links to
// it. Anything their own home screen DOES link to is added on top, at warm time.
const WARM_PAGES = [
  "/home", "/checklist", "/trip/start", "/handover", "/handover/new",
  "/accident/new", "/fault/new", "/history", "/profile",
];

const DRIVER_PAGES = [
  "/home", "/trip", "/checklist", "/handover", "/accident", "/fault",
  "/profile", "/history", "/inspection", "/leave", "/repair", "/scorecard",
];
const isDriverPage = (path) => DRIVER_PAGES.some((p) => path === p || path.startsWith(p + "/"));
const isHashed = (path) => path.startsWith("/_next/static/");

/** fetch that gives up, instead of hanging until the driver does. */
function fetchWithTimeout(request, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    fetch(request).then(
      (res) => { clearTimeout(timer); resolve(res); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

const page = (path) => new Request(path, { credentials: "same-origin" });

/**
 * Cache lookup for a build file. The file name is a content hash, so the same
 * name is always the same file — but every deploy adds a new "?dpl=…" to the
 * URL. Matching on the full URL made each update re-download every script,
 * changed or not. Ignore the query for these.
 */
function matchAsset(cacheOrCaches, request) {
  const url = new URL(typeof request === "string" ? request : request.url, self.location.origin);
  return cacheOrCaches.match(request, isHashed(url.pathname) ? { ignoreSearch: true } : undefined);
}

const BUILD_MARKER = "/__prumac-build";

/**
 * Notice a new version of the app. Every page carries its build id in its
 * script URLs ("?dpl=…"). When a page fresh from the network shows a different
 * id from last time, every saved screen belongs to the old version — and a
 * slow connection would otherwise keep showing drivers the old screens.
 * Save them all again.
 */
async function noteBuild(html) {
  const m = /[?&]dpl=(dpl_[A-Za-z0-9]+)/.exec(html);
  if (!m) return false;
  const shell = await caches.open(SHELL);
  const prev = await shell.match(BUILD_MARKER);
  const prevId = prev ? await prev.text() : null;
  if (prevId === m[1]) return false;
  await shell.put(BUILD_MARKER, new Response(m[1]));
  // The old saved screens stay until the new ones overwrite them: on a slow
  // link an old screen is far better than the offline notice.
  return Boolean(prevId);
}

/** Keep a page that just arrived from the network. */
async function keepPage(path, res) {
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return;
  const changed = await noteBuild(await res.clone().text());
  if (isDriverPage(path)) await (await caches.open(PAGES)).put(path, res);
  if (changed) await warmPages([path]);
}

/** Tell the screen that showed a saved copy that the real one has arrived. */
async function tellFresh(event, path) {
  const id = event.resultingClientId || event.clientId;
  const client = id ? await self.clients.get(id) : null;
  if (client) client.postMessage({ type: "fresh", path });
}

/** Run tasks a few at a time instead of all at once. */
async function pool(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

/** Never store a redirect or an error under a URL we will serve back. */
async function putIfUsable(cache, key, res) {
  if (res && res.ok && !res.redirected) await cache.put(key, res);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const c = await caches.open(SHELL);
      const assets = await caches.open(ASSETS);
      // Not cache.addAll: it throws the whole batch away if one URL fails, and
      // it happily stores a redirect — /login is a 307 to /home once you are
      // signed in, and a stored redirect cannot be replayed for a navigation.
      await Promise.all(APP_SHELL.map(async (url) => {
        try {
          const res = await fetchWithTimeout(page(url), WARM_TIMEOUT_MS);
          if (!res.ok || res.redirected) return;
          // These two carry the root layout and framework chunks that every
          // other page shares, so caching their scripts here is what makes a
          // cold offline start possible at all.
          if (url === OFFLINE_URL || url === "/login") await saveAssets(assets, await res.clone().text());
          await c.put(url, res);
        } catch { /* offline install */ }
      }));
    })(),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)));
      // Hashed assets accumulate across builds. Cache.keys() is insertion
      // ordered, so the oldest entries are the ones to drop.
      const assets = await caches.open(ASSETS);
      const entries = await assets.keys();
      if (entries.length > ASSET_LIMIT) {
        await Promise.all(entries.slice(0, entries.length - ASSET_LIMIT).map((r) => assets.delete(r)));
      }
    })(),
  );
  self.clients.claim();
});

// ── Warming ──────────────────────────────────────────────────────────────────
//
// Caching only what the driver happened to open meant "available offline" was
// really "available if you opened it online first" — and a driver leaving the
// yard has not.

/** Every /_next/static file the server-rendered HTML asks for. */
function staticUrls(html) {
  const out = new Set();
  const re = /["'(](\/_next\/static\/[^"'()\s\\]+)/g;
  let m;
  while ((m = re.exec(html))) out.add(m[1]);
  return [...out];
}

/** Driver screens this page links to — their active trip, their vehicle. */
function driverLinks(html) {
  const out = new Set();
  const re = /href="(\/[^"#?]*)"/g;
  let m;
  while ((m = re.exec(html))) if (isDriverPage(m[1])) out.add(m[1]);
  return [...out];
}

async function saveAssets(cache, html) {
  await pool(staticUrls(html), WARM_CONCURRENCY, async (url) => {
    if (await matchAsset(cache, url)) return; // content-hashed: already the right file
    try { await putIfUsable(cache, url, await fetchWithTimeout(page(url), ASSET_TIMEOUT_MS)); } catch { /* skip */ }
  });
}

async function needsWarm() {
  try {
    const marker = await caches.match(WARM_MARKER, { cacheName: PAGES });
    if (!marker) return true;
    const { shell, at } = await marker.json();
    return shell !== SHELL || Date.now() - at > WARM_MAX_AGE_MS;
  } catch {
    return true;
  }
}

async function warmPages(extra = []) {
  const pages = await caches.open(PAGES);
  const assets = await caches.open(ASSETS);
  const queue = ["/home", ...WARM_PAGES, ...extra.filter((p) => typeof p === "string" && isDriverPage(p))];
  const done = new Set();
  const deadline = Date.now() + WARM_BUDGET_MS;
  let expanded = false;

  for (let i = 0; i < queue.length && done.size < MAX_WARM_PAGES; i++) {
    const path = queue[i];
    if (done.has(path)) continue;
    done.add(path);
    if (Date.now() > deadline) break;
    try {
      const res = await fetchWithTimeout(page(path), WARM_TIMEOUT_MS);
      if (!res.ok || res.redirected) continue; // not this driver's page
      const html = await res.clone().text();
      // Scripts BEFORE the page. A saved page whose chunks are missing renders
      // "The app didn't load" — strictly worse than not saving it at all.
      await saveAssets(assets, html);
      await pages.put(path, res);
      if (!expanded && path === "/home") {
        expanded = true;
        for (const link of driverLinks(html)) if (!queue.includes(link)) queue.push(link);
      }
    } catch {
      /* no signal, or not a page this driver can open */
    }
  }
  await pages.put(WARM_MARKER, new Response(JSON.stringify({ shell: SHELL, at: Date.now() }),
    { headers: { "content-type": "application/json" } }));
}

self.addEventListener("message", (event) => {
  const data = event.data ?? {};
  if (data.type === "warm") {
    event.waitUntil((async () => {
      if (data.force || (await needsWarm())) await warmPages(data.paths ?? []);
    })());
    return;
  }
  // Sign-out: every page holding a driver's data goes. Assets are impersonal
  // and stay, so the next person's app still opens instantly.
  if (data.type === "purge") {
    event.waitUntil(caches.delete(PAGES).catch(() => {}));
  }
});

// ── Fetch ────────────────────────────────────────────────────────────────────

/**
 * When the network last let us down. Inside the window below we serve the saved
 * page immediately instead of making the driver watch a five-second timeout on
 * every single tap, and re-check in the background.
 */
let lastFailureAt = 0;
const OFFLINE_WINDOW_MS = 15000;

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth")) return;

  if (request.mode === "navigate") {
    const path = url.pathname;
    const saved = () => caches.match(path, { cacheName: PAGES });

    /**
     * The installed icon opens "/", and "/" is a server redirect to /home or
     * /login. It can never be cached — a stored redirect cannot be replayed for
     * a navigation — so with no signal it fell through to the offline notice.
     * That is the launch that matters most: tapping the icon on the home
     * screen. Send it to the saved home screen instead.
     */
    const homeInstead = async () => {
      if (path !== "/") return null;
      const home = await caches.match("/home", { cacheName: PAGES });
      return home ? Response.redirect(new URL("/home", self.location.origin).href, 302) : null;
    };

    const revalidate = async () => {
      try {
        const res = await fetchWithTimeout(request, NAV_TIMEOUT_MS);
        lastFailureAt = 0;
        if (res.ok && !res.redirected) {
          await keepPage(path, res);
          await tellFresh(event, path);
        }
      } catch {
        lastFailureAt = Date.now();
      }
    };

    event.respondWith(
      (async () => {
        const probablyOffline =
          self.navigator.onLine === false || Date.now() - lastFailureAt < OFFLINE_WINDOW_MS;
        if (probablyOffline) {
          const hit = (await saved()) ?? (await homeInstead());
          if (hit) { event.waitUntil(revalidate()); return hit; }
        }
        // The request itself is never abandoned: if it is only slow, its answer
        // is still kept when it lands (see the catch below).
        const net = fetch(request);
        const timed = new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("timeout")), NAV_TIMEOUT_MS);
          net.then(
            (r) => { clearTimeout(timer); resolve(r); },
            (e) => { clearTimeout(timer); reject(e); },
          );
        });
        try {
          const res = await timed;
          lastFailureAt = 0;
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            event.waitUntil(keepPage(path, copy).catch(() => {}));
          }
          return res;
        } catch (err) {
          lastFailureAt = Date.now();
          // The driver's own page first, then their home screen, then the
          // shell, then the offline notice. Something always renders.
          const hit = (await saved())
            ?? (await homeInstead())
            ?? (await caches.match(path, { cacheName: SHELL }));
          if (hit) {
            // Slow, not dead: when the real page does arrive, keep it and tell
            // the screen, so the driver is not left on an old copy.
            event.waitUntil(
              net.then(async (res) => {
                if (!res.ok || res.redirected) return;
                lastFailureAt = 0;
                await keepPage(path, res);
                await tellFresh(event, path);
              }).catch(() => {}),
            );
            return hit;
          }
          // Nothing saved for this screen. If the request is only slow (it has
          // not failed), keep waiting for it: "You're offline" on a phone that
          // is online is the worst answer we could give.
          if (err && err.message === "timeout") {
            try {
              const res = await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error("timeout")), NAV_PATIENCE_MS);
                net.then(
                  (r) => { clearTimeout(timer); resolve(r); },
                  (e) => { clearTimeout(timer); reject(e); },
                );
              });
              lastFailureAt = 0;
              if (res.ok && !res.redirected) {
                const copy = res.clone();
                event.waitUntil(keepPage(path, copy).catch(() => {}));
              }
              return res;
            } catch { /* really gone: fall through to the offline notice */ }
          }
          const offline = await caches.match(OFFLINE_URL, { cacheName: SHELL });
          if (offline) return offline;
          throw err;
        }
      })(),
    );
    return;
  }

  // Next.js fingerprints these filenames, so a cache hit is always the right
  // file and cache-first is safe. A miss goes to network — with a deadline.
  if (
    request.destination === "image" || request.destination === "font" ||
    request.destination === "style" || request.destination === "script"
  ) {
    event.respondWith(
      (async () => {
        const cached = await matchAsset(caches, request);
        if (cached) return cached;
        try {
          const waited = request.destination === "script" || request.destination === "style";
          const res = await fetchWithTimeout(request, waited ? PAGE_ASSET_TIMEOUT_MS : ASSET_TIMEOUT_MS);
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(isHashed(url.pathname) ? ASSETS : SHELL)
              .then((c) => c.put(request, copy)).catch(() => {});
          }
          return res;
        } catch {
          // Fail fast: an error the page can recover from beats a request still
          // pending an hour later.
          return new Response("", { status: 504, statusText: "asset timeout" });
        }
      })(),
    );
  }
});

// ── Web Push (emergency alerts) ──────────────────────────────────────────────
// Fired by the push service even when the app is closed. We surface a
// persistent, vibrating notification so an accident is impossible to miss.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: "PRUMAC alert", body: event.data ? event.data.text() : "" };
  }

  // Chat messages are gentler than emergency alerts: they auto-dismiss and
  // vibrate softly instead of staying on screen with the emergency pattern.
  const isChat = data.kind === "chat";
  const title = data.title || (isChat ? "New message" : "PRUMAC emergency");
  const options = {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: data.tag || (isChat ? "prumac-chat" : "prumac-alert"),
    renotify: true, // re-alert even if a notification with this tag exists
    requireInteraction: !isChat, // emergencies stay until acted on; chat auto-dismisses
    vibrate: isChat ? [120, 60, 120] : [400, 200, 400, 200, 400, 200, 600],
    data: { url: data.url || (isChat ? "/home" : "/live") },
  };

  event.waitUntil(
    (async () => {
      // Chat: if the app is already open and focused, the message is on screen
      // via Realtime — an OS alert would just be noise. Suppress it. Emergency
      // alerts always show regardless of focus.
      if (isChat) {
        const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        if (wins.some((c) => c.focused || c.visibilityState === "visible")) return;
      }
      await self.registration.showNotification(title, options);
    })(),
  );
});

// Tapping the notification focuses an existing tab (navigating it to the
// target) or opens a new one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/live";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ("focus" in client) {
            if ("navigate" in client) client.navigate(url).catch(() => {});
            return client.focus();
          }
        }
        return self.clients.openWindow(url);
      }),
  );
});

const SCOPE = new URL(self.registration.scope);
const PREFIX = `trama-biblica:${SCOPE.pathname}:`;
// Incrementa la versión correspondiente al publicar cambios en interfaz o datos.
const SHELL_CACHE = `${PREFIX}shell-2`;
const DATA_VERSION = 1;
const DATA_PREFIX = `${PREFIX}biblia-`;
const ORIGINALS_CACHE = `${PREFIX}originales-${DATA_VERSION}`;
const STATE_CACHE = `${PREFIX}estado`;
const STATE_KEY = new URL('.trama-biblia/offline', SCOPE);
const SHELL = [
  'index.html', 'styles.css', 'app.js', 'data.js', 'personal.js', 'personal.css',
  'reader-tools.js', 'reader-tools.css', 'offline.js', 'install.js', 'manifest.webmanifest',
  'assets/icon-32.png', 'assets/icon-180.png', 'assets/icon-192.png',
  'assets/icon-512.png', 'assets/icon-maskable-512.png',
];
const OPTIONAL_SHELL = [
  'assets/hero.webp', 'assets/dm-sans.woff2', 'assets/lora.woff2', 'assets/symbols.woff2', 'data/fuentes.txt',
];
const BIBLE = [
  'data/catalog.json', 'data/bes.txt', 'data/rv1909.txt', 'data/refs.b64.txt',
  'data/refs-cap.b64.txt', 'data/refs-clase.b64.txt', 'data/rojo.txt',
];
const originalPath = /^data\/orig\/(?:b(?:0[1-9]|[1-5]\d|6[0-6])\.txt|lex[HG]\.json|conc[HG]\.txt)$/;
const scopedUrl = (path) => new URL(path, SCOPE);

function validResponse(response, path) {
  if (!response.ok) return false;
  const final = new URL(response.url);
  const type = response.headers.get('Content-Type') || '';
  const expected = scopedUrl(path);
  const samePath = final.pathname === expected.pathname || (path === 'index.html' && final.pathname === SCOPE.pathname);
  return final.origin === expected.origin && samePath &&
    (path === 'index.html' ? type.includes('text/html') : !type.includes('text/html'));
}

async function storeFile(cache, path) {
  const url = scopedUrl(path);
  const response = await fetch(url, { cache: 'reload', credentials: 'same-origin' });
  if (!validResponse(response, path)) throw new Error(`No se pudo descargar ${path}.`);
  await cache.put(url, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL.map((path) => storeFile(shell, path)));
    await Promise.allSettled(OPTIONAL_SHELL.map((path) => storeFile(shell, path)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(`${PREFIX}shell-`) && name !== SHELL_CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function getSnapshot() {
  const state = await caches.open(STATE_CACHE);
  const response = await state.match(STATE_KEY);
  const snapshot = response ? await response.json() : null;
  return snapshot?.name?.startsWith(DATA_PREFIX) ? snapshot : null;
}

async function offlineStatus() {
  const snapshot = await getSnapshot();
  if (!snapshot || !await caches.has(snapshot.name)) return { ready: false };
  const cache = await caches.open(snapshot.name);
  const keys = new Set((await cache.keys()).map((request) => request.url));
  const ready = BIBLE.every((path) => keys.has(scopedUrl(path).href));
  return { ready, updateAvailable: ready && snapshot.version !== DATA_VERSION };
}

let activeDownload = null;

function send(port, message) {
  try { port.postMessage(message); } catch { /* la pestaña pudo cerrarse */ }
}

async function saveBible(progress) {
  const name = `${DATA_PREFIX}${DATA_VERSION}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const state = await caches.open(STATE_CACHE);
  const previous = await getSnapshot();
  const candidate = await caches.open(name);
  try {
    // Cada archivo se confirma antes de publicar el puntero al conjunto completo.
    let completed = 0;
    for (const path of BIBLE) {
      await storeFile(candidate, path);
      progress(++completed);
    }
    await state.put(STATE_KEY, new Response(JSON.stringify({ name, version: DATA_VERSION }), {
      headers: { 'Content-Type': 'application/json' },
    }));
  } catch (error) {
    await caches.delete(name).catch(() => {});
    throw error;
  }

  // Retén la edición que se usaba antes para lecturas que ya la estaban consultando.
  const names = await caches.keys().catch(() => []);
  await Promise.allSettled(names.filter((key) => key.startsWith(DATA_PREFIX) && key !== name && key !== previous?.name)
    .map((key) => caches.delete(key)));
}

function download(port) {
  if (activeDownload) {
    activeDownload.ports.add(port);
    send(port, activeDownload.progress);
    return activeDownload.promise;
  }

  const task = { ports: new Set([port]), progress: { type: 'progress', completed: 0, total: BIBLE.length } };
  const broadcast = (message) => { for (const listener of task.ports) send(listener, message); };
  const progress = (completed) => {
    task.progress = { type: 'progress', completed, total: BIBLE.length };
    broadcast(task.progress);
  };
  activeDownload = task;
  progress(0);
  task.promise = saveBible(progress).then(
    () => broadcast({ type: 'complete', ready: true }),
    async () => broadcast({ type: 'error', ...await offlineStatus().catch(() => ({ ready: false })) }),
  ).finally(() => { activeDownload = null; });
  return task.promise;
}

self.addEventListener('message', (event) => {
  const port = event.ports[0];
  if (!port) return;
  if (event.data?.type === 'offline-download') event.waitUntil(download(port));
  if (event.data?.type === 'offline-status') {
    event.waitUntil(offlineStatus().then(
      (status) => send(port, { type: 'status', ...status }),
      () => send(port, { type: 'error', ready: false }),
    ));
  }
});

async function shellResponse(request, path) {
  try { return await fetch(request); }
  catch (error) {
    const cached = await (await caches.open(SHELL_CACHE)).match(scopedUrl(path));
    if (cached) return cached;
    throw error;
  }
}

async function bibleResponse(request, path) {
  const cached = await (async () => {
    const snapshot = await getSnapshot();
    if (snapshot) return (await caches.open(snapshot.name)).match(scopedUrl(path));
  })().catch(() => null);
  return cached || fetch(request);
}

function originalResponse(event, path) {
  const request = event.request;
  const state = getSnapshot().catch(() => null);
  const network = Promise.all([state, fetch(request)]);
  event.waitUntil(network.then(([snapshot, response]) => {
    if (!snapshot || !validResponse(response, path)) return;
    const copy = response.clone();
    return caches.open(ORIGINALS_CACHE).then((cache) => cache.put(request, copy));
  }).catch(() => {}));
  return network.then(([, response]) => response).catch(async (error) => {
    const cached = await (await caches.open(ORIGINALS_CACHE)).match(request);
    if (cached) return cached;
    throw error;
  });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  const path = url.pathname.slice(SCOPE.pathname.length);
  if (request.mode === 'navigate' && (path === '' || path === 'index.html')) {
    event.respondWith(shellResponse(request, 'index.html'));
  } else if (SHELL.includes(path) || OPTIONAL_SHELL.includes(path)) {
    event.respondWith(shellResponse(request, path));
  } else if (BIBLE.includes(path)) {
    event.respondWith(bibleResponse(request, path));
  } else if (originalPath.test(path)) {
    event.respondWith(originalResponse(event, path));
  }
});

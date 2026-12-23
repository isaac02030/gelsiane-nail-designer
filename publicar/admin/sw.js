/* Service worker da área da Gelsiane.
   Busca sempre a versão mais recente na internet e usa a cópia guardada só quando não há ligação.
   Os pedidos para /api/ (agenda no servidor, quando existir) nunca são guardados. */

const CACHE = 'gelsiane-admin-v11';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  '../assets/style.css',
  '../assets/admin-novo.css?v=20261223-2',
  '../assets/admin-clientes.css?v=20261223-2',
  '../assets/duracao.js?v=20261210-7',
  '../assets/admin-hoje.js?v=20261223-2',
  '../assets/admin-gestao.js?v=20261223-2',
  '../assets/admin-instalar.js?v=20261223-2',
  '../assets/admin-assistente.js?v=20261223-2',
  '../assets/fontes/cormorant.woff2',
  '../assets/fontes/cormorant-italico.woff2',
  '../assets/fontes/manrope.woff2',
  '../assets/admin.js?v=20261223-2',
  '../assets/admin-clientes.js?v=20261223-2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(request).then((cached) => {
          if (cached) return cached;
          if (request.mode === 'navigate') return caches.match('./index.html');
          return Response.error();
        })
      )
  );
});
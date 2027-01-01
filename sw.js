// Guarda as telas do app no celular, para ele abrir mesmo sem internet.
// Mude a versão sempre que algum arquivo do app mudar.
const VERSAO = 'oficina-4';
const ARQUIVOS = ['./', 'index.html', 'estilo.css', 'app.js', 'titulo.js', 'jspdf.min.js', 'manifest.webmanifest',
  'icone-180.png', 'icone-192.png', 'icone-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO)
    .then((c) => c.addAll(ARQUIVOS.map((a) => new Request(a, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith('oficina-') && n !== VERSAO).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(VERSAO)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((guardado) => guardado || fetch(e.request)));
});

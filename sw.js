addEventListener('install', () => skipWaiting());
addEventListener('activate', (e) => e.waitUntil(registration.unregister()));

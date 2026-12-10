// Carrega do servidor os serviços, horários, bloqueios e fotos antes de arrancar o app.js.
// Se o servidor não responder (por exemplo, a testar com o server.js local), o site arranca
// com os dados que já estiverem guardados neste navegador.
(function () {
  'use strict';

  var script = document.currentScript;
  var appUrl = new URL('app.js', script && script.src ? script.src : location.href).href;
  var SETTING_KEYS = {
    services: 'gelsiane_v2_services',
    hours: 'gelsiane_v2_hours',
    blocks: 'gelsiane_v2_blocks',
    exceptions: 'gelsiane_v2_exceptions',
    gallery: 'gelsiane_v2_gallery',
    custom_photos: 'gelsiane_v2_custom_photos'
  };
  var BOOK_KEY = 'gelsiane_v2_bookings';
  var started = false;

  function startApp() {
    if (started) return;
    started = true;
    var base = new URL('.', appUrl);
    ['duracao.js?v=20261210-5', 'app.js?v=20261210-5'].forEach(function (name) {
      var el = document.createElement('script');
      el.src = new URL(name, base).href;
      el.async = false;
      document.body.appendChild(el);
    });
  }

  function getJson(url) {
    return fetch(url, { cache: 'no-store', credentials: 'same-origin' }).then(function (response) {
      return response
        .json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          if (!response.ok) throw new Error(data.error || 'HTTP ' + response.status);
          return data;
        });
    });
  }

  function save(key, value) {
    try {
      if (value === null || value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      // Sem espaço ou armazenamento bloqueado: o site continua com os valores padrão.
    }
  }

  var manageToken = document.querySelector('#managePanel')
    ? new URLSearchParams(location.search).get('token')
    : null;

  var jobs = [
    getJson('/api/state').then(function (data) {
      var settings = data.settings || {};
      Object.keys(SETTING_KEYS).forEach(function (key) {
        save(SETTING_KEYS[key], Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : null);
      });
      if (!manageToken) save(BOOK_KEY, Array.isArray(data.bookings) ? data.bookings : []);
    })
  ];

  if (manageToken) {
    jobs.push(
      getJson('/api/booking?token=' + encodeURIComponent(manageToken)).then(
        function (data) {
          save(BOOK_KEY, data.booking ? [data.booking] : []);
        },
        function () {
          save(BOOK_KEY, []);
        }
      )
    );
  }

  var fallback = setTimeout(startApp, 8000);
  Promise.all(jobs)
    .catch(function () {
      return null;
    })
    .then(function () {
      clearTimeout(fallback);
      startApp();
    });
})();
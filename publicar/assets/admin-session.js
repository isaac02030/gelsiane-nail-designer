/* Mantém a Gelsiane com a agenda aberta no telemóvel.
   A palavra-passe não fica gravada no aparelho. O servidor deixa um cookie
   HttpOnly (30 dias, renovado quando ela abre a app). Fechar a app ou o
   separador já não pede login outra vez. "Terminar sessão" apaga o cookie.
   Corre antes do admin.js. */
(function () {
  'use strict';

  var TOKEN_KEY = 'gelsiane_admin_token';
  var SENTINEL = 'cookie-session';
  var MARK = 'X-Gelsiane-Admin';

  var login = document.getElementById('adminLogin');
  var sessionReady = false;
  var origFetch = window.fetch.bind(window);

  function showLogin() {
    if (login) login.hidden = false;
  }

  try {
    var storage = window.sessionStorage;
    var rawGet = storage.getItem.bind(storage);
    var rawSet = storage.setItem.bind(storage);
    var rawRemove = storage.removeItem.bind(storage);
    storage.getItem = function (key) {
      if (key === TOKEN_KEY) return SENTINEL;
      return rawGet(key);
    };
    storage.setItem = function (key, value) {
      if (key === TOKEN_KEY) return;
      return rawSet(key, value);
    };
    storage.removeItem = function (key) {
      if (key === TOKEN_KEY) return;
      return rawRemove(key);
    };
  } catch (error) {
    return;
  }

  if (login) login.hidden = true;
  var revealTimer = setTimeout(showLogin, 8000);

  function urlOf(input) {
    if (typeof input === 'string') return input;
    return (input && input.url) || '';
  }

  window.fetch = function (input, init) {
    var url = urlOf(input);
    if (url.indexOf('/api/') === -1 || url.indexOf('/api/session') !== -1) {
      return origFetch(input, init);
    }

    var method = (
      (init && init.method) ||
      (typeof input !== 'string' && input && input.method) ||
      'GET'
    ).toUpperCase();
    var incoming = new Headers(
      (init && init.headers) || (typeof input !== 'string' && input && input.headers) || undefined
    );
    var auth = incoming.get('Authorization') || '';
    var sentinel = auth === 'Bearer ' + SENTINEL;
    var headers = new Headers(incoming);
    if (sentinel) headers.delete('Authorization');
    headers.set(MARK, '1');

    var nextInit = Object.assign({}, init || {}, { credentials: 'include', headers: headers });

    return origFetch(input, nextInit)
      .then(function (response) {
        var opening =
          !sentinel &&
          !sessionReady &&
          method === 'GET' &&
          url.indexOf('/api/state') !== -1 &&
          auth.indexOf('Bearer ') === 0;
        var restoring = sentinel && method === 'GET' && url.indexOf('/api/state') !== -1;
        if (!opening && !restoring) return response;

        return response
          .clone()
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            if (restoring) {
              clearTimeout(revealTimer);
              if (!data || data.admin !== true) showLogin();
              else sessionReady = true;
              return response;
            }
            if (!data || data.admin !== true) return response;
            return origFetch('/api/session', {
              method: 'POST',
              credentials: 'include',
              headers: { Authorization: auth, Accept: 'application/json' },
            })
              .then(function (created) {
                if (created.ok) sessionReady = true;
                return response;
              })
              .catch(function () {
                return response;
              });
          });
      })
      .catch(function (error) {
        if (sentinel) {
          clearTimeout(revealTimer);
          showLogin();
        }
        throw error;
      });
  };

  document.addEventListener(
    'click',
    function (event) {
      var node = event.target;
      if (!node || !node.closest || !node.closest('#adminLogout')) return;
      sessionReady = false;
      origFetch('/api/session', { method: 'DELETE', credentials: 'include' }).catch(function () {});
    },
    true
  );
})();

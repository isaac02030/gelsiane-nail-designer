// Instalação da área como app no telemóvel.
(function () {
  if ('serviceWorker' in navigator) {
    addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
  var btn = document.getElementById('installApp');
  var help = document.getElementById('installHelp');
  var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  var deferred = null;
  if (!btn || !help || standalone) return;
  addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    btn.hidden = false;
  });
  btn.addEventListener('click', function () {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.finally(function () {
      deferred = null;
      btn.hidden = true;
    });
  });
  addEventListener('appinstalled', function () {
    btn.hidden = true;
    help.hidden = true;
  });
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) {
    help.textContent = 'Para instalar no iPhone: toca em Partilhar (o quadrado com a seta) e depois em «Adicionar ao ecrã principal».';
    help.hidden = false;
  }
})();

// Página que a cliente abre pelo link da confirmação: ver, guardar no calendário ou cancelar.
(function () {
  'use strict';

  var WHATSAPP = 'https://wa.me/351964292805';
  var CANCEL_LIMIT_HOURS = 4;
  var panel = document.getElementById('managePanel');
  var token = new URLSearchParams(location.search).get('token') || '';
  var booking = null;

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }
  function dayText() {
    var text = new Intl.DateTimeFormat('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(booking.date + 'T12:00:00'));
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  function wa(message) {
    return WHATSAPP + '?text=' + encodeURIComponent(message);
  }
  function whatsappButton(label, message) {
    return '<a class="btn btn-line" href="' + esc(wa(message)) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  }
  function details() {
    var price = booking.price === null || booking.price === undefined ? NaN : Number(booking.price);
    var digits = Number.isInteger(price) ? 0 : 2;
    var priceText = isFinite(price)
      ? ' · ' + new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(price)
      : '';
    return '<dl><dt>Serviço</dt><dd>' + esc(booking.service) + esc(priceText) + '</dd>' +
      '<dt>Dia</dt><dd>' + esc(dayText()) + '</dd>' +
      '<dt>Hora</dt><dd>' + esc(booking.time) + ' (cerca de ' + esc(formatDuracao(booking.duration)) + ')</dd>' +
      '<dt>Morada</dt><dd>Av. Vitorino Nemésio, 20, 1.º B, Portalegre</dd></dl>';
  }
  function show(title, body) {
    panel.innerHTML = '<h3>' + title + '</h3>' + body;
  }
  function draw() {
    var status = String(booking.status || '').toLowerCase();
    var about = 'a minha marcação de ' + booking.service + ', ' + dayText().toLowerCase() + ' às ' + booking.time;
    var talk = whatsappButton('Falar com a Gelsiane', 'Olá Gelsiane! Preciso de falar contigo sobre ' + about + '.');
    var again = '<a class="btn btn-wine" href="/?servico=' + encodeURIComponent(booking.service) + '#marcar">Marcar outro horário</a>';

    if (status === 'cancelada') return show('Marcação cancelada', details() + '<div class="done-actions">' + again + '</div>');
    var hoursLeft = (new Date(booking.date + 'T' + booking.time + ':00') - Date.now()) / 3600000;
    if (status === 'concluída' || status === 'faltou' || hoursLeft < -(Number(booking.duration) || 60) / 60) {
      return show('Esta marcação já passou', details() + '<div class="done-actions">' + again + '</div>');
    }
    var confirmed = status === 'confirmada';
    var title = confirmed ? 'Marcação confirmada' : 'À espera de confirmação';
    var intro = confirmed ? '' : '<p>A Gelsiane ainda vai confirmar pelo WhatsApp.</p>';
    var calendar = confirmed ? '<button class="btn btn-wine" type="button" data-act="calendar">Guardar no calendário</button>' : '';
    if (hoursLeft < CANCEL_LIMIT_HOURS) {
      return show(title, intro + details() + '<p>Faltam menos de 4 horas, por isso já não dá para cancelar aqui. Se houver algum problema, fala diretamente com a Gelsiane.</p><div class="done-actions">' + calendar + talk + '</div>');
    }
    show(title, intro + details() + '<p>Podes cancelar até 4 horas antes.</p><div class="done-actions">' + calendar + talk +
      '<button class="btn btn-line" type="button" data-act="ask">Cancelar marcação</button></div>');
  }
  function askCancel() {
    show('Queres mesmo cancelar?', details() + '<p class="status error" id="cancelError" role="alert"></p><div class="done-actions">' +
      '<button class="btn btn-wine" type="button" data-act="cancel">Sim, cancelar</button>' +
      '<button class="btn btn-line" type="button" data-act="keep">Não, manter</button></div>');
  }
  function api(url, options) {
    return fetch(url, options).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (response.ok && data.booking) return data.booking;
        var error = new Error(data.error || 'Algo correu mal. Tenta outra vez daqui a pouco.');
        error.status = response.status;
        throw error;
      });
    });
  }
  function cancel(button) {
    button.disabled = true;
    api('/api/booking/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token }) })
      .then(function (updated) {
        booking = updated;
        draw();
      })
      .catch(function (error) {
        button.disabled = false;
        document.getElementById('cancelError').textContent = error.status ? error.message : 'Sem ligação à internet. A marcação ainda não foi cancelada.';
      });
  }
  function calendarFile() {
    var stamp = function (min) {
      var d = new Date(booking.date + 'T00:00:00');
      d.setMinutes(min);
      return d.toISOString().replace(/[-:]|\.\d{3}/g, '');
    };
    var start = Number(booking.time.slice(0, 2)) * 60 + Number(booking.time.slice(3));
    var text = String(booking.service).replace(/([\\,;])/g, '\\$1');
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gelsiane Nail Designer//PT', 'BEGIN:VEVENT',
      'UID:' + booking.id + '@gelsiane.pages.dev', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''),
      'DTSTART:' + stamp(start), 'DTEND:' + stamp(start + (Number(booking.duration) || 60)),
      'SUMMARY:' + text + ' · Gelsiane Nail Designer', 'LOCATION:Av. Vitorino Nemésio\\, 20\\, 1.º B\\, 7300-011 Portalegre', 'END:VEVENT', 'END:VCALENDAR'];
    var link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar' }));
    link.download = 'marcacao-gelsiane.ics';
    link.click();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 10000);
  }
  function load() {
    if (!token) return show('Link incompleto', '<p>Abre o link tal como o recebeste. Se não der, fala com a Gelsiane.</p><div class="done-actions">' + whatsappButton('Falar com a Gelsiane', 'Olá Gelsiane! O link da minha marcação não abre.') + '</div>');
    api('/api/booking?token=' + encodeURIComponent(token), { cache: 'no-store' })
      .then(function (found) {
        booking = found;
        draw();
      })
      .catch(function (error) {
        if (error.status === 404) {
          return show('Não encontrei esta marcação', '<p>O link pode estar incompleto ou a marcação já não existir. Fala com a Gelsiane para confirmar.</p><div class="done-actions">' + whatsappButton('Falar com a Gelsiane', 'Olá Gelsiane! O link da minha marcação não abre.') + '</div>');
        }
        show('Não foi possível abrir', '<p>Verifica a internet e tenta outra vez.</p><div class="done-actions"><button class="btn btn-wine" type="button" data-act="retry">Tentar outra vez</button></div>');
      });
  }

  panel.addEventListener('click', function (event) {
    var button = event.target.closest('[data-act]');
    if (!button) return;
    var act = button.getAttribute('data-act');
    if (act === 'ask') askCancel();
    if (act === 'keep') draw();
    if (act === 'cancel') cancel(button);
    if (act === 'calendar') calendarFile();
    if (act === 'retry') load();
  });
  load();
})();

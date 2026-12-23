// Página inicial: serviços, galeria e marcação.
(function () {
  'use strict';
  document.documentElement.classList.add('js');

  var WHATSAPP_NUMBER = '351964292805';
  var MAX_DAYS_AHEAD = 30;
  var MIN_NOTICE_MINUTES = 180;
  var SLOT_STEP_MINUTES = 30;
  var SERVICES = [
    { name: 'Fibra', price: 30, duration: 150, note: 'Construção e extensão' },
    { name: 'Manutenção fibra', price: 28, duration: 120, note: 'Manutenção do alongamento' },
    { name: 'Banho de gel', price: 25, duration: 120, note: 'Reforço e acabamento' },
    { name: 'Manutenção banho de gel', price: 25, duration: 105, note: 'Manutenção do banho de gel' },
    { name: 'Gelinho com blindagem', price: 15, duration: 90, note: 'Cor e proteção' },
    { name: 'Unha normal', price: 24, duration: 120, note: 'Serviço clássico' },
    { name: 'Mão ou pé', price: 12, duration: 60, note: 'Valor por serviço' },
    { name: 'Troca de esmalte', price: 10, duration: 60, note: 'Nova cor' },
    { name: 'Remoção de unhas', price: 10, duration: 60, note: 'Remoção cuidada' },
    { name: 'Mudança de formato', price: 10, duration: 45, note: 'Extra ao serviço' },
    { name: 'Encapsulada (2 unhas)', price: 5, duration: 30, note: 'Desenho por baixo do gel' },
    { name: 'Repor unha', price: 1, duration: 30, note: 'Valor por unha', unit: 'por unha' }
  ];
  // 0 = domingo ... 6 = sábado
  var OPENING_HOURS = {
    0: null,
    1: ['10:00', '19:00'],
    2: ['10:00', '19:00'],
    3: ['10:00', '19:00'],
    4: ['10:00', '19:00'],
    5: ['10:00', '19:00'],
    6: ['10:00', '14:00']
  };

  var dateFormatter = new Intl.DateTimeFormat('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' });

  function formatPrice(value) {
    var digits = Number.isInteger(Number(value)) ? 0 : 2;
    return new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  }
  function formatDuration(minutes) {
    return formatDuracao(minutes);
  }
  function toISODate(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function parseISODate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
    var parts = value.split('-').map(Number);
    var d = new Date(parts[0], parts[1] - 1, parts[2]);
    return d.getMonth() === parts[1] - 1 ? d : null;
  }
  function toMinutes(hhmm) {
    var parts = hhmm.split(':').map(Number);
    return parts[0] * 60 + parts[1];
  }
  function fromMinutes(total) {
    return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
  }
  function escapeHTML(text) {
    var amp = String.fromCharCode(38);
    var map = { '&': 'amp;', '<': 'lt;', '>': 'gt;', '"': 'quot;', "'": '#39;' };
    return String(text).replace(/[&<>"']/g, function (c) { return amp + map[c]; });
  }
  function capitalize(text) { return text.charAt(0).toUpperCase() + text.slice(1); }

  /* Serviços */
  var servicesList = document.getElementById('servicesList');
  var serviceSelect = document.getElementById('service');
  function renderServices(animate, keepName) {
    servicesList.innerHTML = SERVICES.map(function (s, i) {
      return '<li class="svc' + (animate ? ' reveal' : '') + '">' +
        '<span class="svc-num">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<div><h3>' + escapeHTML(s.name) + '</h3><p>' + (s.note ? escapeHTML(s.note) + ' · ' : '') + 'cerca de ' + formatDuration(s.duration) + '</p></div>' +
        '<span class="svc-price">' + formatPrice(s.price) + (s.unit ? '<small>' + escapeHTML(s.unit) + '</small>' : '') + '</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-service="' + i + '" aria-label="Marcar ' + escapeHTML(s.name) + '">Marcar</button>' +
        '</li>';
    }).join('');
    while (serviceSelect.options.length > 1) serviceSelect.remove(1);
    var keep = '';
    SERVICES.forEach(function (s, i) {
      serviceSelect.add(new Option(s.name + ' · ' + formatPrice(s.price), String(i)));
      if (keepName && s.name === keepName) keep = String(i);
    });
    serviceSelect.value = keep;
  }
  renderServices(true, '');

  /* Formulário de marcação */
  var form = document.getElementById('bookingForm');
  var dateInput = document.getElementById('date');
  var timeSelect = document.getElementById('time');
  var timeHint = document.getElementById('timeHint');
  var nameInput = document.getElementById('name');
  var notesInput = document.getElementById('notes');
  var phoneInput = document.getElementById('phone');
  var submitButton = form.querySelector('button[type="submit"]');
  var serviceSummary = document.getElementById('serviceSummary');
  var formStatus = document.getElementById('formStatus');

  function setDateLimits() {
    var today = new Date();
    var max = new Date();
    max.setDate(max.getDate() + MAX_DAYS_AHEAD);
    dateInput.min = toISODate(today);
    dateInput.max = toISODate(max);
  }
  function selectedService() {
    var index = serviceSelect.value === '' ? -1 : Number(serviceSelect.value);
    return SERVICES[index] || null;
  }
  function setHint(text, warning) {
    timeHint.textContent = text || '';
    timeHint.classList.toggle('warning', Boolean(warning));
  }
  function resetTimes(placeholder) {
    timeSelect.innerHTML = '';
    var opt = new Option(placeholder, '');
    opt.disabled = true;
    opt.selected = true;
    timeSelect.add(opt);
  }
  /* Agenda: serviços, horário, folgas e horas ocupadas vêm do mesmo servidor do painel */
  var agenda = { hours: null, exceptions: {}, blocks: [], bookings: [] };
  var agendaReady = false;
  function isClock(value) {
    return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);
  }
  function validRange(range) {
    return Array.isArray(range) && isClock(range[0]) && isClock(range[1]) ? range : null;
  }
  function hoursFor(iso, date) {
    if (Object.prototype.hasOwnProperty.call(agenda.exceptions, iso)) return validRange(agenda.exceptions[iso]);
    var week = agenda.hours || OPENING_HOURS;
    return validRange(week[date.getDay()]);
  }
  function isFree(iso, start, end) {
    var blocked = agenda.blocks.some(function (b) {
      if (!b || b.date !== iso) return false;
      if (!b.start) return true;
      return isClock(b.start) && isClock(b.end) && start < toMinutes(b.end) && end > toMinutes(b.start);
    });
    if (blocked) return false;
    return !agenda.bookings.some(function (b) {
      if (!b || b.date !== iso || !isClock(b.time)) return false;
      if (String(b.status || '').toLowerCase() === 'cancelada') return false;
      var begin = toMinutes(b.time);
      var length = Number(b.duration) > 0 ? Number(b.duration) : 60;
      return start < begin + length && end > begin;
    });
  }
  function normalizeService(raw) {
    var item = Array.isArray(raw)
      ? { name: raw[0], price: raw[1], duration: raw[2] }
      : raw && typeof raw === 'object' ? raw : null;
    if (!item || typeof item.name !== 'string' || !item.name.trim()) return null;
    var price = item.price === null || item.price === '' ? NaN : Number(item.price);
    var duration = Math.round(Number(item.duration));
    if (!isFinite(price) || !(duration >= 5 && duration <= 720)) return null;
    var local = SERVICES.filter(function (s) { return s.name === item.name.trim(); })[0];
    return {
      name: item.name.trim(),
      price: price,
      duration: duration,
      note: typeof item.note === 'string' && item.note.trim() ? item.note : (local ? local.note : ''),
      unit: local && local.unit ? local.unit : ''
    };
  }
  function loadAgenda() {
    return fetch('/api/state', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Agenda indisponível (' + response.status + ')');
        return response.json();
      })
      .then(function (data) {
        var settings = data && data.settings && typeof data.settings === 'object' ? data.settings : {};
        agendaReady = true;
        agenda.hours = settings.hours && typeof settings.hours === 'object' ? settings.hours : null;
        agenda.exceptions = settings.exceptions && typeof settings.exceptions === 'object' && !Array.isArray(settings.exceptions) ? settings.exceptions : {};
        agenda.blocks = Array.isArray(settings.blocks) ? settings.blocks : [];
        agenda.bookings = data && Array.isArray(data.bookings) ? data.bookings : [];
        if (Array.isArray(settings.services)) {
          var list = settings.services.map(normalizeService).filter(Boolean);
          if (list.length) {
            var current = selectedService();
            SERVICES = list;
            renderServices(false, current ? current.name : '');
          }
        }
        updateServiceSummary();
        updateTimes();
        renderHours();
        renderGallery(settings.gallery_home, data && data.photos);
        if (data && data.assistant === true) loadAssistant();
      })
      .catch(function () {
        /* Sem servidor (por exemplo, ficheiro aberto no computador): fica o horário fixo e o envio passa para o WhatsApp. */
      });
  }
  // A conversa com a assistente só é carregada quando a Gelsiane a tem ligada.
  function loadAssistant() {
    if (document.getElementById('assistScript')) return;
    var script = document.createElement('script');
    script.id = 'assistScript';
    script.src = '/assets/assistente.js?v=20261223-1';
    document.body.appendChild(script);
    document.addEventListener('agenda-mudou', loadAgenda);
  }
  function whatsappLink(service, date, time, name, notes, booked) {
    var lines = [
      booked ? 'Olá Gelsiane! Acabei de pedir uma marcação pelo site.' : 'Olá Gelsiane! Gostava de fazer uma marcação.',
      '',
      'Serviço: ' + service.name + ' (' + formatPrice(service.price) + (service.unit ? ' ' + service.unit : '') + ')',
      'Dia: ' + capitalize(dateFormatter.format(date)),
      'Hora: ' + time,
      'Nome: ' + name
    ];
    if (notes) lines.push('Observações: ' + notes);
    lines.push('', 'Fico a aguardar a confirmação. Obrigada!');
    return 'https://wa.me/' + WHATSAPP_NUMBER + '?text=' + encodeURIComponent(lines.join('\n'));
  }

  function updateServiceSummary() {
    var s = selectedService();
    serviceSummary.textContent = s
      ? s.name + ': ' + formatPrice(s.price) + (s.unit ? ' ' + s.unit : '') + ', cerca de ' + formatDuration(s.duration) + '.'
      : '';
  }
  // Horas livres de um dia para o serviço escolhido.
  function slotsFor(value, date) {
    var hours = hoursFor(value, date);
    if (!hours) return [];
    var service = selectedService();
    var duration = service ? service.duration : 60;
    var open = toMinutes(hours[0]);
    var close = toMinutes(hours[1]);
    var earliest = open;
    if (value === toISODate(new Date())) {
      var now = new Date();
      earliest = Math.max(open, now.getHours() * 60 + now.getMinutes() + MIN_NOTICE_MINUTES);
    }
    var slots = [];
    for (var t = open; t + duration <= close; t += SLOT_STEP_MINUTES) {
      if (t >= earliest && isFree(value, t, t + duration)) slots.push(fromMinutes(t));
    }
    return slots;
  }

  // Atalhos: a primeira hora livre da manhã e da tarde dos próximos dias.
  function renderQuick() {
    var box = document.getElementById('quickSlots');
    var list = document.getElementById('quickList');
    var found = [];
    if (selectedService() && agendaReady) {
      for (var i = 0; i <= MAX_DAYS_AHEAD && found.length < 6; i += 1) {
        var day = new Date();
        day.setHours(12, 0, 0, 0);
        day.setDate(day.getDate() + i);
        var value = toISODate(day);
        var slots = slotsFor(value, day);
        var picks = [slots.filter(function (s) { return s < '13:00'; })[0], slots.filter(function (s) { return s >= '13:00'; })[0]];
        picks.forEach(function (time) {
          if (time && found.length < 6) found.push({ value: value, day: day, time: time });
        });
      }
    }
    box.hidden = !found.length;
    list.innerHTML = found.map(function (f) {
      var on = dateInput.value === f.value && timeSelect.value === f.time;
      var label = f.value === toISODate(new Date()) ? 'Hoje' : f.day.toLocaleDateString('pt-PT', { weekday: 'short' }).replace('.', '').slice(0, 3) + ' ' + f.day.getDate() + '/' + (f.day.getMonth() + 1);
      return '<button type="button" data-day="' + f.value + '" data-time="' + f.time + '" aria-pressed="' + on + '">' + escapeHTML(capitalize(label)) + '<b>' + f.time + '</b></button>';
    }).join('');
  }
  document.getElementById('quickList').addEventListener('click', function (event) {
    var button = event.target.closest('button');
    if (!button) return;
    dateInput.value = button.getAttribute('data-day');
    updateTimes();
    timeSelect.value = button.getAttribute('data-time');
    clearErrors();
    renderQuick();
    var again = document.querySelector('#quickList [aria-pressed="true"]');
    if (again) again.focus({ preventScroll: true });
  });

  function renderHours() {
    var names = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    if (!agenda.hours) return;
    var groups = [];
    [1, 2, 3, 4, 5, 6, 0].forEach(function (d) {
      var range = validRange(agenda.hours[d]);
      var text = range ? range[0] + ' - ' + range[1] : 'Fechado';
      var last = groups[groups.length - 1];
      if (last && last.text === text) last.to = d;
      else groups.push({ from: d, to: d, text: text });
    });
    document.getElementById('hoursBody').innerHTML = groups.map(function (g) {
      var label = g.from === g.to ? names[g.from] : names[g.from] + (g.to === g.from + 1 ? ' e ' : ' a ') + names[g.to].toLowerCase();
      return '<tr><th scope="row">' + label + '</th><td>' + escapeHTML(g.text) + '</td></tr>';
    }).join('');
  }

  // A escolha feita no painel («Galeria e fotos»). Sem escolha, ficam as fotografias da página.
  function renderGallery(selection, photos) {
    if (!Array.isArray(selection)) return;
    var host = document.getElementById('gallery');
    var known = {};
    (Array.isArray(photos) ? photos : []).forEach(function (p) {
      if (p && /^\/api\/fotos\/[a-z0-9-]+$/.test(p.src)) known[p.id] = { small: p.src, large: p.src, name: p.name };
    });
    for (var i = 1; i <= 14; i += 1) {
      var id = 'foto-' + String(i).padStart(2, '0');
      known[id] = { small: 'assets/clientes/' + id + '-520.webp', large: 'assets/clientes/' + id + '-900.webp', name: '' };
    }
    var list = selection.filter(function (id) { return Object.prototype.hasOwnProperty.call(known, id); });
    document.getElementById('galeria').hidden = !list.length;
    host.innerHTML = list.map(function (id, n) {
      var p = known[id];
      var big = n % 7 === 0;
      var label = p.name || 'Trabalho ' + (n + 1) + ' de ' + list.length;
      return '<button class="g-item' + (big ? ' big' : '') + '" type="button" data-src="' + escapeHTML(p.large) + '" data-label="' + escapeHTML(label) + '" aria-label="Ampliar: ' + escapeHTML(label) + '">' +
        '<img src="' + escapeHTML(big ? p.large : p.small) + '" alt="' + escapeHTML('Unhas feitas pela Gelsiane: ' + label) + '" loading="lazy"></button>';
    }).join('');
    document.getElementById('galleryAll').hidden = list.length <= 7;
  }

  function updateTimes() {
    fillTimes();
    renderQuick();
  }
  function fillTimes() {
    setDateLimits();
    var previous = timeSelect.value;
    var value = dateInput.value;
    if (!value) {
      resetTimes('Escolhe primeiro o dia');
      timeSelect.disabled = true;
      setHint('');
      return;
    }
    var date = parseISODate(value);
    if (!date || value < dateInput.min || value > dateInput.max) {
      resetTimes('Data indisponível');
      timeSelect.disabled = true;
      setHint('Podes marcar a partir de hoje e até ' + MAX_DAYS_AHEAD + ' dias depois.', true);
      return;
    }
    var hours = hoursFor(value, date);
    if (!hours) {
      resetTimes('Fechado');
      timeSelect.disabled = true;
      setHint('Neste dia não há atendimento. Escolhe outro dia.', true);
      return;
    }
    var slots = slotsFor(value, date);
    if (!slots.length) {
      resetTimes('Sem horas possíveis');
      timeSelect.disabled = true;
      setHint('Neste dia já não há horas livres para este serviço. Experimenta outro dia.', true);
      return;
    }
    resetTimes('Escolhe uma hora');
    slots.forEach(function (slot) {
      timeSelect.add(new Option(slot, slot, false, slot === previous));
    });
    timeSelect.disabled = false;
    var dayName = dateFormatter.format(date).split(',')[0];
    setHint('Horário de ' + dayName + ' das ' + hours[0] + ' às ' + hours[1] + '. Só aparecem as horas livres.');
  }
  // Erro escrito junto do campo, para se ver sem procurar.
  function clearErrors() {
    form.querySelectorAll('.field-error').forEach(function (el) { el.remove(); });
    form.querySelectorAll('[aria-invalid]').forEach(function (el) {
      el.removeAttribute('aria-invalid');
      if (el.id === 'notes') return;
      el.removeAttribute('aria-describedby');
    });
  }
  function fieldError(input, message) {
    var p = document.createElement('p');
    p.className = 'field-error';
    p.id = input.id + 'Error';
    p.textContent = message;
    input.closest('.field').appendChild(p);
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', p.id);
    input.closest('.field').scrollIntoView({ behavior: 'smooth', block: 'center' });
    input.focus({ preventScroll: true });
  }
  // Números de Portugal com 9 algarismos; os de fora precisam do indicativo com +.
  function validPhone(value) {
    if (!/^[+\d][\d\s().-]{5,24}$/.test(value)) return false;
    var digits = value.replace(/\D/g, '');
    var international = value.charAt(0) === '+' || digits.indexOf('00') === 0;
    if (digits.indexOf('00') === 0) digits = digits.slice(2);
    if (!international && digits.length === 9) digits = '351' + digits;
    if (digits.indexOf('351') === 0) return /^351[29]\d{8}$/.test(digits);
    return international && /^[1-9]\d{7,14}$/.test(digits);
  }
  function showStatus(type, html) {
    formStatus.className = 'status ' + type;
    formStatus.innerHTML = html;
  }

  serviceSelect.addEventListener('change', function () {
    updateServiceSummary();
    updateTimes();
  });
  dateInput.addEventListener('change', updateTimes);
  dateInput.addEventListener('input', updateTimes);
  timeSelect.addEventListener('change', renderQuick);
  form.addEventListener('input', clearErrors);

  function goToForm() {
    showForm();
    document.getElementById('bookingCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  // «Marcar» leva ao formulário, não ao título da secção.
  document.addEventListener('click', function (event) {
    var link = event.target.closest('a[href="#marcar"]');
    if (!link) return;
    event.preventDefault();
    history.replaceState(null, '', '#marcar');
    goToForm();
  });

  servicesList.addEventListener('click', function (event) {
    var button = event.target.closest('[data-service]');
    if (!button) return;
    serviceSelect.value = button.getAttribute('data-service');
    serviceSelect.dispatchEvent(new Event('change'));
    goToForm();
    setTimeout(function () { serviceSelect.focus({ preventScroll: true }); }, 400);
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    formStatus.className = 'status';
    formStatus.innerHTML = '';
    clearErrors();

    var service = selectedService();
    if (!service) {
      fieldError(serviceSelect, 'Escolhe o serviço que queres marcar.');
      return;
    }
    updateTimes();
    var date = parseISODate(dateInput.value);
    if (!date || timeSelect.disabled) {
      fieldError(dateInput, dateInput.value ? 'Neste dia não há horas livres. Escolhe outro.' : 'Escolhe o dia.');
      return;
    }
    if (!timeSelect.value) {
      fieldError(timeSelect, 'Escolhe a hora que preferes.');
      return;
    }
    var name = nameInput.value.trim();
    if (name.length < 2) {
      fieldError(nameInput, 'Escreve o teu nome.');
      return;
    }

    var phone = phoneInput.value.trim();
    if (!validPhone(phone)) {
      fieldError(phoneInput, 'Confirma o número: 9 algarismos, ou o indicativo com + se for de outro país.');
      return;
    }
    if (form.dataset.sending === '1') return;

    var isoDate = dateInput.value;
    var time = timeSelect.value;
    var notes = notesInput.value.trim();
    var fallbackUrl = whatsappLink(service, date, time, name, notes, false);
    form.dataset.sending = '1';
    if (submitButton) submitButton.disabled = true;
    showStatus('', 'A enviar o pedido…');

    fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name,
        phone: phone,
        service: service.name,
        date: isoDate,
        time: time,
        notes: notes,
        website: form.elements.website.value
      })
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (response.ok && data && data.booking) return data.booking;
          var err = new Error(data && data.error ? data.error : 'Não foi possível enviar o pedido. Tenta outra vez daqui a pouco.');
          err.status = response.status;
          throw err;
        });
      })
      .then(function (booking) {
        agenda.bookings.push({ date: isoDate, time: time, duration: service.duration, status: 'Pendente' });
        showStatus('', '');
        showDone(booking, date, name);
        form.reset();
        updateServiceSummary();
        updateTimes();
      })
      .catch(function (err) {
        var status = err && err.status;
        if (status === 409) {
          showStatus('error', escapeHTML(err.message));
          loadAgenda();
          return;
        }
        if (status && status < 500 && status !== 404) {
          showStatus('error', escapeHTML(err.message));
          return;
        }
        showStatus('error', 'Não foi possível ligar à agenda agora. Podes <a class="link" href="' + escapeHTML(fallbackUrl) + '" target="_blank" rel="noopener noreferrer">enviar o pedido pelo WhatsApp</a>.');
      })
      .finally(function () {
        form.dataset.sending = '';
        if (submitButton) submitButton.disabled = false;
      });
  });

  function showForm() {
    form.hidden = false;
    document.getElementById('bookingDone').hidden = true;
  }
  function showDone(booking, date, name) {
    var done = document.getElementById('bookingDone');
    var manage = booking.manageToken ? '/gerir.html?token=' + encodeURIComponent(booking.manageToken) : '';
    var hello = 'Olá Gelsiane! Sou ' + name + ' e pedi ' + booking.service + ' para ' + dateFormatter.format(date) + ' às ' + booking.time + '.';
    done.innerHTML =
      '<h3>Pedido enviado</h3>' +
      '<p>A hora fica reservada para ti enquanto a Gelsiane vê o pedido. <b>A marcação só é certa quando ela te confirmar pelo WhatsApp.</b></p>' +
      '<dl><dt>Serviço</dt><dd>' + escapeHTML(booking.service) + ' · ' + formatPrice(booking.price) + '</dd>' +
      '<dt>Dia</dt><dd>' + escapeHTML(capitalize(dateFormatter.format(date))) + '</dd>' +
      '<dt>Hora</dt><dd>' + escapeHTML(booking.time) + '</dd></dl>' +
      '<div class="done-actions">' +
      (manage ? '<a class="btn btn-wine" href="' + escapeHTML(manage) + '">Ver ou cancelar o pedido</a>' : '') +
      '<a class="btn btn-line" href="https://wa.me/' + WHATSAPP_NUMBER + '?text=' + encodeURIComponent(hello) + '" target="_blank" rel="noopener noreferrer">Falar com a Gelsiane</a>' +
      '<button class="btn btn-line" type="button" id="bookAnother">Marcar outro serviço</button></div>';
    form.hidden = true;
    done.hidden = false;
    document.getElementById('bookAnother').addEventListener('click', goToForm);
    document.getElementById('bookingCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    done.focus({ preventScroll: true });
  }

  // Link com o serviço já escolhido: /?servico=Fibra#marcar
  function pickFromAddress() {
    var wanted = (new URLSearchParams(location.search).get('servico') || '').trim().toLowerCase();
    var index = wanted ? SERVICES.findIndex(function (s) { return s.name.toLowerCase() === wanted; }) : -1;
    if (index >= 0 && serviceSelect.value === '') {
      serviceSelect.value = String(index);
      serviceSelect.dispatchEvent(new Event('change'));
    }
    if (location.hash === '#marcar') document.getElementById('bookingCard').scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function openPrivacy() {
    if (location.hash !== '#privacidade') return;
    document.getElementById('privacyDetails').open = true;
    document.getElementById('privacidade').scrollIntoView();
  }
  addEventListener('hashchange', openPrivacy);
  document.addEventListener('click', function (event) {
    if (event.target.closest('a[href="#privacidade"]')) document.getElementById('privacyDetails').open = true;
  });
  openPrivacy();

  setDateLimits();
  loadAgenda().then(pickFromAddress);

  /* Menu */
  var header = document.getElementById('header');
  var menuToggle = document.getElementById('menuToggle');
  var nav = document.getElementById('mainNav');
  function setMenu(open) {
    nav.classList.toggle('open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
  }
  menuToggle.addEventListener('click', function () {
    setMenu(menuToggle.getAttribute('aria-expanded') !== 'true');
  });
  nav.addEventListener('click', function (event) {
    if (event.target.closest('a')) setMenu(false);
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && nav.classList.contains('open')) {
      setMenu(false);
      menuToggle.focus();
    }
  });
  /* Menu discreto da área da Gelsiane */
var adminToggle = document.getElementById('adminToggle');
var adminDropdown = document.getElementById('adminDropdown');
function setAdminMenu(open) {
  adminDropdown.hidden = !open;
  adminToggle.setAttribute('aria-expanded', String(open));
}
if (adminToggle && adminDropdown) {
  adminToggle.addEventListener('click', function (event) {
    event.stopPropagation();
    setAdminMenu(adminDropdown.hidden);
  });
  document.addEventListener('click', function (event) {
    if (!adminDropdown.hidden && !event.target.closest('.admin-menu')) setAdminMenu(false);
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !adminDropdown.hidden) {
      setAdminMenu(false);
      adminToggle.focus();
    }
  });
}

function onScroll() { header.classList.toggle('scrolled', window.scrollY > 20); }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* Galeria */
  document.getElementById('galleryAll').addEventListener('click', function () {
    document.getElementById('gallery').classList.add('all');
    var next = document.querySelector('#gallery .g-item:nth-child(8)');
    if (next) next.focus({ preventScroll: true });
  });
  var lightbox = document.getElementById('lightbox');
  var lightboxImg = lightbox.querySelector('img');
  var lightboxCaption = lightbox.querySelector('.lightbox-caption');
  document.getElementById('gallery').addEventListener('click', function (event) {
    var item = event.target.closest('.g-item');
    if (!item) return;
    var label = item.getAttribute('data-label') || '';
    lightboxImg.src = item.getAttribute('data-src') || '';
    lightboxImg.alt = label;
    lightboxCaption.textContent = label;
    if (typeof lightbox.showModal === 'function') {
      lightbox.showModal();
    } else {
      window.open(lightboxImg.src, '_blank', 'noopener');
    }
  });
  lightbox.querySelector('.lightbox-close').addEventListener('click', function () { lightbox.close(); });
  lightbox.addEventListener('click', function (event) {
    if (event.target === lightbox) lightbox.close();
  });

  /* Animações e botão fixo no telemóvel */
  var reveals = document.querySelectorAll('.reveal');
  var mobileCta = document.getElementById('mobileCta');
  if ('IntersectionObserver' in window) {
    var revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    reveals.forEach(function (el) { revealObserver.observe(el); });

    var heroVisible = true;
    var bookingVisible = false;
    var ctaObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.target.id === 'inicio') heroVisible = entry.isIntersecting;
        if (entry.target.id === 'marcar') bookingVisible = entry.isIntersecting;
      });
      mobileCta.classList.toggle('show', !heroVisible && !bookingVisible);
    });
    ctaObserver.observe(document.getElementById('inicio'));
    ctaObserver.observe(document.getElementById('marcar'));
  } else {
    reveals.forEach(function (el) { el.classList.add('is-in'); });
  }

  document.getElementById('year').textContent = String(new Date().getFullYear());
})();

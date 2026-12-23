/* Conversa com a assistente virtual, para as clientes.
   O site.js só carrega este ficheiro quando a Gelsiane tem a assistente ligada no painel. */
(function () {
  'use strict';

  var PHONE = '351964292805';
  var KEEP = 'gelsiane-assistente';
  var HELLO = 'Olá! Sou a assistente virtual da Gelsiane, um programa de inteligência artificial. Ajudo-te com preços, horas livres e pedidos de marcação. O que precisas?';
  var IDEAS = ['Quanto custa a fibra?', 'Que horas há livres esta semana?', 'Quero marcar'];

  var chat = null;
  var lines = [];
  var busy = false;

  function make(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  // Fica só neste separador do telemóvel: serve para não perder a conversa ao atualizar a página.
  function remember() {
    try {
      sessionStorage.setItem(KEEP, JSON.stringify({ chat: chat, lines: lines }));
    } catch (error) { /* Sem memória disponível, a conversa funciona na mesma. */ }
  }
  try {
    var old = JSON.parse(sessionStorage.getItem(KEEP) || 'null');
    if (old && Array.isArray(old.lines)) {
      chat = old.chat;
      lines = old.lines.filter(function (line) { return line.kind !== 'erro'; });
    }
  } catch (error) { /* Conversa guardada ilegível: começa do zero. */ }

  var open = make('button', 'btn assist-open', 'Tirar dúvidas');
  open.type = 'button';
  open.setAttribute('aria-haspopup', 'dialog');

  var dialog = make('dialog', 'assist');
  dialog.setAttribute('aria-labelledby', 'assistTitle');
  dialog.innerHTML =
    '<div class="assist-top"><div><h2 id="assistTitle">Assistente virtual</h2><p>Não é uma pessoa. A Gelsiane confirma as marcações.</p></div>' +
    '<button class="btn btn-ghost btn-sm" type="button" data-close>Fechar</button></div>' +
    '<div class="assist-list" role="log" aria-live="polite" tabindex="0" aria-label="Conversa"></div>' +
    '<form class="assist-form"><label class="assist-label" for="assistText">Mensagem</label>' +
    '<textarea id="assistText" rows="1" maxlength="1000" placeholder="Escreve aqui" enterkeyhint="send"></textarea>' +
    '<button class="btn btn-sm" type="submit">Enviar</button></form>' +
    '<p class="assist-foot"><span>Não escrevas dados de saúde. <a class="link" href="#privacidade" data-privacy>Privacidade</a></span>' +
    '<button type="button" class="link" data-restart>Recomeçar</button></p>';

  var list = dialog.querySelector('.assist-list');
  var form = dialog.querySelector('form');
  var field = dialog.querySelector('textarea');

  function whatsapp(text) {
    var a = make('a', 'btn btn-sm', 'Falar no WhatsApp');
    a.href = 'https://wa.me/' + PHONE + '?text=' + encodeURIComponent(text);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function draw() {
    list.textContent = '';
    list.appendChild(make('p', 'assist-msg', HELLO));
    if (!lines.length) {
      var ideas = make('div', 'assist-ideas');
      IDEAS.forEach(function (text) {
        var b = make('button', '', text);
        b.type = 'button';
        b.addEventListener('click', function () { send(text); });
        ideas.appendChild(b);
      });
      list.appendChild(ideas);
    }
    lines.forEach(function (line) {
      list.appendChild(make('p', 'assist-msg ' + line.kind, line.text));
      if (line.booking) {
        var card = make('div', 'assist-card');
        card.appendChild(make('b', '', 'Pedido por confirmar'));
        card.appendChild(make('span', '', line.booking.service + ', ' + line.booking.day + ' às ' + line.booking.time));
        if (/^https?:\/\/[^/]+\/gerir\?token=[a-f0-9]+$/.test(line.booking.link || '')) {
          var a = make('a', 'btn btn-sm', 'Ver ou cancelar');
          a.href = line.booking.link;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          card.appendChild(a);
        }
        list.appendChild(card);
      }
      if (line.whatsapp || line.kind === 'erro') {
        var row = make('div', 'assist-actions');
        row.appendChild(whatsapp('Olá Gelsiane! Vim do teu site e gostava de falar contigo.'));
        list.appendChild(row);
      }
    });
    if (busy) list.appendChild(make('p', 'assist-wait', 'A escrever…'));
    form.querySelector('button').disabled = busy;
    dialog.querySelector('[data-restart]').disabled = busy;
    list.scrollTop = list.scrollHeight;
  }

  function send(text) {
    var message = text.trim();
    if (!message || busy) return;
    lines = lines.filter(function (line) { return line.kind !== 'erro'; });
    lines.push({ kind: 'dela', text: message });
    busy = true;
    field.value = '';
    draw();
    fetch('/api/agente/conversa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat: chat, message: message })
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (response.ok && data.reply) return data;
          // Conversa apagada ou no limite: a próxima mensagem começa outra.
          if (response.status === 404) chat = null;
          throw new Error(data.error || 'Não consegui responder agora. Tenta outra vez.');
        });
      })
      .then(function (data) {
        chat = data.chat;
        lines.push({ kind: 'bot', text: data.reply, booking: data.booking, whatsapp: data.whatsapp });
        if (data.booking) document.dispatchEvent(new Event('agenda-mudou'));
      })
      .catch(function (error) {
        lines.pop();
        lines.push({ kind: 'erro', text: error instanceof TypeError ? 'Sem ligação à internet. A tua mensagem não foi enviada.' : error.message });
        if (!field.value) field.value = message;
      })
      .then(function () {
        busy = false;
        remember();
        draw();
      });
  }

  // Com o teclado aberto, a conversa ocupa só a parte do ecrã que se vê.
  var view = window.visualViewport;
  function fit() {
    if (!dialog.open || !view) return;
    dialog.style.setProperty('--assist-h', Math.round(view.height) + 'px');
    dialog.style.setProperty('--assist-top', Math.round(view.offsetTop) + 'px');
    list.scrollTop = list.scrollHeight;
  }
  if (view) {
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
  }

  open.addEventListener('click', function () {
    draw();
    dialog.showModal();
    document.documentElement.classList.add('assist-on');
    fit();
    list.scrollTop = list.scrollHeight;
    // No telemóvel, o teclado só abre quando a cliente tocar no campo.
    if (window.matchMedia('(hover: hover)').matches) field.focus();
  });
  dialog.addEventListener('close', function () { document.documentElement.classList.remove('assist-on'); });
  dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
  dialog.querySelector('[data-close]').addEventListener('click', function () { dialog.close(); });
  dialog.querySelector('[data-restart]').addEventListener('click', function () {
    chat = null;
    lines = [];
    remember();
    draw();
  });
  dialog.querySelector('[data-privacy]').addEventListener('click', function () {
    dialog.close();
    document.getElementById('privacyDetails').open = true;
  });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    send(field.value);
  });
  field.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send(field.value);
    }
  });

  document.getElementById('privacyAssistant').hidden = false;
  document.body.appendChild(open);
  document.body.appendChild(dialog);

  // Enquanto a cliente preenche o pedido, o botão sai da frente.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      open.classList.toggle('away', entries[entries.length - 1].isIntersecting);
    }).observe(document.getElementById('bookingCard'));
  }
})();

/* Ficha da cliente, mensagens prontas para o WhatsApp e adição de várias clientes de uma vez.
   Corre depois do admin.js e usa as variáveis e funções globais dele:
   bookings, services, persist, showView, view, toast, normalizePhone, friendlyDate,
   iso, money, makeAdminToken e openEditBooking. */
(function () {
  'use strict';

  if (typeof bookings === 'undefined' || typeof persist !== 'function') return;

  const PAYMENTS = ['Dinheiro', 'MB Way', 'Cartão'];
  const PHONE_RE = /^[+\d][\d\s().-]{5,24}$/;
  const MAX_NOTES = 2000;

  let fichaId = null;
  let notesDirty = false;

  // ---------- Utilitários ----------

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

  function toMin(time) {
    const [h, m] = String(time || '').split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  }

  function toTime(min) {
    return `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  }

  function durationText(value) {
    return formatDuracao(value);
  }

  function priceText(value) {
    const n = Number(value);
    return value === null || value === undefined || value === '' || !Number.isFinite(n) ? '—' : money(n);
  }

  const list = () => (Array.isArray(bookings) ? bookings : []);
  const findBooking = (id) => list().find((x) => String(x.id) === String(id));
  const isCancelled = (b) => String(b.status || '').toLowerCase() === 'cancelada';

  function statusLabel(status) {
    if (!status || status === 'Pendente') return 'Por confirmar';
    if (String(status).toLowerCase() === 'cancelada') return 'Cancelada';
    return status;
  }

  const statusClass = (status) => statusTone({ status });

  function samePhone(a, b) {
    const da = String(a || '').replace(/\D/g, '');
    const dbDigits = String(b || '').replace(/\D/g, '');
    if (da.length < 6 || dbDigits.length < 6) return false;
    return normalizePhone(a) === normalizePhone(b);
  }

  function whenText(date) {
    const today = iso(new Date());
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (date === today) return `hoje, ${friendlyDate(date)}`;
    if (date === iso(tomorrow)) return `amanhã, ${friendlyDate(date)}`;
    return friendlyDate(date);
  }

  // O link de gestão só funciona se o token estiver gravado no servidor.
  function manageLink(b) {
    if (!b.manageToken) {
      b.manageToken = makeAdminToken();
      persist();
    }
    const url = new URL('../gerir.html', location.href);
    url.searchParams.set('token', b.manageToken);
    return url.href;
  }

  const bookingLink = (b) => bookingPage(b.service);

  function openWa(b, message) {
    const text = message ? `?text=${encodeURIComponent(message)}` : '';
    window.open(`https://wa.me/${normalizePhone(b.phone)}${text}`, '_blank', 'noopener');
  }

  function refreshViews() {
    persist();
    showView(view);
  }

  // ---------- Mensagens prontas ----------

  const TEMPLATES = [
    {
      key: 'confirmacao',
      label: 'Confirmação',
      text: (b) =>
        `Olá ${b.name}! Confirmo o teu horário: ${b.service}, ${friendlyDate(b.date)} às ${b.time}. Até já! 💕\n\nPara gerir ou pedir o cancelamento da marcação (com pelo menos 4 horas de antecedência), usa este link: ${manageLink(b)}`,
    },
    {
      key: 'lembrete',
      label: 'Lembrete',
      text: (b) =>
        `Olá ${b.name}! Só para lembrar a tua marcação de ${b.service}: ${whenText(b.date)}, às ${b.time}. Se precisares de alterar alguma coisa, avisa-me. Até lá! 💕`,
    },
    {
      key: 'horario',
      label: 'Propor outro horário',
      text: (b) =>
        `Olá ${b.name}! Sobre a tua marcação de ${b.service} (${friendlyDate(b.date)} às ${b.time}): precisava de mudar para outro horário. Que dia e hora te dão mais jeito? Assim que me disseres, confirmo. 💕`,
    },
    {
      key: 'cancelamento',
      label: 'Cancelamento',
      text: (b) =>
        `Olá ${b.name}, vou precisar de cancelar a tua marcação de ${b.service} para ${friendlyDate(b.date)} às ${b.time}. Lamento o incómodo. Se quiseres escolher outro horário, podes fazê-lo aqui: ${bookingLink(b)}`,
    },
    {
      key: 'falta',
      label: 'Cliente faltou',
      text: (b) =>
        `Olá ${b.name}! Estava à tua espera para a marcação de ${b.service} (${friendlyDate(b.date)} às ${b.time}). Está tudo bem? Se quiseres marcar outro dia, podes escolher o horário aqui: ${bookingLink(b)}`,
    },
    {
      key: 'agradecimento',
      label: 'Agradecimento',
      text: (b) =>
        `Olá ${b.name}! Obrigada pela tua visita! 💕 Espero que gostes muito das unhas. Quando quiseres marcar a próxima, é só escolher o horário aqui: ${bookingLink(b)}`,
    },
  ];

  function templateText(key, b) {
    const t = TEMPLATES.find((x) => x.key === key) || TEMPLATES[1];
    return t.text(b);
  }

  function defaultTemplate(b) {
    if (b.status === 'Pendente') return 'confirmacao';
    if (b.status === 'Concluída') return 'agradecimento';
    if (b.status === 'Faltou') return 'falta';
    if (isCancelled(b)) return 'cancelamento';
    return 'lembrete';
  }

  // ---------- Ficha da cliente ----------

  function ensureFicha() {
    let dialog = document.getElementById('clientDialog');
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'clientDialog';
    dialog.className = 'edit-booking-dialog client-dialog';
    dialog.setAttribute('aria-labelledby', 'clientDialogTitle');
    document.body.appendChild(dialog);
    dialog.addEventListener('click', onFichaClick);
    dialog.addEventListener('change', (e) => {
      if (e.target && e.target.id === 'clientTemplate') fillMessage();
    });
    dialog.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'clientNotes') notesDirty = true;
    });
    dialog.addEventListener('close', () => {
      fichaId = null;
      notesDirty = false;
    });
    return dialog;
  }

  function clientNotes(b) {
    let best = null;
    for (const x of list()) {
      if (typeof x.clientNotes !== 'string') continue;
      if (x !== b && !samePhone(x.phone, b.phone)) continue;
      if (!best || (Number(x.notesAt) || 0) > (Number(best.notesAt) || 0)) best = x;
    }
    return best ? best.clientNotes : '';
  }

  function actionButton(action, label, primary) {
    return `<button type="button" class="${primary ? 'button' : 'small-action'}" data-ficha-act="${action}">${label}</button>`;
  }

  function fact(label, value) {
    return `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  }

  function openFicha(id) {
    const b = findBooking(id);
    if (!b) return;
    fichaId = String(b.id);
    notesDirty = false;
    renderFicha();
    const dialog = ensureFicha();
    if (!dialog.open) dialog.showModal();
  }

  function renderFicha() {
    const dialog = ensureFicha();
    const b = findBooking(fichaId);
    if (!b) {
      if (dialog.open) dialog.close();
      return;
    }
    const oldNotes = dialog.querySelector('#clientNotes');
    const draftNotes = notesDirty && oldNotes ? oldNotes.value : null;

    const today = iso(new Date());
    const cancelled = isCancelled(b);
    const finished = b.status === 'Concluída' || b.status === 'Faltou';
    // Só dá para concluir a partir de 30 minutos antes da hora marcada.
    const clockNow = new Date();
    const started = b.date < today || (b.date === today && toMin(b.time) <= clockNow.getHours() * 60 + clockNow.getMinutes() + 30);
    const end = toMin(b.time) + (Number(b.duration) || 60);
    const phone = String(b.phone || '');
    const telHref = esc(phone.replace(/[^\d+]/g, ''));
    const missed = list().filter((x) => x !== b && x.status === 'Faltou' && samePhone(x.phone, b.phone)).length;

    const deposit = b.deposit && b.deposit.status === 'recebido' ? Number(b.deposit.amount) || 0 : 0;
    const notes = clientNotes(b);
    const canFinish = !cancelled && !finished && started;
    const price = Number(b.price);
    const paidDefault = Number.isFinite(price) && b.price !== null && b.price !== '' ? Math.max(0, price - deposit) : '';

    const actions = [];
    if (b.status === 'Pendente') actions.push(actionButton('confirm', 'Confirmar + WhatsApp', true));
    if (canFinish) {
      actions.push(actionButton('noshow', 'Faltou'));
    }
    if (!cancelled && !finished) {
      actions.push(actionButton('edit', 'Alterar horário'), actionButton('cancel', 'Cancelar + WhatsApp'));
    }
    if (finished) actions.push(actionButton('reopen', 'Voltar a confirmada'));

    const facts = [
      fact('Telemóvel', phone ? `<a href="tel:${telHref}">${esc(phone)}</a>` : '—'),
      fact('Serviço', `${esc(b.service)}${b.duration ? ` · ${durationText(b.duration)}` : ''}`),
      fact('Preço', priceText(b.price)),
      fact('Dia', esc(friendlyDate(b.date))),
      fact('Hora', `${esc(b.time)} – ${toTime(end)}`),
      fact('Estado', `<i class="badge ${statusClass(b.status)}">${esc(statusLabel(b.status))}</i>`),
    ];
    if (b.status === 'Concluída') {
      facts.push(fact('Recebido', `${priceText(b.paidAmount)}${b.paymentMethod ? ` · ${esc(b.paymentMethod)}` : ''}`));
    }

    const contact = phone
      ? `<a class="button" href="https://wa.me/${esc(normalizePhone(phone))}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
         <a class="button button-outline" href="tel:${telHref}">Ligar</a>`
      : '<p class="step-help">Esta marcação não tem telemóvel.</p>';

    dialog.innerHTML = `
      <div class="admin-panel-head">
        <div><div class="eyebrow">Ficha da cliente</div><h2 id="clientDialogTitle">${esc(b.name)}</h2></div>
        <button type="button" class="dialog-x" data-ficha-close aria-label="Fechar">×</button>
      </div>
      <dl class="client-facts">${facts.join('')}</dl>
      ${notes ? `<p class="client-alerta"><b>Notas:</b> ${esc(notes)}</p>` : ''}
      ${b.clientMessage ? `<p class="client-alerta recado"><b>Escreveu no pedido:</b> ${esc(b.clientMessage)}</p>` : ''}
      ${missed ? `<p class="client-warning">Esta cliente já faltou ${missed === 1 ? '1 vez' : `${missed} vezes`}.</p>` : ''}
      <section class="client-block">
        <h3>Marcação</h3>
        ${canFinish ? `<div class="client-done">
          <div class="field">
            <label for="clientPaid">${deposit ? `Falta receber (€), já com o sinal de ${money(deposit)} descontado` : 'Valor recebido (€)'}</label>
            <input id="clientPaid" type="number" min="0" max="10000" step="0.5" inputmode="decimal" value="${paidDefault}">
          </div>
          <p class="step-help" id="payHelp">Toca na forma de pagamento para concluir:</p>
          <div class="client-pay" role="group" aria-labelledby="payHelp">${PAYMENTS.map((p) => `<button type="button" class="button" data-ficha-act="done-save" data-pay="${p}">${p}</button>`).join('')}</div>
        </div>` : ''}
        ${actions.length ? `<div class="client-actions">${actions.join('')}</div>` : '<p class="step-help">Esta marcação foi cancelada. A hora já está livre no site.</p>'}
      </section>
      ${depositHtml(b, cancelled, finished)}
      <div class="client-contact client-block">${contact}<button type="button" class="button button-outline" data-ficha-act="again">Marcar outra vez</button></div>
      <section class="client-block">
        <h3>Mensagem pronta</h3>
        <div class="field">
          <label for="clientTemplate">Tipo de mensagem</label>
          <select id="clientTemplate">${TEMPLATES.map((t) => `<option value="${t.key}">${t.label}</option>`).join('')}</select>
        </div>
        <div class="field">
          <label for="clientMessage">Texto (podes alterar antes de enviar)</label>
          <textarea id="clientMessage" rows="6"></textarea>
        </div>
        <button type="button" class="button" data-ficha-send ${phone ? '' : 'disabled'}>Abrir no WhatsApp →</button>
      </section>
      <section class="client-block">
        <h3>Notas sobre a cliente</h3>
        <p class="step-help">Alergias, formato e cor preferidos, observações. As notas aparecem em todas as marcações deste número.</p>
        <div class="field">
          <label for="clientNotes">Notas</label>
          <textarea id="clientNotes" rows="4" maxlength="${MAX_NOTES}"></textarea>
        </div>
        <button type="button" class="button button-outline" data-ficha-notes>Guardar notas</button>
      </section>
      <details class="client-block client-more">
        <summary>Corrigir ou apagar dados</summary>
        ${cancelled || finished ? '' : `<div class="field"><label for="fixName">Nome</label><input id="fixName" type="text" maxlength="80" value="${esc(b.name)}"></div>
        <div class="field"><label for="fixPhone">Telemóvel</label><input id="fixPhone" type="tel" inputmode="tel" maxlength="30" value="${esc(phone)}"></div>
        <div class="field"><label for="fixService">Serviço</label><select id="fixService"><option value="">${esc(b.service)} (como está)</option>${services.map((s, i) => `<option value="${i}">${esc(s.name)} · ${durationText(s.duration)} · ${priceText(s.price)}</option>`).join('')}</select></div>
        <button type="button" class="button button-outline" data-ficha-act="fix">Guardar correção</button>`}
        <p class="step-help">Se a cliente pedir para apagar os dados dela, o nome, o telemóvel e as notas desaparecem de todas as marcações passadas. Os valores ficam na Caixa.</p>
        <button type="button" class="small-action" data-ficha-act="erase">Apagar os dados desta cliente</button>
      </details>
      <div id="clientError" class="form-message" role="alert"></div>`;

    dialog.querySelector('#clientNotes').value = draftNotes ?? notes;
    dialog.querySelector('#clientTemplate').value = defaultTemplate(b);
    fillMessage();
  }

  function depositHtml(b, cancelled, finished) {
    if (!b.deposit && (!depositSetting.on || cancelled || finished)) return '';
    const amount = money(Number(b.deposit ? b.deposit.amount : depositSetting.amount) || 0);
    const status = b.deposit ? b.deposit.status : '';
    const text = { '': 'Ainda não pediste sinal.', pedido: `Pediste ${amount}. Confere na app do banco antes de marcar como recebido.`, recebido: `Recebeste ${amount}.`, devolvido: `Devolveste ${amount}.`, retido: `${amount} ficaram retidos.` }[status];
    const over = cancelled || b.status === 'Faltou';
    const buttons = [];
    if (!status && !over) buttons.push(actionButton('dep-ask', `Pedir ${amount} + WhatsApp`));
    if ((!status || status === 'pedido') && !over && !finished) buttons.push(actionButton('dep-got', `Recebi ${amount}`, status === 'pedido'));
    if (status === 'recebido' && b.status !== 'Concluída') buttons.push(actionButton('dep-back', 'Devolvi'));
    if (status === 'recebido' && over) buttons.push(actionButton('dep-keep', 'Fico com o sinal'));
    return `<section class="client-block"><h3>Sinal</h3><p class="step-help">${text || ''}</p>${buttons.length ? `<div class="client-actions">${buttons.join('')}</div>` : ''}</section>`;
  }

  function depositMessage(b) {
    return `Olá ${b.name}! Para confirmar ${b.service}, ${friendlyDate(b.date)} às ${b.time}, peço um sinal de ${money(depositSetting.amount)} por MB Way para este número. O valor é descontado no preço final. Se cancelares com 4 horas ou mais, devolvo o sinal ou passo-o para outra data. Com menos de 4 horas, ou se faltares, o sinal fica retido, sem prejuízo dos direitos que a lei te dá. Se for eu a cancelar, devolvo-te o sinal. Aceitas estas condições?`;
  }

  function fillMessage() {
    const dialog = ensureFicha();
    const b = findBooking(fichaId);
    const select = dialog.querySelector('#clientTemplate');
    const area = dialog.querySelector('#clientMessage');
    if (!b || !select || !area) return;
    area.value = templateText(select.value, b);
  }

  function showFichaError(message) {
    const box = ensureFicha().querySelector('#clientError');
    if (box) box.textContent = message;
  }

  function onFichaClick(e) {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const dialog = ensureFicha();
    if (target.closest('[data-ficha-close]')) {
      dialog.close();
      return;
    }
    if (target.closest('[data-ficha-send]')) {
      sendMessage();
      return;
    }
    if (target.closest('[data-ficha-notes]')) {
      saveNotes();
      return;
    }
    const act = target.closest('[data-ficha-act]');
    if (act) runAction(act.dataset.fichaAct, act.dataset.pay);
  }

  function sendMessage() {
    const b = findBooking(fichaId);
    if (!b) return;
    const text = ensureFicha().querySelector('#clientMessage').value.trim();
    if (!text) {
      showFichaError('Escreve a mensagem antes de abrir o WhatsApp.');
      return;
    }
    showFichaError('');
    openWa(b, text);
    toast('WhatsApp aberto com a mensagem pronta. Revê e toca em Enviar.');
  }

  function saveNotes() {
    const b = findBooking(fichaId);
    if (!b) return;
    b.clientNotes = ensureFicha().querySelector('#clientNotes').value.trim().slice(0, MAX_NOTES);
    b.notesAt = Date.now();
    notesDirty = false;
    persist();
    toast('Notas guardadas.');
  }

  function runAction(action, method) {
    const dialog = ensureFicha();
    const b = findBooking(fichaId);
    if (!b) return;
    showFichaError('');

    if (action === 'confirm') {
      const text = templateText('confirmacao', b);
      b.status = 'Confirmada';
      refreshViews();
      openWa(b, text);
      toast('Marcação confirmada. Revê e envia a mensagem no WhatsApp.');
      renderFicha();
      return;
    }

    if (action === 'cancel') {
      if (!window.confirm(`Queres cancelar a marcação de ${b.name}? Vai abrir o WhatsApp com a mensagem para a cliente.`)) return;
      const text = templateText('cancelamento', b);
      b.status = 'cancelada';
      refreshViews();
      openWa(b, text);
      toast('Marcação cancelada. A hora voltou a ficar livre no site.');
      renderFicha();
      return;
    }

    if (action === 'again') {
      dialog.close();
      openBulk(b);
      return;
    }

    if (action.startsWith('dep-')) {
      const status = { 'dep-ask': 'pedido', 'dep-got': 'recebido', 'dep-back': 'devolvido', 'dep-keep': 'retido' }[action];
      if (action === 'dep-ask') openWa(b, depositMessage(b));
      b.deposit = { amount: Number(b.deposit ? b.deposit.amount : depositSetting.amount) || 0, status, at: new Date().toISOString() };
      refreshViews();
      renderFicha();
      toast({ pedido: 'WhatsApp aberto com o pedido do sinal.', recebido: 'Sinal registado. Já podes confirmar a marcação.', devolvido: 'Registado como devolvido.', retido: 'Registado: o sinal ficou retido.' }[status]);
      return;
    }

    if (action === 'fix') {
      const name = dialog.querySelector('#fixName').value.trim();
      const phone = dialog.querySelector('#fixPhone').value.trim();
      const chosen = dialog.querySelector('#fixService').value;
      if (name.length < 2) return showFichaError('Escreve o nome.');
      if (phone && !PHONE_RE.test(phone)) return showFichaError('Confirma o telemóvel.');
      b.name = name;
      b.phone = phone;
      if (chosen !== '') {
        const s = services[Number(chosen)];
        b.service = s.name;
        b.price = Number(s.price);
        b.duration = Number(s.duration) || 60;
      }
      refreshViews();
      renderFicha();
      toast('Dados corrigidos.');
      return;
    }

    if (action === 'erase') {
      const today = iso(new Date());
      const mine = list().filter((x) => x === b || samePhone(x.phone, b.phone));
      if (mine.some((x) => x.date >= today && !isCancelled(x) && !isFinished(x))) {
        return showFichaError('Esta cliente ainda tem marcações por fazer. Cancela-as ou conclui-as primeiro.');
      }
      if (!window.confirm(`Apagar o nome, o telemóvel e as notas de ${b.name}? Não dá para voltar atrás.`)) return;
      const ids = new Set(mine.map((x) => String(x.id)));
      for (const x of mine) {
        x.name = 'Dados apagados';
        x.phone = '';
        x.manageToken = makeAdminToken();
        x.erased = true;
        for (const key of ['clientNotes', 'notesAt', 'clientMessage', 'remindedFor']) delete x[key];
      }
      notifications = notifications.filter((n) => !ids.has(String(n.bookingId)));
      dialog.close();
      refreshViews();
      toast('Dados da cliente apagados.');
      return;
    }

    if (action === 'edit') {
      dialog.close();
      openEditBooking(b);
      return;
    }

    if (action === 'done-save') {
      const raw = dialog.querySelector('#clientPaid').value.trim().replace(',', '.');
      const amount = Number(raw);
      if (!raw || !Number.isFinite(amount) || amount < 0 || amount > 10000) {
        showFichaError('Indica o valor recebido (por exemplo, 30).');
        return;
      }
      if (!PAYMENTS.includes(method)) {
        showFichaError('Escolhe a forma de pagamento.');
        return;
      }
      b.status = 'Concluída';
      // paidAmount é o total do atendimento, com o sinal incluído.
      b.paidAmount = Math.round((amount + (b.deposit && b.deposit.status === 'recebido' ? Number(b.deposit.amount) || 0 : 0)) * 100) / 100;
      b.paymentMethod = method;
      b.completedAt = new Date().toISOString();
      refreshViews();
      renderFicha();
      toast(`Concluída: ${money(b.paidAmount)} em ${method}.`);
      dialog.scrollTo(0, 0);
      return;
    }

    if (action === 'noshow') {
      if (!window.confirm(`Marcar que ${b.name} faltou a esta marcação?`)) return;
      b.status = 'Faltou';
      refreshViews();
      renderFicha();
      toast('Registado: a cliente faltou.');
      return;
    }

    if (action === 'reopen') {
      b.status = 'Confirmada';
      delete b.paidAmount;
      delete b.paymentMethod;
      delete b.completedAt;
      refreshViews();
      renderFicha();
      toast('A marcação voltou a ficar confirmada.');
    }
  }

  // ---------- Adicionar várias clientes ----------

  function ensureBulk() {
    let dialog = document.getElementById('bulkDialog');
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'bulkDialog';
    dialog.className = 'edit-booking-dialog bulk-dialog';
    dialog.setAttribute('aria-labelledby', 'bulkDialogTitle');
    dialog.innerHTML = `
      <form id="bulkForm" novalidate>
        <div class="admin-panel-head">
          <div><div class="eyebrow">Marcações</div><h2 id="bulkDialogTitle">Adicionar clientes</h2></div>
          <button type="button" class="dialog-x" data-bulk-close aria-label="Fechar">×</button>
        </div>
        <p class="step-help bulk-help">Uma cliente por linha. A duração e o preço vêm do serviço escolhido. As linhas vazias são ignoradas.</p>
        <div class="bulk-table-wrap">
          <table class="bulk-table">
            <thead><tr><th>Nome</th><th>Telemóvel</th><th>Serviço</th><th>Dia</th><th>Hora</th><th>Estado</th><th><span class="visually-hidden">Remover</span></th></tr></thead>
            <tbody id="bulkRows"></tbody>
          </table>
          <datalist id="knownClients"></datalist>
        </div>
        <button type="button" class="small-action bulk-add-row" data-bulk-add-row>+ Mais uma cliente</button>
        <div id="bulkError" class="form-message bulk-error" aria-live="polite"></div>
        <div class="dialog-actions">
          <button type="button" class="button button-outline" data-bulk-close>Voltar</button>
          <button type="submit" class="button">Guardar</button>
        </div>
      </form>`;
    document.body.appendChild(dialog);
    dialog.addEventListener('click', onBulkClick);
    dialog.querySelector('#bulkForm').addEventListener('submit', saveBulk);
    dialog.addEventListener('change', (e) => {
      if (e.target.name === 'name') fillKnown(e.target.closest('tr'));
    });
    return dialog;
  }

  function bulkRowHtml(date) {
    const options = services
      .map((s, i) => `<option value="${i}">${esc(s.name)} · ${durationText(s.duration) || formatDuracao(60)} · ${priceText(s.price)}</option>`)
      .join('');
    return `<tr>
      <td data-label="Nome"><input name="name" type="text" maxlength="80" autocomplete="off" list="knownClients" aria-label="Nome"></td>
      <td data-label="Telemóvel"><input name="phone" type="tel" inputmode="tel" maxlength="30" autocomplete="off" aria-label="Telemóvel"></td>
      <td data-label="Serviço"><select name="service" aria-label="Serviço"><option value="">Escolher…</option>${options}</select></td>
      <td data-label="Dia"><input name="date" type="date" min="${iso(new Date())}" value="${esc(date || '')}" aria-label="Dia"></td>
      <td data-label="Hora"><input name="time" type="time" step="300" aria-label="Hora"></td>
      <td data-label="Estado"><select name="status" aria-label="Estado"><option value="Confirmada">Confirmada</option><option value="Pendente">Por confirmar</option></select></td>
      <td class="bulk-remove-cell"><button type="button" class="dialog-x" data-bulk-remove aria-label="Remover linha">×</button></td>
    </tr>`;
  }

  function addBulkRow() {
    const body = ensureBulk().querySelector('#bulkRows');
    const last = body.rows[body.rows.length - 1];
    const date = last ? last.querySelector('[name="date"]').value : '';
    body.insertAdjacentHTML('beforeend', bulkRowHtml(date));
  }

  // Cliente que já veio: o telemóvel e o serviço de sempre ficam preenchidos.
  let known = [];
  function fillKnown(tr) {
    const name = plainText(tr.querySelector('[name="name"]').value).trim();
    const same = known.filter((c) => plainText(c.name).trim() === name);
    if (same.length !== 1) return;
    const phone = tr.querySelector('[name="phone"]');
    const service = tr.querySelector('[name="service"]');
    if (!phone.value) phone.value = same[0].phone || '';
    const index = services.findIndex((s) => s.name === same[0].usual);
    if (!service.value && index >= 0) service.value = String(index);
  }

  function openBulk(from) {
    if (!Array.isArray(services) || !services.length) {
      toast('Primeiro adiciona os serviços em «Serviços e preços».');
      return;
    }
    const dialog = ensureBulk();
    known = clientList();
    dialog.querySelector('#knownClients').innerHTML = known.map((c) => `<option value="${esc(c.name)}">${esc(c.phone || '')}</option>`).join('');
    dialog.querySelector('#bulkRows').innerHTML = '';
    dialog.querySelector('#bulkError').textContent = '';
    // No telemóvel é quase sempre uma cliente de cada vez.
    const phone = window.matchMedia('(max-width:640px)').matches;
    dialog.querySelector('#bulkDialogTitle').textContent = phone ? 'Nova marcação' : 'Adicionar clientes';
    for (let i = 0; i < (phone ? 1 : 3); i++) addBulkRow();
    dialog.showModal();
    if (from) {
      const row = dialog.querySelector('#bulkRows tr');
      const client = known.find((c) => c.key === (validPhoneKey(from.phone) || `nome:${plainText(from.name).trim()}`));
      const index = services.findIndex((s) => s.name === (client ? client.usual : from.service));
      row.querySelector('[name="name"]').value = from.name;
      row.querySelector('[name="phone"]').value = from.phone || '';
      if (index >= 0) row.querySelector('[name="service"]').value = String(index);
      row.querySelector('[name="date"]').focus();
      return;
    }
    dialog.querySelector('[name="name"]').focus();
  }

  function onBulkClick(e) {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    if (target.closest('[data-bulk-close]')) {
      ensureBulk().close();
      return;
    }
    if (target.closest('[data-bulk-add-row]')) {
      addBulkRow();
      return;
    }
    const remove = target.closest('[data-bulk-remove]');
    if (remove) {
      remove.closest('tr').remove();
      if (!ensureBulk().querySelector('#bulkRows').rows.length) addBulkRow();
    }
  }

  function collectBulk() {
    const today = iso(new Date());
    const rows = [...ensureBulk().querySelector('#bulkRows').rows];
    const items = [];
    const errors = [];
    rows.forEach((tr) => tr.classList.remove('bulk-invalid'));

    rows.forEach((tr, index) => {
      const value = (name) => tr.querySelector(`[name="${name}"]`).value.trim();
      const name = value('name');
      const phone = value('phone');
      const serviceIndex = value('service');
      const date = value('date');
      const time = value('time');
      const status = value('status') === 'Pendente' ? 'Pendente' : 'Confirmada';
      if (!name && !phone && !serviceIndex && !time) return;

      const line = index + 1;
      const service = serviceIndex === '' ? null : services[Number(serviceIndex)];
      const problems = [];
      if (name.length < 2) problems.push('nome');
      if (!PHONE_RE.test(phone)) problems.push('telemóvel');
      if (!service) problems.push('serviço');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) problems.push('dia (de hoje em diante)');
      if (!/^\d{2}:\d{2}$/.test(time)) problems.push('hora');
      if (problems.length) {
        tr.classList.add('bulk-invalid');
        errors.push(`Linha ${line}: falta ou está errado: ${problems.join(', ')}.`);
        return;
      }

      const duration = Math.max(5, Math.min(720, Math.round(Number(service.duration) || 60)));
      const price = Number(service.price);
      const start = toMin(time);
      items.push({
        tr,
        line,
        name: name.slice(0, 80),
        phone,
        service: service.name,
        price: Number.isFinite(price) ? price : null,
        duration,
        date,
        time,
        status,
        start,
        end: start + duration,
      });
    });

    items.forEach((a, index) => {
      for (const b of items.slice(index + 1)) {
        if (a.date === b.date && a.start < b.end && b.start < a.end) {
          a.tr.classList.add('bulk-invalid');
          b.tr.classList.add('bulk-invalid');
          errors.push(`Linhas ${a.line} e ${b.line}: os horários sobrepõem-se.`);
        }
      }
      const clash = list().find(
        (x) =>
          !isCancelled(x) &&
          x.date === a.date &&
          a.start < toMin(x.time) + (Number(x.duration) || 60) &&
          toMin(x.time) < a.end
      );
      if (clash) {
        a.tr.classList.add('bulk-invalid');
        errors.push(`Linha ${a.line}: cruza com a marcação de ${clash.name} (${clash.time}, ${clash.service}).`);
      }
    });

    return { items, errors };
  }

  function saveBulk(e) {
    e.preventDefault();
    const dialog = ensureBulk();
    const box = dialog.querySelector('#bulkError');
    const { items, errors } = collectBulk();
    if (errors.length) {
      box.textContent = errors.join('\n');
      return;
    }
    if (!items.length) {
      box.textContent = 'Preenche pelo menos uma linha.';
      return;
    }

    const used = new Set(list().map((x) => String(x.id)));
    let nextId = Date.now() * 100;
    const createdAt = new Date().toISOString();
    for (const item of items) {
      while (used.has(String(nextId))) nextId += 1;
      used.add(String(nextId));
      bookings.push({
        id: nextId,
        manageToken: makeAdminToken(),
        name: item.name,
        phone: item.phone,
        service: item.service,
        price: item.price,
        duration: item.duration,
        date: item.date,
        time: item.time,
        status: item.status,
        source: 'painel',
        createdAt,
      });
      nextId += 1;
    }

    refreshViews();
    dialog.close();
    toast(items.length === 1 ? '1 marcação adicionada.' : `${items.length} marcações adicionadas.`);
  }

  // ---------- Cliques no painel ----------

  document.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const again = target.closest('[data-remarcar]');
    if (again) {
      const b = findBooking(again.dataset.remarcar);
      if (b) openBulk(b);
      return;
    }
    if (target.closest('[data-bulk-add]')) {
      e.preventDefault();
      openBulk();
      return;
    }
    const reminder = target.closest('[data-lembrar]');
    if (reminder) {
      const b = findBooking(reminder.dataset.lembrar);
      if (!b) return;
      openWa(b, templateText('lembrete', b));
      b.remindedFor = reminderKey(b);
      refreshViews();
      toast('WhatsApp aberto com o lembrete. Revê e toca em Enviar.');
      return;
    }
    const fichaButton = target.closest('[data-ficha]');
    if (fichaButton) {
      openFicha(fichaButton.dataset.ficha);
      return;
    }
    if (target.closest('a, button, input, select, textarea, label, dialog')) return;
    const row = target.closest('[data-booking]');
    if (row && row.dataset.booking) openFicha(row.dataset.booking);
  });
})();

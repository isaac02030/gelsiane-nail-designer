/* Ecrã «Hoje», linha do tempo da agenda e menu de baixo do telemóvel.
   É carregado antes do admin.js: aqui só há funções, que usam as variáveis globais
   dele (bookings, services, hours, blocks, exceptions, iso, esc, money, showView). */

const LEMBRETE_MIN_LIVRE = 30;
let hojeHtml = '';

const isCancelledStatus = (b) => String(b.status || '').toLowerCase() === 'cancelada';
const isFinished = (b) => b.status === 'Concluída' || b.status === 'Faltou';
const bookingEnd = (b) => timeMinutes(b.time) + (Number(b.duration) || 60);
const byDateTime = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function statusText(b) {
  if (!b.status || b.status === 'Pendente') return 'Por confirmar';
  return isCancelledStatus(b) ? 'Cancelada' : b.status;
}

function statusTone(b) {
  if (b.status === 'Confirmada') return 'confirmed';
  if (b.status === 'Concluída') return 'done';
  if (b.status === 'Faltou' || isCancelledStatus(b)) return 'cancelled';
  return 'pending';
}

function addDays(date, amount) {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + amount);
  return iso(d);
}

// Horário de trabalho do dia em minutos, ou null se estiver fechado.
function workingRange(date) {
  const range = Object.prototype.hasOwnProperty.call(exceptions, date)
    ? exceptions[date]
    : hours[new Date(date + 'T12:00:00').getDay()];
  return Array.isArray(range) && range[0] && range[1] ? range.map(timeMinutes) : null;
}

// Intervalos livres de hoje, contando com marcações e bloqueios.
function freeGaps(date, from) {
  const range = workingRange(date);
  if (!range) return [];
  const busy = bookings
    .filter((b) => b.date === date && !isCancelledStatus(b))
    .map((b) => [timeMinutes(b.time), bookingEnd(b)]);
  for (const x of blocks) {
    if (x.date === date) busy.push(x.start ? [timeMinutes(x.start), timeMinutes(x.end)] : [0, 1440]);
  }
  busy.sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let cursor = Math.max(range[0], Math.ceil(from / 5) * 5);
  for (const [start, end] of [...busy, [range[1], range[1]]]) {
    const limit = Math.min(start, range[1]);
    if (limit - cursor >= LEMBRETE_MIN_LIVRE) gaps.push([cursor, limit]);
    cursor = Math.max(cursor, end);
  }
  return gaps;
}

function missedCount(b) {
  if (String(b.phone || '').replace(/\D/g, '').length < 6) return 0;
  const phone = normalizePhone(b.phone);
  return bookings.filter((x) => x !== b && x.status === 'Faltou' && normalizePhone(x.phone) === phone).length;
}

function missedHtml(b) {
  const n = missedCount(b);
  return n ? `<em class="hoje-alerta">Já faltou ${n === 1 ? '1 vez' : `${n} vezes`}</em>` : '';
}

const priceLabel = (b) =>
  b.price === null || b.price === undefined || b.price === '' || !Number.isFinite(Number(b.price)) ? '' : ` · ${money(Number(b.price))}`;

const BOOKING_SOURCES = { assistente_site: 'assistente do site', instagram: 'Instagram', whatsapp: 'WhatsApp' };
const sourceTag = (b) => (Object.hasOwn(BOOKING_SOURCES, b.source || '') ? `<small>Pedido pelo ${BOOKING_SOURCES[b.source]}</small>` : '');

function depositTag(b) {
  if (!b.deposit || isFinished(b)) return '';
  const amount = money(Number(b.deposit.amount) || 0);
  if (b.deposit.status === 'pedido') return `<small class="hoje-sinal">Sinal de ${amount} por receber</small>`;
  if (b.deposit.status !== 'recebido') return '';
  const left = Math.max(0, (Number(b.price) || 0) - (Number(b.deposit.amount) || 0));
  return `<small class="hoje-feito">✓ Sinal recebido · faltam ${money(left)}</small>`;
}

// O que ficou para trás: sem isto, a Caixa e o histórico de faltas ficam errados.
function hojeUnclosedHtml(list) {
  if (!list.length) return '';
  const shown = list.slice(0, 5);
  return `<section class="hoje-bloco"><h2>Ficou por fechar <span>${list.length}</span></h2>${shown
    .map((b) => `<button type="button" class="hoje-linha pending" data-ficha="${esc(b.id)}"><span class="hoje-hora"><b>${esc(b.date.slice(8))}/${esc(b.date.slice(5, 7))}</b><small>${esc(b.time)}</small></span><span class="hoje-info"><b>${esc(b.name)}</b><small>${esc(b.service)}${priceLabel(b)}</small></span><i class="hoje-estado">Veio ou faltou?</i></button>`)
    .join('')}${list.length > shown.length ? `<p class="hoje-vazio">E mais ${list.length - shown.length}.</p>` : ''}</section>`;
}

function hojeDepositsHtml() {
  const list = bookings.filter((b) => b.deposit && b.deposit.status === 'recebido' && (isCancelledStatus(b) || b.status === 'Faltou'));
  if (!list.length) return '';
  return `<section class="hoje-bloco"><h2>Sinal por resolver <span>${list.length}</span></h2>${list
    .map((b) => `<button type="button" class="hoje-linha pending" data-ficha="${esc(b.id)}"><span class="hoje-hora"><b>${money(Number(b.deposit.amount) || 0)}</b></span><span class="hoje-info"><b>${esc(b.name)}</b><small>${isCancelledStatus(b) ? 'Marcação cancelada' : 'Faltou'} · ${esc(friendlyDate(b.date))}</small></span><i class="hoje-estado">Decidir</i></button>`)
    .join('')}</section>`;
}

const reminderKey = (b) => `${b.date} ${b.time}`;

function hojePendingHtml(list) {
  if (!list.length) return '';
  return `<section class="hoje-bloco hoje-pendentes"><h2>Por confirmar <span>${list.length}</span></h2>${list
    .map(
      (b) => `<div class="hoje-pedido"><button type="button" class="hoje-info" data-ficha="${esc(b.id)}"><b>${esc(b.name)}</b><small>${esc(b.service)}${b.duration ? ` · ${formatDuracao(b.duration)}` : ''}${priceLabel(b)}</small><small>${esc(friendlyDate(b.date))}, ${esc(b.time)}</small>${b.clientMessage ? `<small class="hoje-recado">«${esc(b.clientMessage)}»</small>` : ''}${sourceTag(b)}${depositTag(b)}${missedHtml(b)}</button><button type="button" class="button" data-action="confirm" data-id="${esc(b.id)}" aria-label="Confirmar ${esc(b.name)} e abrir o WhatsApp">Confirmar</button></div>`
    )
    .join('')}</section>`;
}

function hojeAgendaHtml(today, now) {
  const items = bookings.filter((b) => b.date === today && !isCancelledStatus(b)).sort(byDateTime);
  const next = items.find((b) => !isFinished(b) && bookingEnd(b) > now);
  const rows = items.map((b) => {
    const start = timeMinutes(b.time);
    const end = bookingEnd(b);
    let tag = statusText(b);
    if (b.status === 'Confirmada' && end <= now) tag = 'Por concluir';
    else if (b === next && b.status === 'Confirmada') tag = start <= now ? 'Agora' : 'A seguir';
    return {
      start,
      html: `<button type="button" class="hoje-linha ${statusTone(b)}${b === next ? ' seguinte' : ''}" data-ficha="${esc(b.id)}"><span class="hoje-hora"><b>${esc(b.time)}</b><small>até ${clock(end)}</small></span><span class="hoje-info"><b>${esc(b.name)}</b><small>${esc(b.service)}${priceLabel(b)}</small>${depositTag(b)}</span><i class="hoje-estado">${esc(tag)}</i></button>`,
    };
  });
  for (const [start, end] of freeGaps(today, now)) {
    rows.push({ start, html: `<div class="hoje-livre"><span>${clock(start)}</span>Livre até às ${clock(end)}</div>` });
  }
  rows.sort((a, b) => a.start - b.start);

  const range = workingRange(today);
  const blocked = blocks.some((x) => x.date === today && !x.start);
  let empty = '';
  if (!items.length) {
    empty = `<p class="hoje-vazio">${blocked ? 'Dia bloqueado.' : !range ? 'Hoje está fechado.' : 'Sem marcações hoje.'}</p>`;
  }
  return `<section class="hoje-bloco"><h2>Agenda de hoje <span>${items.length}</span></h2>${empty}${rows.map((r) => r.html).join('')}</section>`;
}

function hojeRemindersHtml(tomorrow) {
  const list = bookings.filter((b) => b.date === tomorrow && b.status === 'Confirmada').sort(byDateTime);
  const rows = list
    .map((b) => {
      const opened = b.remindedFor === reminderKey(b);
      const action = b.phone
        ? `<button type="button" class="button button-outline" data-lembrar="${esc(b.id)}" aria-label="Preparar lembrete para ${esc(b.name)} no WhatsApp">${opened ? 'Repetir' : 'Lembrar'}</button>`
        : '<small>Sem telemóvel</small>';
      return `<div class="hoje-pedido${opened ? ' lembrada' : ''}"><button type="button" class="hoje-info" data-ficha="${esc(b.id)}"><b>${esc(b.name)}</b><small>${esc(b.time)} · ${esc(b.service)}</small>${opened ? '<small class="hoje-feito">✓ Lembrete aberto no WhatsApp</small>' : missedHtml(b)}</button>${action}</div>`;
    })
    .join('');
  return `<section class="hoje-bloco"><h2>Lembrar amanhã <span>${list.length}</span></h2>${rows || '<p class="hoje-vazio">Sem marcações confirmadas para amanhã.</p>'}</section>`;
}

function renderHoje() {
  const nowDate = new Date();
  const today = iso(nowDate);
  const now = nowDate.getHours() * 60 + nowDate.getMinutes();
  const pending = bookings
    .filter((b) => (!b.status || b.status === 'Pendente') && (b.date > today || (b.date === today && bookingEnd(b) > now)))
    .sort(byDateTime);
  const html = `<div class="hoje-topo"><div><h1>Hoje</h1><p>${esc(dateTitle(nowDate))}</p></div><button type="button" class="button button-outline" data-bulk-add>+ Marcação</button></div><div class="hoje-grelha"><div>${hojePendingHtml(pending)}${hojeDepositsHtml()}${hojeAgendaHtml(today, now)}</div><div>${hojeUnclosedHtml(unclosedBookings())}${hojeRemindersHtml(addDays(today, 1))}</div></div>`;
  const host = document.querySelector('#view-hoje');
  // Só redesenha se algo mudou, para não perder o foco nem a posição do ecrã.
  if (html === hojeHtml && host.childElementCount) return;
  hojeHtml = html;
  host.innerHTML = html;
  bindBookingActions();
}

// ---------- Linha do tempo da agenda ----------

// Marcações que se cruzam ficam lado a lado, para nenhuma tapar outra.
function layoutEvents(items) {
  const sorted = items.slice().sort(byDateTime);
  const out = [];
  let group = [];
  let groupEnd = -1;
  const flush = () => {
    const cols = Math.max(0, ...group.map((g) => g.col)) + 1;
    group.forEach((g) => out.push({ ...g, cols }));
    group = [];
  };
  for (const b of sorted) {
    const start = timeMinutes(b.time);
    const end = bookingEnd(b);
    if (group.length && start >= groupEnd) flush();
    const used = new Set(group.filter((g) => g.end > start).map((g) => g.col));
    let col = 0;
    while (used.has(col)) col += 1;
    groupEnd = group.length ? Math.max(groupEnd, end) : end;
    group.push({ b, start, end, col });
  }
  flush();
  return out;
}

function timelineRange(items) {
  let from = 9 * 60;
  let to = 19 * 60;
  for (const b of items) {
    from = Math.min(from, Math.floor(timeMinutes(b.time) / 60) * 60);
    to = Math.max(to, Math.ceil(bookingEnd(b) / 60) * 60);
  }
  return [from, to];
}

// days: lista de datas (uma no dia, sete na semana).
function timelineHtml(days, appts) {
  const items = appts.filter((b) => days.includes(b.date) && !isCancelledStatus(b));
  const [from, to] = timelineRange(items);
  const count = (to - from) / 60;
  const labels = Array.from({ length: count + 1 }, (_, i) => `<span style="--at:${i * 60}">${clock(from + i * 60)}</span>`).join('');
  const columns = days
    .map((day) => {
      const events = layoutEvents(items.filter((b) => b.date === day))
        .map(({ b, start, end, col, cols }) => {
          const text = `<b>${esc(b.time)}–${clock(end)}</b><strong>${esc(b.name)}</strong><small>${esc(b.service)}</small>`;
          const style = `--at:${start - from};--len:${end - start};--col:${col};--cols:${cols}`;
          return b.demo
            ? `<div class="tl-event ${statusTone(b)}" style="${style}">${text}</div>`
            : `<button type="button" class="tl-event ${statusTone(b)}" style="${style}" data-ficha="${esc(b.id)}" aria-label="${esc(`${b.time} às ${clock(end)}, ${b.name}, ${b.service}, ${statusText(b)}`)}">${text}</button>`;
        })
        .join('');
      return `<div class="tl-day">${events}</div>`;
    })
    .join('');
  return `<div class="tl" style="--total:${to - from};--days:${days.length}"><div class="tl-hours" aria-hidden="true">${labels}</div>${columns}</div>`;
}

// ---------- Menu de baixo (telemóvel) ----------

document.querySelectorAll('.admin-bottom [data-view], #moreDialog [data-view]').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelector('#moreDialog').close();
    showView(button.dataset.view);
    scrollTo(0, 0);
  });
});
document.querySelector('#openMore').addEventListener('click', () => document.querySelector('#moreDialog').showModal());
document.querySelector('#closeMore').addEventListener('click', () => document.querySelector('#moreDialog').close());
document.querySelector('#moreLogout').addEventListener('click', () => {
  document.querySelector('#moreDialog').close();
  document.querySelector('#adminLogout').click();
});

// «Agora», «A seguir» e as horas livres dependem do relógio.
function refreshHojeClock() {
  if (view === 'hoje' && !document.hidden && !document.querySelector('#adminApp').hidden && !document.querySelector('dialog[open]')) renderHoje();
}
setInterval(refreshHojeClock, 60000);
document.addEventListener('visibilitychange', () => refreshHojeClock());

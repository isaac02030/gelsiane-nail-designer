/* Clientes, Caixa e cópia de segurança.
   Carregado antes do admin.js: só define funções, que usam as variáveis globais dele. */

let clientesOrdem = 'recentes';
let clientesProcura = '';
let caixaMes = '';

const validPhoneKey = (phone) => (String(phone || '').replace(/\D/g, '').length >= 6 ? normalizePhone(phone) : '');
const receivedDeposit = (b) => (b.deposit && ['recebido', 'retido'].includes(b.deposit.status) ? Number(b.deposit.amount) || 0 : 0);
const plainText = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function daysBetween(from, to) {
  return Math.round((new Date(to + 'T12:00:00') - new Date(from + 'T12:00:00')) / 86400000);
}

// Junta as marcações por telemóvel (ou por nome, quando não há número).
function clientList() {
  const today = iso(new Date());
  const map = new Map();
  for (const b of bookings.slice().sort(byDateTime)) {
    if (b.erased) continue;
    const key = validPhoneKey(b.phone) || `nome:${plainText(b.name).trim()}`;
    if (!map.has(key)) map.set(key, { key, visits: 0, missed: 0, services: new Map(), last: null, next: null, latest: null });
    const c = map.get(key);
    c.latest = b;
    if (b.status === 'Faltou') c.missed += 1;
    if (b.status === 'Concluída') {
      c.visits += 1;
      c.last = b;
      c.services.set(b.service, (c.services.get(b.service) || 0) + 1);
    }
    if (!c.next && b.date >= today && !isCancelledStatus(b) && !isFinished(b)) c.next = b;
  }
  return [...map.values()].map((c) => ({
    ...c,
    name: c.latest.name,
    phone: c.latest.phone,
    usual: [...c.services].sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || c.latest.service,
  }));
}

function clientCard(c) {
  const today = iso(new Date());
  const short = (date) => new Date(date + 'T12:00:00').toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) });
  const ago = c.last ? daysBetween(c.last.date, today) : 0;
  const last = c.last
    ? `Última visita: ${short(c.last.date)} (${ago <= 0 ? 'hoje' : ago === 1 ? 'ontem' : `há ${ago} dias`}) · ${esc(c.last.service)}`
    : 'Ainda sem visitas concluídas';
  const next = c.next ? `Próxima: ${short(c.next.date)}, ${esc(c.next.time)}` : 'Sem marcação futura';
  const target = c.next || c.last || c.latest;
  return `<div class="hoje-pedido"><button type="button" class="hoje-info" data-ficha="${esc(target.id)}"><b>${esc(c.name)}</b><small>${last}</small><small${c.next ? ' class="hoje-feito"' : ''}>${next}${c.visits ? ` · ${c.visits} ${c.visits === 1 ? 'visita' : 'visitas'}` : ''}</small>${c.missed ? `<em class="hoje-alerta">Já faltou ${c.missed === 1 ? '1 vez' : `${c.missed} vezes`}</em>` : ''}</button><button type="button" class="button button-outline" data-remarcar="${esc(c.latest.id)}" aria-label="Marcar ${esc(c.name)}">Marcar</button></div>`;
}

function clientResults() {
  const words = plainText(clientesProcura).trim();
  const digits = clientesProcura.replace(/\D/g, '');
  const list = clientList().filter(
    (c) => !words || plainText(c.name).includes(words) || (digits.length >= 3 && String(c.phone || '').replace(/\D/g, '').includes(digits))
  );
  const lastDate = (c) => (c.last ? c.last.date : '');
  if (clientesOrdem === 'nome') list.sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  else if (clientesOrdem === 'ausentes') {
    // Só quem já veio e não tem nada marcado: é a quem vale a pena escrever.
    return list.filter((c) => c.last && !c.next).sort((a, b) => lastDate(a).localeCompare(lastDate(b)));
  } else list.sort((a, b) => byDateTime(b.latest, a.latest));
  return list;
}

function drawClients() {
  const list = clientResults();
  document.querySelector('#clientRows').innerHTML =
    list.map(clientCard).join('') || `<p class="hoje-vazio">${clientesProcura ? 'Nenhuma cliente com esse nome ou número.' : 'Ninguém nesta lista.'}</p>`;
  document.querySelector('#clientCount').textContent = String(list.length);
}

function renderClientes() {
  document.querySelector('#view-clientes').innerHTML = `<div class="admin-page-heading"><div><h1>Clientes</h1></div></div><div class="clientes-filtros"><label class="visually-hidden" for="clientSearch">Procurar cliente</label><input id="clientSearch" type="search" placeholder="Procurar por nome ou número" autocomplete="off" value="${esc(clientesProcura)}"><label class="visually-hidden" for="clientOrder">Mostrar</label><select id="clientOrder"><option value="recentes">Mais recentes</option><option value="ausentes">Há mais tempo sem vir</option><option value="nome">Por nome</option></select></div><section class="hoje-bloco"><h2>Clientes <span id="clientCount"></span></h2><div id="clientRows"></div></section>`;
  document.querySelector('#clientOrder').value = clientesOrdem;
  document.querySelector('#clientSearch').addEventListener('input', (e) => {
    clientesProcura = e.target.value;
    drawClients();
  });
  document.querySelector('#clientOrder').addEventListener('change', (e) => {
    clientesOrdem = e.target.value;
    drawClients();
  });
  drawClients();
}

// ---------- Caixa ----------

function monthTotals(month) {
  const out = { total: 0, count: 0, methods: {}, deposits: 0, kept: 0 };
  for (const b of bookings) {
    if (!b.date.startsWith(month)) continue;
    const deposit = receivedDeposit(b);
    if (b.status === 'Concluída') {
      const paid = Number(b.paidAmount) || 0;
      out.total += paid;
      out.count += 1;
      out.deposits += deposit;
      const method = b.paymentMethod || 'Sem indicação';
      out.methods[method] = (out.methods[method] || 0) + Math.max(0, paid - deposit);
    } else if (b.deposit && b.deposit.status === 'retido') {
      out.total += deposit;
      out.kept += deposit;
    }
  }
  return out;
}

const unclosedBookings = () => {
  const today = iso(new Date());
  return bookings.filter((b) => b.date < today && !b.erased && !isCancelledStatus(b) && !isFinished(b)).sort(byDateTime).reverse();
};

function renderCaixa() {
  const thisMonth = iso(new Date()).slice(0, 7);
  if (!caixaMes) caixaMes = thisMonth;
  const t = monthTotals(caixaMes);
  const open = unclosedBookings().filter((b) => b.date.startsWith(caixaMes)).length;
  const held = bookings.filter((b) => b.deposit && b.deposit.status === 'recebido' && !isFinished(b) && !isCancelledStatus(b)).reduce((sum, b) => sum + receivedDeposit(b), 0);
  const title = new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(new Date(caixaMes + '-15T12:00:00'));
  const line = (label, value) => `<div class="caixa-linha"><span>${esc(label)}</span><b>${money(value)}</b></div>`;
  const rows = [
    ...Object.entries(t.methods).sort((a, b) => b[1] - a[1]).map(([label, value]) => line(label, value)),
    t.deposits ? line('Sinais descontados no preço', t.deposits) : '',
    t.kept ? line('Sinais que ficaram retidos', t.kept) : '',
  ].join('');
  document.querySelector('#view-caixa').innerHTML = `<div class="admin-page-heading"><div><h1>Caixa</h1></div></div><div class="caixa-mes"><button type="button" class="small-action" id="caixaPrev" aria-label="Mês anterior">←</button><h2>${esc(title)}</h2><button type="button" class="small-action" id="caixaNext" aria-label="Mês seguinte" ${caixaMes >= thisMonth ? 'disabled' : ''}>→</button></div><section class="caixa-total"><span>Recebido</span><strong>${money(Math.round(t.total * 100) / 100)}</strong><small>${t.count} ${t.count === 1 ? 'atendimento concluído' : 'atendimentos concluídos'}${t.count ? `, média de ${money(Math.round((t.total - t.kept) / t.count * 100) / 100)}` : ''}</small></section>${rows ? `<section class="hoje-bloco"><h2>Como pagaram</h2>${rows}</section>` : ''}${open ? `<p class="admin-note"><b>${open} por fechar neste mês.</b> O total só conta o que está marcado como concluído. <button type="button" class="link-button" id="caixaClose">Ver em «Hoje»</button></p>` : ''}${held ? `<p class="admin-note">Tens ${money(held)} de sinais recebidos de marcações que ainda não aconteceram.</p>` : ''}<p class="step-help">Conta só os valores que registas ao concluir. Não desconta materiais nem impostos e não substitui as faturas.</p>${depositSettingsHtml()}`;
  const move = (dir) => {
    const d = new Date(caixaMes + '-15T12:00:00');
    d.setMonth(d.getMonth() + dir);
    caixaMes = iso(d).slice(0, 7);
    renderCaixa();
  };
  document.querySelector('#caixaPrev').onclick = () => move(-1);
  document.querySelector('#caixaNext').onclick = () => move(1);
  const close = document.querySelector('#caixaClose');
  if (close) close.onclick = () => showView('hoje');
  document.querySelector('#saveDeposit').onclick = () => {
    const amount = Number(document.querySelector('#depositAmount').value);
    if (!(amount > 0 && amount <= 100)) return toast('Indica um valor entre 1 e 100 €.');
    depositSetting = { on: document.querySelector('#depositOn').checked, amount: Math.round(amount * 100) / 100 };
    persist();
    toast(depositSetting.on ? 'Sinal ligado. O botão aparece na ficha da cliente.' : 'Sinal desligado.');
    renderCaixa();
  };
}

// O sinal começa desligado. Ligado, só aparece na ficha: o site nunca o pede sozinho.
function depositSettingsHtml() {
  const s = depositSetting;
  return `<section class="admin-panel-card caixa-sinal"><div class="admin-panel-head"><h2>Sinal para reservar</h2></div><p class="step-help">Escolhes a quem pedir, na ficha da cliente. O painel prepara a mensagem e regista o valor; o pagamento é feito por MB Way, fora do site. Antes de ligar, confirma com a tua contabilista que documento passar.</p><label class="caixa-ligar"><input type="checkbox" id="depositOn" ${s.on ? 'checked' : ''}> Usar o sinal</label><div class="field"><label for="depositAmount">Valor (€)</label><input id="depositAmount" type="number" min="1" max="100" step="0.5" inputmode="decimal" value="${esc(s.amount)}"></div><button type="button" class="button admin-save" id="saveDeposit">Guardar</button></section>`;
}

// ---------- Cópia de segurança ----------

async function downloadBackup() {
  try {
    const response = await fetch('/api/state', { cache: 'no-store', credentials: 'include', headers: { 'X-Gelsiane-Admin': '1' } });
    const data = await response.json();
    if (!data.admin) throw new Error();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify({ guardadoEm: new Date().toISOString(), settings: data.settings, bookings: data.bookings }, null, 1)], { type: 'application/json' }));
    link.download = `agenda-gelsiane-${iso(new Date())}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    toast('Cópia descarregada. Tem dados de clientes: guarda-a num sítio só teu.');
  } catch {
    toast('Não foi possível fazer a cópia. Verifica a internet.');
  }
}
document.querySelector('#downloadBackup').addEventListener('click', () => {
  document.querySelector('#moreDialog').close();
  downloadBackup();
});

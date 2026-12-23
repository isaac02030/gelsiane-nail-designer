/* Conversa de teste com a assistente virtual. Só funciona com sessão iniciada e nunca grava marcações.
   Também liga e desliga a assistente que as clientes veem no site.
   Carregado antes do admin.js: só define funções. */

const ASSISTANT_IDEAS = ['Olá! Quanto custa a fibra?', 'Tens vaga na sexta à tarde?', 'Sou alérgica a gel, posso fazer?', 'Quero cancelar a minha marcação'];
const HANDOFF_REASONS = { pediu_para_falar: 'pediu para falar contigo', confirmar_marcacao: 'quer confirmar uma marcação já feita', alterar_ou_cancelar: 'quer alterar ou cancelar', saude: 'assunto de saúde', orcamento: 'orçamento', reclamacao: 'reclamação', outra_duvida: 'dúvida que ela não sabe responder' };
let assistant = { chat: null, lines: [], busy: false, status: null, draft: '' };

function assistantNote(e) {
  const i = e.input || {};
  if (e.tool === 'ver_servicos') return 'Viu os serviços e preços.';
  if (e.tool === 'ver_horas_livres') return `Viu as horas livres para ${i.servico}.`;
  if (e.tool === 'chamar_gelsiane') return `Mostraria à cliente o botão do teu WhatsApp (${HANDOFF_REASONS[i.motivo] || 'dúvida'}): ${i.resumo}`;
  if (!e.ok) return `Tentou registar um pedido e a agenda recusou: ${i.servico}, ${i.data} às ${i.hora}.`;
  const b = e.result || {};
  return `Teria criado este pedido por confirmar: ${b.name}, ${b.phone}, ${b.service}, ${friendlyDate(b.date)} às ${b.time}${b.price === null ? '' : `, ${money(b.price)}`}. Como é um teste, não foi para a agenda.`;
}

async function assistantCall(method, body, path = 'teste') {
  const response = await fetch(`/api/agente/${path}`, {
    method,
    cache: 'no-store',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Gelsiane-Admin': '1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Algo correu mal. Tenta outra vez.');
  return data;
}

const assistantError = (error) => (error instanceof TypeError ? 'Sem ligação à internet.' : error.message);

function drawAssistant() {
  const host = document.querySelector('#view-assistente');
  const s = assistant.status;
  const list = host.querySelector('.chat-list');
  if (!list) return;
  list.innerHTML =
    assistant.lines.map((l) => (l.kind === 'nota' ? `<p class="chat-nota">${esc(l.text)}</p>` : `<p class="chat-msg ${l.kind}">${esc(l.text)}</p>`)).join('') ||
    `<p class="chat-nota">Escreve como se fosses uma cliente. Ideias:</p><div class="chat-ideias">${ASSISTANT_IDEAS.map((x) => `<button type="button" class="small-action" data-idea="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
  if (assistant.busy) list.insertAdjacentHTML('beforeend', '<p class="chat-nota">A escrever…</p>');
  list.scrollTop = list.scrollHeight;
  const off = assistant.busy || !(s && s.ready);
  host.querySelectorAll('.chat-form .button, [data-idea], #chatRestart').forEach((b) => (b.disabled = off));
  host.querySelector('#chatText').disabled = !(s && s.ready);
  host.querySelector('#chatStatus').textContent = !s
    ? 'A ver se a IA está ligada…'
    : s.ready
      ? `${s.used} de ${s.limit} mensagens hoje · gasto este mês: cerca de ${s.monthCost.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} dólares`
      : '';
  host.querySelector('#chatSetup').hidden = !s || s.ready;
  const site = host.querySelector('#assistantOpen');
  site.checked = Boolean(s && s.open);
  site.disabled = !(s && s.ready);
  host.querySelector('#assistantOpenText').textContent = s && s.open ? 'Ligada: as clientes veem o botão «Tirar dúvidas» no site e os pedidos entram em Hoje, por confirmar.' : 'Desligada: as clientes não veem nada.';
}

async function loadAssistant() {
  try {
    assistant.status = await assistantCall('GET');
    drawAssistant();
  } catch (error) {
    const status = document.querySelector('#chatStatus');
    if (status) status.textContent = assistantError(error);
  }
}

async function switchAssistant(field) {
  const on = field.checked;
  if (on && !confirm('Mostrar a assistente às clientes no site?\n\nAs conversas passam a ser verdadeiras e os pedidos entram na tua agenda, por confirmar.')) {
    field.checked = false;
    return;
  }
  field.disabled = true;
  try {
    assistant.status = await assistantCall('POST', { on }, 'ligar');
    toast(on ? 'Assistente ligada no site.' : 'Assistente desligada no site.');
  } catch (error) {
    toast(assistantError(error));
  }
  drawAssistant();
}

async function sendToAssistant(text) {
  const message = text.trim();
  if (!message || assistant.busy) return;
  const mine = assistant;
  mine.lines = mine.lines.filter((l) => l.kind !== 'erro');
  mine.lines.push({ kind: 'dela', text: message });
  mine.busy = true;
  mine.draft = '';
  document.querySelector('#chatText').value = '';
  drawAssistant();
  try {
    const answer = await assistantCall('POST', { chat: mine.chat, message });
    mine.chat = answer.chat;
    for (const e of answer.events) mine.lines.push({ kind: 'nota', text: assistantNote(e) });
    mine.lines.push({ kind: 'bot', text: answer.reply });
  } catch (error) {
    // A mensagem não ficou na conversa: volta ao campo para tentar outra vez.
    mine.lines.pop();
    mine.lines.push({ kind: 'erro', text: assistantError(error) });
    mine.draft = message;
    const field = document.querySelector('#chatText');
    if (field && !field.value) field.value = message;
  }
  mine.busy = false;
  drawAssistant();
  loadAssistant();
}

function renderAssistente() {
  const host = document.querySelector('#view-assistente');
  host.innerHTML = `<div class="admin-page-heading"><div><h1>Testar assistente</h1><p>Uma conversa a fingir, só para ti. As clientes não veem esta conversa e nada vai para a agenda.</p></div></div>
    <p class="admin-note" id="chatSetup" hidden><b>A IA ainda não está ligada.</b> Falta guardar a chave no Cloudflare. Depois disso, podes experimentar aqui.</p>
    <div class="chat-box"><div class="chat-list" aria-live="polite"></div><form class="chat-form"><label class="visually-hidden" for="chatText">Mensagem</label><textarea id="chatText" rows="1" maxlength="1000" placeholder="Escreve como uma cliente"></textarea><button class="button">Enviar</button></form></div>
    <div class="chat-pe"><small id="chatStatus" class="step-help"></small><button type="button" class="small-action" id="chatRestart">Começar outra conversa</button></div>
    <section class="chat-site"><h2>No site</h2><label class="caixa-ligar"><input type="checkbox" id="assistantOpen" disabled> Mostrar a assistente às clientes</label><p class="step-help" id="assistantOpenText"></p></section>`;
  host.querySelector('#assistantOpen').addEventListener('change', (e) => switchAssistant(e.target));
  const field = host.querySelector('#chatText');
  field.value = assistant.draft;
  field.addEventListener('input', () => (assistant.draft = field.value));
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendToAssistant(field.value);
    }
  });
  host.querySelector('.chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    sendToAssistant(field.value);
  });
  host.querySelector('.chat-list').addEventListener('click', (e) => {
    const idea = e.target.closest('[data-idea]');
    if (idea) sendToAssistant(idea.dataset.idea);
  });
  host.querySelector('#chatRestart').addEventListener('click', () => {
    assistant = { ...assistant, chat: null, lines: [], draft: '' };
    renderAssistente();
  });
  drawAssistant();
  loadAssistant();
}

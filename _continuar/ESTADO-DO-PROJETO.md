# Site da Gelsiane Nail Designer: onde paramos

Última atualização: 2026-12-23

## O projeto

- Site de marcações da Gelsiane Nail Designer, tia do Isaac. O objetivo é ficar muito bom e custar o mínimo possível.
- Conversa original, de quando o site começou a ser feito: https://chatgpt.com/s/cx_6b105a0cab2c8191b16197394915eaaf
- Hospedagem: Cloudflare Pages, projeto "gelsiane". Endereço principal: https://gelsiane.pages.dev
- Painel da Gelsiane: https://gelsiane.pages.dev/admin. A palavra-passe não fica neste repositório: no site no ar está só no segredo ADMIN_PASSWORD da Cloudflare.

## Estrutura

- `publicar/` é a pasta que vai para o ar. O `wrangler.toml` aponta para ela. Sempre edite os arquivos dentro dela.
- `publicar/_worker.js` é o servidor (agenda e marcações). É igual ao `_worker.js` da raiz e precisa existir dentro de `publicar`, senão a agenda para de funcionar.
- A raiz pode ter cópias antigas de alguns arquivos (por exemplo `assets/`, `admin/`). As mudanças de 2026-12-06 foram feitas só em `publicar/`.
- Painel:
  - `publicar/admin/index.html` carrega os CSS e JS com `?v=` no final do nome.
  - `publicar/admin/sw.js` guarda cópias do painel no celular. O nome da cache está em `CACHE` (hoje `gelsiane-admin-v11`).
  - `publicar/assets/admin-hoje.js` tem o ecrã «Hoje», a linha do tempo da agenda e o menu de baixo. É carregado antes do `admin.js`.
  - `publicar/assets/admin.js` é o painel principal (código compactado em poucas linhas).
  - `publicar/assets/admin-clientes.js` e `publicar/assets/admin-clientes.css` têm a ficha da cliente e a tabela "Adicionar clientes".
  - `publicar/assets/admin-novo.css` e `publicar/assets/style.css` são os estilos.
- Regra ao mudar um arquivo do painel: aumentar o `?v=` no `index.html` e no `sw.js`, e subir a versão de `CACHE` no `sw.js`. Assim o celular busca a versão nova.

## Dados das marcações

- Status usados: `Pendente` (aparece como "Por confirmar"), `Confirmada`, `Concluída`, `Faltou`, `cancelada` (com letra minúscula).
- O servidor grava qualquer campo extra de cada marcação. Campos usados pelo painel: `manageToken`, `clientNotes`, `notesAt`, `paidAmount`, `paymentMethod` (Dinheiro, MB Way ou Cartão), `completedAt`, `source`.
- As notas da cliente são ligadas pelo número de telefone.

## Feito em 2026-12-06 (já publicado)

- Ficha da cliente: abre ao tocar numa marcação na lista ou no calendário do dia, ou no botão "Ficha".
- Mensagens prontas para WhatsApp: confirmação (com link para gerir), lembrete, propor outro horário, cancelamento, falta e agradecimento.
- Marcar como Concluída (com valor recebido e forma de pagamento) ou como Faltou. Aviso quando a cliente já faltou antes.
- Notas sobre a cliente (alergias, preferências).
- Botão "+ Adicionar clientes": tabela para lançar várias marcações de uma vez, com validação e aviso de horários sobrepostos.
- `normalizePhone` agora aceita números com `+` ou `00`, além dos portugueses.
- Publicado: deploy `88a3710b` em Production. A versão anterior, `0d0c8289`, continua no Cloudflare para voltar atrás se for preciso.

## Feito em 2026-12-22 (já publicado)

- Privacidade: o link da cliente (`/api/booking`) só devolve serviço, preço, duração, dia, hora e estado. Antes levava também as notas da Gelsiane e o valor pago.
- O servidor aplica as regras do site: 3 horas de antecedência (com 15 minutos de folga para quem demora a preencher) e 30 dias no máximo.
- Agenda: a altura de cada marcação é a duração real, as canceladas não aparecem e marcações cruzadas ficam lado a lado.
- Marcações: começa em hoje; as anteriores ficam no fim.
- Ecrã «Hoje»: pedidos por confirmar, agenda do dia com horas livres e lembretes de amanhã pelo WhatsApp. O campo `remindedFor` guarda para que dia e hora o lembrete foi aberto.
- Telemóvel primeiro (a Gelsiane usa o painel sobretudo no telemóvel): testar sempre a 320, 360, 390 e 430 px, com alvos de 44 px ou mais. Janelas em ecrã inteiro, conclusão com um toque na forma de pagamento, uma marcação nova de cada vez.
- Menu de baixo com nomes no telemóvel. Preços com cêntimos deixam de ser arredondados.
- Testes: `node --test testar/*.mjs`.
- O conselho está em `.claude/skills/conselho-gelsiane`.

## Feito em 2026-12-23 (já publicado)

- Segurança: fechada a falha do `?servico=` nas páginas antigas; cabeçalho CSP (não usar scripts dentro do HTML); limites a pedidos e a tentativas de entrada; dois aparelhos já não apagam as alterações um do outro (`stamps`, `settingConflicts`).
- Site: `index.html` usa `assets/site.css` e `assets/site.js`. `gerir.html` usa `assets/gerir.js` (o cancelamento pela cliente não funcionava). `servicos/galeria/contacto/marcar.html`, `app.js` e `sync.js` foram retirados; os endereços antigos são redirecionados pelo servidor.
- Marcação: próximas horas livres, erros junto do campo, observações guardadas em `clientMessage`, ecrã final com link para gerir. Preço e duração vêm sempre da lista de serviços do servidor.
- Letras em `assets/fontes` (sem Google Fonts) e fotografias leves `*-520.webp` e `*-900.webp`.
- Painel: ecrãs Clientes e Caixa e cópia de segurança em `assets/admin-gestao.js`; «Ficou por fechar» em Hoje; notas no topo da ficha; corrigir ou apagar dados da cliente; aviso antes de gravar por cima de outra marcação.
- Fotografias: guardadas na tabela `photos` (`/api/fotos`); a ordem da galeria está em `gallery_home`.
- Sinal: manual e **desligado de origem** (Caixa, «Usar o sinal»). O campo `deposit` guarda `amount` e `status` (pedido, recebido, devolvido, retido). `paidAmount` inclui o sinal.
- Campos novos nas marcações: `clientMessage`, `createdAt`, `deposit`, `erased`.

## Assistente virtual (teste publicado; conversa do site no ramo, por juntar)

- `servidor/agente.js` tem as instruções, as ferramentas e a conversa com a IA. Fica fora de `publicar/`, mas é preciso ao publicar: o `_worker.js` importa-o.
- Teste no painel («Mais», «Testar assistente», `assets/admin-assistente.js`, rota `/api/agente/teste`): exige sessão e nunca grava marcações.
- Conversa do site (`assets/assistente.js`, rota `/api/agente/conversa`): **desligada de origem**. Liga-se no mesmo ecrã, em «No site» (definição `assistant`, fora do gravar geral). Cria pedidos verdadeiros «Pendente», com origem `assistente_site`. O `site.js` só carrega o ficheiro quando está ligada.
- Todos os pedidos, do site ou da assistente, passam por `placeBooking` no `_worker.js`.
- Liga-se com o segredo `ANTHROPIC_API_KEY` no Cloudflare. Nunca pôr a chave no repositório nem na conversa. `AI_MODEL` é opcional e muda o modelo.
- Limites: 150 mensagens por dia no total (teste e site juntos), 40 por conversa e 20 por hora por ligação à internet. As conversas são apagadas ao fim de 30 dias sem uso.
- Testes com IA simulada: `testar/agente.test.mjs`. As respostas verdadeiras ainda não foram avaliadas.
- Antes de ligar às clientes: avaliar respostas verdadeiras no teste e ter o ok do Isaac e da Gelsiane. O texto de privacidade da assistente só aparece quando ela está ligada.

## Por decidir

- Sinal: ligar só depois de falar com a contabilista. Automático mais tarde (ifthenpay) se compensar.
- IA no WhatsApp e no Instagram: por fases. Primeiro a resposta automática gratuita com o link do site, depois um simulador privado, depois o Instagram oficial e só no fim o WhatsApp com um número novo. A IA cria apenas pedidos «Por confirmar». Nunca usar robôs não oficiais.
- Livro de Reclamações: pôr o link no rodapé quando a Gelsiane confirmar o registo.

## Como publicar (Windows/PowerShell)

- Primeiro juntar as alterações ao `main` no GitHub. Depois, uma linha de cada vez:
  - `cd $HOME\gelsiane-site-novo`
  - `git pull`
  - `npx.cmd --yes wrangler pages deploy --branch main`
- Usar `npx.cmd`: o `npx` normal é bloqueado pelo PowerShell deste computador.
- O wrangler já tem sessão iniciada na conta onde está o projeto.

## Pendente / próximos passos

1. Se o painel estiver instalado no celular, fechar e abrir de novo para pegar a versão nova.
2. Continuar a melhorar o site mantendo o custo perto de zero (plano gratuito do Cloudflare Pages).
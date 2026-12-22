# Site da Gelsiane Nail Designer: onde paramos

Última atualização: 2026-12-22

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
  - `publicar/admin/sw.js` guarda cópias do painel no celular. O nome da cache está em `CACHE` (hoje `gelsiane-admin-v9`).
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

## Feito em 2026-12-22 (no ramo `claude/gifted-babbage-e5i41q`, ainda não publicado)

- Privacidade: o link da cliente (`/api/booking`) só devolve serviço, preço, duração, dia, hora e estado. Antes levava também as notas da Gelsiane e o valor pago.
- O servidor aplica as regras do site: 3 horas de antecedência (com 15 minutos de folga para quem demora a preencher) e 30 dias no máximo.
- Agenda: a altura de cada marcação é a duração real, as canceladas não aparecem e marcações cruzadas ficam lado a lado.
- Marcações: começa em hoje; as anteriores ficam no fim.
- Ecrã «Hoje»: pedidos por confirmar, agenda do dia com horas livres e lembretes de amanhã pelo WhatsApp. O campo `remindedFor` guarda para que dia e hora o lembrete foi aberto.
- Telemóvel primeiro (a Gelsiane usa o painel sobretudo no telemóvel): testar sempre a 320, 360, 390 e 430 px, com alvos de 44 px ou mais. Janelas em ecrã inteiro, conclusão com um toque na forma de pagamento, uma marcação nova de cada vez.
- Menu de baixo com nomes no telemóvel. Preços com cêntimos deixam de ser arredondados.
- Testes: `node --test testar/*.mjs`.
- Próximas etapas do conselho: Caixa; Clientes com aviso de manutenção; orçamento por foto pelo WhatsApp. O conselho está em `.claude/skills/conselho-gelsiane`.

## Como publicar (Windows/PowerShell)

- O `npx` normal (npx.ps1) é bloqueado pelo PowerShell deste computador. Use `npx.cmd`:
  - Publicar: `$env:CI='1'; npx.cmd --yes wrangler pages deploy`
  - Conferir: `npx.cmd --yes wrangler pages deployment list --project-name gelsiane`
- O wrangler já tem sessão iniciada na conta onde está o projeto.
- Os avisos de git ("ambiguous argument HEAD", "uncommitted changes") não atrapalham. A pasta é um repositório git, mas ainda não tem nenhum commit.

## Pendente / próximos passos

1. Testar no navegador: abrir uma ficha com uma marcação de verdade, enviar uma mensagem pronta, marcar Concluída e Faltou, e usar "+ Adicionar clientes" com uma linha de teste (depois apagar).
2. Se o painel estiver instalado no celular, fechar e abrir de novo para pegar a versão nova.
3. Sugestão: fazer um primeiro commit no git para ter um ponto seguro para voltar.
4. Continuar a melhorar o site mantendo o custo perto de zero (plano gratuito do Cloudflare Pages).
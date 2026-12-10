# Gelsiane Nail Designer — protótipo

## Abrir a demonstração no computador

1. Faz duplo clique em `iniciar-demo.bat` e deixa a janela aberta.
2. No Chrome, abre `http://127.0.0.1:4173`.
3. Para a área da Gelsiane, clica no link do rodapé ou abre `http://127.0.0.1:4173/admin`. A palavra-passe de demonstração não fica neste repositório público.
4. A navegação do próprio site abre Serviços, Galeria, Marcar e Contacto.
5. Para terminar, fecha a janela preta que abriu com o ficheiro `.bat`.

## O que está preparado

- Navegação por páginas e chamada para marcação persistente no telemóvel.
- Galeria filtrável, com ampliação das fotos; “Antes / Depois” fica assinalado como conteúdo a adicionar.
- Marcação em quatro passos e cálculo local de disponibilidade com horário semanal, exceções, bloqueios e duração.
- Painel de demonstração com agenda diária/semanal, marcações, serviços, horários e seleção/carregamento local de fotos.
- Ao confirmar uma marcação, prepara uma mensagem personalizada no WhatsApp da cliente, incluindo um link para gerir/cancelar.
- A cliente pode pedir o cancelamento através do link privado com 4 horas ou mais de antecedência; abaixo desse prazo, recebe um atalho para contactar a Gelsiane.
- Quando uma cliente cancela, surge uma notificação no sino da área de gestão. A Gelsiane pode alterar dia/hora (com validação de disponibilidade) ou cancelar uma marcação; em ambos os casos fica preparada uma mensagem personalizada no WhatsApp para ela rever e enviar.
- Textos em português de Portugal e preços indicados no briefing.

## Limite importante desta fase

Este protótipo não está pronto para receber marcações reais. O servidor incluído só serve os ficheiros no teu próprio computador; os pedidos e notificações ficam no armazenamento local do navegador e não são partilhados entre clientes e a Gelsiane. Para demonstrar o aviso de cancelamento, abre o site e o painel no mesmo computador/navegador. A palavra-passe do painel de demonstração não é publicada aqui. No site no ar, ela está só no segredo ADMIN_PASSWORD da Cloudflare. As mensagens do WhatsApp são rascunhos: a Gelsiane tem de rever e carregar em Enviar. Os links de cancelamento só encontram dados guardados nesse navegador. A etapa seguinte é ligar a interface a um servidor público e à base de dados PostgreSQL, implementar autenticação real e garantir reservas sem conflitos no servidor.

As imagens em `assets/` foram recortadas das referências enviadas para a apresentação. Antes de publicar, substitui-as pelas fotografias originais autorizadas pela Gelsiane e confirma a morada, horários e durações.

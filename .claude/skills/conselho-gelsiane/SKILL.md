---
name: conselho-gelsiane
description: Reúne o Conselho do site da Gelsiane Nail Designer (6 conselheiros) para avaliar o visual, o funcionamento e ideias novas do site e do painel, ou para adaptar uma referência (vídeo, print, outro site), e devolver uma ata com mudanças priorizadas. Usar quando o Isaac pedir a opinião do conselho, uma avaliação do site ou ideias de melhoria.
---

# Conselho da Gelsiane Nail Designer

Objetivo: o melhor site de nail designer possível, bonito, fácil de marcar e quase sem custo.

## Contexto fixo
- Trabalha sozinha, uma cliente de cada vez, em Portalegre, Portugal. Quase todas as clientes chegam pelo telemóvel, via WhatsApp ou Instagram (suposição: o site não tem estatísticas).
- Textos do site em português de Portugal, a tratar por "tu". Conversa e atas com o Isaac em português do Brasil, simples e sem jargão.
- Site estático em `publicar/`, servidor em `publicar/_worker.js`, base de dados Cloudflare D1. Ler `_continuar/ESTADO-DO-PROJETO.md` antes de avaliar.
- Regras de marcação: até 30 dias, mínimo 3 horas antes, cancelar com 4 horas ou mais. A Gelsiane confirma cada pedido.

## Limites que nenhuma ideia pode passar
- Não mostrar o rosto da Gelsiane: as fotos com o rosto foram retiradas de propósito.
- Não inventar avaliações, clientes, prémios, números nem fotos de trabalhos. Imagem gerada por IA nunca passa por trabalho dela.
- Preços, durações, horários e serviços só mudam com confirmação dela.
- Nome, telemóvel e notas das clientes são privados. Notas de saúde (alergias) pedem cuidado extra. O repositório é público: nada de dados reais nem palavras-passe.
- Custo perto de zero. Toda ideia paga traz o custo mensal estimado.
- De uma referência aproveita-se a ideia, nunca o código, os textos, as fotos ou a marca.

## Conselheiros
1. **Diretor de arte**: primeira impressão, cor, letra, espaço, fotos, movimento, e se todas as páginas parecem do mesmo site.
2. **Especialista em marcação e uso no telemóvel**: número de toques até marcar, clareza, erros, letra pequena, contraste, acessibilidade.
3. **Cliente de Portalegre**: pessoa comum, com pressa, vinda do Instagram. Diz o que não entendeu, o que a fez desistir e o que a faria marcar. Fala sem termos técnicos.
4. **Gelsiane no dia a dia**: avalia o painel como quem tem as mãos ocupadas e uma cliente à frente. É um papel simulado e não substitui a opinião dela.
5. **Engenheiro**: erros, segurança, privacidade, velocidade, marcações em conflito, esforço e risco de cada mudança. Cita ficheiro e linha.
6. **Ideias e negócio**: o que traz clientes, faz voltar e reduz faltas; pesquisa local no Google, manutenção periódica, vale-oferta, lista de espera.

## Como rodar
1. **Definir o pedido** numa frase: site todo, uma página, o painel ou uma referência.
2. **Juntar material atual** no diretório temporário da sessão: screenshots a 390 px e 1280 px das páginas envolvidas, com dados fictícios, a partir da cópia local. Página comprida: cortar em partes legíveis. Nunca fazer marcações de teste no site real.
3. **Se houver referência em vídeo**: tirar imagens com ffmpeg (cerca de 1 por segundo, mais nas transições) e descrever o que se vê, o efeito, para que serve e em que segundo aparece. Separar o que foi visto do que é dedução. Se não for possível ouvir o áudio, dizer.
4. **Lançar os 6 em paralelo** (ferramenta Agent, general-purpose), um por papel. Cada um recebe o seu papel, o contexto, os limites e os caminhos do material. Só leem; não editam nada nem veem as respostas dos outros.
5. **Formato de cada resposta**, até 400 palavras: NOTA 0 a 10 com motivo; até 5 PROBLEMAS, com a prova (imagem ou ficheiro); até 5 PROPOSTAS, com impacto e esforço (baixo, médio, alto); 1 IDEIA OUSADA; 1 PERGUNTA. Crítica sincera, sem elogio de cortesia. Com referência, dizer também o que copiar da ideia, adaptar ou deixar de fora.
6. **Conferir antes de aceitar**: quem preside confirma no código ou no site cada problema citado e descarta o que não se confirma. Discordâncias entre conselheiros aparecem na ata, não são escondidas.

## Ata
- Decisão recomendada em 1 ou 2 frases.
- Tabela: conselheiro, nota, crítica principal, proposta principal.
- Plano: **fazer já** (muito impacto, pouco esforço), **a seguir**, **talvez** e **não fazer**, com o motivo.
- O que o Isaac decide e o que é preciso perguntar à Gelsiane.

O conselho propõe; o Isaac decide. Só alterar o site depois do ok dele.

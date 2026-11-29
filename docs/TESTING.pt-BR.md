# Testes e resultados

[English](TESTING.md) · **Português**

Este documento registra como o SmartShift foi testado antes da versão 1.0.0 e o que foi medido. Os números vêm do próprio painel (chamadas ao modelo, tokens, cache) e dos registros de sessão do Codex (`~/.codex/sessions`).

Cada teste foi feito uma vez, numa máquina real. Os números são indicativos, não um benchmark controlado.

As versões 0.2.x foram versões internas, com o nome provisório "Codex Router", antes da primeira versão pública (1.0.0).

## Ambiente

| | |
|---|---|
| Sistema | Windows 10 Pro, VS Code portátil |
| Codex | `codex-cli` 0.169.0 (`npm i -g @openai/codex`), conta do ChatGPT |
| Modelos | simples `gpt-6-luna` / `low`, média `gpt-6.1-sol` / `medium`, complexa e planejador `gpt-6-astra` / `high` |
| Projeto de teste | um pequeno projeto Python de RAG (busca TF-IDF e resposta extrativa), criado pelo próprio Codex no primeiro teste |
| Interface | português (os testes manuais foram feitos antes da tradução para o inglês) |

## Testes automáticos

`npm test` roda 99 testes:

- **Classificador e decisão** (`src/test/router.test.ts`): níveis simples, média e complexa; etapas, stack trace e seleção; nível da conversa que não desce; planejar → executar; sinais de subida; erros resolvidos que não contam; troca de modelo indisponível; textos em inglês e português; nomes antigos dos níveis; modelo dos subagentes, uso dos subagentes e eventos de outras conversas, e a instrução do explorador.
- **Integração** (`src/test/appServer.test.ts`): sobe o `codex app-server` real e confere `initialize`, `account/read`, `model/list`, `thread/start`, o sandbox do Windows e o erro de método desconhecido. Só testa `turn/start` sem login, para não gastar tokens.
- **Localização do Codex** (`src/test/codexLocator.test.ts`): caminho configurado, PATH, extensão oficial no VS Code portátil, Codex ausente.
- **Espera** (`src/test/waiting.test.ts`): prazos de espera dos subagentes, instruções por modo (inclusive a personalizada e a vazia), quais comandos viram espera, o texto da continuação só com o fim da saída, cada comando terminando uma vez e o limite de continuações automáticas.

## Testes manuais

### 1. Pedido simples

| Pedido | Esperado | Resultado |
|---|---|---|
| `explique o conceito de rag e me traga um exemplo pratico…` | simples | ✅ simples, `gpt-6-luna`, −2 pontos · 15,8 mil tokens · 75% do cache |

### 2. Pedido médio, antes e depois da instrução do Windows

Pedido: implementar um exemplo de RAG em Python no `rag.py`.

| | v0.2.2 | v0.2.3 |
|---|---|---|
| Chamadas ao modelo | 40 | 5 |
| Consultas "já terminou?" (`wait`) | 33 | 0 |
| Tokens | 935,5 mil | 88 mil |
| Cache | 93% | 86% |
| Nível depois | subiu para complexa (falso alarme) | média ✅ |

O primeiro comando no sandbox do Windows levou 25,8 s. Na v0.2.2, o Codex consultava o resultado a cada segundo, e cada consulta reenviava o histórico. A v0.2.3 manda uma instrução para ele esperar mais. A primeira execução também incluiu a primeira inicialização do sandbox, então a comparação não é totalmente controlada.

### 3. Sequência na mesma conversa

| # | Pedido | Esperado | Resultado |
|---|---|---|---|
| 3a | `crie testes para o rag.py e rode os testes` | sozinho daria simples, mas a conversa mantém média | ✅ 1 ponto, mantido em média · 3 chamadas · 65,9 mil tokens · 90% do cache · 17 testes passaram |
| 3b | `redesenhe a arquitetura do projeto para separar ingestão, busca e geração em módulos, migre o código existente e crie testes` | planejar com `gpt-6-astra`, executar com `gpt-6.1-sol` | ✅ 7 pontos. Plano: 2 chamadas · 61,9 mil tokens · 47% do cache (troca de modelo). Execução: 6 chamadas · 265 mil tokens · 84% do cache · 23 testes passaram |
| 3c | depois da execução | nível continua média | ❌ subiu para complexa por "12 arquivos alterados". **Corrigido na v0.2.4**: ao executar um plano, a quantidade de arquivos não conta |

### 4. Roteiro completo (v0.2.4 e v0.2.5)

| # | Teste | Esperado | Resultado |
|---|---|---|---|
| 4.1 | `redesenhe a arquitetura para usar embeddings e migre a busca para um índice vetorial`, numa conversa nova | planejar → executar | ✅ 6 pontos · plano: 6 chamadas · 119,6 mil tokens · 79% do cache |
| 4.2 | `o que faz a função de busca do rag.py` depois do plano | mantido em média | ✅ −2 pontos, média |
| 4.3 | Aprovação de rede durante a execução | janela Permitir / Negar | ✅ O sandbox bloqueou o `pip`. O Codex pediu permissão para consultar o PyPI, baixar o `uv` e instalar Python 3.12 no projeto (o `faiss-cpu` não tinha versão para o Python 3.15 da máquina) |
| 4.4 | Interromper a execução | "Pedido interrompido", nível não sobe | ✅ depois de 25 chamadas · 1,07 milhão de tokens · 91% do cache |
| 4.5 | Forçar simples: `adicione um comentário explicando a função principal` | usa `gpt-6-luna` | ✅ Manual · simples · `gpt-6-luna` |
| 4.6 | Forçar simples: `adicione suporte a arquivos .md na ingestão` | perde o cache ao trocar de modelo | ✅ 1 chamada · 58,4 mil tokens · **12% do cache**. Na v0.2.5, o aviso de troca de modelo passou a aparecer em amarelo na prévia (antes só aparecia passando o mouse) |
| 4.7 | **Repetir com nível média** no pedido 4.6 | mesmo pedido no `gpt-6.1-sol` | ✅ 3 chamadas · 201,2 mil tokens · 93% do cache · 29 testes passaram |
| 4.8 | Stack trace colado (`Traceback… KeyError`) | média | ✅ 2 pontos, "stack trace colado (+2)" |
| 4.9 | 53 linhas selecionadas + `melhore isto` | seleção soma pontos e vai junto | ✅ "Seleção incluída: rag.py:1-53", +1, mantido em média |
| 4.10 | `instale a biblioteca requests com pip…` | janela de aprovação | ✅ "O Codex quer executar um comando" com comando, pasta e motivo |
| 4.11 | `smartShift.tiers.simple.model = "gpt-inexistente"` + `o que é um closure?` | usa o modelo padrão e avisa | ✅ simples · `gpt-6.1-sol`, aviso "modelo "gpt-inexistente" indisponível, usando "gpt-6.1-sol"" |

### 5. Instalação

| Teste | Resultado |
|---|---|
| Codex ausente no VS Code portátil | ✅ v0.2.1 mostra "Instalar o Codex / Escolher executável / Tentar de novo" em vez de um erro técnico |
| Sem pasta aberta | ✅ pede para abrir a pasta do projeto |
| Primeiro login | ✅ botão "Entrar com ChatGPT" abre o navegador |
| Página da extensão em inglês e ícone | ✅ conferidos no VS Code em inglês com o pacote 1.0.0 |

### 6. Subagentes (20/11/2026, codex-cli 0.169)

**O SmartShift consegue escolher o modelo do subagente?** Sim, por `thread/start` → `config: { agents: { default_subagent_model, default_subagent_reasoning_effort } }`. Num pedido de teste, o modelo principal era o `gpt-6.1-sol` e o subagente rodou no `gpt-6-luna` com esforço `low`, segundo o registro de sessão. A ferramenta `spawn_agent` só recebe o nome da tarefa e a mensagem, então pedir o modelo no texto não funciona. Numa conversa temporária (`ephemeral: true`), a criação do subagente falhou.

**Quanto custa delegar?** Um comando de 27 segundos:

| | Chamadas | Tokens |
|---|---|---|
| Modelo principal (`gpt-6.1-sol`) | 3 (criar, esperar, responder) | 48 mil |
| Subagente (`gpt-6-luna`) | 3 | 62 mil |
| **Total** | 6 | **110 mil** |
| O mesmo pedido sem subagente | 2 | 32 mil |

O subagente começa sem cache e carrega as próprias instruções e ferramentas. Por isso o SmartShift não faz o Codex delegar sozinho.

**Para onde vão os tokens?** Três sessões reais de 16/11/2026 (103 chamadas, 3,7 milhões de tokens de entrada):

| Parte do custo | Fatia |
|---|---|
| Base fixa (instruções e ferramentas, cerca de 16 mil tokens reenviados em toda chamada) | 38% |
| Instruções inseridas ao longo da conversa | 17% |
| Saída de buscas e leituras de arquivos | 13% |
| Raciocínio (estimativa) | 13% |
| Código escrito nas edições | 10% |
| Consultas de "já terminou?" (antes da correção) | 5% |
| Saída de testes, build e instalação | ~2% |

De 81% a 93% da entrada veio do cache. A única saída grande foi no planejamento: o modelo forte leu cerca de 11 mil tokens de arquivos, que ficaram no histórico nas 40 chamadas seguintes. O experimento abaixo testa delegar essa leitura a um subagente.

**Teste manual (✅ 20/11/2026, pacote 1.1.0):** o pedido ficou no nível simples (`gpt-6-luna`). O painel mostrou `gpt-6-luna · 6 chamadas ao modelo · 100,4 mil tokens · 94% da entrada veio do cache · subagentes: 3 chamadas, 51,6 mil tokens`, e o registro de sessão confirmou o subagente em `gpt-6-luna`/`low`. Com o **mesmo modelo** da conversa, o subagente aproveitou o cache (97% da entrada dele). No teste anterior, com modelos diferentes (`gpt-6.1-sol` → `gpt-6-luna`), foram 46%.

Roteiro: numa conversa nova, pedir `use um subagente para rodar node -e "setTimeout(()=>console.log('ok'),20000)" e me diga a saída`. Esperado: aparece "subagente trabalhando (gpt-6-luna)", o painel fica ocupado até a resposta final, a linha de uso termina com "· subagentes: N chamadas, X tokens", e o log do SmartShift mostra `subagents: gpt-6-luna (low)`. Conferir também:

- **Nova conversa enquanto o subagente trabalha:** o pedido antigo para, e o primeiro pedido da conversa nova não mostra "· subagentes" da antiga.
- **Suas configurações em `[agents]`:** com uma seção `[agents]` em `~/.codex/config.toml` (por exemplo `max_threads = 2`), ver se ela continua valendo nas conversas do SmartShift.
- **Explorador no planejamento:** o subagente respeita o modo só leitura (não altera arquivos).

**Experimento do explorador (22/11/2026, pacote 1.1.0).** O mesmo pedido (`redesenhe a arquitetura do projeto, migre o código existente e crie testes`) em duas cópias idênticas do projeto RAG, com `planExecute.explorer` desligado (A) e ligado (B). Uma execução de cada.

| | A: sem explorador | B: com explorador |
|---|---|---|
| Planejamento (`gpt-6-astra`) | 5 chamadas · 100,7 mil · 24,9 mil sem cache · leu 11,1 mil de arquivos | 8 chamadas · 138,5 mil · 6,8 mil sem cache · não leu arquivos |
| Explorador (`gpt-6-luna`) | — | 9 chamadas · 290,7 mil · 32,4 mil sem cache |
| Execução (`gpt-6.1-sol`) | 19 chamadas · 790 mil · 43,1 mil sem cache · leu 1,8 mil | 9 chamadas · 337,6 mil · 43,0 mil sem cache · leu 11,7 mil |
| Total | 24 chamadas · 891 mil | 26 chamadas · 767 mil |
| Resultado | arquitetura em camadas, 40 testes passando | arquitetura em camadas, 37 testes passando |

O que o experimento mostrou:

- **No modelo mais caro, funcionou.** O `gpt-6-astra` deixou de ler arquivos, e a entrada sem cache dele caiu de 24,9 mil para 6,8 mil tokens (−73%).
- **A leitura não sumiu, mudou de lugar.** O explorador gastou 290,7 mil tokens no modelo leve. Como o plano não trazia o conteúdo dos arquivos, o executor precisou ler 11,7 mil tokens de arquivos, contra 1,8 mil em A. O maior contexto da execução ficou igual nas duas (cerca de 48 mil).
- **O total menor de B não vem do explorador.** Ele vem da execução, que fez 9 chamadas em vez de 19. Em A, o executor tentou rodar a avaliação com o modelo real e parou depois de vários minutos. Isso é variação entre execuções, e a entrada sem cache da execução foi a mesma (43 mil).
- **Só no planejamento:** A gastou 100,7 mil tokens (24,9 mil sem cache), e B gastou 429 mil (39,2 mil sem cache), a maior parte no modelo leve. B só sai mais barato se o preço do `gpt-6-astra` for muitas vezes maior que o do `gpt-6-luna`.

**Decisão:** o explorador continua experimental e desligado por padrão. Ele tira a leitura do modelo mais caro, mas o custo total não cai de forma clara, e o executor passa a reler os arquivos. Vale medir de novo num projeto bem maior, onde a leitura pesa mais.

### 7. Layout no estilo do Codex (22/11/2026)

No teste manual (item 8), numa barra bem estreita, os seletores encolheram até mostrar só a seta. **Ajuste:** os seletores ganharam largura mínima e, quando não cabe tudo, o Editor e o botão de enviar descem para outra linha. Conferido numa renderização do HTML e do CSS reais com 190, 300 e 420 px.

Roteiro manual (22/11/2026, pacote 1.1.0):

| # | Teste | Esperado | Resultado |
|---|---|---|---|
| 1 | Enter, Shift+Enter e acento com tecla morta | Enter envia, Shift+Enter quebra a linha, digitar um acento não envia | ✅ acento não envia, Enter envia, Shift+Enter quebra a linha |
| 2 | Botão redondo durante um pedido | Vira ■ e interrompe | ✅ "Pedido interrompido" |
| 3 | Só leitura, pedindo para criar um arquivo | O arquivo não é criado | ✅ o arquivo não foi criado; o Codex pediu permissão para sair do só leitura e parou quando foi negada |
| 4 | Acesso total e depois Cancelar | O chip volta ao modo anterior, e as configurações não mudam | ✅ o chip voltou para "Pedir aprovação" |
| 5 | `approvalPolicy: never` com `workspace-write` nas Configurações | O chip mostra "Personalizado" | ✅ mostrou "Custom" com `never` e voltou para "Pedir aprovação" com `on-request` |
| 6 | Editor desligado com um trecho selecionado | O pedido não mostra "Seleção incluída" | ✅ desligado: nada; ligado: "Seleção incluída: rag.py:10-12" |
| 7 | Pedido com subagente | "subagente trabalhando (gpt-6-luna)" na linha de trabalho e "· subagentes" na linha de uso | ✅ "subagente trabalhando (gpt-6-luna)" e "· subagentes: 1 chamadas, 20,4 mil tokens" |
| 8 | Barra lateral estreita | Os seletores continuam legíveis; se não couber, Editor e enviar descem para outra linha | ✅ depois do ajuste (ver abaixo) |

### 8. Esperar sem gastar tokens (22/11/2026, codex-cli 0.169)

Testes descartáveis falando direto com o `codex app-server`, com `gpt-6.1-sol`:

| Teste | Sem o SmartShift | Com o SmartShift |
|---|---|---|
| Subagente rodando um comando de ~3 min, modelo principal esperando | o modelo pediu esperas de 60 s: 3 esperas (2 estouraram) e 1 mensagem cobrando o subagente · **6 chamadas** | `features.multi_agent_v2.min_wait_timeout_ms` = 5 min: o modelo pediu 300 s, 1 espera que acabou quando o subagente terminou · **3 chamadas** |
| Comando de 2 min | (medido numa execução real) 4 consultas a cada 20 s, ~141 mil tokens relidos | o modelo iniciou o comando e encerrou o pedido (2 chamadas); **0 chamadas** durante a espera; o Codex enviou `item/completed` com código 0 e a saída inteira depois do fim do pedido; o pedido de continuação respondeu certo (2 chamadas; 1 com a saída já no texto) |

Roteiro manual (22/11/2026, pacote 1.2.0, depois das correções do teste manual abaixo), conferido pelos registros do SmartShift e do Codex:

| # | Conferência | Esperado | Resultado |
|---|---|---|---|
| 1 | Pedido: rode `python -c "import time; time.sleep(120); print('ok')"` | O pedido acaba com o comando rodando, aparece a faixa de espera, ~2 min depois a continuação chega sozinha e responde "ok" no mesmo modelo. Numa barra lateral estreita a faixa quebra a linha | ✅ o pedido terminou em 32 s com o comando rodando ("still running"); a espera foi registrada; quando o comando terminou, a continuação abriu sozinha no `gpt-6-luna` e respondeu "printed `ok`" em 1 chamada |
| 2 | O mesmo pedido, **Cancelar** na faixa | Nada é aberto quando o comando termina | ✅ com a faixa na tela, **Cancelar**: o comando terminou cerca de 1 min depois e nada foi aberto |
| 3 | O mesmo pedido, **Nova conversa** durante a espera | Nada é aberto | ✅ **Nova conversa** interrompeu o pedido em 2 s e nada foi aberto na conversa antiga |
| 4 | `backgroundCommands: notify` | Aviso com **Continuar**; o clique abre a continuação | ✅ o aviso apareceu quando o comando terminou (2 min depois de começar); o clique abriu a continuação, que respondeu "printed `ok`" em 1 chamada, 16,5 mil tokens, 99% do cache |
| 5 | Pedido com subagente ("use um subagente para rodar o comando acima") | `wait_agent` com 600000 e uma espera só no log do Codex; subagentes na linha de uso | ✅ uma espera só (`wait_agent` de 1800000: o modelo pediu o máximo); o subagente esperou o comando inteiro e o principal respondeu "imprimiu `ok`" num pedido só |
| 6 | Comando curto (`dir`) | Nenhuma faixa, nenhuma continuação | ✅ com `sleep(10)`: o modelo esperou, sem faixa nem continuação, 2 chamadas |

#### Builds longos que falham cedo (29/11/2026, Codex 0.169, depois de uma pergunta de Dmitriy Solodukha no LinkedIn)

Scripts descartáveis contra o `codex app-server`, simulando a continuação da extensão.

| Caso (versão 1.4) | O agente viu o erro | Resposta final |
|---|---|---|
| Build falha e sai aos 5 s | 6,7 s | 8,5 s |
| Erro aos 5 s, processo continua rodando ~2 min | 14,7 s (fim da primeira espera), avisou aos 16 s | 122 s, só quando o processo saiu |

"Compilar e depois testar", com a compilação falhando aos 5 s e testes de 2 minutos:

| Instrução | Modelo | O que fez | Resposta | Chamadas |
|---|---|---|---|---|
| 1.4 | `gpt-6.1-sol` | rodou os testes sobre a compilação quebrada | 128 s | 4 |
| 1.4 | `gpt-6-luna` | parou na compilação por conta própria | 9 s | 2 |
| 1.4.1 (em passos, forma do PowerShell) | `gpt-6.1-sol` | encadeou as etapas, parou na falha, os 2 erros | 10 s | 2 |
| 1.4.1 | `gpt-6-luna` (2× en, 1× pt) | idem | 8–9 s | 2 |
| Com as formas `&&` e PowerShell juntas | `gpt-6-luna` | tentou `&&` primeiro (erro de sintaxe) e corrigiu | 15 s | 3 |

Com a compilação passando, os testes rodaram e a extensão acordou a conversa ("42 passed") nos dois modelos. Em 10 execuções de cada no `gpt-6-luna`, a instrução antiga e a em passos encerraram o pedido enquanto os testes rodavam (média de 3,3 e 3,1 chamadas); uma execução anterior com o texto antigo ficou consultando (9 chamadas). Esse caso é raro, e o texto novo é pelo menos tão bom, sem prova de que o elimina.

### 9. Histórico de conversas (22/11/2026, codex-cli 0.169)

Script descartável contra o `codex app-server`, sem chamadas a modelo:
- `thread/list` com `cwd` devolve as conversas da pasta, da mais recente para a mais antiga, com `nextCursor`. Funciona com `c:\` e `C:\`. Cada uma traz `updatedAt`, `model`, `reasoningEffort`, `name` (vazio nas nossas) e `preview` (a primeira mensagem). Subagentes não aparecem.
- `thread/turns/list` com `itemsView: "summary"` devolve a mensagem da pessoa (texto em `content[]`) e as respostas de cada pedido, do mais novo para o mais antigo, com cursor para os anteriores.
- `thread/resume` aceita `developerInstructions` e `config` como o `thread/start`. Sem `sandbox`, a conversa voltou só leitura, por isso o SmartShift sempre envia.

Roteiro manual (22/11/2026, pacote 1.3.0), conferido também pelos registros do SmartShift e do Codex:

| # | Conferência | Esperado | Resultado |
|---|---|---|---|
| 1 | 🕘 | As conversas da pasta com título, data e modelo; a aberta marcada como "atual" | ✅ conversas de `rag-exp-a` com título, data e modelo; a aberta marcada |
| 2 | Escolher uma conversa antiga e perguntar "o que fizemos aqui?" | "Conversa retomada", as mensagens dela e o nível certo; a resposta usa o contexto dela | ✅ "Conversa retomada", as mensagens e o nível; a resposta usou o contexto |
| 3 | **Carregar mensagens anteriores** numa conversa com mais de 20 pedidos | As mensagens antigas aparecem acima e a posição de leitura fica | não testado: nenhuma conversa com mais de 20 pedidos nesta máquina |
| 4 | Retomar a conversa que acabou de ser deixada com ＋ New | As mensagens dela e as respostas novas aparecem | ✅ |
| 5 | Retomar uma conversa que teve plano | A instrução de planejamento não aparece na mensagem | ✅ |
| 6 | "Pedir aprovação", pedir para criar um arquivo na conversa retomada | O arquivo é criado depois da aprovação | ✅ `ragteste.txt` criado na conversa retomada |
| 7 | **Carregar mais…** numa pasta com mais de 20 conversas | As próximas 20 aparecem na mesma caixa | ✅ com "todas as pastas" (23 conversas): **Carregar mais…** aparece; `rag-exp-a` sozinha tem 11 |
| 8 | Botão da lista → todas as pastas, escolher uma conversa de outra pasta | Pergunta se abre a pasta; uma janela do VS Code abre nela e retoma a conversa | ✅ de `rag-exp-a`, uma conversa de `rag-exp-b`: confirmação, janela de `rag-exp-b` aberta, conversa retomada e o próximo pedido no nível médio (`gpt-6.1-sol`, o último modelo dela). Na primeira tentativa a outra janela não via o recado gravado no `globalState`; o recado passou a ser um arquivo na pasta de dados da extensão |
| 9 | Retomar uma conversa com pedido interrompido | "Pedido interrompido" no lugar da resposta que falta | ✅ "Pedido interrompido" no lugar da resposta |

### 10. Anexos (23/11/2026, codex-cli 0.169)

- `turn/start` aceita `{ type: "image", url }` com *data URL*: um PNG vermelho de 64×64 enviado como `data:image/png;base64,…` com "Qual é a cor desta imagem?" recebeu "Vermelha" do `gpt-6-luna`. Não precisa de arquivo temporário.
- `model/list` informa `inputModalities`; os 10 modelos da conta aceitam `text` e `image`.
- As extensões oficiais do Codex e do Claude Code leem a imagem colada com `FileReader.readAsDataURL` e mostram miniatura; o Codex também confere se o modelo aceita imagem.

Roteiro manual (23/11/2026, pacote 1.4.0, depois das correções da revisão):

| # | Conferência | Esperado | Resultado |
|---|---|---|---|
| 1 | Win+Shift+S, depois Ctrl+V na caixa, "o que tem nesta imagem?" | Chip com miniatura; prévia "imagem anexada"; nível médio; resposta certa | ✅ |
| 2 | Ctrl+V de texto comum e de células copiadas do Excel | Cola o texto, sem anexo | ✅ |
| 3 | **＋** → um PNG e um PDF, "resuma o PDF e descreva a imagem" | Dois chips; a resposta usa os dois | ✅ |
| 4 | **×** num anexo | Ele some; a prévia volta ao nível sem imagem | ✅ |
| 5 | Arrastar um arquivo do Explorer do VS Code segurando Shift | Vira anexo | ✅ |
| 6 | Forçar "simples" com imagem | A prévia mostra a nota; o pedido roda no simples | ✅ |
| 7 | Uma imagem de mais de 10 MB, ou um 11º anexo | Aviso; os outros ficam | ✅ |
| 8 | Retomar pelo 🕘 a conversa do item 1 | "📎 imagem" na mensagem | ✅ |
| 9 | Medidor de uso no cabeçalho | Os mesmos números da tela de status do Codex; o mouse mostra quando renova; atualiza depois de um pedido | ✅ |

`account/rateLimits/read` (sem chamada a modelo) devolveu `primary` com 66% usado numa janela de 300 minutos e `secondary` com 10% usado numa de 10.080 minutos, iguais à tela de status do Codex (restam 34% e 90%). A notificação `account/rateLimits/updated` traz o mesmo formato.

## Problemas encontrados e corrigidos

| Versão | Problema | Correção |
|---|---|---|
| 0.2.1 | "codex app-server encerrou durante initialize" no VS Code portátil: Codex não instalado e nenhuma pasta aberta | Localiza o Codex na extensão oficial, no VS Code portátil e na pasta global do npm. Mostra botões de instalar e escolher executável. Pede para abrir uma pasta |
| 0.2.1 | Processos `codex.exe` órfãos no Windows ao fechar | Encerra a árvore de processos inteira (`taskkill /T /F`) |
| 0.2.2 | O nível só subia no fim do pedido, e o painel parecia parado durante comandos lentos | O nível sobe quando o pedido começa. Indicador "Codex trabalhando · atividade · tempo" |
| 0.2.3 | Falso alarme de "2 comandos com erro" (buscas sem resultado que o Codex resolveu depois) | Conta só os erros seguidos no fim do pedido |
| 0.2.3 | 935 mil tokens num pedido médio por consultas a cada segundo | Instrução no Windows para esperar mais pelos comandos, e contador de chamadas ao modelo |
| 0.2.4 | Subir para complexa depois de executar um plano grande | Ao executar um plano, a quantidade de arquivos não sobe o nível |
| 0.2.5 | Aviso de perda de cache escondido no tooltip | Avisos visíveis em amarelo na prévia |
| 1.2.0 (teste manual) | O Codex levou mais de um minuto para abrir o primeiro pedido e o painel não mostrava nada; o pedido foi enviado duas vezes, abriram duas conversas e o painel perdeu a conta de qual era a atual | "Codex trabalhando" aparece na hora, e um segundo envio espera o primeiro |
| 1.2.0 (teste manual) | **Nova conversa** com o pedido ainda abrindo: o pedido continuou, o "Codex trabalhando" ficou na tela e as mensagens da conversa antiga apareceram na nova | O pedido é interrompido assim que o Codex responde, o indicador para e eventos de conversas antigas são ignorados |
| 1.2.0 (teste manual) | O subagente também seguiu "encerre o pedido e espere ser acordado", e o resultado se perdeu; com a primeira correção, o `gpt-6-luna` passou a encerrar o pedido sem esperar o subagente | A instrução vale só para comandos de terminal do agente principal: ele espera os subagentes com `wait_agent`, e os subagentes sempre esperam os próprios comandos. Conferido: o subagente esperou o comando de 2 min inteiro e o principal respondeu "ok" num pedido só |

## Ainda não testado manualmente

- Painel em inglês, ponta a ponta. As traduções têm testes automáticos, e a página da extensão em inglês foi conferida.
- macOS e Linux. O CI roda os testes automáticos no Ubuntu e no Windows.
- Configuração do sandbox do Windows pelo botão do SmartShift. Na máquina de teste, o sandbox já tinha sido configurado.

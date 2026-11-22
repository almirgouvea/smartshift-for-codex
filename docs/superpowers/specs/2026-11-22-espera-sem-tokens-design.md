# Espera sem gastar tokens: design

Data: 2026-11-22 · Tamanho: projeto · Versão alvo: 1.2.0

## Por quê

O Codex gasta tokens para esperar. Quando o modelo espera um subagente ou um comando longo, ele acorda a cada prazo curto (10 a 60 s), relê a conversa inteira e decide esperar de novo. Nas execuções medidas:

| Situação | Prazo | Vezes que acordou | Tokens relidos |
|---|---|---|---|
| Planejador (`gpt-6-astra`) esperando um subagente de 3 min | 10 a 60 s | 5 | cerca de 86 mil |
| Executor esperando uma avaliação de 2 min | 20 s | 4 | cerca de 141 mil |

O Claude Code não tem esse custo: quem espera é o programa, e o modelo só é chamado quando o resultado chega. O objetivo é levar o mesmo comportamento ao SmartShift, sem mudar o Codex.

O assunto já está aberto no `openai/codex` (#13733, #35259, #32188, #31935, #46120, #57604). A ideia de acordar a conversa pelo programa de fora vem do projeto `Tim-1e/codex-exec-completion-wake`, que não tem licença: nada do código dele é copiado, e o README dá o crédito pela ideia.

## O que os testes mostraram (codex-cli 0.169, 2026-11-22)

**Prazo mínimo dos subagentes** (`scratchpad/spike_wait.py`): um subagente rodando um comando de cerca de 3 min.

| | Sem configuração | `features.multi_agent_v2.min_wait_timeout_ms` = 5 min |
|---|---|---|
| Prazo pedido pelo modelo | 60 s | 300 s |
| Esperas | 3 (2 estouraram) + 1 mensagem cobrando o subagente | 1, terminou quando o subagente acabou |
| Chamadas do modelo principal | 6 | 3 |

- A configuração vai em `thread/start` → `config.features.multi_agent_v2`, como já fazemos com `config.agents`.
- A espera termina assim que o subagente acaba (`"Wait completed", timed_out: false`). Um prazo alto não atrasa nada.
- O Codex força o mínimo quando o modelo pede menos (PR #37357, de agosto).

**Acordar quando o comando termina** (`scratchpad/spike_bg.py`): com uma instrução para iniciar comandos longos e encerrar o pedido, o modelo iniciou um comando de 2 min, disse que estava rodando e encerrou o pedido (2 chamadas).

- O comando continuou rodando depois do fim do pedido.
- Durante a espera de 100 s, nenhuma chamada.
- Quando o comando terminou, o Codex enviou `item/completed` com o item `commandExecution`, com:
  - `status: "completed"`, `exitCode: 0`, `durationMs` e `aggregatedOutput` com a saída inteira;
  - o `turnId` do pedido original, já encerrado.
- Esse evento faz parte da API estável.
- O item tem `source: "unifiedExecStartup"` e `processId`.
- O pedido de continuação respondeu certo. Com a saída já no texto do pedido, basta uma chamada.

## Metas

1. Subagentes: o modelo principal acorda uma vez, quando o subagente termina.
2. Comandos longos: o modelo inicia o comando e encerra o pedido. A extensão espera sem modelo e, quando o comando termina, abre sozinha um novo pedido na mesma conversa, com o código de saída e o final da saída. O agente continua a tarefa sem a pessoa fazer nada.
3. O painel mostra o que está sendo esperado, e a pessoa pode cancelar o acordar.

## Fora do escopo

- Matar o processo pelo painel. Isso exige a API experimental (`thread/backgroundTerminals/terminate`). Cancelar só desliga o acordar; o comando continua.
- Sobreviver ao fechamento do VS Code. A espera fica na memória da extensão, como no projeto do Tim-1e.
- Comandos dos subagentes. Só contam os comandos da conversa principal.
- Mudar o Codex.

## Não pode acontecer

- Gastar tokens sem trabalho real: o acordar não pode entrar em ciclo (acordar, encerrar, acordar…) sem limite.
- Acordar uma conversa que a pessoa já trocou (Nova conversa) ou interrompeu (■).
- Atropelar um pedido em andamento: a continuação espera o pedido atual acabar.
- Quebrar com versões do Codex que não tenham essas configurações. Se o Codex recusar a configuração, a conversa precisa abrir mesmo assim.

## Abordagens consideradas

1. **Instrução ao modelo e evento de fim do comando (escolhida).** Usa só a API estável. Custa uma chamada por acordar. Ponto fraco: depende de o modelo seguir a instrução; se ele não seguir, volta ao comportamento de hoje, sem quebrar.
2. **Ferramenta própria de registro e fila do Codex (o jeito do Tim-1e).** O modelo registra quais comandos devem acordá-lo. É mais preciso, mas depende da API experimental (`dynamicTools`, `thread/queue/add`) e gasta duas chamadas a mais (registrar e ler a saída).
3. **Consultar a lista de comandos rodando a cada poucos segundos.** É desnecessária, porque o evento de fim já chega sozinho. Também é experimental.

A pessoa escolheu a 1 e o comportamento "continuar sozinho" como padrão.

## Decisões

### Prazo mínimo dos subagentes

- Nova configuração `smartShift.subagentWaitMinutes`, número, padrão **10**, de 0 a 30. O valor 0 não envia nada (fica o padrão do Codex).
- `ensureThread` junta ao `config` que já existe: `features.multi_agent_v2 = { min_wait_timeout_ms: N, default_wait_timeout_ms: N, max_wait_timeout_ms: max(N, 30 min) }`, com N em milissegundos. O Codex exige mínimo ≤ padrão ≤ máximo.
- A construção desse trecho fica em função pura no `router.ts`, com testes.
- Se `thread/start` falhar com essa configuração, a extensão tenta de novo sem `features`, registra o motivo no log e segue. **Ruling (minha decisão):** o recuo protege contra versões do Codex que recusem a chave.

### Acordar quando o comando termina

**Configuração** `smartShift.backgroundCommands`:

- `"continue"` (padrão): abre o pedido de continuação sozinho.
- `"notify"`: mostra no painel que o comando terminou, com o final da saída e um botão **Continuar**. Não gasta nada até o clique.
- `"off"`: não envia a instrução e não acorda.

**Instrução ao modelo.** Com `continue` ou `notify`, a instrução de comandos em segundo plano entra nas `developerInstructions`. Ela é somada à instrução que já existe:

- a automática do Windows; ou
- a personalizada em `smartShift.developerInstructions`. Mesmo personalizada, a nossa é somada, senão a função para de funcionar sem aviso.

A instrução diz, em inglês, como as outras:

- para comandos finitos, espere o primeiro retorno normalmente;
- se o comando ainda estiver rodando e o resto da tarefa depender só do resultado, não consulte de novo: diga que está rodando e encerre o pedido;
- o SmartShift abre um novo pedido com o resultado quando o comando terminar;
- não use isso para servidores, processos de observação de arquivos ou comandos interativos.

Assim o modelo não precisa adivinhar a duração. Isso é compatível com a instrução do Windows, que pede uma primeira espera de 15 s ou mais.

**Quais comandos acordam a conversa.** Ao chegar `turn/completed` com status `completed`, os itens `commandExecution` daquele pedido que começaram e ainda não terminaram viram esperas pendentes. São os que têm `item/started` sem `item/completed` e `source` `unifiedExecStartup`; se o campo faltar, o item é aceito. Cada espera guarda:

- o id do item, o comando (para exibir) e a conversa;
- o nível, o modelo e o esforço do pedido que o iniciou.

Pedidos interrompidos ou com falha não deixam esperas.

**Quando um comando pendente termina** (`item/completed` do mesmo id, na conversa atual):

- Com `continue`:
  - se não houver pedido em andamento, a extensão abre um pedido de continuação;
  - se houver, a continuação entra numa fila e sai quando esse pedido acabar;
  - fins que chegam com menos de 2 s de diferença viram um pedido só.
- Com `notify`: aparece a mensagem com o botão **Continuar**, que abre o mesmo pedido de continuação.

**O pedido de continuação** usa o mesmo modelo e esforço do pedido que iniciou o comando. Isso mantém o cache, que é por modelo. Não passa pelo classificador e não sobe o nível da conversa.

O texto do pedido (i18n, em inglês para o modelo) traz, para cada comando:

- o comando;
- o código de saída;
- a duração;
- os últimos 4.000 caracteres da saída.

Depois vem a orientação "continue a tarefa". No painel, a continuação aparece como mensagem do sistema ("Comando terminou → continuando"), não como mensagem da pessoa.

**O que cancela as esperas:**

- Nova conversa: todas as esperas da conversa antiga.
- Interromper (■): todas as esperas.
- O botão **Cancelar** na faixa de espera do painel.

Um `item/completed` de conversa aposentada é ignorado. Isso já acontece hoje via `retired`.

**Limite contra ciclos.** No máximo **5** continuações automáticas seguidas sem uma mensagem da pessoa. Depois disso, as próximas viram modo `notify`, com uma nota explicando o motivo. Qualquer mensagem da pessoa zera a conta.

**No painel:**

- Enquanto houver esperas, uma faixa acima da caixa de texto mostra "⏳ Aguardando em segundo plano: `npm test`" (ou "2 comandos"), com o botão **Cancelar**.
- O cartão do comando, que hoje fica "rodando…", passa a mostrar o código de saída quando o fim chega. O `onItem` já faz isso.

**Aviso fora do painel.** Quando uma continuação automática termina e o painel não está visível, a extensão mostra uma notificação do VS Code: "SmartShift: tarefa concluída". Esse aviso não usa modelo.

### Onde fica o código

- **`router.ts`, funções puras e testadas:**
  - montar o `config` dos subagentes;
  - ler a configuração `backgroundCommands`;
  - decidir quais itens viram espera no fim do pedido;
  - montar o texto da continuação (com o corte de 4.000 caracteres);
  - o limite de continuações seguidas.
- **`panel.ts`:**
  - o estado das esperas por conversa;
  - a fila;
  - os eventos;
  - a faixa do painel.

## Riscos e como verificar

- O modelo pode não seguir a instrução em conversas longas ou em modelos diferentes. Para verificar: um teste manual com um comando de cerca de 2 min em `gpt-6.1-sol` e em `gpt-6-astra`, observando no log que o pedido acaba e a continuação chega.
- Enviar `features.multi_agent_v2` pode ligar o multi-agent v2 em modelos que hoje usam o v1. O teste não mostrou diferença nas ferramentas, mas isso precisa ser conferido no teste manual com subagente: a contagem de esperas e o uso dos subagentes no painel.
- O evento de fim chega como `item/completed` fora de um pedido. Hoje o `onItem` trata isso sem `stats`, e precisa continuar assim.

## Decisões menores (minhas, na leitura como construtor)

- **Plano aguardando execução.** A continuação não mexe nele. O `pendingPlan` continua lá, e o botão **Executar plano** segue valendo depois que a continuação acabar.
- **Repetir pedido no nível acima.** A continuação não altera o `lastPrompt`, então "tentar no nível acima" continua se referindo ao último pedido da pessoa.
- **Uso.** A continuação mostra a linha de uso normal, com chamadas, tokens e cache, como qualquer pedido.
- **Um comando, um acordar.** Se o mesmo item já gerou uma continuação, um segundo `item/completed` dele é ignorado.

## Deixado para quem constrói

- Os textos exatos em inglês e português, seguindo o estilo do `i18n.ts`.
- O visual da faixa de espera, no estilo dos chips atuais.
- Como juntar os fins que chegam com menos de 2 s de diferença.

# Histórico de conversas: design

Data: 2026-11-22 · Tamanho: projeto · Versão alvo: 1.3.0

## Por quê

Hoje o painel só mostra a conversa atual. Ao reiniciar o VS Code ou clicar em **＋ New**, a conversa anterior some do painel, mesmo continuando gravada pelo Codex. A pessoa quer voltar a uma conversa anterior da pasta e **continuar conversando nela**, como no Claude e no Codex. Isso também serve para retomar testes antigos.

## O que o teste mostrou (codex-cli 0.169, 2026-11-22, sem chamadas a modelo)

Script descartável: `scratchpad/spike_hist.py`.

- **`thread/list` com `cwd`** devolve as conversas daquela pasta, da mais recente para a mais antiga, com `nextCursor` para paginar.
  - O filtro funciona com `c:\` e `C:\`.
  - Cada conversa traz `id`, `updatedAt`, `model`, `reasoningEffort`, `name` (vazio nas nossas) e `preview` (a primeira mensagem).
  - Subagentes não aparecem.
- **`thread/turns/list`** com `limit` e `itemsView: "summary"` devolve os pedidos do mais recente para o mais antigo, mais um cursor para os anteriores.
  - No resumo, cada pedido tem um item `userMessage` e os itens `agentMessage`.
  - O texto da pessoa fica em `content[]` (entradas `{type: "text", text}`), e não em `text`.
- **`thread/resume`** com `threadId` e `excludeTurns: true` retoma a conversa e aceita `developerInstructions` e `config`, como o `thread/start`.
  - Devolve `model`, `reasoningEffort` e `sandbox`.
  - Sem `sandbox` na chamada, a conversa voltou como só leitura. Por isso a retomada precisa enviar o `sandbox`.

## Metas

1. Um botão 🕘 no painel, ao lado de **＋ New**, e o comando **SmartShift: Conversation history** abrem uma lista com as conversas da pasta aberta, na caixa de busca do VS Code (QuickPick). A lista inclui as do SmartShift e as do chat oficial do Codex.
2. Ao escolher uma conversa, ela é retomada no Codex, o painel mostra as últimas mensagens e o próximo pedido continua de onde parou. O nível da conversa volta pelo último modelo usado, para aproveitar o cache.
3. A conversa retomada funciona como uma nova:
   - mesmas instruções;
   - modelo dos subagentes;
   - espera longa dos subagentes;
   - modo dos comandos em segundo plano;
   - modo de acesso.

## Fora do escopo

- Lista dentro do painel (a pessoa escolheu a caixa de busca do VS Code).
- Renomear, arquivar ou apagar conversas.
- Conversas de outras pastas.
- **Mostrar comandos e alterações de arquivos dos pedidos antigos:** só as mensagens da pessoa e as respostas.
- **Restaurar o que só existia na memória da extensão:**
  - esperas de comandos em segundo plano;
  - plano esperando **Executar**;
  - botão "tentar no nível acima";
  - linhas de uso dos pedidos antigos.
- Usar a mesma conversa ao mesmo tempo no chat oficial do Codex.

## Não pode acontecer

- **Eventos misturados:** eventos da conversa que estava aberta não podem aparecer na retomada, nem o contrário.
- **Conversa antiga bloqueada:** uma conversa que a pessoa deixou com **＋ New** e depois retomou não pode continuar marcada como abandonada. Os eventos dela precisam voltar a aparecer.
- **Retomada em só leitura:** a conversa retomada precisa voltar com o modo de acesso escolhido no chip.
- **Textos internos expostos:** as instruções que a extensão anexa ao pedido não aparecem como fala da pessoa. São elas a instrução de planejamento, o trecho selecionado e o texto da continuação.
- **Falha que derruba o painel:** se a retomada falhar, o painel fica numa conversa vazia e mostra o motivo.

## Abordagens consideradas

1. **Lista no QuickPick, retomada com as configurações da extensão e mensagens paginadas (escolhida).** Usa só a API estável. É o caminho mais rápido: a busca e a navegação pelo teclado já vêm prontas.
2. **Lista dentro do painel.** É mais parecida com o Codex e o Claude, mas exige lista, busca, rolagem e visual próprios. A pessoa escolheu a 1.
3. **Retomar sem passar as configurações.** A conversa continuaria, mas sem a espera sem tokens e sem o modelo leve nos subagentes. Descartada.
4. **Carregar a conversa inteira** (`thread/read` com `includeTurns`). O próprio Codex marca isso como obsoleto para conversas longas. Descartada.
5. **Ler os registros do Codex direto do disco.** O formato é interno e pode mudar. Descartada.

## Decisões

### A lista

**Abertura:**
- comando `smartShift.history` ("SmartShift: Conversation history" / "SmartShift: Histórico de conversas");
- botão `🕘` no cabeçalho, entre o ponto de status e **＋ New**, com `aria-label` e `title`. O ícone fica com `aria-hidden`.

**Busca:** `thread/list` com:
- `cwd` = a pasta aberta;
- `limit: 20` (20 conversas por página, para a lista abrir rápido);
- `sortKey: "updated_at"`, que o esquema do Codex 0.169 aceita, para ordenar pela última atualização.

**Cada item da lista:**
- **label:** `name`, ou a primeira linha de `preview`, cortada em 80 caracteres. Sem nenhum dos dois: "(sem título)".
- **description:** data relativa, como "hoje 17:58", "ontem 09:12" ou "20/11 14:30", mais o modelo.
- **A conversa aberta no painel** aparece marcada como "atual". Escolher essa conversa não faz nada.
- **Com `nextCursor`,** o último item é "Carregar mais…" e busca a próxima página na mesma caixa.
- A busca considera o label e a description (`matchOnDescription`).

### Retomar

1. Se houver pedido em andamento ou sendo preparado, a retomada se comporta como **＋ New**: interrompe esse pedido e cancela as esperas. É o comportamento atual do **＋ New**, que não pede confirmação.
2. `newThread()` aposenta a conversa atual e limpa o painel.
3. A conversa escolhida sai da lista de aposentadas (`retired.delete(id)`).
4. `thread/resume` recebe o mesmo que o `ensureThread` monta:
   - `cwd`, `sandbox`, `approvalPolicy`;
   - `developerInstructions` (com o modo de comandos);
   - `config` (subagentes e espera);
   - `excludeTurns: true`.

   Se falhar com o `config` de espera, tenta de novo sem ele, como já faz o `ensureThread`.
5. O `ThreadState` é montado a partir da resposta:
   - `id`, `sandbox`, `lastModel` = `model`;
   - `floor` = o nível cujo modelo é igual ao `model` da conversa. Se mais de um nível usar o mesmo modelo, vale o maior. Se nenhum usar, fica "simples", e uma nota diz que o modelo da conversa não é de nenhum nível;
   - `subagentModel`, `children` vazio, `waits` novo, `backgroundMode`.
6. O painel mostra uma linha do sistema, "Conversa retomada: <título>", seguida das mensagens e do nível.

**Onde fica o código.** A montagem dos parâmetros comuns de `thread/start` e `thread/resume` vira uma função só no `panel.ts`, usada pelos dois, para não duplicar. As partes puras ficam no `src/history.ts`, testadas com `node:test`:
- escolher o nível pelo modelo;
- o texto de cada item da lista;
- transformar a mensagem guardada em fala da pessoa ou do sistema.

### As mensagens

- **Busca:** `thread/turns/list` com `limit: 20` e `itemsView: "summary"`, do mais recente para o mais antigo. Os pedidos são invertidos para aparecer em ordem.
- **Cada pedido vira:**
  - a fala da pessoa: o texto de `content[]` do `userMessage`, limpo pela função abaixo;
  - as respostas: o texto de cada `agentMessage`.
- **Limpeza da fala da pessoa** (função pura, nas duas línguas, porque o pedido pode ter sido feito com o painel em outro idioma):
  - texto que começa com `prompt.continuation` vira uma linha do sistema, "Comando em segundo plano terminou";
  - remove do fim a instrução de planejamento (`planInstructions(false)` ou `planInstructions(true)`);
  - remove o bloco de seleção, a partir de `\n\n` + `prompt.selection`;
  - texto igual a `prompt.execute` vira uma linha do sistema, "Executando o plano".
- **Pedidos antigos:** com cursor para pedidos anteriores, aparece no topo um botão "Carregar mensagens anteriores", que busca a próxima página e a coloca no começo do registro.
- **Webview:**
  - mensagem `{ type: "history", items: [{ kind: "user" | "agent" | "system", text }], more: boolean, prepend: boolean }`;
  - mensagem `{ type: "historyMore" }` para o botão.
- As mensagens antigas usam o mesmo visual das atuais, sem a linha de rota e sem a linha de uso.

### Erros

- **Falha ao listar** (Codex não iniciado ou sem login): o comando inicia o servidor como o envio faz. Se ainda assim falhar, mostra o erro do VS Code.
- **Falha ao retomar:** uma nota de erro no painel, e o painel continua numa conversa vazia.

## Riscos

- **Conversas do chat oficial do Codex:** elas recebem as instruções do SmartShift ao serem retomadas, e isso muda o comportamento a partir do próximo pedido. É desejado: é o que faz a espera sem tokens funcionar nelas.
- **A mesma conversa aberta no chat oficial ao mesmo tempo:** os dois clientes podem disputar a conversa. Fica documentado como limitação.

## Deixado para quem constrói

- Os textos exatos nas duas línguas, no estilo do `i18n.ts`.
- O formato da data relativa, dentro do padrão acima.
- O visual do botão "Carregar mensagens anteriores", no estilo dos botões `link` atuais.

## Adendo (2026-11-23): conversas de todas as pastas e pedidos interrompidos

Pedido depois do teste manual: o Codex oficial lista as conversas de todas as pastas (23 nesta máquina), e o SmartShift só as da pasta aberta (11 em `rag-exp-a`). A pessoa escolheu a opção (b).

- **Botão na lista.** A caixa ganha um botão que alterna entre "esta pasta" (padrão) e "todas as pastas". Em "todas as pastas", `thread/list` vai sem `cwd`, e as conversas de outras pastas mostram o nome da pasta antes da data.
- **Conversa da mesma pasta:** retoma aqui, como antes. A comparação de caminhos ignora maiúsculas e minúsculas no Windows e a barra no fim.
- **Conversa de outra pasta:** uma confirmação ("Abrir a pasta X numa janela do VS Code e continuar lá?").
  - Ao confirmar, a extensão guarda `{ threadId, cwd, title, at }` no `globalState` e abre a pasta numa janela nova (`vscode.openFolder` com `forceNewWindow`).
  - A janela daquela pasta (nova, ou já aberta e que recebe o foco) retoma a conversa ao ativar ou ao receber foco, desde que o pedido tenha menos de 2 minutos e a pasta seja a mesma.
  - Se a pasta não existir mais, aparece um erro e nada é aberto.
- **Pedidos interrompidos:** um pedido interrompido sem resposta mostra a linha do sistema "Pedido interrompido" no lugar da resposta, para não parecer que a resposta sumiu.

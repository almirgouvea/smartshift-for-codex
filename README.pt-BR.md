# SmartShift for Codex

[English](README.md) · **Português**

[![Marketplace](https://vsmarketplacebadges.dev/version-short/almirgouvea.smartshift-for-codex.svg)](https://marketplace.visualstudio.com/items?itemName=almirgouvea.smartshift-for-codex) [![CI](https://img.shields.io/github/actions/workflow/status/almirgouvea/smartshift-for-codex/ci.yml?branch=main&label=CI)](https://github.com/almirgouvea/smartshift-for-codex/actions/workflows/ci.yml) [![Open VSX](https://img.shields.io/open-vsx/v/almirgouvea/smartshift-for-codex?label=Open%20VSX)](https://open-vsx.org/extension/almirgouvea/smartshift-for-codex) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Escolhe **sozinho** o modelo e o esforço de raciocínio do Codex para cada pedido, conforme a complexidade, **sem gastar tokens para decidir**.

Pergunta simples vai para um modelo leve. Tarefa grande vai para um modelo forte, que primeiro planeja e depois passa a execução para um modelo intermediário. Você não precisa trocar o modelo à mão.

> Extensão **não oficial**, sem vínculo com a OpenAI. "Codex" é marca da OpenAI.

## Instalar

- **VS Code:** [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=almirgouvea.smartshift-for-codex), ou procure *SmartShift for Codex* na aba Extensões.
- **Cursor, Windsurf, VSCodium e outros editores que usam o Open VSX:** [Open VSX](https://open-vsx.org/extension/almirgouvea/smartshift-for-codex), ou procure *SmartShift for Codex* na aba Extensões do seu editor.

## O que você precisa

- O **Codex** instalado: a extensão oficial do Codex no VS Code ou a CLI (`npm i -g @openai/codex`). Se não encontrar nenhum dos dois, o SmartShift oferece instalar.
- Uma conta do ChatGPT com acesso ao Codex. No primeiro uso, clique em **Entrar com ChatGPT** no painel. O login fica salvo em `~/.codex` e vale também para a extensão oficial e para a CLI.
- Uma pasta aberta no VS Code.

## Como usar

1. Clique no ícone do **SmartShift** na barra lateral.
2. Escreva o pedido. Enquanto você digita, aparece no topo da caixa **"Vai usar: …"**, com o modelo que será usado e o motivo.
3. Envie com **Enter** (Shift+Enter quebra a linha).

Depois de cada pedido aparecem o modelo usado, as chamadas ao modelo, os tokens gastos e quanto da entrada veio do cache.

As conversas ficam no mesmo histórico do Codex, então você também pode continuar uma delas no chat oficial.

## Quanto economiza

O mesmo pedido de complexidade média, medido nos registros do Codex no Windows:

| | Sem as regras do SmartShift | Com o SmartShift |
|---|---|---|
| Chamadas ao modelo | 40 | 5 |
| Tokens | 935 mil | 88 mil |

A maior parte da diferença veio de uma instrução que faz o Codex esperar os comandos terminarem em vez de perguntar a cada segundo (veja `smartShift.developerInstructions`).

Todos os testes manuais e os números medidos estão em [docs/TESTING.pt-BR.md](docs/TESTING.pt-BR.md).

## Como decide

Toda a decisão é local: regras sobre o texto do pedido e eventos que o Codex já envia. Nenhuma chamada extra a modelo.

1. **Classificação do pedido.** Soma pontos por:
   - tamanho do pedido;
   - palavras como *arquitetura, migrar, race condition, refatorar, implementar, depurar* (sobem) e *explique, renomeie, comentário, formatar* (descem);
   - lista com várias etapas, vários arquivos citados, stack trace colado, trecho grande selecionado no editor.

   Pontos ≥ 5 → **complexa**, ≥ 2 → **média**, abaixo → **simples**.
2. **Nível da conversa.** O nível só **sobe** dentro de uma conversa e volta a *simples* numa conversa nova. Motivo: o cache de prompt é por modelo, e trocar de modelo faz o Codex reprocessar o histórico inteiro sem desconto. Um pedido simples no meio de uma conversa *média* continua no modelo *média*.
3. **Planejar → executar.** Quando o próprio pedido é *complexo*, o modelo forte (`gpt-6-astra`) faz só o plano, em modo só leitura. Depois você clica em **Executar plano** e o modelo intermediário (`gpt-6.1-sol`) executa. O plano já está no histórico, então o modelo mais barato o recebe sem custo extra.
4. **Sinais depois de cada pedido.** Os **próximos** pedidos da conversa sobem um nível se o pedido:
   - falhar;
   - terminar com 2 ou mais comandos seguidos com erro (erros que o Codex resolveu depois, como uma busca sem resultado, não contam);
   - falhar ao aplicar alterações;
   - mexer em 8 ou mais arquivos. Ao executar um plano, isso não conta, porque o tamanho já estava previsto.
5. **Modelos da sua conta.** O modelo configurado é conferido contra os modelos da sua conta. Se não existir, o SmartShift usa o padrão do Codex e avisa na prévia. Se o esforço não for suportado, usa o esforço padrão do modelo.
6. **Subagentes.** Quando você pede ao Codex para usar um subagente ("use um subagente para rodar os testes"), ele roda no modelo do nível de `smartShift.subagentTier` (padrão: *simples*), e os tokens dele entram no uso do pedido. Subagentes começam sem cache, por isso o Codex não os cria sozinho: num teste medido, delegar um comando custou 110 mil tokens, contra 32 mil sem subagente. Eles compensam quando a tarefa gera muita saída que a conversa principal não precisa guardar.
7. **Esperar sem gastar tokens.** Normalmente o Codex acorda o modelo a cada 10 a 60 segundos para ver se um subagente ou um comando longo terminou, e cada consulta relê a conversa inteira (nas execuções medidas, 4 a 5 consultas relendo de 86 mil a 141 mil tokens). O SmartShift tira essas consultas:
   - **Subagentes:** o modelo principal espera pelo menos `smartShift.subagentWaitMinutes` (padrão 10). A espera termina assim que o subagente acaba, então ele acorda uma vez, já com o resultado.
   - **Comandos longos:** o modelo é orientado a encerrar o pedido enquanto um build ou teste ainda roda. O SmartShift acompanha o comando sem usar o modelo e, quando ele termina, abre um novo pedido na mesma conversa com o código de saída e o fim da saída, no mesmo modelo (para manter o cache). Enquanto espera, uma faixa acima da caixa de texto mostra o comando e um botão **Cancelar**. Com `smartShift.backgroundCommands: notify`, mostra o resultado com um botão **Continuar** no lugar.
   - Depois de 5 continuações automáticas seguidas sem uma mensagem sua, ou quando o comando rodou por mais de 30 minutos (um servidor deixado rodando que parou, por exemplo), a próxima espera o seu clique. **Cancelar**, **Nova conversa** e ■ param as esperas; o comando em si continua rodando. Se o VS Code fechar, a espera se perde.
   - **Etapas dependentes:** o modelo é orientado a encadear etapas como "compilar, depois testar" para a sequência parar na primeira etapa que falhar (forma do PowerShell no Windows, `&&` no Linux e no macOS), e cada ferramenta continua mostrando todas as falhas dela. Num teste, uma compilação que falhou aos 5 s teve resposta em cerca de 10 s, em vez de 2 minutos de testes rodando sobre o código quebrado.
   - A ideia de acordar a conversa de fora do Codex vem do [Tim-1e/codex-exec-completion-wake](https://github.com/Tim-1e/codex-exec-completion-wake).

No painel:

- O topo mostra o **nível da conversa**. Passe o mouse para ver por que ele subiu. Uma bolinha verde indica que o SmartShift está pronto.
- Avisos como **troca de modelo (perda de cache)** e **modelo indisponível** aparecem em amarelo no topo da caixa de texto.
- A linha abaixo da caixa de texto funciona como a do Codex:
  - **Acesso:** **Só leitura**, **Pedir aprovação** (padrão) ou **Acesso total**. O acesso total pede confirmação. A escolha vale a partir do próximo pedido. O planejamento é sempre só leitura.
  - **Modo:** **Automático**, **Planejar → executar** ou forçar um nível.
  - **Editor:** envia junto o trecho selecionado no editor. Clique para desligar.
  - **Botão redondo:** envia. Durante um pedido, interrompe.
- Um botão repete o último pedido **um nível acima**.
- **Limites de uso:** ao lado do nível, quanto resta dos limites de 5 horas e de 7 dias do Codex (`5h ▓▓▓░░░ 34%  7d ▓▓▓▓▓▓ 90%`); passe o mouse para ver quando cada um renova. Atualiza depois de cada pedido, sem chamadas a modelo. Abaixo de 20% do limite de 5 horas a prévia avisa; fica amarelo abaixo de 20% e vermelho abaixo de 10%. O SmartShift não troca o modelo por causa do limite: quem decide é você.
- **Anexos:** cole um print com **Ctrl+V**, use **＋** para escolher imagens ou arquivos, ou arraste arquivos para a caixa de texto (do Explorer do VS Code, segure **Shift**). Eles aparecem como chips acima do texto, com miniatura e **×**. Pedidos com imagem vão pelo menos para o nível de `smartShift.imageMinTier` (padrão *médio*), e a prévia mostra "imagem anexada". Até 10 anexos, imagens de até 10 MB.
- **🕘 Histórico** (ou **SmartShift: Histórico de conversas**) lista as conversas desta pasta, do SmartShift e do chat oficial do Codex, na caixa de busca do VS Code: título, data e modelo, de 20 em 20. O botão no topo da lista passa para todas as pastas, como no chat oficial do Codex; uma conversa de outra pasta abre essa pasta numa janela do VS Code e continua lá. Escolha uma para continuar nela: o painel mostra as últimas 20 trocas (**Carregar mensagens anteriores** para mais), o nível volta pelo último modelo usado, mantendo o cache, e a conversa passa a usar as configurações do SmartShift a partir do próximo pedido.
- Comandos e alterações de arquivo que precisem de aprovação abrem uma janela com **Permitir / Permitir nesta sessão / Negar**.

## Níveis padrão

| Nível | Chave | Modelo | Esforço |
|---|---|---|---|
| simples | `simple` | `gpt-6-luna` | `low` |
| média | `medium` | `gpt-6.1-sol` | `medium` |
| complexa | `complex` | `gpt-6-astra` | `high` |
| planejador | `planner` | `gpt-6-astra` | `high` |

Nas configurações, os níveis usam as chaves em inglês. Os nomes antigos (`simples`, `media`, `complexa`) também são aceitos.

```json
"smartShift.tiers": {
  "simple":  { "model": "gpt-6-luna",  "effort": "low" },
  "medium":  { "model": "gpt-6.1-sol", "effort": "medium" },
  "complex": { "model": "gpt-6-astra", "effort": "high" }
},
"smartShift.planExecute": {
  "when": "complex",
  "planner": { "model": "gpt-6-astra", "effort": "high" },
  "executor": "medium",
  "autoExecute": false
},
"smartShift.signals": { "failedCommands": 2, "filesChanged": 8 }
```

## Configurações

| Configuração | Para quê |
|---|---|
| `smartShift.language` | Idioma do painel: `auto` (igual ao VS Code), `en` ou `pt-BR` |
| `smartShift.tiers` | Modelo e esforço de cada nível |
| `smartShift.planExecute` | `when`: `complex` ou `never`. `planner`: quem planeja. `executor`: nível que executa. `autoExecute`: executar sem confirmar. `explorer` (experimental): o planejador delega a leitura dos arquivos a um subagente |
| `smartShift.subagentTier` | Nível cujo modelo os subagentes usam: `simple` (padrão), `medium`, `complex` ou `inherit` (o mesmo modelo da conversa) |
| `smartShift.imageMinTier` | Nível mínimo para pedidos com imagem: `simple`, `medium` (padrão) ou `complex`. Um nível que você força é mantido, com uma nota |
| `smartShift.subagentWaitMinutes` | Tempo mínimo que o modelo principal espera um subagente antes de conferir (padrão `10`, `0` = padrão do Codex) |
| `smartShift.backgroundCommands` | Quando um comando longo passa do fim do pedido: `continue` (abre um novo pedido com o resultado, padrão), `notify` (mostra o resultado com um botão **Continuar**) ou `off` |
| `smartShift.signals` | Limites que sobem o nível da conversa (`0` desliga) |
| `smartShift.developerInstructions` | Instruções extras para o Codex em cada conversa nova. Padrão no Windows: esperar mais pelos comandos em vez de consultar a cada segundo (cada consulta reenvia o histórico). `""` desliga |
| `smartShift.thresholds` | Pontos mínimos de cada nível (`{ "medium": 2, "complex": 5 }`) |
| `smartShift.extraComplexKeywords` | Palavras suas que indicam tarefa complexa (+3) |
| `smartShift.extraSimpleKeywords` | Palavras suas que indicam tarefa simples (−2) |
| `smartShift.codexPath` | Caminho do `codex`. Vazio = binário da extensão oficial do Codex, se instalada, senão `codex` no PATH |
| `smartShift.sandbox` | `read-only`, `workspace-write` (padrão) ou `danger-full-access` |
| `smartShift.approvalPolicy` | `untrusted`, `on-request` (padrão) ou `never` |

### Windows

No Windows, o Codex só consegue editar arquivos (`workspace-write`) depois que o **sandbox do Windows** é configurado. Sem ele, fica só leitura. O SmartShift verifica isso ao iniciar e oferece configurar, com ou sem permissão de administrador.

## Limitações

- O classificador usa regras fixas, sem modelo, e as palavras-chave são em português e inglês.
- Uma conversa retomada mostra só as mensagens dos pedidos anteriores, sem os comandos e as alterações de arquivos. Não deixe a mesma conversa aberta no chat oficial do Codex ao mesmo tempo.
- Pedidos do servidor além de aprovar comandos e arquivos (perguntas ao usuário, elicitação de MCP) são recusados.
- Colar com Ctrl+V um arquivo que não é imagem não funciona (o VS Code não passa o caminho ao painel): use **＋** ou arraste.
- As esperas de comandos em segundo plano ficam na memória: fechar o VS Code as perde, e **Cancelar** não para o comando em si.

## Desenvolvimento

```sh
npm install
npm test          # compila e roda os testes (o de integração sobe o codex app-server real)
npm run package   # gera o .vsix
```

A estrutura do projeto, como acrescentar textos e regras do classificador e os passos para lançar uma versão estão em [CONTRIBUTING.pt-BR.md](CONTRIBUTING.pt-BR.md).

## Agradecimentos

- [Tim-1e/codex-exec-completion-wake](https://github.com/Tim-1e/codex-exec-completion-wake), pela ideia de acordar a conversa de fora do Codex quando um comando termina.
- Dmitriy Solodukha, cuja pergunta no LinkedIn ("num build longo que falha cedo, quanto tempo o agente leva para perceber?") levou ao teste que encontrou o problema das etapas dependentes, corrigido na 1.4.1.

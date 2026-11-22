# Subagentes leves: design

Data: 2026-11-20 · Tamanho: mudança média · Versão alvo: 1.1.0

## Por quê

Quando o Codex cria um subagente, ele herda o modelo da conversa. Numa conversa *complexa*, uma tarefa pontual delegada a um subagente roda no modelo forte. O objetivo é que o subagente rode, por padrão, no modelo do nível *simples*, e que o painel mostre o custo real do pedido, incluindo o subagente.

## O que o teste mostrou (codex-cli 0.169, 2026-11-20)

- `agents.default_subagent_model` e `agents.default_subagent_reasoning_effort`, passados em `thread/start` → `config: { agents: { ... } }`, funcionam: o subagente rodou em `gpt-6-luna`/`low` com o principal em `gpt-6.1-sol`.
- A ferramenta `spawn_agent` só recebe `task_name` e `message`. Pedir o modelo no texto não funciona. A configuração é o único caminho confiável.
- Numa conversa temporária (`ephemeral: true`), a criação falhou. O SmartShift não usa conversas temporárias.
- O Codex não envia `thread/started` nem item `spawnAgent` para o subagente. Chegam `thread/status/changed` e `thread/tokenUsage/updated` com o `threadId` do subagente.
- Custo: um comando de 27 s delegado gastou 110 mil tokens (48 mil no principal e 62 mil no subagente), contra 32 mil sem subagente. O subagente começa sem cache. Por isso a delegação não é automática.

## Onde os tokens vão (3 sessões reais de 2026-11-16, 103 chamadas, 3,7 milhões de tokens de entrada)

| Parte do custo | Fatia |
|---|---|
| Base fixa (instruções e ferramentas, cerca de 16 mil tokens por chamada) | 38% |
| Instruções inseridas ao longo da conversa | 17% |
| Saída de buscas e leituras de arquivos | 13% |
| Raciocínio (estimativa) | 13% |
| Código escrito nas edições | 10% |
| Consultas de "já terminou?" (antes da correção) | 5% |
| Saída de testes, build e instalação | ~2% |

- De 81% a 93% da entrada veio do cache.
- O maior custo é o número de chamadas. O subagente não reduz esse custo, porque paga a própria base.
- A única saída grande foi no **planejamento**: o `gpt-6-astra` leu cerca de 11 mil tokens de arquivos, que ficaram no histórico e foram reenviados nas 40 chamadas seguintes.
- O Claude Code usa o mesmo princípio no subagente *Explore*: ele lê os arquivos e devolve só o resumo. A documentação apresenta isso como forma de preservar o contexto e, com um modelo mais barato, de reduzir o custo. Não diz que gasta menos tokens.

## Abordagens

1. **Subagentes sempre leves (escolhida).** O SmartShift define o modelo dos subagentes. O Codex só delega quando o usuário pede. O painel soma o custo dos subagentes.
2. **Explorador leve no planejamento (escolhida, como experimento).** O planejador delega a leitura dos arquivos a um subagente leve e recebe só um resumo. A opção fica desligada por padrão e só vira padrão se a medição mostrar ganho.
3. Delegar sozinho todas as tarefas de saída longa. Fica para depois: nas sessões medidas, essa saída foi pequena.
4. Delegar toda espera de comando. Descartada: no teste, custou cerca de 3 vezes mais.

## Design

**Configuração.** Nova opção `smartShift.subagentTier`: `simple` (padrão), `medium`, `complex` ou `inherit`.
- Um nível usa o modelo e o esforço daquele nível em `smartShift.tiers`, conferidos contra os modelos da conta com o mesmo `resolveTier` dos pedidos. Um modelo inexistente cai no padrão do Codex.
- `inherit` não envia nada, e o subagente herda o modelo da conversa (o comportamento atual do Codex).
- Vale para conversas novas, porque a configuração vai no `thread/start`.

**Lógica pura (`router.ts`).**
- `subagentConfig(choice, tiers, models)` devolve o objeto `config` do `thread/start`, ou `undefined` para `inherit`.
- O painel guarda o total acumulado de cada subagente (`threadId → TokenTotals`). O uso de um pedido é a soma das diferenças do principal e de cada subagente desde o início do pedido.

**Painel (`panel.ts`).**
- `ensureThread` passa `config` no `thread/start` e registra o modelo dos subagentes no log.
- `onNotification`: um `thread/tokenUsage/updated` ou `thread/status/changed` de outra conversa, com um pedido em andamento, é tratado como subagente. O uso dele é guardado e conta como chamada ao modelo. Quando ele fica ativo, aparece a atividade "Subagente trabalhando (gpt-6-luna)". Os demais eventos de outras conversas continuam ignorados.
- A linha de uso ao fim do pedido inclui os subagentes. Quando houve subagente, ela mostra a parte dele, por exemplo "· subagentes: 3 chamadas, 62 mil tokens".

**Experimento: explorador no planejamento.** Nova opção `smartShift.planExecute.explorer`, com padrão `false` e marcada como experimental.
- Quando ligada, `planInstructions()` pede ao planejador que, antes de planejar, crie **um** subagente para ler os arquivos relevantes e devolver um resumo curto: os caminhos, as funções e classes principais, as dependências e os pontos de atenção. O planejador não deve ler arquivos ele mesmo, a não ser para confirmar um detalhe pontual.
- O subagente usa o modelo de `smartShift.subagentTier`.
- **Medição.** O mesmo pedido complexo roda no `test-workspace` com a opção desligada e ligada, em conversas novas. Para cada um, anotar:
  - as chamadas e os tokens do principal e do subagente;
  - o percentual de cache no planejamento e na execução;
  - se o plano e o resultado ficaram equivalentes (testes passando, arquivos certos).
- O resultado vai para `docs/TESTING*`. Se ligada sair mais barata e com a mesma qualidade, a opção vira padrão numa versão seguinte. Se não, fica documentada como experimental, ou é removida.

**Textos.** Português e inglês em `i18n.ts`, `package.nls*.json`, README, CHANGELOG e `docs/TESTING*`.

## Resultado do experimento (2026-11-22)

O explorador cortou em 73% a entrada sem cache do `gpt-6-astra` (de 24,9 mil para 6,8 mil). Em troca:
- gastou 290,7 mil tokens no `gpt-6-luna`;
- o executor teve que reler os arquivos (11,7 mil contra 1,8 mil).

No planejamento, o total passou de 100,7 mil para 429 mil tokens. A diferença no total geral (891 mil contra 767 mil) veio da variação da execução, não do explorador.

**Decisão:** continua experimental e desligado por padrão. Os detalhes estão em `docs/TESTING.pt-BR.md`, seção 6.

## Fora do escopo

- A delegação automática fora do planejamento (abordagem 3).
- Mostrar no painel os comandos e as mensagens do subagente. Só a atividade e o custo aparecem.
- Um modelo diferente por subagente.

## Testes

- Unitários: `subagentConfig` (nível, `inherit`, modelo inexistente, esforço não suportado), a soma do uso com e sem subagentes e `planInstructions` com e sem o explorador. Paridade dos dicionários pt e en.
- Manual, com tokens: pedir "use um subagente para rodar os testes" numa conversa *média*, e conferir no registro de sessão o modelo do subagente e no painel o total incluindo o subagente.

## Decisões minhas para conferir

- O nome e o formato da opção (`subagentTier`, reaproveitando os níveis em vez de um par modelo/esforço próprio).
- Contar qualquer outra conversa como subagente durante o pedido.
- A versão 1.1.0, que também leva os selos e os links novos às páginas das lojas.

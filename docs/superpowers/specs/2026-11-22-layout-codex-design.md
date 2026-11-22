# Layout no estilo do Codex: design

Data: 2026-11-22 · Tamanho: mudança média · Versão: entra na 1.1.0 (ainda não publicada)

## Por quê

O painel do SmartShift usa um layout próprio: o seletor de modo e o botão "Nova" ficam no topo, a prévia fica acima da caixa de texto e os botões abaixo dela. O usuário quer o painel com a cara do chat do Codex, para quem já usa o Codex se sentir em casa. O diferencial do SmartShift, que é mostrar qual modelo vai ser usado e por quê, continua à vista.

## Escolhas do usuário

- **Layout B** (visto no navegador): a linha de controles do Codex embaixo da caixa, com a prévia "Vai usar…" e os avisos em amarelo no topo da caixa enquanto se digita.
- **Chip de acesso com os modos do Codex:** Só leitura, Pedir aprovação (padrão) e Acesso total.

## Abordagens para o chip de acesso

1. **O chip grava as duas configurações que já existem, `smartShift.sandbox` e `smartShift.approvalPolicy` (escolhida).** Não há migração, as configurações continuam sendo a fonte da verdade, e o chip é um atalho para elas.
2. Uma configuração nova, `smartShift.accessMode`, no lugar das duas. Exige migrar e deprecar as antigas sem ganho para o usuário.
3. Modo guardado só no painel. Se perderia ao recarregar e ficaria em conflito com as configurações.

## Design

**Topo**
- Um selo "Nível: média" no lugar da linha "Nível da conversa". O tooltip mostra por que o nível subiu (o mesmo `floor.title` de hoje).
- **Status:** quando o estado é `ready`, só uma bolinha verde, com a mensagem no tooltip. Nos outros estados (`starting`, `needsLogin`, `error`), a mensagem e os botões de ação aparecem por extenso, como hoje.
- Botão **＋ Nova** à direita.

**Caixa de texto (um só bloco com borda arredondada)**
- No topo da caixa, a prévia "Vai usar…" e os avisos em amarelo, só quando há texto. É o mesmo conteúdo de hoje, inclusive o tooltip com os motivos.
- A área de texto, com o placeholder "Peça qualquer coisa".
- A linha de controles, da esquerda para a direita:
  - chip de acesso ▾;
  - chip de modo ▾ (Automático / Planejar → executar / Forçar simples / Forçar média / Forçar complexa: o `override` de hoje);
  - espaço;
  - chip **◎ Editor**, que liga e desliga;
  - botão redondo **↑**.
- Os chips são `<select>` nativos estilizados, para manter o acesso por teclado.
- **Enviar:** Enter envia e Shift+Enter quebra a linha. Com IME ativo (`isComposing`), Enter não envia.
- **Botão redondo:** envia; durante um pedido vira **■** e interrompe. O indicador "Codex trabalhando · atividade · tempo" fica logo acima da caixa.
- **＋ (anexar):** fica fora desta etapa e entra com os anexos.

**Modos de acesso**

| Modo | `smartShift.sandbox` | `smartShift.approvalPolicy` | `sandboxPolicy` no `turn/start` |
|---|---|---|---|
| Só leitura | `read-only` | `on-request` | `{ type: "readOnly" }` |
| Pedir aprovação | `workspace-write` | `on-request` | o da conversa, se for `workspaceWrite`; senão `{ type: "workspaceWrite" }` |
| Acesso total | `danger-full-access` | `never` | `{ type: "dangerFullAccess" }` |

- Uma combinação que não está na tabela aparece como **Personalizado** e não muda até o usuário escolher um modo.
- **Ajuste após a revisão:** o `sandboxPolicy` de cada turno vem da configuração `smartShift.sandbox` atual, e não do modo. Assim uma combinação personalizada editada nas Configurações vale já no próximo pedido. No Windows sem o sandbox configurado, `workspace-write` continua só leitura, como o Codex decide, até a configuração do sandbox terminar.
- A escolha vale a partir do próximo pedido. O `turn/start` passa `sandboxPolicy` e `approvalPolicy` a cada pedido. O turno de planejamento continua sempre só leitura.
- A escolha é gravada nas configurações globais do usuário, e não nas da pasta, para não criar `.vscode/settings.json` no projeto dele.
- **Acesso total pede confirmação** numa janela de aviso: "O Codex poderá alterar qualquer arquivo e rodar comandos sem perguntar." Se o usuário cancelar, o chip volta ao modo anterior.
- **Windows:** ao escolher Pedir aprovação, roda a mesma verificação do sandbox do Windows que existe ao iniciar.
- Uma mudança feita direto nas configurações também atualiza o chip.

**Contexto do editor**
- O chip ◎ Editor fica ligado por padrão e é lembrado pelo `vscode.setState` do webview.
- Desligado, a seleção do editor não vai junto com o pedido e não conta para a classificação. O webview manda `useSelection` nas mensagens `preview` e `send`.

**Lógica pura (`router.ts`), com testes**
- `export type AccessMode = "readOnly" | "ask" | "full"`
- `accessModeOf(sandbox, approvalPolicy): AccessMode | "custom"`
- `accessSettings(mode): { sandbox: string; approvalPolicy: string }`
- `turnSandboxPolicy(mode: AccessMode | "custom", threadSandbox): Json`. Para `"custom"`, devolve o sandbox da conversa, que é o comportamento de hoje.

**Textos:** chaves novas em pt e en; o placeholder e o "Ctrl+Enter" do README mudam.

## Fora do escopo

- O botão de anexar e os anexos: próxima etapa.
- Microfone, "Work locally" e outras partes do Codex que não existem no SmartShift.
- Mudar o visual das mensagens da conversa.

## Testes

- **Unitários:**
  - os três modos e a combinação personalizada em `accessModeOf`;
  - `accessSettings` como inverso de `accessModeOf`;
  - `turnSandboxPolicy` em cada modo, inclusive o `workspaceWrite` da conversa e o personalizado.
- **Manual (F5):**
  - Enter envia e Shift+Enter quebra a linha;
  - o botão vira ■ e interrompe;
  - Só leitura recusa uma alteração de arquivo;
  - Acesso total pede confirmação, e cancelar volta ao modo anterior;
  - Editor desligado não manda a seleção;
  - erro de login aparece por extenso no topo;
  - o painel continua usável numa barra lateral estreita (cerca de 300 px).

# Anexos (imagens e arquivos): design

Data: 2026-11-23 · Tamanho: projeto · Versão alvo: 1.4.0

## Por quê

A pessoa quer anexar imagens e arquivos a um pedido, sobretudo prints de tela copiados com Win+Shift+S e colados com **Ctrl+V**, como faz no Claude e no Codex. Pedido original: "anexar imagens/arquivos … para executar com um modelo padrão". Definição dela: **com imagem, pelo menos o nível médio.**

## O que já se sabe

**O Codex 0.169 aceita, em `turn/start` → `input`:**
- `{ type: "image", url }`, com `url` podendo ser um *data URL*;
- `{ type: "localImage", path }`;
- `{ type: "mention", name, path }`.

**Teste (`scratchpad/spike_img.py`, 2026-11-23):** um PNG vermelho de 64×64 colado como `data:image/png;base64,…`, junto com "Qual é a cor desta imagem?". O `gpt-6-luna` respondeu "Vermelha". Não é preciso arquivo temporário.

**`model/list` traz `inputModalities` por modelo.** Os 10 modelos da conta aceitam `["text", "image"]`.

**As extensões oficiais** (código das versões instaladas):
- **Codex:** ao colar, lê a imagem como *data URL* (`FileReader.readAsDataURL`) e guarda o caminho quando a imagem veio de um arquivo. Envia `image` ou `localImage` e, antes de enviar, confere no `model/list` se o modelo aceita imagem.
- **Claude Code:** lê os arquivos colados como *data URL* e mostra miniatura. Descarta arquivo vazio ou de tipo não suportado.

**Hoje no SmartShift:**
- o webview envia `{ type: "send", text, override, useSelection }`;
- o painel manda ao Codex só `{ type: "text" }`;
- o classificador decide o nível só pelo texto;
- o CSP do webview não permite imagens.

## Metas

1. Anexar de três jeitos:
   - **Ctrl+V** na caixa de texto, para imagens da área de transferência;
   - o botão **+** na linha de controles, que abre o seletor de arquivos do VS Code;
   - arrastar arquivos para a caixa de texto.
2. Os anexos aparecem como chips acima do texto, antes do envio. Imagens têm miniatura, e cada chip tem **×** para remover.
3. Com imagem anexada, o pedido usa pelo menos o nível de `smartShift.imageMinTier` (padrão `medium`). A prévia "Vai usar…" mostra o motivo.
4. A mensagem enviada mostra os anexos no painel, e o histórico indica que o pedido tinha imagem.

## Fora do escopo

- Colar arquivos que não são imagem com Ctrl+V. O webview não recebe o caminho do arquivo, por isso esse caso fica com o **+** ou com arrastar.
- Áudio (`localAudio`).
- Mostrar a imagem de pedidos antigos no histórico. Ele mostra só a indicação.
- Editar ou recortar a imagem.

## Não pode acontecer

- **Anexos perdidos sem aviso.** Um anexo enviado ou removido não fica para o pedido seguinte. Um anexo recusado (tipo não suportado, vazio ou grande demais) mostra o motivo.
- **Pedido com imagem num nível abaixo do mínimo,** no modo automático.
- **Arquivos temporários no disco.**
- **Quebra do envio sem anexos:** o caminho de hoje continua igual.
- **Modelo que não aceita imagem:** se o modelo escolhido não tiver `image` em `inputModalities`, a prévia avisa e o pedido não é enviado com a imagem.

## Abordagens consideradas

1. **Igual às extensões oficiais (escolhida).**
   - A imagem colada vai embutida (*data URL*).
   - Imagem escolhida pelo **+** ou arrastada do Explorer vai pelo caminho (`localImage`).
   - Outros arquivos vão como menção (`mention`).
   - Não há arquivo temporário.
2. **Salvar a imagem colada num arquivo temporário e mandar o caminho.** Era a primeira ideia, mas o teste mostrou que o Codex aceita *data URL*. Seria lixo no disco sem ganho. Descartada.
3. **Só o botão +, sem Ctrl+V.** É mais simples, mas não atende o uso principal da pessoa, que é colar prints. Descartada.

## Decisões

### Webview (`media/main.js`)

**Estado:** a lista `attachments`, com itens:
- `{ id, kind: "image", name, dataUrl }`, para imagem colada;
- `{ id, kind: "image", name, path, thumb }`, para imagem com caminho;
- `{ id, kind: "file", name, path }`, para outros arquivos.

**Ctrl+V na caixa de texto:**
- Imagens da área de transferência (`image/png`, `image/jpeg`, `image/gif`, `image/webp`) são lidas com `FileReader.readAsDataURL` e viram anexos. O texto colado continua sendo colado normalmente.
- Nome padrão: `imagem-1.png`, `imagem-2.png`… (i18n).

**Botão +:**
- Fica na linha de controles, antes do chip de acesso.
- Envia `{ type: "pickAttachments" }`.
- O painel abre `showOpenDialog` (vários arquivos) e devolve `{ type: "attachments", items }`.
- Para imagens, o painel lê o arquivo e manda junto uma miniatura em *data URL*, só para exibir. O envio continua sendo pelo caminho.

**Arrastar (`dragover` / `drop` na caixa de texto):**
- **Com `text/uri-list` (vindo do Explorer do VS Code):** o webview envia os URIs ao painel (`{ type: "droppedUris", uris }`), e o painel trata como o **+**.
  - No VS Code, arrastar para um webview pode exigir segurar **Shift**. Isso fica documentado.
- **Arquivos do sistema sem caminho:** imagens viram *data URL* como no Ctrl+V; outros tipos são recusados com aviso.

**Chips:**
- Uma linha acima da caixa de texto, dentro do `.composer`, junto com a prévia.
- Imagem: miniatura de 32 px, nome e **×**. Arquivo: ícone 📄, nome e **×**.
- Nome cortado em 24 caracteres.

**Envio:**
- `send` passa a incluir `attachments`.
- A prévia ("Vai usar…") recebe `hasImage` para mostrar o nível certo antes do envio.
- Depois do envio, a lista é esvaziada.
- Enviar só anexos, sem texto, é permitido quando há anexo. O texto vira o padrão `t("prompt.attachmentsOnly")` ("Veja o anexo.").

**Limites** (minha decisão, constantes no webview e conferidas de novo no painel):
- até **10 anexos** por pedido;
- imagem de até **10 MB**;
- passou do limite: aviso (`note`) e o anexo não entra.

### Painel (`src/panel.ts`)

**Entrada do Codex:** montada por uma função pura `buildInput(text, attachments)` em `src/attachments.ts`:
- `[{ type: "text", text }]`;
- para cada anexo: `image` (*data URL*) → `{ type: "image", url }`; `image` com caminho → `{ type: "localImage", path }`; `file` → `{ type: "mention", name, path }`.

**Nível:**
- `route()` recebe `hasImage`.
- **Modo automático** (inclusive planejar → executar): o nível do pedido e o do executor ficam em pelo menos `imageMinTier`, com o motivo `reason.image` ("imagem anexada").
- **Nível forçado pela pessoa:** é respeitado. Se ficar abaixo do mínimo, a prévia mostra uma nota.
- Função pura em `router.ts`: `applyImageFloor(decision, minTier)`, testada.
- `smartShift.imageMinTier`: enum `simple`/`medium`/`complex`, padrão `medium`.

**Modelo sem imagem:**
- `ModelInfo` ganha `inputModalities: string[]`, preenchido do `model/list`, com padrão `["text", "image"]` quando ausente.
- Se o modelo do pedido não aceitar imagem, a prévia mostra `note.noImageSupport` e o envio é bloqueado com a mesma mensagem.
- No planejar → executar, quem recebe a imagem é o planejador; a conferência é feita no modelo dele.
- Se o envio for bloqueado, os anexos continuam na caixa.

**Mensagem no painel:** a mensagem da pessoa mostra os nomes dos anexos (📎 nome), como hoje mostra "Seleção incluída".

**Histórico:**
- `turnsToEntries` passa a reconhecer `image`, `localImage` e `mention` em `content[]`.
- A fala da pessoa ganha uma linha "📎 imagem" para cada imagem e "📎 nome" para cada menção.

**CSP:** passa a permitir `img-src data:`, para as miniaturas.

### Testes (`node:test`)

- `buildInput`: texto só; imagem colada; imagem com caminho; arquivo; ordem preservada.
- `applyImageFloor`:
  - automático simples → médio, com o motivo;
  - automático complexo continua complexo;
  - forçado simples continua simples, com a nota;
  - planejar → executar: o executor sobe para o mínimo.
- Limites: `acceptAttachment(kind, bytes, count)` → aceita ou devolve o motivo da recusa.
- `turnsToEntries` com `image`, `localImage` e `mention` no `content[]`.

## Riscos

- **Imagens grandes:** um *data URL* grande deixa a mensagem ao Codex e o registro da conversa maiores. O limite de 10 MB segura isso.
- **Arrastar para webview** depende do comportamento do VS Code (Shift). O caminho certo é o **+** e o Ctrl+V.

## Deixado para quem constrói

- Os textos exatos nas duas línguas.
- O visual dos chips, no estilo dos chips atuais, legível no tema claro e no escuro.
- O ícone do botão **+**.

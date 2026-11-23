# Limites de uso no painel: design curto

Data: 2026-11-23 · Tamanho: mudança pequena · Versão alvo: 1.4.0 (junto com os anexos)

## Por quê

A pessoa quer ver no SmartShift o que o Codex mostra na tela de status: quanto resta dos limites de 5 horas e de 7 dias e quando cada um renova. Com isso, ela decide se força um nível mais barato quando o limite está acabando.

## O que já se sabe (Codex 0.169, sem chamada a modelo)

- `account/rateLimits/read` devolve `rateLimits.primary` e `rateLimits.secondary`. Cada janela traz:
  - `usedPercent`;
  - `windowDurationMins` (300 = 5 h, 10.080 = 7 d);
  - `resetsAt`, em segundos.
- Também vêm `planType` (plus) e créditos de reset (2 disponíveis).
- A notificação `account/rateLimits/updated` traz `{ rateLimits }` com o mesmo formato.

## Decisões (aprovadas na conversa)

**O que fica fora:** mostrar e avisar, sem trocar o modelo sozinho. Um "modo econômico" opcional fica para depois, com números observados. Usar créditos de reset também fica fora, porque é ação na conta e não consulta.

**Medidor compacto no cabeçalho, ao lado do nível:**
- Formato: `5h ▓▓▓░░░ 34%  7d ▓▓▓▓▓▓ 90%`, com a porcentagem que **resta**.
- O `title` mostra quando cada janela renova: "renova hoje 22:16" e "renova 30/11 14:30". A data usa `relativeDate`, já existente.

**Atualização:**
- lido ao conectar (junto com a conta, no `refreshAccount`);
- depois, a cada `account/rateLimits/updated`;
- sem consulta periódica.

**Rótulo de cada janela:** vem de `windowDurationMins` (300 → "5h", 10080 → "7d"; outras durações em horas ou dias). Janela ausente não aparece.

**Avisos:**
- Com menos de **20%** restando na janela de 5 h, a prévia "Vai usar…" mostra "Restam 15% do limite de 5h (renova às 22:16)".
- Abaixo de **10%**, o medidor dessa janela fica vermelho.
- Entre 10% e 20%, ele fica amarelo.

**Erro ou conta sem limites:** o medidor some, sem nota.

## Abordagens consideradas

1. **Ler ao conectar e ouvir a notificação de atualização (escolhida).** Não custa nada e acompanha cada pedido.
2. **Consultar de tempos em tempos.** Desnecessário, porque o Codex já avisa.
3. **Calcular o uso pelos tokens de cada pedido.** O limite do plano não é público, e o número sairia errado.

## Onde fica o código

- **Função pura em `src/limits.ts`:** `limitsView(rateLimits, now)` → `[{ label, leftPct, level: "ok" | "warn" | "low", resets }]`. Mais `limitNote(view)`, que devolve o aviso da prévia ou `undefined`. Testadas com `node:test`.
- **Painel:** guarda o último `rateLimits`, envia `{ type: "limits", items }` ao webview e acrescenta a nota às `notes` da rota.
- **Webview:** um `span#limits` no cabeçalho, entre o nível e o espaço flexível.

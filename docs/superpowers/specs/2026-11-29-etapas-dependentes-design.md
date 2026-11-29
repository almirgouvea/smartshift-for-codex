# Etapas dependentes e instrução em passos: design curto

Data: 2026-11-29 · Tamanho: mudança pequena · Versão alvo: 1.4.1

## Por quê

Um leitor do LinkedIn, Dmitriy Solodukha, perguntou quanto tempo o agente levava para perceber um build longo que falha cedo. O teste mostrou um problema real na 1.4:
- **Falha que encerra o processo:** o agente vê na hora (6,7 s).
- **Erro com o processo ainda rodando:** o agente vê no fim da primeira espera (14,7 s), mas só dá o veredito quando o processo termina (~122 s).
- **"Compilar e depois testar":** o `gpt-6.1-sol` rodou 2 minutos de testes sobre uma compilação que já tinha falhado e respondeu "compilação falhou, testes passaram".

## Decisões (aprovadas na conversa)

- **Quem define o que é fatal:** é a ferramenta, pelo código de saída de cada etapa. Nem o modelo nem a extensão julgam o texto do erro.
- **O relatório de cada ferramenta nunca é cortado:** nada de `pytest -x` nem `--bail`. Falhas costumam estar ligadas, e ver todas evita rodadas.
- **Etapas dependentes:** são encadeadas para a sequência parar na primeira etapa que falhar. A forma vem do terminal do usuário:
  - Windows (PowerShell 5.1, onde `&&` não existe): `etapa1; if ($LASTEXITCODE -eq 0) { etapa2 }`;
  - Linux e macOS: `&&`.

  Mostrar as duas formas fez o modelo mais fraco tentar a errada primeiro. Por isso vai só a do sistema em uso.
- **A instrução de comandos longos vira uma regra em 3 passos:**
  1. esperar uma vez, com prazo de 15 s ou mais;
  2. se ainda estiver rodando, não chamar `write_stdin` nem `wait` de novo: avisar e encerrar o pedido;
  3. encadear etapas dependentes.

  Isso junta duas regras que competiam (a do Windows e a de segundo plano), citando as ferramentas pelo nome. O modo `notify` muda só o fim do passo 2, e o texto existe em inglês e em português.
- **Agradecimento:** o CHANGELOG e o README creditam o Dmitriy Solodukha pela pergunta que levou à melhoria.

## Evidência (Codex 0.169, scripts descartáveis `spike_fail.py` e `spike_chain.py`)

| Caso | Resultado com o texto novo |
|---|---|
| Compilação falha aos 5 s (`gpt-6.1-sol`, en) | parou, mostrou os 2 erros e não rodou os testes: 10 s, 2 chamadas |
| Compilação falha aos 5 s (`gpt-6-luna`, en, 2×; pt, 1×) | idem: 8 a 9 s, 2 chamadas |
| Compilação ok + testes de 2 min (`gpt-6.1-sol`) | testes rodaram, extensão acordou a conversa: "42 passed", 3 chamadas |
| Compilação ok + testes de 2 min (`gpt-6-luna`, 10×) | encerrou o pedido nas 10 vezes; média de 3,1 chamadas. Com o texto antigo, 10 de 10 nesta rodada, média de 3,3, e 1 caso de 9 consultas em 11 execuções no total |

Conclusão honesta: o texto novo foi pelo menos tão bom quanto o antigo. Não dá para afirmar que ele elimina o caso raro de consultas repetidas.

## Abordagens consideradas

1. **Etapas encadeadas pela ferramenta, com instrução específica do terminal (escolhida).** Não exige que o modelo julgue o que é fatal.
2. **O modelo decide pelo texto do erro.** Arriscado com o modelo mais fraco, como no post 7.
3. **A extensão lê a saída e mata o processo.** Exige a API experimental do Codex.

## Onde fica o código

- `src/i18n.ts`: `prompt.background` e `prompt.backgroundNotify` passam ao formato em 3 passos, com `{chain}`. Chaves novas: `prompt.chainWindows` e `prompt.chainPosix`, em en e pt.
- `src/waiting.ts`: `composeInstructions` escolhe o `chain` pela plataforma.
- Testes:
  - Windows: o texto tem `$LASTEXITCODE` e não sugere `&&`;
  - Linux: o texto tem `&&` e não tem `$LASTEXITCODE`;
  - modo `notify` e português;
  - o texto do Windows em inglês igual ao testado nos experimentos.

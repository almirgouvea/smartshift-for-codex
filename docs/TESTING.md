# Tests and results

**English** · [Português](TESTING.pt-BR.md)

This document records how SmartShift was tested before version 1.0.0 and what was measured. The numbers come from the panel itself (model calls, tokens, cache) and from the Codex session logs (`~/.codex/sessions`).

Each test was run once, on a real machine. The numbers are indicative, not a controlled benchmark.

Versions 0.2.x were internal builds, under the working name "Codex Router", before the first public release (1.0.0).

## Environment

| | |
|---|---|
| System | Windows 10 Pro, portable VS Code |
| Codex | `codex-cli` 0.169.0 (`npm i -g @openai/codex`), ChatGPT account |
| Models | simple `gpt-6-luna` / `low`, medium `gpt-6.1-sol` / `medium`, complex and planner `gpt-6-astra` / `high` |
| Test project | a small Python RAG project (TF-IDF search and extractive answers), created by Codex itself in the first test |
| UI | Portuguese (the manual tests were done before the English translation). Prompts below are the original Portuguese ones, with a translation |

## Automated tests

`npm test` runs 99 tests:

- **Classifier and decision** (`src/test/router.test.ts`): simple, medium and complex tiers; steps, stack traces and selections; a conversation tier that never goes down; plan → execute; escalation signals; resolved errors not counting; unavailable model fallback; English and Portuguese texts; old tier names; subagent model setup, subagent usage and events from other threads, and the explorer instruction.
- **Integration** (`src/test/appServer.test.ts`): starts the real `codex app-server` and checks `initialize`, `account/read`, `model/list`, `thread/start`, the Windows sandbox and the unknown-method error. It only tests `turn/start` when logged out, so it never spends tokens.
- **Codex discovery** (`src/test/codexLocator.test.ts`): configured path, PATH, official extension in portable VS Code, Codex missing.
- **Waiting** (`src/test/waiting.test.ts`): subagent wait timeouts, instructions per mode (including custom and empty ones), which commands become waits, the continuation text with only the end of the output, each command finishing once, and the limit of automatic continuations.

## Manual tests

### 1. Simple request

| Request | Expected | Result |
|---|---|---|
| `explique o conceito de rag e me traga um exemplo pratico…` (explain RAG with a practical example) | simple | ✅ simple, `gpt-6-luna`, −2 points · 15.8k tokens · 75% from cache |

### 2. Medium request, before and after the Windows instruction

Request: implement a RAG example in Python in `rag.py`.

| | v0.2.2 | v0.2.3 |
|---|---|---|
| Model calls | 40 | 5 |
| "Is it done yet?" polls (`wait`) | 33 | 0 |
| Tokens | 935.5k | 88k |
| Cache | 93% | 86% |
| Tier afterwards | went up to complex (false alarm) | medium ✅ |

The first command in the Windows sandbox took 25.8 s. In v0.2.2, Codex polled the result every second, and each poll resent the history. v0.2.3 sends an instruction telling it to wait longer. The first run also included the first-ever sandbox startup, so the comparison is not fully controlled.

### 3. Sequence in the same conversation

| # | Request | Expected | Result |
|---|---|---|---|
| 3a | `crie testes para o rag.py e rode os testes` (write tests for rag.py and run them) | simple on its own, kept at medium by the conversation | ✅ 1 point, kept at medium · 3 calls · 65.9k tokens · 90% from cache · 17 tests passed |
| 3b | `redesenhe a arquitetura do projeto para separar ingestão, busca e geração em módulos, migre o código existente e crie testes` (redesign into ingestion, search and generation modules, migrate the code, write tests) | plan with `gpt-6-astra`, execute with `gpt-6.1-sol` | ✅ 7 points. Plan: 2 calls · 61.9k tokens · 47% from cache (model switch). Execution: 6 calls · 265k tokens · 84% from cache · 23 tests passed |
| 3c | after the execution | tier stays medium | ❌ went up to complex because of "12 files changed". **Fixed in v0.2.4**: when executing a plan, the number of files doesn't count |

### 4. Full checklist (v0.2.4 and v0.2.5)

| # | Test | Expected | Result |
|---|---|---|---|
| 4.1 | `redesenhe a arquitetura para usar embeddings e migre a busca para um índice vetorial` (move search to embeddings and a vector index), new conversation | plan → execute | ✅ 6 points · plan: 6 calls · 119.6k tokens · 79% from cache |
| 4.2 | `o que faz a função de busca do rag.py` (what does the search function do) after the plan | kept at medium | ✅ −2 points, medium |
| 4.3 | Network approval during execution | Allow / Deny dialog | ✅ The sandbox blocked `pip`. Codex asked to query PyPI, download `uv` and install Python 3.12 in the project (`faiss-cpu` had no build for the machine's Python 3.15) |
| 4.4 | Interrupt the execution | "Request interrupted", tier doesn't go up | ✅ after 25 calls · 1.07M tokens · 91% from cache |
| 4.5 | Force simple: `adicione um comentário explicando a função principal` (add a comment to the main function) | uses `gpt-6-luna` | ✅ Manual · simple · `gpt-6-luna` |
| 4.6 | Force simple: `adicione suporte a arquivos .md na ingestão` (support .md files in ingestion) | loses the cache when switching models | ✅ 1 call · 58.4k tokens · **12% from cache**. In v0.2.5 the model-switch warning became visible in yellow in the preview (before, only on hover) |
| 4.7 | **Retry one tier up** on request 4.6 | same request on `gpt-6.1-sol` | ✅ 3 calls · 201.2k tokens · 93% from cache · 29 tests passed |
| 4.8 | Pasted stack trace (`Traceback… KeyError`) | medium | ✅ 2 points, "pasted stack trace (+2)" |
| 4.9 | 53 selected lines + `melhore isto` (improve this) | selection adds points and is sent along | ✅ "Selection included: rag.py:1-53", +1, kept at medium |
| 4.10 | `instale a biblioteca requests com pip…` (install requests with pip) | approval dialog | ✅ "Codex wants to run a command" with command, folder and reason |
| 4.11 | `smartShift.tiers.simple.model = "gpt-inexistente"` + `o que é um closure?` | falls back to the default model with a warning | ✅ simple · `gpt-6.1-sol`, warning "model "gpt-inexistente" not available, using "gpt-6.1-sol"" |

### 5. Installation

| Test | Result |
|---|---|
| Codex missing in portable VS Code | ✅ v0.2.1 shows "Install Codex / Choose executable / Try again" instead of a technical error |
| No folder open | ✅ asks to open the project folder |
| First sign-in | ✅ "Sign in with ChatGPT" opens the browser |
| English extension page and icon | ✅ checked in English VS Code with the 1.0.0 package |

### 6. Subagents (2026-11-20, codex-cli 0.169)

**Can SmartShift choose the subagent's model?** Yes, through `thread/start` → `config: { agents: { default_subagent_model, default_subagent_reasoning_effort } }`. In a test request, the main model was `gpt-6.1-sol` and the subagent ran on `gpt-6-luna` with `low` effort, according to the session log. The `spawn_agent` tool only takes a task name and a message, so asking for a model in the prompt doesn't work. In an ephemeral thread (`ephemeral: true`), creating the subagent failed.

**What does delegating cost?** One 27-second command:

| | Calls | Tokens |
|---|---|---|
| Main model (`gpt-6.1-sol`) | 3 (spawn, wait, answer) | 48k |
| Subagent (`gpt-6-luna`) | 3 | 62k |
| **Total** | 6 | **110k** |
| Same request without a subagent | 2 | 32k |

The subagent starts without cache and loads its own instructions and tools. That is why SmartShift doesn't make Codex delegate on its own.

**Where do the tokens go?** Three real sessions from 2026-11-16 (103 calls, 3.7 million input tokens):

| Part of the cost | Share |
|---|---|
| Fixed base (instructions and tools, about 16k tokens re-sent on every call) | 38% |
| Instructions added during the conversation | 17% |
| Output of file searches and reads | 13% |
| Reasoning (estimate) | 13% |
| Code written in edits | 10% |
| "Is it done yet?" polls (before the fix) | 5% |
| Test, build and install output | ~2% |

81% to 93% of the input came from the cache. The only large output was in planning: the strong model read about 11k tokens of files, which stayed in the history for the next 40 calls. The experiment below tests delegating that reading to a subagent.

**Manual check (✅ 2026-11-20, package 1.1.0):** the request stayed at the simple tier (`gpt-6-luna`). The panel showed `gpt-6-luna · 6 model calls · 100.4k tokens · 94% of input from cache · subagents: 3 calls, 51.6k tokens`, and the session log confirmed the subagent on `gpt-6-luna`/`low`. On the **same model** as the conversation, the subagent reused the cache (97% of its input). In the earlier test, with different models (`gpt-6.1-sol` → `gpt-6-luna`), it was 46%.

Steps: in a new conversation, ask `use a subagent to run node -e "setTimeout(()=>console.log('ok'),20000)" and tell me the output`. Expected: "subagent working (gpt-6-luna)" appears, the panel stays busy until the final answer, the usage line ends with "· subagents: N calls, X tokens", and the SmartShift output log shows `subagents: gpt-6-luna (low)`. Also check:

- **New conversation while the subagent works:** the old request stops, and the first request in the new conversation doesn't show "· subagents" from the old one.
- **Your own `[agents]` settings:** with an `[agents]` section in `~/.codex/config.toml` (for example `max_threads = 2`), check whether it still applies in SmartShift conversations.
- **Explorer in planning:** the subagent respects read-only mode (it doesn't change files).

**Explorer experiment (2026-11-22, package 1.1.0).** The same request (`redesign the project architecture, migrate the existing code and write tests`, sent in Portuguese) on two identical copies of the RAG project, with `planExecute.explorer` off (A) and on (B). One run each.

| | A: no explorer | B: with explorer |
|---|---|---|
| Planning (`gpt-6-astra`) | 5 calls · 100.7k · 24.9k uncached · read 11.1k of files | 8 calls · 138.5k · 6.8k uncached · read no files |
| Explorer (`gpt-6-luna`) | — | 9 calls · 290.7k · 32.4k uncached |
| Execution (`gpt-6.1-sol`) | 19 calls · 790k · 43.1k uncached · read 1.8k | 9 calls · 337.6k · 43.0k uncached · read 11.7k |
| Total | 24 calls · 891k | 26 calls · 767k |
| Result | layered architecture, 40 tests passing | layered architecture, 37 tests passing |

What the experiment showed:

- **It worked on the most expensive model.** `gpt-6-astra` stopped reading files, and its uncached input dropped from 24.9k to 6.8k tokens (−73%).
- **The reading didn't go away, it moved.** The explorer spent 290.7k tokens on the light model. Since the plan didn't carry the file contents, the executor had to read 11.7k tokens of files, against 1.8k in A. The largest execution context was the same in both (about 48k).
- **B's lower total doesn't come from the explorer.** It comes from the execution, which made 9 calls instead of 19. In A, the executor tried to run the evaluation with the real model and stopped after several minutes. That is run-to-run variation, and the execution's uncached input was the same (43k).
- **Planning alone:** A spent 100.7k tokens (24.9k uncached) and B spent 429k (39.2k uncached), most of it on the light model. B is only cheaper if `gpt-6-astra` costs many times more per token than `gpt-6-luna`.

**Decision:** the explorer stays experimental and off by default. It takes the reading off the most expensive model, but the total cost doesn't clearly drop, and the executor ends up re-reading the files. Worth measuring again on a much larger project, where reading weighs more.

### 7. Codex-style layout (2026-11-22)

In the manual check (item 8), in a very narrow sidebar the selectors shrank to just the arrow. **Fix:** the selectors got a minimum width, and when everything doesn't fit, Editor and the send button move to a second line. Checked with a render of the real HTML and CSS at 190, 300 and 420 px.

Manual checklist (2026-11-22, package 1.1.0):

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Enter / Shift+Enter / accent with dead key | Enter sends, Shift+Enter adds a new line, typing an accent doesn't send | ✅ accent doesn't send, Enter sends, Shift+Enter adds a new line |
| 2 | Round button during a request | Turns into ■ and stops the request | ✅ "Request interrupted" |
| 3 | Read-only, asking to create a file | The file is not created | ✅ the file was not created; Codex asked to leave read-only and stopped when denied |
| 4 | Full access, then Cancel | Chip goes back to the previous mode, settings unchanged | ✅ chip went back to "Ask for approval" |
| 5 | `approvalPolicy: never` with `workspace-write` in Settings | Chip shows "Custom" | ✅ showed "Custom" with `never` and went back to "Ask for approval" with `on-request` |
| 6 | Editor off with code selected | The request doesn't show "Selection included" | ✅ off: nothing; on: "Selection included: rag.py:10-12" |
| 7 | Request with a subagent | "subagent working (gpt-6-luna)" in the working line and "· subagents" in the usage line | ✅ "subagent working (gpt-6-luna)" and "· subagents: 1 calls, 20.4k tokens" |
| 8 | Narrow sidebar | Selectors stay readable; if it doesn't fit, Editor and send move to a second line | ✅ after the fix (see above) |

### 8. Waiting without spending tokens (2026-11-22, codex-cli 0.169)

Throwaway tests talking to `codex app-server` directly, with `gpt-6.1-sol`:

| Test | Without SmartShift | With SmartShift |
|---|---|---|
| Subagent running a ~3 min command, main model waiting | the model asked for 60 s waits: 3 waits (2 timed out) and 1 message to chase the subagent · **6 calls** | `features.multi_agent_v2.min_wait_timeout_ms` = 5 min: the model asked for 300 s, 1 wait that ended when the subagent finished · **3 calls** |
| 2 min command | (measured in a real run) 4 checks every 20 s, ~141k tokens reread | the model started the command and ended the request (2 calls); **0 calls** while waiting; Codex sent `item/completed` with exit code 0 and the full output after the request ended; the continuation request answered correctly (2 calls; 1 with the output already in the text) |

Manual checklist (2026-11-22, package 1.2.0, after the fixes from the manual test below), checked in the SmartShift and Codex logs:

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Request: run `python -c "import time; time.sleep(120); print('ok')"` | The request ends with the command running, the waiting strip shows up, ~2 min later the continuation arrives on its own and answers "ok" on the same model. In a narrow sidebar the strip wraps | ✅ the request ended after 32 s with the command running ("still running"); the wait was registered; when the command finished, the continuation started on its own on `gpt-6-luna` and answered "printed `ok`" in 1 call |
| 2 | Same request, **Cancel** on the strip | Nothing starts when the command finishes | ✅ with the strip on screen, **Cancel**: the command finished about 1 min later and nothing started |
| 3 | Same request, **New conversation** while waiting | Nothing starts | ✅ **New conversation** interrupted the request within 2 s and nothing started in the old conversation |
| 4 | `backgroundCommands: notify` | A note with **Continue**; clicking it starts the continuation | ✅ the note showed up when the command finished (2 min after it started); clicking it started the continuation, which answered "printed `ok`" in 1 call, 16.5k tokens, 99% from cache |
| 5 | Request with a subagent ("use a subagent to run the command above") | `wait_agent` with 600000 and a single wait in the Codex log; subagents in the usage line | ✅ a single wait (`wait_agent` of 1800000: the model asked for the maximum); the subagent waited for the whole command and the main agent answered "printed `ok`" in one request |
| 6 | Short command (`dir`) | No strip, no continuation | ✅ with `sleep(10)`: the model waited, no strip or continuation, 2 calls |

#### Long builds that fail early (2026-11-29, Codex 0.169, after a question from Dmitriy Solodukha on LinkedIn)

Throwaway scripts against `codex app-server`, simulating the extension's continuation.

| Case (version 1.4) | Agent saw the error | Final answer |
|---|---|---|
| Build fails and exits after 5 s | 6.7 s | 8.5 s |
| Error after 5 s, process keeps running ~2 min | 14.7 s (end of the first wait), told the user at 16 s | 122 s, only when the process exited |

"Build, then test" with a build failing after 5 s and 2-minute tests:

| Instruction | Model | What it did | Answer | Calls |
|---|---|---|---|---|
| 1.4 | `gpt-6.1-sol` | ran the tests on the broken build | 128 s | 4 |
| 1.4 | `gpt-6-luna` | stopped after the build on its own | 9 s | 2 |
| 1.4.1 (stepwise, PowerShell form) | `gpt-6.1-sol` | chained the steps, stopped at the failure, both errors | 10 s | 2 |
| 1.4.1 | `gpt-6-luna` (2× en, 1× pt) | same | 8–9 s | 2 |
| Both `&&` and PowerShell forms shown | `gpt-6-luna` | tried `&&` first (parse error), then fixed it | 15 s | 3 |

With a passing build, the tests ran and the extension woke the conversation ("42 passed") with both models. Over 10 runs each on `gpt-6-luna`, the old and the stepwise instruction both ended the turn while the tests ran (average 3.3 vs 3.1 calls); one earlier run with the old text kept polling (9 calls), so that case is rare and the new text is at least as good, not proven to remove it.

### 9. Conversation history (2026-11-22, codex-cli 0.169)

Throwaway script against `codex app-server`, no model calls:
- `thread/list` with `cwd` returns that folder's conversations, newest first, with `nextCursor`. `c:\` and `C:\` both match. Each one has `updatedAt`, `model`, `reasoningEffort`, `name` (empty in ours) and `preview` (the first message). Subagents don't show up.
- `thread/turns/list` with `itemsView: "summary"` returns each request's user message (text in `content[]`) and answers, newest first, with a cursor for older ones.
- `thread/resume` takes `developerInstructions` and `config` like `thread/start`. Without `sandbox` the conversation came back read-only, so SmartShift always sends it.

Manual checklist (2026-11-22, package 1.3.0), also checked in the SmartShift and Codex logs:

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | 🕘 | This folder's conversations with title, date and model; the open one marked "current" | ✅ `rag-exp-a`'s conversations with title, date and model; the open one marked |
| 2 | Pick an older conversation, then ask "what did we do here?" | "Conversation resumed", its messages and the right tier; the answer uses its context | ✅ "Conversation resumed", its messages and tier; the answer used its context |
| 3 | **Load earlier messages** in a conversation with more than 20 requests | Older messages appear above, the reading position stays | not tested: no conversation with more than 20 requests on this machine |
| 4 | Resume the conversation just left with ＋ New | Its messages and new answers show up | ✅ |
| 5 | Resume a conversation that had a plan | The planning instruction doesn't show in the message | ✅ |
| 6 | "Ask for approval", ask to create a file in a resumed conversation | The file is created after approval | ✅ `ragteste.txt` created in the resumed conversation |
| 7 | **Load more…** in a folder with more than 20 conversations | The next 20 show up in the same box | ✅ with "all folders" (23 conversations): **Load more…** shows up; `rag-exp-a` alone has 11 |
| 8 | List button → all folders, pick a conversation from another folder | Asks to open that folder; a VS Code window opens there and resumes the conversation | ✅ from `rag-exp-a`, a `rag-exp-b` conversation: confirmation, `rag-exp-b` window opened, conversation resumed and the next request on the medium tier (`gpt-6.1-sol`, its last model). On the first try the other window didn't see the note saved in `globalState`; the note is now a file in the extension's data folder |
| 9 | Resume a conversation with an interrupted request | "Request interrupted" in place of the missing answer | ✅ "Request interrupted" in place of the answer |

### 10. Attachments (2026-11-23, codex-cli 0.169)

- `turn/start` takes `{ type: "image", url }` with a data URL: a 64×64 red PNG sent as `data:image/png;base64,…` with "What color is this image?" got "Red" from `gpt-6-luna`. No temporary file needed.
- `model/list` reports `inputModalities`; all 10 models on the account accept `text` and `image`.
- The official Codex and Claude Code extensions read pasted images with `FileReader.readAsDataURL` and show a thumbnail; Codex also checks the model accepts images.

Manual checklist (2026-11-23, package 1.4.0, after the review fixes):

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Win+Shift+S, then Ctrl+V in the text box, "what is in this image?" | Chip with thumbnail; preview "image attached"; medium tier; right answer | ✅ |
| 2 | Ctrl+V of plain text, and of cells copied from Excel | Text pasted, no attachment | ✅ |
| 3 | **＋** → a PNG and a PDF, "summarize the PDF and describe the image" | Two chips; the answer uses both | ✅ |
| 4 | **×** on an attachment | It goes away; the preview goes back to the tier without image | ✅ |
| 5 | Drag a file from VS Code's Explorer holding Shift | It becomes an attachment | ✅ |
| 6 | Force "simple" with an image | Preview shows the note; request runs on simple | ✅ |
| 7 | An image over 10 MB, or an 11th attachment | Warning; the others stay | ✅ |
| 8 | Resume the conversation from item 1 with 🕘 | "📎 image" in the message | ✅ |
| 9 | Usage meter in the header | Same numbers as the Codex status screen; hover shows the reset times; updates after a request | ✅ |

`account/rateLimits/read` (no model call) returned `primary` 66% used in a 300-minute window and `secondary` 10% used in a 10,080-minute window, the same as the Codex status screen (34% and 90% left). The `account/rateLimits/updated` notification carries the same shape.

## Problems found and fixed

| Version | Problem | Fix |
|---|---|---|
| 0.2.1 | "codex app-server exited during initialize" in portable VS Code: Codex not installed and no folder open | Finds Codex in the official extension, in portable VS Code and in the global npm folder. Shows install and choose-executable buttons. Asks to open a folder |
| 0.2.1 | Orphan `codex.exe` processes on Windows after closing | Kills the whole process tree (`taskkill /T /F`) |
| 0.2.2 | The tier only went up at the end of a request, and the panel looked stuck during slow commands | The tier goes up when the request starts. "Codex working · activity · time" indicator |
| 0.2.3 | False "2 failed commands" alarm (searches with no results that Codex resolved later) | Only failed commands in a row at the end of the request count |
| 0.2.3 | 935k tokens on a medium request because of per-second polling | Windows instruction to wait longer for commands, plus a model-call counter |
| 0.2.4 | Going up to complex after executing a large plan | When executing a plan, the number of files doesn't raise the tier |
| 0.2.5 | Cache-loss warning hidden in a tooltip | Warnings shown in yellow in the preview |
| 1.2.0 (manual test) | Codex took over a minute to open the first request and the panel showed nothing; the request was sent twice, two conversations opened and the panel lost track of the current one | "Codex working" shows right away and a second send waits for the first |
| 1.2.0 (manual test) | **New** while the request was still opening: the request kept running, "Codex working" stayed on and the old conversation's messages showed up in the new one | The request is interrupted as soon as Codex answers, the indicator stops, and events from old conversations are ignored |
| 1.2.0 (manual test) | The subagent also followed "end the request and wait to be woken", so its result was lost; with the first fix, `gpt-6-luna` started ending the request without waiting for the subagent | The instruction applies only to shell commands started by the main agent: it waits for subagents with `wait_agent`, and subagents always wait for their own commands. Checked: subagent waited the full 2 min command, main agent answered "ok" in one request |

## Not yet tested manually

- The English panel end to end. Translations have automated tests, and the English extension page was checked.
- macOS and Linux. CI runs the automated tests on Ubuntu and Windows.
- Setting up the Windows sandbox through SmartShift's button. On the test machine it was already set up.

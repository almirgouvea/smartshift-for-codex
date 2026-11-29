# Changelog

## 1.4.1

- Dependent steps: the model is told to chain steps such as "build, then test" so the sequence stops at the first step that fails, in the form that works in the user's terminal (PowerShell on Windows, where `&&` doesn't exist; `&&` on Linux and macOS). Each tool still reports all of its failures: no fail-fast flags. In a test, a build failing after 5 s got an answer in about 10 s instead of 2 minutes of tests on a broken build.
- The long-command instruction is now one rule in three steps (wait once, end the turn if still running, chain dependent steps), naming the tools, instead of two rules that the lightest model sometimes followed one at a time.
- Thanks to Dmitriy Solodukha, whose question on LinkedIn about long builds that fail early led to these tests and this fix.

## 1.4.0

- Attachments: paste screenshots with **Ctrl+V**, pick images or files with **＋**, or drag files into the text box. Chips with thumbnail and **×** above the text.
- Requests with an image go to at least the `smartShift.imageMinTier` tier (default medium). A tier you force is kept, with a note; if the model doesn't accept images, the request isn't sent and the attachments stay.
- Pasted images go to Codex embedded, with no temporary files; picked images and other files go by path.
- The history shows "📎 image" and file names on requests that had attachments.
- Usage limits in the panel header: how much is left of the 5-hour and 7-day Codex limits and when they reset, updated after each request without model calls. The preview warns below 20% of the 5-hour limit.

## 1.3.0

- Conversation history: **🕘** in the panel (or **SmartShift: Conversation history**) lists this folder's conversations, including the official Codex chat's, 20 at a time with search. Picking one resumes it in Codex: the panel shows the last 20 exchanges with **Load earlier messages**, the tier comes back from the last model used, and the conversation gets SmartShift's settings (access, instructions, subagent model, waiting without tokens).
- The history can also list all folders. A conversation from another folder opens that folder in a VS Code window and continues there.
- Interrupted requests show "Request interrupted" in the history.
- Messages of resumed conversations hide what SmartShift adds to a request (planning instruction, selected code, background-command results).

## 1.2.0

- Waiting without spending tokens. Subagents: the main model waits at least `smartShift.subagentWaitMinutes` (default 10) instead of waking every 10 to 60 seconds; the wait ends as soon as the subagent finishes. In a measured test, the main model went from 6 calls to 3.
- Long commands: Codex is told to end the request while a build or test keeps running. SmartShift watches the command without the model and, when it finishes, continues the conversation on its own with the exit code and the end of the output (`smartShift.backgroundCommands`: `continue`, `notify` or `off`). A strip above the text box shows what is being waited for, with **Cancel**. At most 5 automatic continuations in a row.
- Notification when an automatic continuation finishes and the panel isn't visible.
- Commands show without the `powershell.exe -Command` / `bash -lc` wrapper in the panel. In `notify` mode the note shows the end of the output.
- Panel polish: readable options in the access and mode lists; the access chip no longer flickers to "Custom", writes where the setting is defined (user or folder) and goes back to the real mode if saving fails; ■ works while a request is still opening; the cache share in the usage line is the main conversation's; screen readers skip decorative icons and read the status dot.
- Fixed: an error in the log when the panel opened ("Cannot read properties of undefined"), a second send while Codex was still opening the first request, and **New conversation** while a request was starting.
- Idea credit: [Tim-1e/codex-exec-completion-wake](https://github.com/Tim-1e/codex-exec-completion-wake).

## 1.1.0

- Codex subagents run on the model of a tier you choose (`smartShift.subagentTier`, default `simple`) instead of the conversation's model. Codex creates subagents when you ask for them, for example "use a subagent to run the tests".
- The panel counts subagent tokens and calls in the request's usage, with their share shown separately, and shows when a subagent is working.
- Experimental `smartShift.planExecute.explorer`: the planner delegates reading the project files to one subagent and plans from its summary. Off by default until measured.
- Codex-style panel: one text box with the preview on top and a row of controls underneath (access, mode, editor context, round send/stop button). Enter sends, Shift+Enter adds a new line.
- Access modes like Codex: Read-only, Ask for approval (default) and Full access, which asks for confirmation. They are saved in `smartShift.sandbox` and `smartShift.approvalPolicy`.
- **Editor** toggle to stop sending the code selected in the editor.
- Open VSX badge and install instructions.

## 1.0.0

First public release.

- Automatic model and reasoning effort per request (simple, medium, complex), using local rules and no extra model calls.
- Conversation tier that only goes up, to keep the model's prompt cache.
- Plan → execute: the strong model plans in read-only mode and the mid-tier model executes after you confirm.
- Signals after each request (failure, failed commands at the end, failed changes, many files) raise the tier for the next requests. When executing a plan, the number of files doesn't count.
- "Will use: …" preview with visible warnings for model switches and unavailable models.
- Token usage, model calls and cache hit rate after each request.
- English and Portuguese, following the VS Code language or the `smartShift.language` setting.
- On Windows: sandbox check and an instruction that makes Codex wait for commands instead of polling every second.
- Finds Codex from the official extension, the CLI or portable VS Code, and offers to install it if missing.

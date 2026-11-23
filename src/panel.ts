import * as vscode from "vscode";
import { AppServerClient, Json } from "./appServer";
import { CodexNotFoundError, locateCodex } from "./codexLocator";
import { dictionary, getLocale, t, tierLabel } from "./i18n";
import {
  AccessMode,
  accessModeOf,
  accessSettings,
  accessTarget,
  acceptsImages,
  applyImageFloor,
  turnSandboxPolicy,
  classify,
  combineUsage,
  decide,
  trackCommand,
  escalationSignals,
  recordSubagentUsage,
  signalsForTurn,
  subagentEvent,
  subagentSetup,
  toSubagentChoice,
  usageDelta,
  executePrompt,
  maxTier,
  ModelInfo,
  nextTier,
  normalizeTierKeys,
  Override,
  planInstructions,
  PlanWhen,
  resolveTier,
  RouterConfig,
  SignalConfig,
  Tier,
  TierName,
  TIER_ORDER,
  TokenTotals,
  toTierName,
  TurnStats,
} from "./router";
import {
  BackgroundWaits,
  composeInstructions,
  continuationPrompt,
  displayCommand,
  FinishedCommand,
  isBackgroundCandidate,
  nextAction,
  outputTail,
  shouldNotifyDone,
  shouldRegisterWaits,
  SignalKind,
  BackgroundMode,
  subagentWaitConfig,
  threadConfig,
  toBackgroundMode,
  WaitOrigin,
} from "./waiting";
import { limitNote, limitsView } from "./limits";
import { acceptAttachment, Attachment, buildInput, hasImage, isImageName, parseAttachments } from "./attachments";
import { folderName, PendingResume, pendingResumeFor, relativeDate, samePath, threadTitle, tierForModel, turnsToEntries } from "./history";

/** Recado entre janelas: um arquivo na pasta de dados da extensão fica visível para todas na hora. */
const PENDING_RESUME_FILE = "pending-resume.json";

const DEFAULT_TIERS: Record<TierName, Tier> = {
  simple: { model: "gpt-6-luna", effort: "low" },
  medium: { model: "gpt-6.1-sol", effort: "medium" },
  complex: { model: "gpt-6-astra", effort: "high" },
};

interface Route {
  tier: TierName;
  model: string;
  effort: string;
  auto: boolean;
  /** Presente no modo planejar → executar: quem planeja. */
  plan?: { model: string; effort: string };
  score?: number;
  reasons: string[];
  notes: string[];
  /** Há imagem e o modelo que a recebe não aceita imagem: o envio é bloqueado. */
  blockedForImage?: boolean;
}

interface Selection {
  label: string;
  block: string;
  lines: number;
}

interface ThreadState {
  id: string;
  /** Nível mínimo da conversa. Só sobe; volta a "simple" numa conversa nova. */
  floor: TierName;
  floorReasons: string[];
  lastModel?: string;
  /** Política de sandbox da conversa, para restaurar depois de um turno de planejamento (só leitura). */
  sandbox: Json;
  totals?: TokenTotals;
  /** Modelo dos subagentes desta conversa (ausente = herdam o da conversa). */
  subagentModel?: string;
  /** Último total acumulado de cada subagente (um subagente pode ser retomado em outro pedido). */
  children: Map<string, TokenTotals>;
  /** Comandos que seguiam rodando quando um pedido terminou: quando terminarem, a conversa é acordada. */
  waits: BackgroundWaits;
  /** Modo dos comandos em segundo plano desta conversa: a instrução enviada ao modelo depende dele. */
  backgroundMode: BackgroundMode;
}

/** continue: pedido aberto pela extensão quando um comando em segundo plano terminou. */
type TurnKind = "normal" | "plan" | "execute" | "continue";

interface TurnState {
  id?: string;
  kind: TurnKind;
  tier: TierName;
  model: string;
  effort: string;
  forced: boolean;
  stats: TurnStats;
  startTotals?: TokenTotals;
  /** Chamadas ao modelo neste pedido (uma atualização de uso de tokens por chamada). */
  modelCalls: number;
  /** Total de cada subagente no início do pedido (undefined = surgiu neste pedido). */
  childStart: Map<string, TokenTotals | undefined>;
  childCalls: Map<string, number>;
  /** Comandos deste pedido ainda rodando (id do item → comando). */
  running: Map<string, string>;
  /** Sinais de subida: a continuação de uma execução de plano segue os da execução. */
  signalKind: SignalKind;
  /** ■ apertado antes de o Codex devolver o id do pedido: interrompe assim que ele chegar. */
  interruptRequested?: boolean;
}

interface PendingPlan {
  tier: TierName;
  model: string;
  effort: string;
}

interface PlanExecuteConfig {
  when: PlanWhen;
  planner: Tier;
  executor: TierName;
  autoExecute: boolean;
  /** Experimental: o planejador delega a leitura dos arquivos a um subagente leve. */
  explorer: boolean;
}

export class RouterPanel implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private client?: AppServerClient;
  private starting?: Promise<void>;
  private models: ModelInfo[] = [];
  private thread?: ThreadState;
  private turn?: TurnState;
  private pendingPlan?: PendingPlan;
  private lastPrompt?: { text: string; tier: TierName; attachments: Attachment[] };
  private lastStatus?: Json;
  /** Conversas abandonadas por "nova conversa" e os subagentes delas: os eventos delas são ignorados. */
  private readonly retired = new Set<string>();
  /** Um pedido está sendo preparado (servidor, conta, conversa): o Codex pode levar mais de um minuto para abrir. */
  private sending = false;
  /** Muda a cada Nova conversa: um pedido em preparo de uma conversa anterior desiste. */
  private generation = 0;
  /** Resultado de windowsSandbox/readiness (undefined = ainda não conferido ou fora do Windows). */
  private windowsSandboxReady?: boolean;
  /** Comandos em segundo plano que terminaram e ainda não viraram pedido (juntados por 2 s). */
  private finished: { done: FinishedCommand; origin: WaitOrigin }[] = [];
  private flushTimer?: ReturnType<typeof setTimeout>;
  /** Continuações automáticas seguidas sem uma mensagem da pessoa. */
  private autoInARow = 0;
  /** A nota do limite de continuações já apareceu nesta sequência. */
  private limitNoted = false;
  /** O chip de acesso está gravando as duas configurações. */
  private updatingAccess = false;
  /** Cursor para os pedidos anteriores da conversa retomada. */
  private historyCursor?: string;
  /** Últimos limites de uso da conta (janelas de 5 h e 7 d), só para mostrar e avisar. */
  private rateLimits?: Json;
  /** Conversa sendo retomada agora (um resultado descartado dela não pode aposentá-la). */
  private resumingId?: string;
  /** Quem espera o webview ficar pronto (retomar pelo comando com o painel ainda fechado). */
  private readyWaiters: (() => void)[] = [];
  /** Resultados avisados (modo notify) esperando o clique em Continuar. */
  private notified?: { done: FinishedCommand[]; origin: WaitOrigin };

  /**
   * Pode escrever na pasta? No Windows, só com o sandbox do Windows pronto, ou se o próprio Codex
   * já liberou a escrita nesta conversa. Sem isso, "Pedir aprovação" fica só leitura, como o Codex decide.
   */
  private canWrite(thread: ThreadState): boolean {
    return process.platform !== "win32" || this.windowsSandboxReady === true || (thread.sandbox as { type?: string } | undefined)?.type === "workspaceWrite";
  }

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.OutputChannel,
  ) {}

  // ---------- Webview ----------

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    view.webview.onDidReceiveMessage((m) => this.onMessage(m).catch((e) => this.fail(e)));
  }

  private post(msg: Json): void {
    if (msg.type === "status") this.lastStatus = msg;
    void this.view?.webview.postMessage(msg);
  }

  /** Redesenha o painel (ex.: troca de idioma). A conversa recomeça. */
  reload(): void {
    if (!this.view) return;
    this.newThread();
    this.view.webview.html = this.html(this.view.webview, vscode.Uri.joinPath(this.context.extensionUri, "media"));
  }

  private async onMessage(m: Json): Promise<void> {
    switch (m.type) {
      case "ready":
        this.postFloor();
        this.postAccess();
        this.postWaiting();
        this.postLimits();
        if (this.lastStatus) this.post(this.lastStatus);
        for (const resolve of this.readyWaiters.splice(0)) resolve();
        await this.ensureServer();
        break;
      case "preview":
        this.post({
          type: "preview",
          route: this.route(m.text ?? "", m.override as Override, m.useSelection !== false ? this.selection() : undefined, undefined, !!m.hasImage),
        });
        break;
      case "send": {
        const attachments = parseAttachments(m.attachments);
        const received = Array.isArray(m.attachments) ? m.attachments.length : 0;
        if (attachments.length < received) {
          // Nada sai sem aviso: o pedido não é enviado e tudo volta para a caixa.
          this.post({ type: "attachmentRejected", text: t("attach.invalid") });
          this.post({ type: "sendBlocked" });
          break;
        }
        await this.send(String(m.text ?? ""), m.override as Override, undefined, m.useSelection !== false, attachments);
        break;
      }
      case "pickAttachments": {
        const uris = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: t("ui.attachTitle") });
        if (uris?.length) await this.addPathAttachments(uris, Number(m.count) || 0);
        break;
      }
      case "droppedUris": {
        const uris = (Array.isArray(m.uris) ? m.uris : [])
          .map((u: unknown) => {
            try {
              return vscode.Uri.parse(String(u).trim(), true);
            } catch {
              return undefined;
            }
          })
          .filter((u: vscode.Uri | undefined): u is vscode.Uri => !!u && u.scheme === "file");
        const total = Array.isArray(m.uris) ? m.uris.length : 0;
        if (uris.length < total) this.post({ type: "attachmentRejected", text: t("attach.notAFile") });
        if (uris.length) await this.addPathAttachments(uris, Number(m.count) || 0);
        break;
      }
      case "setAccess":
        await this.setAccess(m.mode as AccessMode);
        break;
      case "executePlan":
        await this.executePlan();
        break;
      case "discardPlan":
        this.pendingPlan = undefined;
        break;
      case "escalate":
        await this.escalate();
        break;
      case "interrupt":
        await this.interrupt();
        break;
      case "newThread":
        this.newThread();
        break;
      case "cancelWaits":
        this.cancelWaits();
        break;
      case "openHistory":
        await this.showHistory();
        break;
      case "historyMore":
        try {
          await this.loadHistoryPage(true);
        } catch (e) {
          this.log.appendLine(`history: ${(e as Error).message}`);
          this.post({ type: "note", kind: "error", text: t("note.historyLoadFailed", { error: (e as Error).message }) });
          this.post({ type: "history", items: [], more: true, prepend: true }); // o botão volta para tentar de novo
        }
        break;
      case "continueBackground":
        await this.continueNotified();
        break;
      case "login":
        await this.login();
        break;
      case "showLog":
        this.log.show();
        break;
      case "installCodex":
        this.installCodex();
        break;
      case "pickCodex":
        await this.pickCodex();
        break;
      case "retry":
        this.restart();
        break;
      case "openFolder":
        await vscode.commands.executeCommand("workbench.action.files.openFolder");
        break;
    }
  }

  // ---------- Servidor ----------

  async ensureServer(): Promise<void> {
    if (this.client?.running) return;
    if (!this.starting) this.starting = this.startServer().finally(() => (this.starting = undefined));
    return this.starting;
  }

  private async startServer(): Promise<void> {
    const cfg = vscode.workspace.getConfiguration("smartShift");
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    // Sem pasta aberta o Codex trabalharia numa pasta qualquer (ex.: a do próprio VS Code).
    if (!folder) {
      this.post({
        type: "status",
        state: "error",
        message: t("status.noFolder"),
        actions: [{ label: t("action.openFolder"), type: "openFolder" }],
      });
      return;
    }

    let command: string;
    try {
      command = locateCodex(cfg.get<string>("codexPath", ""), folder, vscode.extensions.getExtension("openai.chatgpt")?.extensionPath);
    } catch (e) {
      if (!(e instanceof CodexNotFoundError)) throw e;
      this.log.appendLine("Codex not found: no smartShift.codexPath, no official extension and no codex on PATH.");
      this.post({
        type: "status",
        state: "error",
        message: t("status.notInstalled"),
        actions: [
          { label: t("action.installCodex"), type: "installCodex" },
          { label: t("action.pickCodex"), type: "pickCodex" },
          { label: t("action.retry"), type: "retry" },
        ],
      });
      return;
    }
    this.post({ type: "status", state: "starting", message: t("status.starting", { cmd: command }) });

    const client = new AppServerClient(command, folder);
    client.on("log", (l) => this.log.appendLine(l));
    client.on("notification", (method, params) => this.onNotification(method, params));
    client.on("serverRequest", (id, method, params) => void this.onServerRequest(id, method, params));
    client.on("exit", () => {
      if (this.client === client) {
        this.cancelWaits();
        this.client = undefined;
        this.thread = undefined;
        this.turn = undefined;
        this.pendingPlan = undefined;
        this.postFloor();
        this.post({ type: "status", state: "error", message: t("status.exited") });
        this.post({ type: "busy", busy: false });
      }
    });

    try {
      await client.start(String(this.context.extension.packageJSON.version ?? "0.0.0"));
    } catch (e) {
      client.stop();
      this.log.appendLine(`ERROR: ${(e as Error).message}`);
      this.post({
        type: "status",
        state: "error",
        message: t("status.startFailed", { cmd: command, error: (e as Error).message }),
        actions: [
          { label: t("action.pickCodex"), type: "pickCodex" },
          { label: t("action.retry"), type: "retry" },
          { label: t("action.showLog"), type: "showLog" },
        ],
      });
      return;
    }
    this.client = client;
    await this.refreshAccount();
    void this.checkWindowsSandbox().catch((e) => this.log.appendLine(`windows sandbox: ${(e as Error).message}`));
  }

  /** No Windows, `workspace-write` só funciona com o sandbox do Windows configurado; sem ele o Codex fica só leitura. */
  private async checkWindowsSandbox(): Promise<void> {
    if (process.platform !== "win32" || this.cfg().get("sandbox", "workspace-write") !== "workspace-write") return;
    const res = await this.client!.request("windowsSandbox/readiness", {});
    this.log.appendLine(`windows sandbox: ${res.status}`);
    this.windowsSandboxReady = res.status === "ready";
    if (res.status === "ready") return;
    const elevated = t("sandbox.elevated");
    const unelevated = t("sandbox.unelevated");
    const choice = await vscode.window.showWarningMessage(
      res.status === "updateRequired" ? t("sandbox.updateRequired") : t("sandbox.notConfigured"),
      elevated,
      unelevated,
      t("sandbox.notNow"),
    );
    if (choice !== elevated && choice !== unelevated) return;
    await this.client!.request("windowsSandbox/setupStart", {
      mode: choice === elevated ? "elevated" : "unelevated",
      cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null,
    });
    this.post({ type: "status", state: "starting", message: t("status.sandboxSetup") });
  }

  private async refreshAccount(): Promise<void> {
    // O Codex avisa "conta atualizada" logo ao conectar, antes de o cliente ser guardado; o ensureServer lê a conta em seguida.
    const client = this.client;
    if (!client) return;
    const acc = await client.request("account/read", {});
    if (!acc.account && acc.requiresOpenaiAuth) {
      this.post({
        type: "status",
        state: "needsLogin",
        message: t("status.needsLogin"),
        actions: [{ label: t("action.login"), type: "login" }],
      });
      return;
    }
    await this.loadModels();
    const who = acc.account?.email ?? acc.account?.type ?? t("status.connected");
    this.post({ type: "status", state: "ready", message: t("status.ready", { who, n: this.models.length }) });
    try {
      this.rateLimits = (await client.request("account/rateLimits/read", null))?.rateLimits;
    } catch (e) {
      // Sem limites (versão antiga do Codex, conta sem plano): o medidor só não aparece.
      this.rateLimits = undefined;
      this.log.appendLine(`rate limits: ${(e as Error).message}`);
    }
    this.postLimits();
  }

  private postLimits(): void {
    this.post({ type: "limits", items: limitsView(this.rateLimits, new Date()) });
  }

  private async loadModels(): Promise<void> {
    const models: ModelInfo[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await this.client!.request("model/list", { cursor: cursor ?? null });
      for (const m of page.data ?? []) {
        models.push({
          id: m.id,
          isDefault: !!m.isDefault,
          defaultReasoningEffort: m.defaultReasoningEffort,
          supportedReasoningEfforts: (m.supportedReasoningEfforts ?? []).map((e: Json) => e.reasoningEffort),
          inputModalities: Array.isArray(m.inputModalities) ? m.inputModalities : undefined,
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    this.models = models;
    this.log.appendLine(`models: ${models.map((m) => m.id).join(", ")}`);
  }

  private installCodex(): void {
    const term = vscode.window.createTerminal({ name: t("terminal.install") });
    term.show();
    term.sendText("npm i -g @openai/codex");
    this.post({
      type: "status",
      state: "starting",
      message: t("status.installing"),
      actions: [{ label: t("action.retry"), type: "retry" }],
    });
  }

  private async pickCodex(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({
      title: t("dialog.pickCodex"),
      canSelectMany: false,
      filters: process.platform === "win32" ? { Codex: ["exe", "cmd", "bat"] } : undefined,
    });
    if (!picked?.[0]) return;
    // A mudança de configuração reinicia o servidor (ver extension.ts).
    await this.cfg().update("codexPath", picked[0].fsPath, vscode.ConfigurationTarget.Global);
  }

  private async login(): Promise<void> {
    await this.ensureServer();
    if (!this.client) return;
    const res = await this.client.request("account/login/start", { type: "chatgpt" });
    if (res.authUrl) {
      await vscode.env.openExternal(vscode.Uri.parse(res.authUrl));
      this.post({ type: "status", state: "starting", message: t("status.loginBrowser") });
    }
  }

  restart(): void {
    this.cancelWaits();
    this.client?.stop();
    this.client = undefined;
    this.thread = undefined;
    this.turn = undefined;
    this.pendingPlan = undefined;
    this.postFloor();
    void this.ensureServer().catch((e) => this.fail(e));
  }

  dispose(): void {
    this.client?.stop();
  }

  // ---------- Configuração ----------

  private cfg() {
    return vscode.workspace.getConfiguration("smartShift");
  }

  private routerConfig(): RouterConfig {
    const cfg = this.cfg();
    const tiers = normalizeTierKeys(cfg.get<Record<string, Tier>>("tiers"));
    const thresholds = normalizeTierKeys(cfg.get<Record<string, number>>("thresholds"));
    return {
      tiers: { ...DEFAULT_TIERS, ...tiers },
      thresholds: { medium: thresholds.medium ?? 2, complex: thresholds.complex ?? 5 },
      extraComplexKeywords: cfg.get<string[]>("extraComplexKeywords", []),
      extraSimpleKeywords: cfg.get<string[]>("extraSimpleKeywords", []),
    };
  }

  private planConfig(): PlanExecuteConfig {
    const raw = this.cfg().get<Record<string, any>>("planExecute", {});
    return {
      when: raw.when === "never" ? "never" : "complex",
      planner: raw.planner ?? { model: "gpt-6-astra", effort: "high" },
      executor: toTierName(raw.executor) ?? "medium",
      autoExecute: !!raw.autoExecute,
      explorer: !!raw.explorer,
    };
  }

  private accessMode(): AccessMode | "custom" {
    const cfg = this.cfg();
    return accessModeOf(cfg.get("sandbox", "workspace-write"), cfg.get("approvalPolicy", "on-request"));
  }

  /** Atualiza o chip de acesso (também chamado quando as configurações mudam fora do painel). */
  postAccess(): void {
    if (this.updatingAccess) return;
    this.post({ type: "access", mode: this.accessMode() });
  }

  private async setAccess(mode: AccessMode): Promise<void> {
    if (!["readOnly", "ask", "full"].includes(mode)) return;
    if (mode === "full") {
      const enable = t("access.enable");
      const choice = await vscode.window.showWarningMessage(t("access.confirmFull"), { modal: true }, enable);
      if (choice !== enable) {
        this.postAccess(); // devolve o chip ao modo atual
        return;
      }
    }
    const s = accessSettings(mode);
    // Entre as duas gravações o par fica "personalizado" por um instante: o chip só é atualizado no fim.
    this.updatingAccess = true;
    try {
      for (const [key, value] of [["sandbox", s.sandbox], ["approvalPolicy", s.approvalPolicy]] as const) {
        const where = accessTarget(this.cfg().inspect(key));
        const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
        const cfg = where === "workspaceFolder" ? vscode.workspace.getConfiguration("smartShift", folder) : this.cfg();
        const target =
          where === "workspaceFolder" ? vscode.ConfigurationTarget.WorkspaceFolder : where === "workspace" ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        await cfg.update(key, value, target);
      }
    } catch (e) {
      void vscode.window.showErrorMessage((e as Error).message);
    } finally {
      // Também quando a gravação falha: o chip volta ao que está valendo de fato.
      this.updatingAccess = false;
      this.postAccess();
    }
    if (mode === "ask" && this.client) {
      void this.checkWindowsSandbox().catch((e) => this.log.appendLine(`windows sandbox: ${(e as Error).message}`));
    }
  }

  private signalConfig(): SignalConfig {
    const raw = this.cfg().get<Partial<SignalConfig>>("signals", {});
    return { failedCommands: raw.failedCommands ?? 2, filesChanged: raw.filesChanged ?? 8 };
  }

  // ---------- Roteamento ----------

  private route(text: string, override: Override, sel: Selection | undefined, forced?: TierName, image = false): Route {
    const config = this.routerConfig();
    const plan = this.planConfig();
    const floor = this.thread?.floor ?? "simple";

    const classified = !forced && override === "auto" ? classify(text, config, { selectionLines: sel?.lines }) : undefined;
    let d = forced
      ? { tier: forced, plan: false, auto: false, reasons: [t("decide.manualUp")] }
      : decide({
          classified,
          override,
          floor,
          floorReasons: this.thread?.floorReasons ?? [],
          planWhen: plan.when,
          executor: plan.executor,
        });
    // Com imagem, pelo menos o nível de smartShift.imageMinTier (padrão: médio).
    if (image) d = applyImageFloor(d, toTierName(this.cfg().get("imageMinTier", "medium")) ?? "medium");

    const exec = resolveTier(config.tiers[d.tier], this.models);
    const notes = [...exec.notes];
    let planner: { model: string; effort: string } | undefined;
    if (d.plan) {
      const p = resolveTier(plan.planner, this.models);
      notes.push(...p.notes);
      planner = { model: p.model, effort: p.effort };
    }

    // O cache de prompt é por modelo: trocar de modelo reprocessa o histórico inteiro.
    const first = planner?.model ?? exec.model;
    if (this.thread?.lastModel && first !== this.thread.lastModel) {
      notes.push(t("note.modelSwitch", { from: this.thread.lastModel, to: first }));
    }

    // Quem recebe a imagem é o primeiro modelo do pedido (o planejador, no planejar → executar).
    const receiver = planner?.model ?? exec.model;
    const blockedForImage = image && !acceptsImages(this.models.find((m) => m.id === receiver));
    if (blockedForImage) notes.push(t("note.noImageSupport", { model: receiver }));
    const limit = limitNote(limitsView(this.rateLimits, new Date()));
    if (limit) notes.push(limit);

    return {
      tier: d.tier,
      model: exec.model,
      effort: exec.effort,
      auto: d.auto,
      plan: planner,
      score: classified?.score,
      reasons: d.reasons,
      notes,
      blockedForImage,
    };
  }

  private selection(): Selection | undefined {
    const ed = vscode.window.activeTextEditor;
    if (!ed || ed.selection.isEmpty) return undefined;
    const s = ed.selection;
    const rel = vscode.workspace.asRelativePath(ed.document.uri);
    const label = `${rel}:${s.start.line + 1}-${s.end.line + 1}`;
    const code = ed.document.getText(s);
    return {
      label,
      lines: s.end.line - s.start.line + 1,
      block: `\n\n${t("prompt.selection", { label })}\n\`\`\`${ed.document.languageId}\n${code}\n\`\`\``,
    };
  }

  // ---------- Conversa ----------

  private async ensureThread(gen = this.generation): Promise<ThreadState | undefined> {
    if (this.thread) return this.thread;
    const { state, readOnly } = await this.openThread("thread/start", {});
    if (gen !== this.generation) {
      // ＋ New ou uma retomada enquanto o Codex abria: esta conversa não é mais a do painel.
      this.retired.add(state.id);
      return undefined;
    }
    this.thread = state;
    if (readOnly) this.post({ type: "note", kind: "info", text: t("note.readOnly") });
    return state;
  }

  /**
   * Abre (thread/start) ou retoma (thread/resume) uma conversa com as configurações da extensão: acesso,
   * instruções (com o modo dos comandos em segundo plano), modelo dos subagentes e espera longa.
   * Não altera `this.thread`: quem chama decide se o resultado ainda vale.
   */
  private async openThread(method: "thread/start" | "thread/resume", extra: Json): Promise<{ res: Json; state: ThreadState; readOnly: boolean }> {
    const cfg = this.cfg();
    // null = automático (instrução contra consultas de 1 s no Windows); "" desliga. A de comandos em segundo plano é somada.
    const custom = cfg.get<string | null>("developerInstructions", null);
    const backgroundMode = toBackgroundMode(cfg.get("backgroundCommands", "continue"));
    const developerInstructions = composeInstructions(custom, process.platform, backgroundMode);
    // Subagentes rodam no modelo de um nível (padrão: simples). Só dá para definir ao abrir a conversa.
    const sub = subagentSetup(toSubagentChoice(cfg.get("subagentTier", "simple")), this.routerConfig().tiers, this.models);
    const wait = subagentWaitConfig(cfg.get("subagentWaitMinutes", 10));
    const call = (config: Record<string, unknown> | undefined) =>
      this.client!.request(method, {
        ...extra,
        cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null,
        sandbox: cfg.get("sandbox", "workspace-write"),
        approvalPolicy: cfg.get("approvalPolicy", "on-request"),
        developerInstructions: developerInstructions || null,
        ...(config ? { config } : {}),
      });
    let res: Json;
    try {
      res = await call(threadConfig(sub.config?.agents, wait));
    } catch (e) {
      // Um Codex que não conheça o prazo dos subagentes não pode impedir a conversa de abrir.
      if (!wait) throw e;
      this.log.appendLine(`${method} without features.multi_agent_v2: ${(e as Error).message}`);
      res = await call(threadConfig(sub.config?.agents, undefined));
    }
    const state: ThreadState = {
      id: res.thread.id as string,
      floor: "simple",
      floorReasons: [],
      sandbox: res.sandbox,
      subagentModel: sub.model,
      children: new Map(),
      waits: new BackgroundWaits(),
      backgroundMode,
    };
    this.log.appendLine(`${method === "thread/start" ? "thread started" : "thread resumed"}: ${state.id} (sandbox ${res.sandbox?.type})`);
    this.log.appendLine(`subagents: ${sub.model ? `${sub.model} (${sub.effort})` : "inherit"}${sub.notes.length ? ` [${sub.notes.join("; ")}]` : ""}`);
    this.log.appendLine(`subagent wait: ${wait ? `${wait.min_wait_timeout_ms / 60000} min` : "Codex default"}`);
    // A nota de só leitura fica com quem chama: o resultado pode ser descartado (＋ New no meio).
    const readOnly = cfg.get("sandbox") === "workspace-write" && res.sandbox?.type === "readOnly";
    return { res, state, readOnly };
  }

  // ---------- Histórico ----------

  /** Lista as conversas desta pasta na caixa de busca do VS Code e retoma a escolhida. */
  async showHistory(): Promise<void> {
    await this.ensureServer();
    const client = this.client;
    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!client || !cwd) return;
    type Item = vscode.QuickPickItem & { thread?: Json; more?: boolean };
    const qp = vscode.window.createQuickPick<Item>();
    qp.placeholder = t("history.placeholder");
    qp.matchOnDescription = true;
    const threads: Json[] = [];
    let cursor: string | undefined;
    let loading = false;
    // Esta pasta (padrão) ou todas as pastas, como no Codex oficial.
    let allFolders = false;
    const scope = () => {
      qp.title = allFolders ? t("history.titleAll") : t("history.titleFolder");
      qp.placeholder = allFolders ? t("history.placeholderAll") : t("history.placeholder");
      qp.buttons = [
        {
          iconPath: new vscode.ThemeIcon(allFolders ? "folder" : "folder-library"),
          tooltip: allFolders ? t("history.onlyThisFolder") : t("history.allFolders"),
        },
      ];
    };
    scope();
    const load = async () => {
      if (loading) return; // Enter de novo em "Carregar mais…" enquanto carrega
      loading = true;
      qp.busy = true;
      const firstNew = threads.length;
      try {
        const res = await client.request("thread/list", { ...(allFolders ? {} : { cwd }), limit: 20, sortKey: "updated_at", ...(cursor ? { cursor } : {}) });
        threads.push(...(res.data ?? []));
        cursor = res.nextCursor ?? undefined;
        const now = new Date();
        const items: Item[] = threads.map((th) => ({
          label: threadTitle(th),
          description: [
            samePath(th.cwd, cwd, process.platform) ? "" : folderName(String(th.cwd ?? "")),
            relativeDate(th.updatedAt, now),
            th.model,
            th.id === this.thread?.id ? t("history.current") : "",
          ]
            .filter(Boolean)
            .join(" · "),
          thread: th,
        }));
        if (cursor) items.push({ label: t("history.more"), more: true, alwaysShow: true });
        qp.items = items;
        // Depois de "Carregar mais…", a seleção vai para a primeira conversa nova, não volta ao topo.
        if (firstNew > 0 && items[firstNew]) qp.activeItems = [items[firstNew]];
      } finally {
        loading = false;
        qp.busy = false;
      }
    };
    const failed = (e: unknown) => {
      qp.hide();
      void vscode.window.showErrorMessage((e as Error).message);
    };
    qp.onDidAccept(() => {
      const item = qp.selectedItems[0];
      if (!item) return;
      if (item.more) {
        void load().catch(failed);
        return;
      }
      qp.hide();
      if (!item.thread) return;
      // De outra pasta: os arquivos e comandos dela são de lá, então continua numa janela daquela pasta.
      if (!samePath(item.thread.cwd, cwd, process.platform)) {
        this.log.appendLine(`history: conversation ${item.thread.id} is from ${item.thread.cwd}`);
        void this.openInFolder(item.thread).catch((e) => void vscode.window.showErrorMessage((e as Error).message));
        return;
      }
      // A conversa que já está aberta: nada a fazer.
      if (item.thread.id !== this.thread?.id) void this.resumeThread(item.thread).catch((e) => this.fail(e));
    });
    qp.onDidTriggerButton(() => {
      allFolders = !allFolders;
      threads.length = 0;
      cursor = undefined;
      scope();
      void load().catch(failed);
    });
    qp.onDidHide(() => qp.dispose());
    qp.show();
    try {
      await load();
    } catch (e) {
      failed(e);
      return;
    }
    // Sem conversas nesta pasta: a caixa fica aberta, porque o botão ainda mostra as das outras pastas.
    if (!threads.length) qp.placeholder = t("history.empty");
  }

  /** Conversa de outra pasta: abre essa pasta numa janela do VS Code, que retoma a conversa ao ativar ou receber foco. */
  private async openInFolder(thread: Json): Promise<void> {
    const folder = String(thread.cwd ?? "");
    const uri = vscode.Uri.file(folder);
    try {
      await vscode.workspace.fs.stat(uri);
    } catch {
      void vscode.window.showErrorMessage(t("history.folderMissing", { folder }));
      return;
    }
    const open = t("history.openFolderButton");
    const choice = await vscode.window.showInformationMessage(t("history.openFolder", { folder }), { modal: true }, open);
    if (choice !== open) return;
    const pending: PendingResume = { threadId: thread.id, cwd: folder, title: threadTitle(thread), at: Date.now() };
    await vscode.workspace.fs.createDirectory(this.context.globalStorageUri);
    await vscode.workspace.fs.writeFile(this.pendingResumeUri(), Buffer.from(JSON.stringify(pending), "utf8"));
    this.log.appendLine(`history: opening ${folder} to resume ${pending.threadId}`);
    await vscode.commands.executeCommand("vscode.openFolder", uri, { forceNewWindow: true });
  }

  private pendingResumeUri(): vscode.Uri {
    return vscode.Uri.joinPath(this.context.globalStorageUri, PENDING_RESUME_FILE);
  }

  /** Nesta janela, retoma a conversa que outra janela pediu para continuar aqui (mesma pasta, há menos de 2 min). */
  async checkPendingResume(): Promise<void> {
    let pending: PendingResume | undefined;
    try {
      pending = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(this.pendingResumeUri())).toString("utf8"));
    } catch {
      return; // sem recado
    }
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const id = pendingResumeFor(pending, folder, Date.now(), process.platform);
    if (!id || !pending) {
      if (pending && Date.now() - pending.at > 120_000) {
        await vscode.workspace.fs.delete(this.pendingResumeUri()).then(undefined, () => undefined); // recado vencido
      } else {
        this.log.appendLine(`history: pending resume for ${pending?.cwd} is not for this window (${folder ?? "no folder"})`);
      }
      return;
    }
    // Apaga antes de retomar: outra janela da mesma pasta não retoma de novo.
    await vscode.workspace.fs.delete(this.pendingResumeUri()).then(undefined, () => undefined);
    this.log.appendLine(`history: resuming ${id} requested by another window`);
    if (this.thread?.id === id) return;
    await this.resumeThread({ id, name: pending.title });
  }

  /** Retoma uma conversa anterior: como ＋ New sobre a atual, depois thread/resume e as últimas mensagens. */
  private async resumeThread(info: Json): Promise<void> {
    // Pelo comando, o painel pode nunca ter sido aberto: abre e espera ele ficar pronto, senão as mensagens se perdem.
    if (!this.view) {
      const ready = new Promise<void>((resolve) => {
        this.readyWaiters.push(resolve);
        setTimeout(resolve, 10_000);
      });
      await vscode.commands.executeCommand("smartShift.chat.focus");
      await ready;
    }
    await this.ensureServer();
    if (!this.client) return;
    this.newThread();
    // Uma conversa deixada com ＋ New volta a valer: os eventos dela precisam aparecer de novo.
    this.retired.delete(info.id);
    this.resumingId = info.id;
    const gen = this.generation;
    this.sending = true;
    this.post({ type: "busy", busy: true });
    try {
      const { res, state, readOnly } = await this.openThread("thread/resume", { threadId: info.id, excludeTurns: true });
      if (gen !== this.generation) {
        // ＋ New ou outra conversa no meio: os eventos desta não podem cair na conversa atual.
        if (this.thread?.id !== state.id && this.resumingId !== state.id) this.retired.add(state.id);
        return;
      }
      // O nível volta pelo último modelo usado, para o próximo pedido aproveitar o cache.
      const tier = tierForModel(res.model, this.routerConfig().tiers);
      state.floor = tier ?? "simple";
      if (tier) state.floorReasons = [t("floor.keepsCache", { tier: tierLabel(tier) })];
      state.lastModel = res.model ?? undefined;
      this.thread = state;
      // Notas antes da linha "Conversa retomada": as mensagens anteriores entram logo abaixo dela.
      if (readOnly) this.post({ type: "note", kind: "info", text: t("note.readOnly") });
      if (!tier && res.model) this.post({ type: "note", kind: "info", text: t("note.unknownModelTier", { model: res.model }) });
      this.post({ type: "systemMessage", text: t("sys.resumed", { title: threadTitle(info) }), marker: "resumed" });
      this.postFloor();
      try {
        await this.loadHistoryPage(false);
      } catch (e) {
        // A conversa foi retomada: só as mensagens antigas não vieram. O próximo pedido continua nela.
        this.log.appendLine(`history: ${(e as Error).message}`);
        this.post({ type: "note", kind: "error", text: t("note.historyLoadFailed", { error: (e as Error).message }) });
      }
    } catch (e) {
      if (gen !== this.generation) return;
      this.thread = undefined;
      this.postFloor();
      this.post({ type: "note", kind: "error", text: t("note.resumeFailed", { error: (e as Error).message }) });
    } finally {
      if (this.resumingId === info.id && gen === this.generation) this.resumingId = undefined;
      if (gen === this.generation) {
        this.sending = false;
        if (!this.turn) this.post({ type: "busy", busy: false });
      }
    }
  }

  /** Uma página de 20 pedidos da conversa atual: a mais recente ao retomar, as anteriores no "carregar". */
  private async loadHistoryPage(older: boolean): Promise<void> {
    const thread = this.thread;
    if (!thread || !this.client) return;
    if (older && !this.historyCursor) return;
    const res = await this.client.request("thread/turns/list", {
      threadId: thread.id,
      limit: 20,
      itemsView: "summary",
      ...(older ? { cursor: this.historyCursor } : {}),
    });
    if (this.thread !== thread) return;
    this.historyCursor = res.nextCursor ?? undefined;
    this.post({ type: "history", items: turnsToEntries(res.data ?? []), more: !!this.historyCursor, prepend: older });
  }

  private async send(text: string, override: Override, forced?: TierName, useSelection = true, attachments: Attachment[] = []): Promise<void> {
    if (!text.trim() && !attachments.length) return;
    if (this.turn || this.sending) {
      void vscode.window.showInformationMessage(t("msg.busy"));
      this.post({ type: "sendBlocked" }); // o texto e os anexos voltam para a caixa
      return;
    }
    // Mostra "Codex trabalhando" já, e não aceita um segundo envio enquanto o Codex abre a conversa:
    // dois envios seguidos abriam duas conversas e o painel perdia a conta de qual era a atual.
    const gen = this.generation;
    this.sending = true;
    this.post({ type: "busy", busy: true });
    try {
      let sent = false;
      try {
        sent = await this.prepareAndSend(gen, text, override, forced, useSelection, attachments);
      } finally {
        // Também quando a preparação falha com erro: o texto e os anexos voltam para a caixa.
        if (!sent && gen === this.generation) this.post({ type: "sendBlocked" });
      }
    } finally {
      if (gen === this.generation) {
        this.sending = false;
        if (!this.turn) this.post({ type: "busy", busy: false });
      }
    }
  }

  /** Prepara e envia. Devolve false quando o pedido não saiu (o texto e os anexos voltam para a caixa). */
  private async prepareAndSend(
    gen: number,
    text: string,
    override: Override,
    forced: TierName | undefined,
    useSelection: boolean,
    attachments: Attachment[],
  ): Promise<boolean> {
    await this.ensureServer();
    if (!this.client) return false; // Codex ausente ou sem pasta: o painel já mostra o motivo
    if (this.models.length === 0) await this.refreshAccount();
    if (this.models.length === 0) return false; // ainda sem login

    const sel = forced || !useSelection ? undefined : this.selection();
    await this.ensureThread(gen);
    if (gen !== this.generation || !this.thread) return false; // Nova conversa ou ■ durante a preparação
    const route = this.route(text, override, sel, forced, hasImage(attachments));
    if (route.blockedForImage) {
      void vscode.window.showWarningMessage(route.notes[route.notes.length - 1]);
      return false;
    }
    // Só anexos: o mesmo texto padrão no modo normal e no planejar (onde a instrução de planejamento vem junto).
    const body = text.trim() || !attachments.length ? text : t("prompt.attachmentsOnly");
    const input = body + (sel?.block ?? "");

    this.lastPrompt = { text, tier: route.tier, attachments };
    this.autoInARow = 0;
    this.limitNoted = false;
    this.pendingPlan = undefined;
    this.post({ type: "userMessage", text, route, selection: sel?.label, attachments: attachments.map((a) => a.name) });
    this.log.appendLine(
      `request → ${route.plan ? `plan ${route.plan.model}/${route.plan.effort}, execute ` : ""}${route.tier} (${route.model}, ${route.effort}) ` +
        `score=${route.score ?? "-"} [${route.reasons.join("; ")}]`,
    );

    if (route.plan) {
      this.pendingPlan = { tier: route.tier, model: route.model, effort: route.effort };
      await this.startTurn("plan", route.tier, route.plan.model, route.plan.effort, input + planInstructions(this.planConfig().explorer), false, undefined, attachments);
    } else {
      await this.startTurn("normal", route.tier, route.model, route.effort, input, !route.auto, undefined, attachments);
    }
    return true;
  }

  /** Arquivos escolhidos no + ou arrastados do Explorer: imagens ganham miniatura, todos passam pelos limites. */
  private async addPathAttachments(uris: vscode.Uri[], current: number): Promise<void> {
    const items: Json[] = [];
    for (const uri of uris) {
      const name = uri.path.split("/").pop() || uri.fsPath;
      const image = isImageName(name);
      try {
        const st = await vscode.workspace.fs.stat(uri);
        if (st.type & vscode.FileType.Directory) {
          this.post({ type: "attachmentRejected", text: t("attach.folder", { name }) });
          continue;
        }
        const refused = acceptAttachment(name, st.size, image, current + items.length);
        if (refused) {
          this.post({ type: "attachmentRejected", text: refused });
          continue;
        }
        if (image) {
          const ext = name.split(".").pop()!.toLowerCase().replace("jpg", "jpeg");
          const bytes = await vscode.workspace.fs.readFile(uri);
          items.push({ kind: "image", name, path: uri.fsPath, thumb: `data:image/${ext};base64,${Buffer.from(bytes).toString("base64")}` });
        } else {
          items.push({ kind: "file", name, path: uri.fsPath });
        }
      } catch {
        this.post({ type: "attachmentRejected", text: t("attach.unreadable", { name }) });
      }
    }
    if (items.length) this.post({ type: "attachments", items });
  }

  private async executePlan(): Promise<void> {
    const p = this.pendingPlan;
    if (!p) return;
    if (this.turn) {
      // Uma continuação pode ter começado depois que o botão apareceu: o plano continua disponível.
      void vscode.window.showInformationMessage(t("msg.busy"));
      this.post({ type: "planReady", model: p.model, effort: p.effort });
      return;
    }
    this.pendingPlan = undefined;
    this.post({ type: "systemMessage", text: t("sys.executingPlan", { model: p.model, effort: p.effort }) });
    await this.startTurn("execute", p.tier, p.model, p.effort, executePrompt(), false);
  }

  private async startTurn(
    kind: TurnKind,
    tier: TierName,
    model: string,
    effort: string,
    text: string,
    forced: boolean,
    signalKind?: SignalKind,
    attachments: Attachment[] = [],
  ): Promise<void> {
    const thread = this.thread!;
    this.turn = {
      kind,
      tier,
      model,
      effort,
      forced,
      stats: { status: "inProgress", failedCommands: 0, failedFileChanges: 0, filesChanged: 0 },
      startTotals: thread.totals,
      modelCalls: 0,
      childStart: new Map(thread.children),
      childCalls: new Map(),
      running: new Map(),
      signalKind: signalKind ?? (kind === "execute" ? "execute" : "normal"),
    };
    this.post({ type: "busy", busy: true });
    try {
      const res = await this.client!.request("turn/start", {
        threadId: thread.id,
        input: buildInput(text, attachments),
        model,
        effort,
        // O sandbox passado aqui vale para os próximos turnos também, então é sempre explícito:
        // só leitura ao planejar; nos demais, o do modo de acesso escolhido no painel.
        sandboxPolicy: turnSandboxPolicy(this.cfg().get("sandbox", "workspace-write"), thread.sandbox, kind === "plan", this.canWrite(thread)),
        approvalPolicy: this.cfg().get("approvalPolicy", "on-request"),
      });
      if (this.thread !== thread) {
        // Nova conversa enquanto o pedido abria: sem o id ainda não dava para interromper; interrompe agora.
        void this.client?.request("turn/interrupt", { threadId: thread.id, turnId: res.turn?.id }).catch((e) => this.log.appendLine(`interrupt: ${(e as Error).message}`));
        return;
      }
      if (this.turn) this.turn.id = res.turn?.id;
      if (this.turn?.interruptRequested && this.turn.id) {
        void this.client?.request("turn/interrupt", { threadId: thread.id, turnId: this.turn.id }).catch((e) => this.log.appendLine(`interrupt: ${(e as Error).message}`));
      }
      thread.lastModel = model;
      // O modelo (e o cache dele) muda quando o pedido começa, então o nível da conversa sobe já aqui.
      // O planejador não conta: quem segue a conversa é o executor.
      if (kind !== "plan") this.raiseFloor(tier, [t("floor.keepsCache", { tier: tierLabel(tier) })]);
    } catch (e) {
      if (this.thread !== thread) throw e;
      this.turn = undefined;
      this.post({ type: "busy", busy: false });
      // Fins de comando que chegaram enquanto o pedido abria não podem ficar presos na fila.
      if (this.finished.length) this.armFlush(2000);
      throw e;
    }
  }

  private async escalate(): Promise<void> {
    if (!this.lastPrompt) return;
    const up = nextTier(this.lastPrompt.tier);
    if (!up) return;
    await this.send(this.lastPrompt.text, "auto", up, true, this.lastPrompt.attachments);
  }

  private async interrupt(): Promise<void> {
    if (this.sending && !this.turn) {
      // Ainda preparando: desiste do envio.
      this.generation++;
      this.sending = false;
      this.post({ type: "busy", busy: false });
      return;
    }
    if (this.turn && !this.turn.id) {
      // O Codex ainda não devolveu o id do pedido: interrompe assim que ele chegar (startTurn).
      this.turn.interruptRequested = true;
      this.cancelWaits();
      return;
    }
    if (!this.client || !this.thread || !this.turn?.id) return;
    this.cancelWaits();
    await this.client.request("turn/interrupt", { threadId: this.thread.id, turnId: this.turn.id });
  }

  newThread(): void {
    this.cancelWaits();
    this.generation++;
    this.sending = false;
    const old = this.thread;
    if (old) {
      // A conversa antiga (e os subagentes dela) não pode contar como subagente da nova.
      this.retired.add(old.id);
      for (const id of old.children.keys()) this.retired.add(id);
      // Um pedido em andamento seria abandonado gastando tokens: interrompe.
      if (this.client && this.turn?.id) {
        void this.client.request("turn/interrupt", { threadId: old.id, turnId: this.turn.id }).catch((e) => this.log.appendLine(`interrupt: ${(e as Error).message}`));
      }
    }
    this.thread = undefined;
    this.turn = undefined;
    this.pendingPlan = undefined;
    this.lastPrompt = undefined;
    this.historyCursor = undefined;
    this.post({ type: "reset" });
    // O pedido da conversa antiga não manda mais eventos para o painel: o indicador precisa parar aqui.
    this.post({ type: "busy", busy: false });
    this.postFloor();
  }

  private postFloor(): void {
    this.post({ type: "floor", tier: this.thread?.floor ?? "simple", reasons: this.thread?.floorReasons ?? [] });
  }

  private raiseFloor(tier: TierName, reasons: string[]): boolean {
    const t = this.thread;
    if (!t) return false;
    const next = maxTier(t.floor, tier);
    if (next === t.floor) return false;
    t.floor = next;
    t.floorReasons = reasons;
    this.postFloor();
    return true;
  }

  // ---------- Eventos do Codex ----------

  private onNotification(method: string, p: Json): void {
    const ev = subagentEvent(method, p?.threadId, this.thread?.id, !!this.turn, p?.status?.type, this.retired);
    if (ev !== "main") {
      if (ev === "usage") this.onSubagentUsage(p.threadId, p.tokenUsage?.total);
      if (ev === "active") this.post({ type: "activity", text: t("activity.subagent", { model: this.thread?.subagentModel ?? this.turn?.model ?? "" }) });
      return;
    }
    switch (method) {
      case "item/agentMessage/delta":
        this.post({ type: "agentDelta", itemId: p.itemId, delta: p.delta });
        break;
      case "item/started":
        this.onItem(p.item, false);
        break;
      case "item/completed":
        this.onItem(p.item, true);
        break;
      case "thread/tokenUsage/updated":
        if (this.thread && p.tokenUsage?.total) this.thread.totals = p.tokenUsage.total;
        if (this.turn && (!p.turnId || !this.turn.id || p.turnId === this.turn.id)) this.turn.modelCalls++;
        break;
      case "turn/completed":
        this.onTurnCompleted(p.turn ?? {});
        break;
      case "error":
        if (!p.willRetry) this.post({ type: "note", kind: "error", text: p.error?.message ?? t("note.unknownError") });
        break;
      case "model/rerouted":
        this.post({ type: "note", kind: "info", text: t("note.rerouted", { from: p.fromModel, to: p.toModel, reason: JSON.stringify(p.reason) }) });
        break;
      case "account/login/completed":
        if (p.success) void this.refreshAccount().catch((e) => this.fail(e));
        else this.post({ type: "status", state: "needsLogin", message: t("status.loginFailed", { error: p.error ?? t("status.tryAgain") }) });
        break;
      case "account/rateLimits/updated":
        this.rateLimits = p.rateLimits;
        this.postLimits();
        break;
      case "account/updated":
        void this.refreshAccount().catch((e) => this.fail(e));
        break;
      case "windowsSandbox/setupCompleted":
        if (p.success) {
          // A conversa atual guardou a política só leitura; os próximos turnos passam a poder escrever.
          if (this.thread) this.thread.sandbox = { type: "workspaceWrite" };
          this.windowsSandboxReady = true;
          void vscode.window.showInformationMessage(t("sandbox.done"));
          void this.refreshAccount().catch((e) => this.fail(e));
        } else {
          void vscode.window.showErrorMessage(t("sandbox.failed", { error: p.error ?? t("note.unknownError") }));
        }
        break;
    }
  }

  private onSubagentUsage(id: string, total: TokenTotals | undefined): void {
    if (!this.thread || !total) return;
    recordSubagentUsage(this.thread.children, this.turn, id, total);
  }

  private onTurnCompleted(turnInfo: Json): void {
    const turn = this.turn;
    this.turn = undefined;
    this.post({ type: "busy", busy: false });
    const status: string = turnInfo.status ?? "completed";
    if (!turn) return;
    turn.stats.status = status;

    this.postUsage(turn);

    // Comandos que seguem rodando depois de um pedido concluído viram esperas: quando terminarem, a conversa é acordada.
    if (this.thread && turn.running.size && shouldRegisterWaits(turn.kind, status, this.thread.backgroundMode)) {
      const origin = { tier: turn.tier, model: turn.model, effort: turn.effort, signalKind: turn.signalKind };
      for (const [id, command] of turn.running) this.thread.waits.add(id, command, origin);
      this.log.appendLine(`background: waiting for ${[...turn.running.values()].join(" | ")}`);
      this.postWaiting();
    }
    // Comandos que terminaram durante este pedido: a continuação sai agora que ele acabou.
    if (this.finished.length) this.armFlush(0);

    if (turn.kind === "plan") {
      if (status === "completed" && this.pendingPlan) {
        if (this.planConfig().autoExecute) {
          void this.executePlan().catch((e) => this.fail(e));
        } else {
          this.post({ type: "planReady", model: this.pendingPlan.model, effort: this.pendingPlan.effort });
        }
      } else {
        this.pendingPlan = undefined;
        this.post({ type: "turnDone", status, error: turnInfo.error?.message, canEscalate: false });
      }
      return;
    }

    // Sinais gratuitos: sobe o nível da conversa para os próximos pedidos.
    const signals = escalationSignals(turn.stats, signalsForTurn(this.signalConfig(), turn.kind === "continue" ? turn.signalKind : turn.kind));
    const up = nextTier(turn.tier);
    if (signals.length && up && this.raiseFloor(up, signals)) {
      this.post({ type: "note", kind: "info", text: t("note.escalated", { tier: tierLabel(up), reasons: signals.join("; ") }) });
    }

    if (turn.kind === "continue") {
      // "Tentar no nível acima" repetiria o último pedido da pessoa, não a continuação.
      this.post({ type: "turnDone", status, error: turnInfo.error?.message, canEscalate: false });
      if (shouldNotifyDone(status, this.thread?.waits.pending().length ?? 0, !!this.view?.visible)) {
        void vscode.window.showInformationMessage(t("msg.taskDone"));
      }
      return;
    }
    const next = this.lastPrompt && nextTier(this.lastPrompt.tier);
    this.post({ type: "turnDone", status, error: turnInfo.error?.message, canEscalate: status === "failed" && !!next, next });
  }

  // ---------- Comandos em segundo plano ----------

  private postWaiting(): void {
    this.post({ type: "waiting", commands: (this.thread?.waits.pending() ?? []).map(displayCommand) });
  }

  /** Um comando terminou. Se ele estava sendo esperado, junta com os que terminarem nos próximos 2 s. */
  private onBackgroundFinished(item: Json): boolean {
    const r = this.thread?.waits.finish(item.id, item);
    if (!r) return false;
    this.log.appendLine(`background: finished ${r.done.command} (exit ${r.done.exitCode ?? "?"})`);
    this.finished.push(r);
    this.postWaiting();
    if (!this.turn) this.armFlush(2000);
    return true;
  }

  private armFlush(ms: number): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.flushFinished().catch((e) => this.fail(e));
    }, ms);
  }

  private async flushFinished(): Promise<void> {
    // Com um pedido em andamento, espera: o fim dele chama de novo.
    if (this.turn || !this.finished.length) return;
    const batch = this.finished.splice(0);
    const done = batch.map((b) => b.done);
    const origin = batch[batch.length - 1].origin;
    const mode = this.thread?.backgroundMode ?? "off";
    const longest = Math.max(0, ...done.map((d) => d.durationMs ?? 0));
    const action = nextAction(mode, this.autoInARow, longest);
    if (action === "continue") {
      this.autoInARow++;
      await this.continueWith(done, origin);
    } else if (action === "notify") {
      this.notified = { done: [...(this.notified?.done ?? []), ...done], origin };
      const commands = done.map((d) => `${displayCommand(d.command)} (${d.exitCode ?? "?"})`).join(", ");
      const details = done.map((d) => outputTail(d.output, 8, 800)).filter(Boolean).join("\n\n");
      this.post({ type: "backgroundNotify", text: t("note.backgroundNotify", { commands }), details });
      if (mode === "continue" && this.autoInARow >= 5 && !this.limitNoted) {
        this.limitNoted = true;
        this.post({ type: "note", kind: "info", text: t("note.autoLimit", { n: this.autoInARow }) });
      }
    }
  }

  private async continueWith(done: FinishedCommand[], origin: WaitOrigin): Promise<void> {
    if (!this.thread || !this.client) return;
    this.post({ type: "backgroundNotifyDone" });
    this.post({ type: "systemMessage", text: t("sys.backgroundDone", { model: origin.model }) });
    await this.startTurn("continue", origin.tier, origin.model, origin.effort, continuationPrompt(done), false, origin.signalKind);
  }

  private async continueNotified(): Promise<void> {
    const n = this.notified;
    if (!n) return;
    if (this.turn) {
      // O botão Continuar continua na tela; o resultado guardado não muda.
      void vscode.window.showInformationMessage(t("msg.busy"));
      return;
    }
    this.notified = undefined;
    await this.continueWith(n.done, n.origin);
  }

  /** Para de esperar (o comando continua rodando): Cancelar, Nova conversa ou interromper. */
  private cancelWaits(): void {
    this.thread?.waits.cancelAll();
    this.finished = [];
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.notified = undefined;
    this.post({ type: "backgroundNotifyDone" });
    this.postWaiting();
  }

  private postUsage(turn: TurnState): void {
    const thread = this.thread;
    if (!thread?.totals) return;
    const subs = [...turn.childCalls.entries()].map(([id, calls]) => usageDelta(turn.childStart.get(id), thread.children.get(id), calls));
    const usage = combineUsage(usageDelta(turn.startTotals, thread.totals, turn.modelCalls), subs);
    if (usage.total <= 0) return;
    this.post({ type: "usage", model: turn.model, ...usage });
  }

  private onItem(item: Json, done: boolean): void {
    if (!item) return;
    const stats = this.turn?.stats;
    if (!done) {
      const activities = ["reasoning", "commandExecution", "fileChange", "agentMessage", "mcpToolCall", "webSearch", "contextCompaction"] as const;
      const kind = activities.find((a) => a === item.type);
      if (kind) this.post({ type: "activity", text: t(`activity.${kind}`) });
    }
    switch (item.type) {
      case "agentMessage":
        if (done) this.post({ type: "agentDone", itemId: item.id, text: item.text });
        break;
      case "commandExecution":
        if (!done && isBackgroundCandidate(item)) this.turn?.running.set(item.id, String(item.command ?? ""));
        if (done) {
          this.turn?.running.delete(item.id);
          // Um comando esperado de um pedido anterior não conta nos sinais do pedido atual.
          const waited = this.onBackgroundFinished(item);
          const failed = item.status === "failed" || (typeof item.exitCode === "number" && item.exitCode !== 0);
          if (stats && !waited) trackCommand(stats, failed);
          const out = String(item.aggregatedOutput ?? "").trimEnd();
          this.post({ type: "tool", itemId: item.id, title: `$ ${displayCommand(String(item.command ?? ""))}`, detail: t("tool.exitCode", { code: item.exitCode ?? "?" }), body: out.slice(-2000), failed });
        } else {
          this.post({ type: "tool", itemId: item.id, title: `$ ${displayCommand(String(item.command ?? ""))}`, detail: t("tool.running") });
        }
        break;
      case "fileChange":
        if (done) {
          const changes: Json[] = item.changes ?? [];
          if (stats) {
            stats.filesChanged += changes.length;
            if (item.status === "failed") stats.failedFileChanges++;
          }
          const files = changes.map((c) => vscode.workspace.asRelativePath(c.path)).join(", ");
          this.post({ type: "tool", itemId: item.id, title: t("tool.filesChanged"), detail: String(item.status ?? ""), body: files, failed: item.status === "failed" });
        }
        break;
      case "mcpToolCall":
      case "webSearch":
        if (done) this.post({ type: "tool", itemId: item.id, title: item.type === "webSearch" ? t("tool.search", { q: item.query }) : t("tool.mcp", { name: item.tool ?? "" }), detail: "" });
        break;
    }
  }

  private async onServerRequest(id: number | string, method: string, p: Json): Promise<void> {
    const client = this.client;
    if (!client) return;
    const ask = async (message: string, detail: string) => {
      const allow = t("approval.allow");
      const allowSession = t("approval.allowSession");
      const choice = await vscode.window.showWarningMessage(message, { modal: true, detail: detail || undefined }, allow, allowSession, t("approval.deny"));
      client.respond(id, { decision: choice === allow ? "accept" : choice === allowSession ? "acceptForSession" : "decline" });
    };
    if (method === "item/commandExecution/requestApproval") {
      const detail = [
        p.command && t("approval.commandLabel", { v: p.command }),
        p.cwd && t("approval.folderLabel", { v: p.cwd }),
        p.reason && t("approval.reasonLabel", { v: p.reason }),
      ];
      await ask(t("approval.command"), detail.filter(Boolean).join("\n"));
    } else if (method === "item/fileChange/requestApproval") {
      const detail = [p.reason && t("approval.reasonLabel", { v: p.reason }), p.grantRoot && t("approval.folderLabel", { v: p.grantRoot })];
      await ask(t("approval.files"), detail.filter(Boolean).join("\n"));
    } else {
      this.log.appendLine(`unsupported server request: ${method}`);
      client.respondError(id, t("server.unsupported", { method }));
    }
  }

  private fail(e: unknown): void {
    const msg = e instanceof Error ? e.message : String(e);
    this.log.appendLine(`ERROR: ${msg}`);
    this.post({ type: "status", state: "error", message: msg });
  }

  // ---------- HTML ----------

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
    const js = webview.asWebviewUri(vscode.Uri.joinPath(media, "main.js"));
    const css = webview.asWebviewUri(vscode.Uri.joinPath(media, "main.css"));
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const tiers = TIER_ORDER.map((tier) => `<option value="${tier}">${esc(t("ui.force", { tier: tierLabel(tier) }))}</option>`).join("");
    // Textos do painel: JSON dentro de <script type="application/json"> (não é executado; o "<" é escapado).
    const strings = JSON.stringify(dictionary()).replace(/</g, "\\u003c");
    return `<!doctype html>
<html lang="${getLocale() === "pt" ? "pt-BR" : "en"}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src data:; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${css}">
</head>
<body>
  <header>
    <span id="floor" class="floor chip"></span>
    <span id="limits" class="limits"></span>
    <span class="spacer"></span>
    <span id="status-dot" class="status-dot hidden" role="status"></span>
    <button id="history" class="chip-btn" title="${esc(t("ui.historyTitle"))}" aria-label="${esc(t("ui.history"))}"><span aria-hidden="true">🕘</span></button>
    <button id="new" class="chip-btn" title="${esc(t("ui.newTitle"))}"><span aria-hidden="true">＋</span> ${esc(t("ui.new"))}</button>
  </header>
  <div id="status" class="status"></div>
  <div id="status-actions" class="status-actions"></div>
  <main id="log"></main>
  <footer>
    <div id="working" class="working hidden"><span class="spinner"></span><span id="working-text"></span></div>
    <div id="waiting" class="waiting hidden" role="status">
      <span id="waiting-text"></span>
      <button id="cancel-wait" class="link" title="${esc(t("ui.cancelWaitTitle"))}">${esc(t("ui.cancelWait"))}</button>
    </div>
    <div class="composer">
      <div id="attachments" class="attachments"></div>
      <div id="preview" class="preview"></div>
      <textarea id="input" rows="3" placeholder="${esc(t("ui.placeholder"))}"></textarea>
      <div class="controls">
        <button id="attach" class="chip-btn" title="${esc(t("ui.attachTitle"))}" aria-label="${esc(t("ui.attach"))}"><span aria-hidden="true">＋</span></button>
        <select id="access" class="chip" title="${esc(t("ui.accessTitle"))}">
          <option value="readOnly">${esc(t("ui.access.readOnly"))}</option>
          <option value="ask">${esc(t("ui.access.ask"))}</option>
          <option value="full">${esc(t("ui.access.full"))}</option>
          <option value="custom" disabled hidden>${esc(t("ui.access.custom"))}</option>
        </select>
        <select id="override" class="chip" title="${esc(t("ui.overrideTitle"))}">
          <option value="auto">${esc(t("ui.auto"))}</option>
          <option value="plan">${esc(t("ui.plan"))}</option>${tiers}
        </select>
        <span class="end">
          <button id="editor" class="chip-btn toggle" aria-pressed="true" title="${esc(t("ui.editorTitle"))}"><span aria-hidden="true">◎</span> ${esc(t("ui.editor"))}</button>
          <button id="send" class="round" title="${esc(t("ui.sendTitle"))}" aria-label="${esc(t("ui.send"))}">↑</button>
        </span>
      </div>
    </div>
  </footer>
  <script id="strings" type="application/json">${strings}</script>
  <script nonce="${nonce}" src="${js}"></script>
</body>
</html>`;
  }
}

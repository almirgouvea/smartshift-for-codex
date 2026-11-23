// @ts-check
(function () {
  // @ts-ignore
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const log = $("log");
  const input = /** @type {HTMLTextAreaElement} */ ($("input"));
  const override = /** @type {HTMLSelectElement} */ ($("override"));
  const preview = $("preview");
  const status = $("status");
  const sendBtn = /** @type {HTMLButtonElement} */ ($("send"));
  const statusActions = $("status-actions");
  const statusDot = $("status-dot");
  const access = /** @type {HTMLSelectElement} */ ($("access"));
  const editorBtn = $("editor");
  const attachBox = $("attachments");

  // ---------- Anexos ----------
  const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
  const MAX_ATTACHMENTS = 10;
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  /** @type {Array<{id: number, kind: string, name: string, dataUrl?: string, path?: string, thumb?: string}>} */
  let attachments = [];
  let attachSeq = 0;
  let pastedSeq = 0;
  /** Último envio: volta para a caixa se o painel avisar que o pedido não saiu. */
  let lastSent = null;
  const waiting = $("waiting");
  const waitingText = $("waiting-text");

  /** @type {Record<string, string>} */
  const strings = JSON.parse($("strings").textContent || "{}");
  /** Texto no idioma da extensão, com {parâmetros}. */
  function t(key, params = {}) {
    return (strings[key] ?? key).replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
  }
  const tierLabel = (tier) => t("tier." + tier);
  /** "1 chamada" / "2 chamadas": chaves <base>.one e <base>.other. */
  const plural = (base, n) => t(base + (n === 1 ? ".one" : ".other"), { n });

  const saved = vscode.getState() || {};
  if (saved.override && [...override.options].some((o) => o.value === saved.override)) override.value = saved.override;
  /** Envia o trecho selecionado no editor junto com o pedido (padrão: sim). */
  let useSelection = saved.useSelection !== false;
  editorBtn.setAttribute("aria-pressed", String(useSelection));
  let busy = false;

  /** @type {Map<string, HTMLElement>} */
  const agentEls = new Map();
  /** @type {Map<string, HTMLElement>} */
  const toolEls = new Map();

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function scroll() {
    log.scrollTop = log.scrollHeight;
  }

  function routeLabel(r) {
    const mode = r.auto ? t("ui.modeAuto") : t("ui.modeManual");
    const head = r.plan
      ? t("ui.routePlan", { mode, pm: r.plan.model, pe: r.plan.effort, m: r.model, e: r.effort })
      : t("ui.routeSingle", { mode, tier: tierLabel(r.tier), m: r.model, e: r.effort });
    return r.score !== undefined ? head + t("ui.routeScore", { n: r.score }) : head;
  }

  function fmtTokens(n) {
    return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n);
  }

  function routeDetails(r) {
    return [...r.reasons, ...r.notes.map((n) => "⚠ " + n)].join("\n");
  }

  let workingTimer;
  let workingStart = 0;
  let activity = "";
  function renderWorking() {
    const s = Math.floor((Date.now() - workingStart) / 1000);
    const time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    $("working-text").textContent = t("ui.working", { activity, time });
  }

  let previewTimer;
  function requestPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      if (!input.value.trim() && !attachments.length) {
        preview.textContent = "";
        return;
      }
      const hasImage = attachments.some((a) => a.kind === "image");
      vscode.postMessage({ type: "preview", text: input.value, override: override.value, useSelection, hasImage });
    }, 250);
  }

  function noteError(text) {
    log.appendChild(el("div", "note error", text));
    scroll();
  }

  function renderAttachments() {
    attachBox.replaceChildren();
    for (const a of attachments) {
      const chip = el("span", "attachment");
      chip.title = a.path || a.name;
      if (a.kind === "image") {
        const img = /** @type {HTMLImageElement} */ (el("img"));
        img.src = a.dataUrl || a.thumb || "";
        img.alt = "";
        chip.appendChild(img);
      } else {
        chip.appendChild(el("span", "attachment-icon", "📄"));
      }
      chip.appendChild(el("span", "attachment-name", a.name.length > 24 ? a.name.slice(0, 23) + "…" : a.name));
      const x = el("button", "attachment-remove", "×");
      x.setAttribute("aria-label", t("ui.removeAttachment", { name: a.name }));
      x.addEventListener("click", () => {
        attachments = attachments.filter((b) => b.id !== a.id);
        renderAttachments();
        requestPreview();
      });
      chip.appendChild(x);
      attachBox.appendChild(chip);
    }
    attachBox.classList.toggle("hidden", attachments.length === 0);
  }

  /** Imagem da área de transferência ou arrastada sem caminho: entra como data URL, depois dos limites. */
  function addImageFile(file, name) {
    if (attachments.length >= MAX_ATTACHMENTS) return noteError(t("attach.tooMany", { n: MAX_ATTACHMENTS }));
    if (file.size <= 0) return noteError(t("attach.empty", { name }));
    if (file.size > MAX_IMAGE_BYTES) return noteError(t("attach.tooBig", { name, mb: MAX_IMAGE_BYTES / (1024 * 1024) }));
    const id = ++attachSeq;
    // Reserva o lugar já, para o limite contar imagens que ainda estão sendo lidas.
    attachments.push({ id, kind: "image", name, dataUrl: "" });
    const reader = new FileReader();
    reader.onload = () => {
      const item = attachments.find((a) => a.id === id);
      if (item && typeof reader.result === "string") item.dataUrl = reader.result;
      renderAttachments();
      requestPreview();
    };
    reader.onerror = () => {
      attachments = attachments.filter((a) => a.id !== id);
      renderAttachments();
    };
    reader.readAsDataURL(file);
  }

  /** pasted: o Chromium chama toda imagem colada de "image.png"; aqui ela ganha um número. */
  function addFiles(files, pasted = false) {
    for (const f of files) {
      if (IMAGE_TYPES.includes(f.type)) addImageFile(f, pasted || !f.name ? t("ui.pastedImage", { n: ++pastedSeq }) : f.name);
      else noteError(t("attach.unsupported", { name: f.name || "?" }));
    }
  }

  /** Acrescenta anexos respeitando o limite e sem repetir o mesmo arquivo; o que não couber gera aviso. */
  function pushAttachments(items) {
    for (const it of items) {
      if (it.path && attachments.some((a) => a.path === it.path)) {
        noteError(t("attach.duplicate", { name: it.name }));
        continue;
      }
      if (attachments.length >= MAX_ATTACHMENTS) {
        noteError(t("attach.tooMany", { n: MAX_ATTACHMENTS }));
        break;
      }
      attachments.push({ ...it, id: it.id ?? ++attachSeq });
    }
  }

  function send() {
    const text = input.value;
    if ((!text.trim() && !attachments.length) || busy) return;
    if (attachments.some((a) => a.kind === "image" && !a.path && !a.dataUrl)) return; // imagem ainda sendo lida
    const sent = attachments.map(({ kind, name, dataUrl, path }) => (path ? { kind, name, path } : { kind, name, dataUrl }));
    lastSent = { text, attachments };
    vscode.postMessage({ type: "send", text, override: override.value, useSelection, attachments: sent });
    input.value = "";
    attachments = [];
    renderAttachments();
    preview.replaceChildren();
  }

  // O mesmo botão envia e, durante um pedido, interrompe.
  sendBtn.addEventListener("click", () => (busy ? vscode.postMessage({ type: "interrupt" }) : send()));
  $("new").addEventListener("click", () => vscode.postMessage({ type: "newThread" }));
  $("history").addEventListener("click", () => vscode.postMessage({ type: "openHistory" }));
  input.addEventListener("input", requestPreview);
  input.addEventListener("keydown", (e) => {
    // Enter envia; Shift+Enter quebra a linha; durante a composição de IME (acentos), Enter não envia.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  $("cancel-wait").addEventListener("click", () => vscode.postMessage({ type: "cancelWaits" }));
  $("attach").addEventListener("click", () => vscode.postMessage({ type: "pickAttachments", count: attachments.length }));
  // Ctrl+V: imagens viram anexos; texto comum continua sendo colado normalmente.
  input.addEventListener("paste", (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    // Com texto na área de transferência (ex.: células do Excel, que também trazem uma imagem), é colagem de texto.
    if (e.clipboardData?.getData("text/plain")) return;
    const files = items.filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files, true);
  });
  const composer = /** @type {HTMLElement} */ (document.querySelector(".composer"));
  /** Só arquivos viram anexo; arrastar texto ou links continua funcionando como antes. */
  const hasFiles = (/** @type {DataTransfer | null} */ dt) =>
    !!dt && (Array.from(dt.types).includes("Files") || Array.from(dt.types).includes("text/uri-list"));
  composer.addEventListener("dragover", (e) => {
    if (hasFiles(e.dataTransfer)) e.preventDefault();
  });
  composer.addEventListener("drop", (e) => {
    const dt = e.dataTransfer;
    if (!hasFiles(dt) || !dt) return;
    const uriText = dt.getData("text/uri-list");
    if (uriText && !uriText.split(/\r?\n/).some((l) => l.startsWith("file:"))) return; // link da web: arrasto normal
    e.preventDefault();
    // Do Explorer do VS Code (segurando Shift) chegam URIs: o painel lê os arquivos pelo caminho.
    const uriList = dt.getData("text/uri-list");
    if (uriList) {
      const uris = uriList.split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
      vscode.postMessage({ type: "droppedUris", uris, count: attachments.length });
      return;
    }
    addFiles(Array.from(dt.files || []));
  });
  access.addEventListener("change", () => vscode.postMessage({ type: "setAccess", mode: access.value }));
  editorBtn.addEventListener("click", () => {
    useSelection = !useSelection;
    editorBtn.setAttribute("aria-pressed", String(useSelection));
    vscode.setState({ ...vscode.getState(), useSelection });
    requestPreview();
  });
  override.addEventListener("change", () => {
    vscode.setState({ ...vscode.getState(), override: override.value });
    requestPreview();
  });

  window.addEventListener("message", (event) => {
    const m = event.data;
    switch (m.type) {
      case "status": {
        // Pronto: só a bolinha, com a mensagem no tooltip. Nos outros estados, a mensagem por extenso.
        const ready = m.state === "ready";
        statusDot.classList.toggle("hidden", !ready);
        statusDot.title = ready ? m.message : "";
        // Leitores de tela não leem o title de um elemento sem texto.
        statusDot.setAttribute("aria-label", ready ? m.message : "");
        status.classList.toggle("hidden", ready);
        status.textContent = m.message;
        status.className = "status " + m.state + (ready ? " hidden" : "");
        statusActions.replaceChildren();
        for (const [i, a] of (m.actions || []).entries()) {
          const b = el("button", i === 0 ? "" : "secondary", a.label);
          b.addEventListener("click", () => vscode.postMessage({ type: a.type }));
          statusActions.appendChild(b);
        }
        if (m.state === "error" && !(m.actions || []).some((a) => a.type === "showLog")) {
          const link = el("a", "", t("ui.seeLog"));
          link.href = "#";
          link.addEventListener("click", () => vscode.postMessage({ type: "showLog" }));
          status.appendChild(link);
        }
        break;
      }
      case "access": {
        const custom = /** @type {HTMLOptionElement} */ (access.querySelector('option[value="custom"]'));
        custom.hidden = m.mode !== "custom";
        access.value = m.mode;
        break;
      }
      case "preview":
        // Avisos (troca de modelo = perda de cache, modelo indisponível) ficam visíveis, não só no tooltip.
        preview.replaceChildren(
          el("div", "", t("ui.willUse", { route: routeLabel(m.route) })),
          ...m.route.notes.map((n) => el("div", "warn", "⚠ " + n)),
        );
        preview.title = routeDetails(m.route);
        break;
      case "busy": {
        // O painel avisa "ocupado" ao preparar o envio e de novo quando o pedido abre: o relógio continua.
        const was = busy;
        busy = m.busy;
        sendBtn.textContent = busy ? "■" : "↑";
        sendBtn.title = busy ? t("ui.stop") : t("ui.sendTitle");
        sendBtn.setAttribute("aria-label", busy ? t("ui.stop") : t("ui.send"));
        sendBtn.classList.toggle("stop", busy);
        $("working").classList.toggle("hidden", !m.busy);
        clearInterval(workingTimer);
        if (m.busy) {
          if (!was) {
            workingStart = Date.now();
            activity = t("activity.starting");
          }
          renderWorking();
          workingTimer = setInterval(renderWorking, 1000);
        }
        break;
      }
      case "activity":
        activity = m.text;
        renderWorking();
        break;
      case "userMessage": {
        lastSent = null; // o pedido saiu
        const box = el("div", "msg user");
        box.appendChild(el("div", "text", m.text));
        if (m.selection) box.appendChild(el("div", "meta", t("ui.selection", { label: m.selection })));
        if (m.attachments?.length) box.appendChild(el("div", "meta", t("ui.attachedFiles", { names: m.attachments.join(", ") })));
        const badge = el("details", "route");
        badge.appendChild(el("summary", "", routeLabel(m.route)));
        badge.appendChild(el("pre", "", routeDetails(m.route)));
        box.appendChild(badge);
        log.appendChild(box);
        scroll();
        break;
      }
      case "agentDelta": {
        let e = agentEls.get(m.itemId);
        if (!e) {
          e = el("div", "msg agent");
          agentEls.set(m.itemId, e);
          log.appendChild(e);
        }
        e.textContent += m.delta;
        scroll();
        break;
      }
      case "agentDone": {
        let e = agentEls.get(m.itemId);
        if (!e) {
          e = el("div", "msg agent");
          agentEls.set(m.itemId, e);
          log.appendChild(e);
        }
        e.textContent = m.text;
        scroll();
        break;
      }
      case "tool": {
        let e = toolEls.get(m.itemId);
        if (!e) {
          e = el("details", "tool");
          toolEls.set(m.itemId, e);
          log.appendChild(e);
        }
        e.classList.toggle("failed", !!m.failed);
        e.replaceChildren(el("summary", "", `${m.title}${m.detail ? " — " + m.detail : ""}`));
        if (m.body) e.appendChild(el("pre", "", m.body));
        scroll();
        break;
      }
      case "note":
        log.appendChild(el("div", "note " + m.kind, m.text));
        scroll();
        break;
      case "systemMessage":
        log.appendChild(el("div", "msg system" + (m.marker === "resumed" ? " resumed-marker" : ""), m.text));
        scroll();
        break;
      case "limits": {
        // Quanto resta das janelas de uso (5h, 7d): barra de 6 blocos, amarela abaixo de 20%, vermelha abaixo de 10%.
        const box = $("limits");
        box.replaceChildren();
        for (const it of m.items || []) {
          const full = Math.round((it.leftPct / 100) * 6);
          const span = el("span", "limit " + it.level, `${it.label} ${"▓".repeat(full)}${"░".repeat(6 - full)} ${it.leftPct}%`);
          span.title = t("ui.limitTitle", { label: it.label, pct: it.leftPct, resets: it.resets || "?" });
          box.appendChild(span);
        }
        break;
      }
      case "floor": {
        const floor = $("floor");
        floor.textContent = t("ui.floor", { tier: tierLabel(m.tier) });
        floor.title = m.reasons.length ? m.reasons.join("\n") : t("ui.floorTip");
        floor.className = "floor chip " + m.tier;
        break;
      }
      case "usage":
        log.appendChild(
          el(
            "div",
            "usage",
            t("ui.usage", { model: m.model, calls: plural("ui.calls", m.calls), tokens: fmtTokens(m.total), pct: m.cachedPct }) +
              (m.sub ? t("ui.usageSubagents", { calls: plural("ui.subCalls", m.sub.calls), tokens: fmtTokens(m.sub.total) }) : ""),
          ),
        );
        scroll();
        break;
      case "planReady": {
        const box = el("div", "plan-actions");
        const run = el("button", "", t("ui.runPlan", { model: m.model, effort: m.effort }));
        const discard = el("button", "secondary", t("ui.discard"));
        run.addEventListener("click", () => {
          box.remove();
          vscode.postMessage({ type: "executePlan" });
        });
        discard.addEventListener("click", () => {
          box.remove();
          vscode.postMessage({ type: "discardPlan" });
        });
        box.append(run, discard);
        log.appendChild(box);
        scroll();
        break;
      }
      case "turnDone": {
        if (m.status !== "completed") {
          const box = el("div", "note error", m.status === "interrupted" ? t("ui.interrupted") : t("ui.failed", { error: m.error || m.status }));
          if (m.canEscalate) {
            const b = el("button", "", t("ui.retryUp", { tier: tierLabel(m.next) }));
            b.addEventListener("click", () => {
              b.remove();
              vscode.postMessage({ type: "escalate" });
            });
            box.appendChild(b);
          }
          log.appendChild(box);
        } else if (m.next) {
          const row = el("div", "after");
          const b = el("button", "link", t("ui.notGood", { tier: tierLabel(m.next) }));
          b.addEventListener("click", () => {
            row.remove();
            vscode.postMessage({ type: "escalate" });
          });
          row.appendChild(b);
          log.appendChild(row);
        }
        scroll();
        break;
      }
      case "waiting": {
        /** @type {string[]} */
        const commands = m.commands || [];
        waiting.classList.toggle("hidden", commands.length === 0);
        if (commands.length === 1) {
          const c = commands[0];
          waitingText.textContent = "⏳ " + t("ui.waiting.one", { command: c.length > 60 ? c.slice(0, 60) + "…" : c });
          waitingText.title = c;
        } else if (commands.length > 1) {
          waitingText.textContent = "⏳ " + t("ui.waiting.other", { n: commands.length });
          waitingText.title = commands.join("\n");
        }
        break;
      }
      case "backgroundNotify": {
        const box = el("div", "note info", m.text);
        if (m.details) box.appendChild(el("pre", "", m.details));
        // O botão some quando a continuação começa (backgroundNotifyDone), não no clique: com um pedido em andamento, ele continua valendo.
        const b = el("button", "notify-continue", t("ui.continue"));
        b.addEventListener("click", () => vscode.postMessage({ type: "continueBackground" }));
        box.appendChild(b);
        log.appendChild(box);
        scroll();
        break;
      }
      case "history": {
        // Mensagens de uma conversa retomada: no fim ao retomar, no começo ao carregar as anteriores.
        const frag = document.createDocumentFragment();
        for (const it of m.items || []) {
          if (it.kind === "user") {
            const box = el("div", "msg user past");
            box.appendChild(el("div", "text", it.text));
            frag.appendChild(box);
          } else {
            frag.appendChild(el("div", it.kind === "agent" ? "msg agent" : "msg system", it.text));
          }
        }
        // O botão entra ou sai antes de medir a altura, para a posição de leitura não pular.
        const before = log.scrollHeight;
        let more = /** @type {HTMLElement | null} */ (log.querySelector(".load-earlier"));
        if (m.more && !more) {
          more = el("button", "link load-earlier", t("ui.loadEarlier"));
          const btn = more;
          btn.addEventListener("click", () => {
            btn.remove();
            vscode.postMessage({ type: "historyMore" });
          });
          log.insertBefore(btn, log.firstChild);
        } else if (!m.more && more) {
          more.remove();
        }
        if (m.prepend) {
          // As mensagens anteriores entram logo abaixo da linha "Conversa retomada", acima das que já estavam.
          const marker = log.querySelector(".resumed-marker");
          const top = log.querySelector(".load-earlier");
          log.insertBefore(frag, marker ? marker.nextSibling : top ? top.nextSibling : log.firstChild);
          log.scrollTop += log.scrollHeight - before;
        } else {
          log.appendChild(frag);
          scroll();
        }
        break;
      }
      case "attachments":
        pushAttachments(m.items || []);
        renderAttachments();
        requestPreview();
        break;
      case "attachmentRejected":
        noteError(m.text);
        break;
      case "sendBlocked":
        // O pedido não saiu: devolve o texto e os anexos, sem apagar o que já foi digitado depois.
        if (lastSent) {
          if (!input.value) input.value = lastSent.text;
          const newer = attachments;
          attachments = [];
          pushAttachments([...lastSent.attachments, ...newer]);
          lastSent = null;
          renderAttachments();
          requestPreview();
        }
        break;
      case "backgroundNotifyDone":
        document.querySelectorAll(".notify-continue").forEach((b) => b.remove());
        break;
      case "reset":
        waiting.classList.add("hidden");
        log.replaceChildren();
        agentEls.clear();
        toolEls.clear();
        break;
    }
  });

  vscode.postMessage({ type: "ready" });
})();

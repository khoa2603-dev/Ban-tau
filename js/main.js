(function (global) {
  "use strict";

  const engine = global.GameEngine;
  const qStore = global.QuestionStore;
  const audio = global.NavalAudio;

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  let renderer = null;
  let editingQuestionId = null;
  let editorQuestionType = "mcq";
  let questionFilter = "all";
  let toastTimeout = null;
  let lastRafTs = null;
  let lastFocusedMathField = null;
  let cutInRemainingSec = 0;

  function triggerAnimeCutIn(teamIndex) {
    const overlay = $("anime-cutin-overlay");
    if (!overlay) return;
    const team = engine.teams[teamIndex];
    const teamName = team ? team.name : `Đội ${teamIndex}`;

    $("cutin-team-tag").textContent = `${teamName.toUpperCase()} • TUYỆT CHIÊU TỐI THƯỢNG`;
    overlay.classList.remove("hidden", "team1", "team2", "team3", "team4", "is-playing");
    overlay.classList.add(`team${teamIndex || 1}`);
    void overlay.offsetWidth; // force reflow to replay CSS keyframes smoothly
    overlay.classList.add("is-playing");
    cutInRemainingSec = motionEnabled ? 2.3 : 1.05;
  }

  function hideAnimeCutIn() {
    const overlay = $("anime-cutin-overlay");
    if (!overlay) return;
    cutInRemainingSec = 0;
    overlay.classList.add("hidden");
    overlay.classList.remove("is-playing");
  }

  const KATEX_DELIMITERS = [
    { left: "$$", right: "$$", display: true },
    { left: "\\[", right: "\\]", display: true },
    { left: "$", right: "$", display: false },
    { left: "\\(", right: "\\)", display: false }
  ];

  /** Safely render plain text, structured [TABLE] grids, and embedded KaTeX LaTeX delimiters. */
  function renderMathText(el, rawText) {
    if (!el) return;
    const text = String(rawText ?? "");
    el.innerHTML = "";

    const tablePattern = /\[TABLE\]([\s\S]*?)\[\/TABLE\]/g;
    if (!tablePattern.test(text)) {
      el.textContent = text;
    } else {
      tablePattern.lastIndex = 0;
      let cursor = 0;
      let match;
      while ((match = tablePattern.exec(text)) !== null) {
        const before = text.slice(cursor, match.index).trim();
        if (before) {
          const span = document.createElement("div");
          span.className = "q-prose-seg";
          span.textContent = before;
          el.appendChild(span);
        }

        const tableBody = match[1].trim();
        const rows = tableBody
          .split(/\r?\n/)
          .map((r) => r.trim())
          .filter(Boolean);
        if (rows.length > 0) {
          const table = document.createElement("table");
          table.className = "q-latex-table";
          const splitCells = (rowStr) =>
            typeof global.splitTopLevelPipes === "function"
              ? global.splitTopLevelPipes(rowStr)
              : rowStr.split("|").map((c) => c.trim());

          const thead = document.createElement("thead");
          const headTr = document.createElement("tr");
          splitCells(rows[0]).forEach((cellText) => {
            const th = document.createElement("th");
            th.textContent = cellText;
            headTr.appendChild(th);
          });
          thead.appendChild(headTr);
          table.appendChild(thead);

          if (rows.length > 1) {
            const tbody = document.createElement("tbody");
            rows.slice(1).forEach((rowLine) => {
              const tr = document.createElement("tr");
              splitCells(rowLine).forEach((cellText) => {
                const td = document.createElement("td");
                td.textContent = cellText;
                tr.appendChild(td);
              });
              tbody.appendChild(tr);
            });
            table.appendChild(tbody);
          }
          el.appendChild(table);
        }
        cursor = match.index + match[0].length;
      }

      const tail = text.slice(cursor).trim();
      if (tail) {
        const span = document.createElement("div");
        span.className = "q-prose-seg";
        span.textContent = tail;
        el.appendChild(span);
      }
    }

    if (text && typeof global.renderMathInElement === "function") {
      try {
        global.renderMathInElement(el, {
          delimiters: KATEX_DELIMITERS,
          throwOnError: false,
          strict: false
        });
      } catch {
        // Keep readable plain text if a partial or malformed expression cannot render
      }
    }
  }

  function updateQuestionLivePreview() {
    const box = $("q-live-preview");
    const promptEl = $("q-preview-prompt");
    const optsEl = $("q-preview-options");
    if (!box || !promptEl || !optsEl) return;

    const promptText = $("q-prompt-input").value.trim();
    const optTexts = editorQuestionType === "mcq" ? [0, 1, 2, 3].map((i) => $(`q-opt-${i}`).value.trim()) : [];
    const explainText = $("q-explain-input").value.trim();
    const hasContent = Boolean(promptText || optTexts.some(Boolean) || explainText);
    const hasLatex = /(\[TABLE\]|\$|\\\(|\\\[|\\frac|\\sqrt|\\int|\\sum|\\lim|\\begin|\\vec|\\pi|\\le|\\ge|\\neq|\^|_)/.test(
      `${promptText} ${optTexts.join(" ")} ${explainText}`
    );

    box.classList.toggle("hidden", !hasContent || !hasLatex);
    if (!hasContent || !hasLatex) return;

    renderMathText(promptEl, promptText || "(Chưa nhập nội dung câu hỏi)");
    optsEl.innerHTML = "";

    if (editorQuestionType === "mcq") {
      const letters = ["A", "B", "C", "D"];
      optTexts.forEach((txt, idx) => {
        if (!txt) return;
        const chip = document.createElement("div");
        chip.className = "q-preview-opt";
        chip.innerHTML = `<span class="q-preview-letter">${letters[idx]}</span><span class="q-preview-val"></span>`;
        renderMathText(chip.querySelector(".q-preview-val"), txt);
        optsEl.appendChild(chip);
      });
    }
  }

  function insertLatexSnippet(template) {
    const candidates = ["q-prompt-input", "q-opt-0", "q-opt-1", "q-opt-2", "q-opt-3", "q-explain-input"];
    const target =
      lastFocusedMathField && candidates.includes(lastFocusedMathField.id) && !lastFocusedMathField.closest(".hidden")
        ? lastFocusedMathField
        : $("q-prompt-input");

    if (!target) return;
    const start = Number.isInteger(target.selectionStart) ? target.selectionStart : target.value.length;
    const end = Number.isInteger(target.selectionEnd) ? target.selectionEnd : start;
    const selected = target.value.slice(start, end);

    // Avoid nesting duplicate $...$ if the cursor is already inside math mode
    let textToInsert = template;
    const before = target.value.slice(0, start);
    const insideInlineDollar = (before.match(/(^|[^\\])\$/g) || []).length % 2 === 1;
    if (insideInlineDollar && template.startsWith("$") && template.endsWith("$") && template !== "$|cursor|$" && template !== "$$|cursor|$$") {
      textToInsert = template.slice(1, -1);
    }

    const marker = "|cursor|";
    const markerIdx = textToInsert.indexOf(marker);
    let finalSnippet;
    let caretOffset;
    if (markerIdx !== -1) {
      finalSnippet = textToInsert.replace(marker, selected);
      caretOffset = selected ? markerIdx + selected.length : markerIdx;
    } else {
      finalSnippet = selected ? `${selected}${textToInsert}` : textToInsert;
      caretOffset = finalSnippet.length;
    }

    target.value = before + finalSnippet + target.value.slice(end);
    target.focus();
    const newCaret = start + caretOffset;
    target.setSelectionRange(newCaret, newCaret);
    updateQuestionLivePreview();
  }

  function formatTimeMMSS(secFloat) {
    const total = Math.max(0, Math.ceil(secFloat));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function getShipSilhouetteSVG(shipKey, length, teamIndex = 1) {
    const url = global.PixelSprites?.getShipThumbUrl(teamIndex, shipKey);
    if (url) {
      const widthPx = Math.max(32, length * 16);
      return `<img src="${url}" alt="" class="pixel-ship-thumb" style="width:${widthPx}px;height:16px;" />`;
    }
    return `<span>${length} ô</span>`;
  }

  // ---------------- HOST SETUP UI ----------------
  function initHostUI() {
    // Tabs
    $("tab-settings").addEventListener("click", () => switchHostTab("settings"));
    $("tab-questions").addEventListener("click", () => switchHostTab("questions"));

    // Team count & team names
    $("select-team-count")?.addEventListener("change", (e) => {
      const c = parseInt(e.target.value, 10);
      engine.config.teamCount = c === 4 ? 4 : c === 3 ? 3 : 2;
      $("host-teams-34-row")?.classList.toggle("hidden", engine.config.teamCount < 3);
      $("host-team4-group")?.classList.toggle("hidden", engine.config.teamCount < 4);
      updateHostSummary();
    });
    $("input-team1-name").addEventListener("input", (e) => {
      engine.config.team1Name = e.target.value;
      updateHostSummary();
    });
    $("input-team2-name").addEventListener("input", (e) => {
      engine.config.team2Name = e.target.value;
      updateHostSummary();
    });
    $("input-team3-name")?.addEventListener("input", (e) => {
      engine.config.team3Name = e.target.value;
      updateHostSummary();
    });
    $("input-team4-name")?.addEventListener("input", (e) => {
      engine.config.team4Name = e.target.value;
      updateHostSummary();
    });

    // Placement seconds presets & custom input
    const secInput = $("input-placement-seconds");
    document.querySelectorAll(".preset-chips .chip-btn[data-seconds]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = parseInt(btn.dataset.seconds, 10);
        secInput.value = val;
        engine.config.placementSeconds = val;
        syncTimerChips(val);
        updateHostSummary();
      });
    });

    secInput.addEventListener("input", () => {
      const val = parseInt(secInput.value, 10);
      if (Number.isFinite(val)) {
        engine.config.placementSeconds = Math.max(10, Math.min(300, val));
      }
      syncTimerChips(engine.config.placementSeconds);
      updateHostSummary();
    });

    // Per-question answer timer presets & custom input (default 30s)
    const qSecInput = $("input-question-seconds");
    document.querySelectorAll("#question-timer-chips .chip-btn[data-q-seconds]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = parseInt(btn.dataset.qSeconds, 10);
        if (qSecInput) qSecInput.value = val;
        engine.config.questionSeconds = val;
        syncQuestionTimerChips(val);
        updateHostSummary();
      });
    });

    qSecInput?.addEventListener("input", () => {
      const raw = parseInt(qSecInput.value, 10);
      if (Number.isFinite(raw)) {
        engine.config.questionSeconds = raw <= 0 ? 0 : Math.max(5, Math.min(300, raw));
      }
      syncQuestionTimerChips(engine.config.questionSeconds);
      updateHostSummary();
    });

    // Grid size & Fleet preset & Shot Mode & Match Timer
    $("select-grid-size").addEventListener("change", (e) => {
      const prevSize = engine.config.gridSize;
      const nextSize = parseInt(e.target.value, 10);
      engine.config.gridSize = nextSize;

      // Auto-select fast 1-period 20x20 configuration when teacher switches to 20x20
      if (nextSize === 20 && prevSize !== 20) {
        if (["standard", "balanced", "quick"].includes(engine.config.fleetPreset)) {
          engine.config.fleetPreset = "grand8";
          $("select-fleet-preset").value = "grand8";
        }
        if (engine.config.shotMode === "single") {
          engine.config.shotMode = "cross5";
          $("select-shot-mode").value = "cross5";
        }
        if (engine.config.hopeStarsPerTeam === 1) {
          engine.config.hopeStarsPerTeam = 2;
          $("select-hope-stars").value = "2";
        }
      } else if (nextSize !== 20 && prevSize === 20) {
        if (engine.config.fleetPreset === "grand8" || engine.config.fleetPreset === "mega10") {
          engine.config.fleetPreset = "standard";
          $("select-fleet-preset").value = "standard";
        }
        if (engine.config.shotMode === "cross5") {
          engine.config.shotMode = "single";
          $("select-shot-mode").value = "single";
        }
      }
      $("custom-fleet-box").classList.toggle("hidden", engine.config.fleetPreset !== "custom");
      renderCustomFleetControls();
      updateHostSummary();
    });

    $("select-fleet-preset").addEventListener("change", (e) => {
      engine.config.fleetPreset = e.target.value;
      $("custom-fleet-box").classList.toggle("hidden", e.target.value !== "custom");
      renderCustomFleetControls();
      updateHostSummary();
    });

    $("select-shot-mode").addEventListener("change", (e) => {
      engine.config.shotMode = e.target.value;
      updateHostSummary();
    });

    $("select-match-minutes").addEventListener("change", (e) => {
      engine.config.matchMinutes = parseInt(e.target.value, 10) || 0;
      updateHostSummary();
    });

    $("chk-shuffle-questions").addEventListener("change", (e) => {
      engine.config.shuffleQuestions = e.target.checked;
    });
    $("chk-show-explanation").addEventListener("change", (e) => {
      engine.config.showExplanation = e.target.checked;
    });
    $("select-steal-rule").addEventListener("change", (e) => {
      engine.config.stealRule = e.target.value;
    });
    $("select-hope-stars").addEventListener("change", (e) => {
      engine.config.hopeStarsPerTeam = parseInt(e.target.value, 10) || 0;
      updateHostSummary();
    });

    // Question filter
    document.querySelectorAll("[data-qfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        questionFilter = btn.dataset.qfilter;
        document.querySelectorAll("[data-qfilter]").forEach((b) => b.classList.toggle("active", b === btn));
        renderQuestionList();
      });
    });

    // Question editor type switch
    document.querySelectorAll("[data-qtype]").forEach((btn) => {
      btn.addEventListener("click", () => setEditorType(btn.dataset.qtype));
    });

    $("question-form").addEventListener("submit", handleQuestionFormSubmit);
    $("btn-cancel-edit").addEventListener("click", resetQuestionEditor);

    // Live LaTeX preview & quick formula toolbar in Host editor
    ["q-prompt-input", "q-opt-0", "q-opt-1", "q-opt-2", "q-opt-3", "q-explain-input"].forEach((id) => {
      const field = $(id);
      if (!field) return;
      field.addEventListener("focus", () => {
        lastFocusedMathField = field;
      });
      field.addEventListener("input", updateQuestionLivePreview);
    });
    document.querySelectorAll("#latex-toolbar .latex-chip[data-latex]").forEach((btn) => {
      btn.addEventListener("click", () => insertLatexSnippet(btn.dataset.latex));
    });

    const handleExamUpload = async (file, forceReplace = null) => {
      if (!file) return;
      const replace = forceReplace !== null ? forceReplace : Boolean($("chk-import-replace")?.checked);
      const includeEssay = Boolean($("chk-import-essay")?.checked);
      const statusPill = $("exam-upload-status");
      const quickStatus = $("host-quick-upload-status");

      try {
        const res = await qStore.importExamFile(file, { replace, includeEssay });
        if (res.error) {
          if (statusPill) {
            statusPill.textContent = res.error;
            statusPill.classList.remove("hidden");
            statusPill.classList.add("error");
          }
          if (quickStatus) quickStatus.textContent = `⚠ ${res.error}`;
          alert(res.error);
          return;
        }
        const { mcq = 0, tf = 0, short = 0 } = res.counts || {};
        const parts = [];
        if (mcq) parts.push(`${mcq} Trắc nghiệm`);
        if (tf) parts.push(`${tf} Đúng/Sai`);
        if (short) parts.push(`${short} Trả lời ngắn`);
        const msg = `✓ Đã tự tạo ${res.added} câu từ "${file.name}" (${parts.join(", ")})`;

        if (statusPill) {
          statusPill.textContent = msg;
          statusPill.classList.remove("hidden", "error");
        }
        if (quickStatus) quickStatus.textContent = msg;
        renderQuestionList();
        updateHostSummary();
      } catch (err) {
        const errMsg = `Không đọc được tệp "${file.name}": ${err?.message || "Lỗi định dạng"}`;
        if (statusPill) {
          statusPill.textContent = errMsg;
          statusPill.classList.remove("hidden");
          statusPill.classList.add("error");
        }
        if (quickStatus) quickStatus.textContent = errMsg;
      }
    };

    const bindDropzone = (el, forceReplace = null) => {
      if (!el) return;
      el.addEventListener("dragover", (e) => {
        e.preventDefault();
        el.classList.add("drag-over");
      });
      el.addEventListener("dragleave", () => el.classList.remove("drag-over"));
      el.addEventListener("drop", (e) => {
        e.preventDefault();
        el.classList.remove("drag-over");
        const f = e.dataTransfer?.files?.[0];
        if (f) handleExamUpload(f, forceReplace);
      });
    };
    bindDropzone($("exam-dropzone"));
    bindDropzone($("host-quick-upload"), true);

    $("input-quick-exam-file")?.addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (f) handleExamUpload(f, true);
      e.target.value = "";
    });
    $("input-exam-file")?.addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (f) handleExamUpload(f);
      e.target.value = "";
    });

    // Bulk import / Export / Reset
    $("btn-toggle-bulk").addEventListener("click", () => {
      $("bulk-import-box").classList.toggle("hidden");
    });
    $("btn-close-bulk").addEventListener("click", () => {
      $("bulk-import-box").classList.add("hidden");
    });
    $("btn-apply-bulk").addEventListener("click", () => {
      const replace = Boolean($("chk-import-replace")?.checked && /\\begin\{(?:cau|ex|bt)\}/.test($("bulk-import-text").value));
      const res = qStore.importFromInput($("bulk-import-text").value, {
        replace,
        includeEssay: Boolean($("chk-import-essay")?.checked)
      });
      if (res.error) {
        alert(res.error);
        return;
      }
      $("bulk-import-text").value = "";
      $("bulk-import-box").classList.add("hidden");
      renderQuestionList();
      updateHostSummary();
    });

    $("input-import-file").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) handleExamUpload(file);
      e.target.value = "";
    });

    $("btn-export-q").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(qStore.getAll(), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "ngan-hang-cau-hoi-ban-tau.json";
      a.click();
      URL.revokeObjectURL(url);
    });

    $("btn-reset-q").addEventListener("click", () => {
      qStore.resetDefaults();
      resetQuestionEditor();
      renderQuestionList();
      updateHostSummary();
    });

    // Create Match CTA
    $("btn-create-match").addEventListener("click", () => {
      const rawSec = parseInt(secInput.value, 10);
      engine.config.placementSeconds = Number.isFinite(rawSec) ? Math.max(10, Math.min(300, rawSec)) : 60;
      if (qSecInput) {
        const rawQSec = parseInt(qSecInput.value, 10);
        engine.config.questionSeconds = Number.isFinite(rawQSec) ? (rawQSec <= 0 ? 0 : Math.max(5, Math.min(300, rawQSec))) : 30;
      }
      const rawTeamCount = parseInt($("select-team-count")?.value || "2", 10);
      engine.config.teamCount = rawTeamCount === 4 ? 4 : rawTeamCount === 3 ? 3 : 2;
      engine.config.team1Name = $("input-team1-name").value.trim() || "Hạm Đội Đỏ";
      engine.config.team2Name = $("input-team2-name").value.trim() || "Hạm Đội Xanh";
      if ($("input-team3-name")) engine.config.team3Name = $("input-team3-name").value.trim() || "Hạm Đội Vàng";
      if ($("input-team4-name")) engine.config.team4Name = $("input-team4-name").value.trim() || "Hạm Đội Tím";

      const err = engine.validateSetup(qStore.getAll().length);
      const errBanner = $("host-error-banner");
      if (err) {
        errBanner.textContent = err;
        errBanner.classList.remove("hidden");
        return;
      }
      errBanner.classList.add("hidden");
      engine.startNewMatch(qStore.getAll());
    });

    renderCustomFleetControls();
    renderQuestionList();
    updateHostSummary();
  }

  function switchHostTab(tab) {
    const isSettings = tab === "settings";
    $("tab-settings").classList.toggle("active", isSettings);
    $("tab-settings").setAttribute("aria-selected", String(isSettings));
    $("tab-questions").classList.toggle("active", !isSettings);
    $("tab-questions").setAttribute("aria-selected", String(!isSettings));
    $("panel-settings").classList.toggle("active", isSettings);
    $("panel-questions").classList.toggle("active", !isSettings);
  }

  function syncTimerChips(val) {
    $("placement-seconds-badge").textContent = `${val} giây`;
    document.querySelectorAll(".preset-chips .chip-btn[data-seconds]").forEach((btn) => {
      btn.classList.toggle("active", parseInt(btn.dataset.seconds, 10) === val);
    });
  }

  function syncQuestionTimerChips(val) {
    const badge = $("question-seconds-badge");
    if (badge) {
      badge.textContent = val > 0 ? `${val} giây` : "Không giới hạn";
    }
    document.querySelectorAll("#question-timer-chips .chip-btn[data-q-seconds]").forEach((btn) => {
      btn.classList.toggle("active", parseInt(btn.dataset.qSeconds, 10) === val);
    });
  }

  function renderCustomFleetControls() {
    const box = $("custom-fleet-box");
    box.innerHTML = "";
    Object.values(global.SHIP_CATALOG).forEach((ship) => {
      const count = engine.config.customFleetCounts[ship.key] ?? 1;
      const item = document.createElement("div");
      item.className = "custom-ship-item";
      item.innerHTML = `
        <span><strong>${ship.name}</strong> (${ship.length} ô)</span>
        <span class="stepper">
          <button type="button" data-dec="${ship.key}" aria-label="Giảm ${ship.name}">-</button>
          <strong class="mono">${count}</strong>
          <button type="button" data-inc="${ship.key}" aria-label="Tăng ${ship.name}">+</button>
        </span>
      `;
      item.querySelector("[data-dec]").addEventListener("click", () => {
        engine.config.customFleetCounts[ship.key] = Math.max(0, count - 1);
        renderCustomFleetControls();
        updateHostSummary();
      });
      item.querySelector("[data-inc]").addEventListener("click", () => {
        engine.config.customFleetCounts[ship.key] = Math.min(5, count + 1);
        renderCustomFleetControls();
        updateHostSummary();
      });
      box.appendChild(item);
    });
  }

  function setEditorType(type) {
    editorQuestionType = type === "tf" ? "tf" : type === "short" ? "short" : "mcq";
    document.querySelectorAll("[data-qtype]").forEach((b) => b.classList.toggle("active", b.dataset.qtype === editorQuestionType));
    $("q-mcq-fields").classList.toggle("hidden", editorQuestionType !== "mcq");
    $("q-tf-fields").classList.toggle("hidden", editorQuestionType !== "tf");
    $("q-short-fields").classList.toggle("hidden", editorQuestionType !== "short");
    updateQuestionLivePreview();
  }

  function resetQuestionEditor() {
    editingQuestionId = null;
    $("q-form-title").textContent = "Thêm câu hỏi mới";
    $("btn-save-q").textContent = "Thêm câu hỏi";
    $("btn-cancel-edit").classList.add("hidden");
    $("q-prompt-input").value = "";
    $("q-explain-input").value = "";
    if ($("q-short-answer-input")) $("q-short-answer-input").value = "";
    [0, 1, 2, 3].forEach((i) => {
      $(`q-opt-${i}`).value = "";
    });
    document.querySelector('input[name="mcq-correct"][value="0"]').checked = true;
    document.querySelector('input[name="tf-correct"][value="0"]').checked = true;
    $("q-form-error").classList.add("hidden");
    setEditorType("mcq");
    updateQuestionLivePreview();
  }

  function handleQuestionFormSubmit(e) {
    e.preventDefault();
    const errEl = $("q-form-error");
    const prompt = $("q-prompt-input").value.trim();
    const explanation = $("q-explain-input").value.trim();

    if (!prompt) {
      errEl.textContent = "Vui lòng nhập nội dung câu hỏi.";
      errEl.classList.remove("hidden");
      return;
    }

    let payload;
    if (editorQuestionType === "tf") {
      const checked = document.querySelector('input[name="tf-correct"]:checked');
      payload = {
        type: "tf",
        prompt,
        options: ["Đúng", "Sai"],
        correctIndex: checked ? parseInt(checked.value, 10) : 0,
        explanation
      };
    } else if (editorQuestionType === "short") {
      const ans = $("q-short-answer-input")?.value.trim() || "";
      payload = {
        type: "short",
        prompt,
        answer: ans,
        options: [ans],
        correctIndex: 0,
        explanation
      };
    } else {
      const options = [0, 1, 2, 3].map((i) => $(`q-opt-${i}`).value.trim());
      if (options.some((o) => !o)) {
        errEl.textContent = "Câu trắc nghiệm cần nhập đầy đủ cả 4 đáp án A, B, C, D.";
        errEl.classList.remove("hidden");
        return;
      }
      const checked = document.querySelector('input[name="mcq-correct"]:checked');
      payload = {
        type: "mcq",
        prompt,
        options,
        correctIndex: checked ? parseInt(checked.value, 10) : 0,
        explanation
      };
    }

    errEl.classList.add("hidden");
    if (editingQuestionId) {
      qStore.update(editingQuestionId, payload);
    } else {
      qStore.add(payload);
    }
    resetQuestionEditor();
    renderQuestionList();
    updateHostSummary();
  }

  function renderQuestionList() {
    const all = qStore.getAll();
    $("tab-q-count").textContent = String(all.length);
    const listEl = $("question-list");
    listEl.innerHTML = "";

    const filtered = all.filter((q) => questionFilter === "all" || q.type === questionFilter);
    if (filtered.length === 0) {
      listEl.innerHTML = `<p class="helper-text">Chưa có câu hỏi nào trong mục này. Hãy thêm câu hỏi ở khung phía trên.</p>`;
      return;
    }

    filtered.forEach((q, idx) => {
      const item = document.createElement("div");
      item.className = "q-item";
      const typeLabel = q.type === "tf" ? "Đúng / Sai" : q.type === "short" ? "Trả lời ngắn" : "Trắc nghiệm";
      const ansLabel =
        q.type === "tf"
          ? `Đáp án: ${q.options[q.correctIndex]}`
          : q.type === "short"
          ? `Đáp án: ${q.answer || "(GV chấm miệng)"}`
          : `Đáp án ${["A", "B", "C", "D"][q.correctIndex]}: ${q.options[q.correctIndex]}`;

      item.innerHTML = `
        <div class="q-item-main">
          <div class="q-item-meta">
            <span class="q-badge ${q.type}">${typeLabel}</span>
            <span class="helper-text">#${idx + 1}</span>
          </div>
          <p class="q-item-prompt"></p>
          <div class="q-item-answer"></div>
        </div>
        <div class="q-item-actions">
          <button type="button" class="btn btn-outline btn-xs" data-edit="${q.id}">Sửa</button>
          <button type="button" class="btn btn-ghost btn-xs" data-del="${q.id}">Xóa</button>
        </div>
      `;
      renderMathText(item.querySelector(".q-item-prompt"), q.prompt);
      renderMathText(item.querySelector(".q-item-answer"), ansLabel);

      item.querySelector("[data-edit]").addEventListener("click", () => {
        editingQuestionId = q.id;
        $("q-form-title").textContent = "Chỉnh sửa câu hỏi";
        $("btn-save-q").textContent = "Lưu thay đổi";
        $("btn-cancel-edit").classList.remove("hidden");
        setEditorType(q.type);
        $("q-prompt-input").value = q.prompt;
        $("q-explain-input").value = q.explanation || "";
        if (q.type === "mcq") {
          q.options.forEach((opt, i) => {
            $(`q-opt-${i}`).value = opt;
          });
          document.querySelector(`input[name="mcq-correct"][value="${q.correctIndex}"]`).checked = true;
        } else if (q.type === "tf") {
          document.querySelector(`input[name="tf-correct"][value="${q.correctIndex}"]`).checked = true;
        } else if ($("q-short-answer-input")) {
          $("q-short-answer-input").value = q.answer || "";
        }
        updateQuestionLivePreview();
        $("q-prompt-input").focus();
      });

      item.querySelector("[data-del]").addEventListener("click", () => {
        qStore.remove(q.id);
        if (editingQuestionId === q.id) resetQuestionEditor();
        renderQuestionList();
        updateHostSummary();
      });

      listEl.appendChild(item);
    });
  }

  function updateHostSummary() {
    const teamCount = engine.getTeamCount();
    const activeNames = engine.getActiveTeamIndices().map((idx) => {
      const defName = global.TEAM_META?.[idx]?.defaultName || `Hạm Đội ${idx}`;
      return (engine.config[`team${idx}Name`] || "").trim() || defName;
    });
    const keys = engine.getFleetKeys();
    const totalCells = keys.reduce((s, k) => s + global.SHIP_CATALOG[k].length, 0);
    const qs = qStore.getAll();
    const mcqCount = qs.filter((q) => q.type === "mcq").length;
    const tfCount = qs.filter((q) => q.type === "tf").length;
    const shortCount = qs.filter((q) => q.type === "short").length;

    $("summary-teams").textContent = teamCount >= 3 ? `${teamCount} đội: ${activeNames.join(" • ")}` : `${activeNames[0]} vs ${activeNames[1]}`;
    const qTimeLabel = engine.config.questionSeconds > 0 ? `${engine.config.questionSeconds}s/câu` : "không giới hạn/câu";
    $("summary-timer").textContent = `${engine.config.placementSeconds}s xếp tàu • ${qTimeLabel}`;
    $("summary-fleet").textContent = `${engine.config.gridSize}×${engine.config.gridSize} • ${keys.length} tàu (${totalCells} ô)`;
    $("summary-questions").textContent =
      shortCount > 0 ? `${qs.length} câu (${mcqCount} TN, ${tfCount} Đ/S, ${shortCount} TL)` : `${qs.length} câu (${mcqCount} TN, ${tfCount} Đ/S)`;
    $("summary-hope-stars").textContent =
      engine.config.hopeStarsPerTeam > 0
        ? `${engine.config.hopeStarsPerTeam} lần / đội (Lựu đạn 3×3)`
        : "Đã tắt";
    const shotLabel =
      engine.config.shotMode === "cross5"
        ? "Chữ thập 5 ô"
        : engine.config.shotMode === "quad2x2"
        ? "Bom chùm 2×2"
        : "Đạn 1 ô";
    const timeLabel = engine.config.matchMinutes > 0 ? `${engine.config.matchMinutes} phút` : "Không giới hạn";
    if ($("summary-match-mode")) {
      $("summary-match-mode").textContent = `${shotLabel} • ${timeLabel}`;
    }
    $("tab-q-count").textContent = String(qs.length);
  }

  // ---------------- PLAY & BATTLE UI ----------------
  function initPlayUI() {
    // Top bar actions
    $("btn-rules").addEventListener("click", () => $("modal-rules").classList.remove("hidden"));
    $("btn-close-rules").addEventListener("click", () => $("modal-rules").classList.add("hidden"));
    $("modal-rules").addEventListener("click", (e) => {
      if (e.target === $("modal-rules")) $("modal-rules").classList.add("hidden");
    });

    $("btn-sound").addEventListener("click", () => {
      const next = !audio.enabled;
      audio.setEnabled(next);
      $("btn-sound").setAttribute("aria-pressed", String(next));
      $("icon-sound-on").classList.toggle("hidden", !next);
      $("icon-sound-off").classList.toggle("hidden", next);
      $("sound-label").textContent = next ? "Âm thanh" : "Đã tắt";
    });

    $("btn-fullscreen").addEventListener("click", toggleFullscreen);

    $("btn-motion-toggle").addEventListener("click", toggleMotion);

    $("btn-camera-mode").addEventListener("click", toggleCameraView);

    $("btn-back-host").addEventListener("click", () => {
      if (engine.screen === "host") return;
      if (engine.screen === "victory" || confirm("Quay về Bảng Host sẽ hủy trận đấu hiện tại. Tiếp tục?")) {
        renderer?.resetVisuals();
        engine.returnToHost();
      }
    });

    // Placement buttons
    $("btn-start-placement").addEventListener("click", () => engine.beginActivePlacement());
    $("btn-rotate-ship").addEventListener("click", () => engine.toggleOrientation());
    $("btn-random-fleet").addEventListener("click", () => engine.autoPlaceRemainingShips(engine.placement.teamIndex, true));
    $("btn-clear-fleet").addEventListener("click", () => engine.clearCurrentFleet());
    $("btn-confirm-placement").addEventListener("click", () => engine.confirmPlacement());
    $("btn-timeout-continue").addEventListener("click", () => engine.proceedAfterTimeout());

    // Battle question controls
    $("btn-accept-steal").addEventListener("click", () => engine.acceptSteal());
    $("btn-decline-steal").addEventListener("click", () => engine.declineSteal());
    $("btn-proceed-after-feedback").addEventListener("click", () => engine.proceedAfterFeedback());

    // Short-answer submission & teacher quick grading
    $("btn-submit-short")?.addEventListener("click", () => {
      engine.submitShortAnswer($("battle-short-input").value);
    });
    $("battle-short-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        engine.submitShortAnswer($("battle-short-input").value);
      }
    });
    $("btn-teacher-mark-correct")?.addEventListener("click", () => engine.submitTeacherVerdict(true));
    $("btn-teacher-mark-wrong")?.addEventListener("click", () => engine.submitTeacherVerdict(false));

    $("btn-peek-map").addEventListener("click", () => engine.toggleQuestionCollapsed(true));
    $("btn-toggle-question").addEventListener("click", () => engine.toggleQuestionCollapsed(false));
    [1, 2, 3, 4].forEach((idx) => {
      $(`btn-team${idx}-hope-star`)?.addEventListener("click", () => engine.activateHopeStar(idx));
    });
    $("anime-cutin-overlay").addEventListener("click", hideAnimeCutIn);

    // Victory controls
    $("btn-inspect-final-board").addEventListener("click", () => engine.toggleInspectFinalBoard(true));
    $("btn-reopen-victory").addEventListener("click", () => engine.toggleInspectFinalBoard(false));
    $("btn-play-again").addEventListener("click", () => {
      renderer?.resetVisuals();
      engine.startNewMatch(qStore.getAll());
    });
    $("btn-victory-host").addEventListener("click", () => {
      renderer?.resetVisuals();
      engine.returnToHost();
    });

    // Keyboard shortcuts
    global.addEventListener("keydown", (e) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;

      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if ((e.key === "v" || e.key === "V") && engine.screen !== "host") {
        e.preventDefault();
        toggleCameraView();
        return;
      }

      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        toggleMotion();
        return;
      }

      if ((e.key === "r" || e.key === "R") && engine.screen === "placement" && engine.subPhase === "placing") {
        e.preventDefault();
        engine.toggleOrientation();
        return;
      }

      if (engine.screen === "battle" && (engine.subPhase === "question" || engine.subPhase === "steal_question")) {
        const keyMap = { "1": 0, "2": 1, "3": 2, "4": 3, a: 0, b: 1, c: 2, d: 3 };
        const idx = keyMap[e.key.toLowerCase()];
        const q = engine.battle.currentQuestion;
        if (idx !== undefined && q && idx < q.options.length && !engine.battle.disabledIndices.includes(idx)) {
          e.preventDefault();
          engine.submitAnswer(idx);
        }
      }
    });
  }

  const MOTION_STORAGE_KEY = "hai_chien_motion_v1";
  let motionEnabled = true;

  try {
    const savedMotion = global.localStorage.getItem(MOTION_STORAGE_KEY);
    if (savedMotion === "false") motionEnabled = false;
  } catch {}

  function applyMotionUI() {
    $("btn-motion-toggle").setAttribute("aria-pressed", String(motionEnabled));
    $("motion-label").textContent = motionEnabled ? "Chuyển động: Bật" : "Chuyển động: Tắt";
    document.body.classList.toggle("reduced-fx", !motionEnabled);
    if (renderer) renderer.setMotionEnabled(motionEnabled);
  }

  function toggleMotion() {
    motionEnabled = !motionEnabled;
    try {
      global.localStorage.setItem(MOTION_STORAGE_KEY, String(motionEnabled));
    } catch {}
    applyMotionUI();
  }

  function toggleCameraView() {
    if (!renderer) return;
    const next = renderer.cameraMode === "3d" ? "top" : "3d";
    renderer.setCameraMode(next);
    $("camera-mode-label").textContent = next === "3d" ? "Góc nhìn: 3D" : "Góc nhìn: Từ trên";
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function showBattleToast(text, isSunk = false) {
    const toast = $("battle-event-toast");
    toast.textContent = text;
    toast.classList.toggle("sunk", isSunk);
    toast.classList.remove("hidden");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      toast.classList.add("hidden");
    }, isSunk ? 2600 : 1500);
  }

  function updateMatchTimerUI() {
    const matchTimerEl = $("battle-match-timer");
    if (!matchTimerEl) return;
    const mt = engine.battle.matchTimeLeft;
    if (mt !== null && engine.screen === "battle") {
      matchTimerEl.textContent = formatTimeMMSS(mt);
      matchTimerEl.classList.remove("hidden", "warning", "danger");
      if (mt <= 60) matchTimerEl.classList.add("danger");
      else if (mt <= 300) matchTimerEl.classList.add("warning");
    } else {
      matchTimerEl.classList.add("hidden");
    }
  }

  function updateQuestionTimerUI() {
    const pill = $("q-timer-pill");
    if (!pill) return;
    const qt = engine.battle.questionTimeLeft;
    if (qt === null || engine.screen !== "battle") {
      pill.classList.add("hidden");
      return;
    }
    const sec = Math.max(0, Math.ceil(qt));
    const activeCountdown = engine.subPhase === "question" || engine.subPhase === "steal_question";
    pill.textContent = `⏱ ${sec}s`;
    pill.classList.remove("hidden", "warning", "danger", "paused");
    if (!activeCountdown) {
      pill.classList.add("paused");
    } else if (sec <= 5) {
      pill.classList.add("danger");
    } else if (sec <= 10) {
      pill.classList.add("warning");
    }
  }

  function syncUI(eventName, detail) {
    if (eventName === "match_tick") {
      updateMatchTimerUI();
      return;
    }
    if (eventName === "question_tick") {
      updateQuestionTimerUI();
      return;
    }
    const isHost = engine.screen === "host";
    const isPlacement = engine.screen === "placement";
    const isBattle = engine.screen === "battle";
    const isVictory = engine.screen === "victory";

    $("screen-host").classList.toggle("hidden", !isHost);
    $("screen-play").classList.toggle("hidden", isHost);
    $("btn-back-host").classList.toggle("hidden", isHost);
    $("btn-camera-mode").classList.toggle("hidden", isHost);

    // Phase pill
    if (isHost) $("header-phase-badge").textContent = "Bảng điều khiển Host";
    else if (isPlacement) $("header-phase-badge").textContent = "Giai đoạn xếp tàu";
    else if (isBattle) $("header-phase-badge").textContent = "Giai đoạn đối kháng";
    else $("header-phase-badge").textContent = "Kết thúc trận đấu";

    // Placement UI
    $("placement-bar").classList.toggle("hidden", !isPlacement);
    $("placement-dock").classList.toggle("hidden", !isPlacement);
    $("placement-canvas-hint").classList.toggle("hidden", !(isPlacement && engine.subPhase === "placing"));
    $("placement-gate").classList.toggle("hidden", !(isPlacement && engine.subPhase === "gate"));
    $("placement-timeout-card").classList.toggle("hidden", !(isPlacement && engine.subPhase === "timeout_transition"));

    // Battle UI
    $("battle-scoreboard").classList.toggle("hidden", !(isBattle || isVictory));
    $("firing-banner").classList.toggle("hidden", !(isBattle && (engine.subPhase === "firing" || engine.subPhase === "shot_animating")));

    const showQuestionDeck =
      isBattle &&
      !engine.battle.questionCollapsed &&
      ["question", "steal_offer", "steal_question", "feedback_correct", "feedback_hope_wrong", "both_wrong"].includes(
        engine.subPhase
      );
    $("question-backdrop").classList.toggle("hidden", !showQuestionDeck);
    $("question-panel").classList.toggle("hidden", !showQuestionDeck);

    // Victory UI
    $("screen-victory").classList.toggle("hidden", !(isVictory && !engine.inspectingFinalBoard));
    $("victory-reopen-bar").classList.toggle("hidden", !(isVictory && engine.inspectingFinalBoard));

    if (isHost) {
      hideAnimeCutIn();
    }

    if (eventName === "hope_star_armed" && detail) {
      triggerAnimeCutIn(detail.teamIndex);
    }

    if (isPlacement) {
      syncPlacementDOM();
    }
    if (isBattle || isVictory) {
      syncBattleScoreboard();
    }
    if (isBattle) {
      syncBattleQuestionDOM();
      syncFiringBannerDOM();
    }
    if (isVictory) {
      syncVictoryDOM();
    }

    if (eventName === "battle_hit_result" && detail) {
      const shooterName = engine.teams[detail.shooterTeam].name;
      const elimText =
        detail.eliminatedTeam && !detail.matchOver
          ? ` — ☠️ ${engine.teams[detail.eliminatedTeam].name} ĐÃ BỊ LOẠI!`
          : "";
      if (detail.ammoType && detail.ammoType !== "single") {
        const weaponName =
          detail.ammoType === "cross5"
            ? "Pháo Chữ Thập"
            : detail.ammoType === "quad2x2"
            ? "Bom Chùm 2×2"
            : "Lựu đạn 3×3";
        if (detail.sunkShip) {
          showBattleToast(
            `NỔ TÀU! ${weaponName} của ${shooterName} trúng ${detail.hitCount} ô & đánh chìm ${detail.sunkShip.name}!${elimText}`,
            true
          );
        } else if (detail.hit) {
          showBattleToast(`BÙM! ${weaponName} của ${shooterName} trúng ${detail.hitCount} ô! Được bắn tiếp!${elimText}`, false);
        } else {
          showBattleToast(`${weaponName} nổ xuống biển trống! Đổi lượt.`, false);
        }
      } else if (detail.penaltyShot) {
        if (detail.sunkShip) {
          showBattleToast(`Bắn phạt ĐÁNH CHÌM ${detail.sunkShip.name}!${elimText}`, true);
        } else if (detail.hit) {
          showBattleToast(`Phát bắn phạt của ${shooterName} trúng tàu!`, false);
        } else {
          showBattleToast(`Phát bắn phạt trượt xuống biển!`, false);
        }
      } else if (detail.sunkShip) {
        showBattleToast(`NỔ TÀU! ${shooterName} đã đánh chìm ${detail.sunkShip.name}!${elimText}`, true);
      } else if (detail.hit) {
        showBattleToast(`Bắn trúng tàu! ${shooterName} được bắn tiếp!`, false);
      } else {
        showBattleToast(`Bắn trượt xuống biển! Đổi lượt.`, false);
      }
    }

    if (renderer && ["screen", "placement_start", "victory_inspect", "battle_firing", "battle_ui"].includes(eventName)) {
      renderer.resize();
    }
  }

  function syncPlacementDOM() {
    const team = engine.teams[engine.placement.teamIndex];
    const teamClass = `team${team.index}`;
    const totalTeams = engine.getTeamCount();

    // Gate copy
    const gateBadge = $("gate-team-badge");
    gateBadge.className = `gate-badge ${teamClass}`;
    gateBadge.textContent = `Đội ${team.index} / ${totalTeams}`;
    $("gate-title").textContent = `Lượt xếp tàu của ${team.name}`;
    $("gate-desc").innerHTML = `${
      totalTeams > 2 ? "Các đội khác" : "Đội còn lại"
    } vui lòng quay đi và không nhìn màn hình. Nhấn bắt đầu để chạy đồng hồ đếm ngược <strong>${engine.config.placementSeconds} giây</strong>.`;

    // Header bar
    const pill = $("placement-team-pill");
    pill.className = `team-pill ${teamClass}`;
    pill.textContent = `Lượt xếp tàu: ${team.name}`;
    const placedCount = team.ships.filter((s) => s.placed).length;
    $("placement-progress-text").textContent = `Đã xếp ${placedCount}/${team.ships.length} tàu`;

    // Timer clock
    const timerEl = $("placement-timer");
    timerEl.textContent = formatTimeMMSS(engine.placement.timeLeft);
    timerEl.classList.toggle("warning", engine.placement.timeLeft <= 15 && engine.placement.timeLeft > 8);
    timerEl.classList.toggle("danger", engine.placement.timeLeft <= 8);

    // Orientation label
    $("orient-label").textContent = engine.placement.orientation === "H" ? "Ngang" : "Dọc";

    // Ship dock list
    const listEl = $("ship-dock-list");
    listEl.innerHTML = "";
    team.ships.forEach((ship) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dock-ship-btn";
      if (ship.id === engine.placement.selectedShipId) btn.classList.add("selected");
      if (ship.placed) btn.classList.add("placed");

      btn.innerHTML = `
        <span class="dock-ship-meta">
          <span class="dock-ship-name">${ship.name} (${ship.length} ô)</span>
          <span class="dock-ship-status">${ship.placed ? "Đã đặt lên bản đồ" : "Chưa đặt"}</span>
        </span>
        <span class="dock-ship-silhouette">${getShipSilhouetteSVG(ship.key, ship.length, team.index)}</span>
      `;
      btn.addEventListener("click", () => {
        if (ship.placed) {
          engine.removeShipFromGrid(team.index, ship.id);
        }
        engine.selectShip(ship.id);
      });
      listEl.appendChild(btn);
    });

    const allPlaced = engine.allShipsPlaced(team.index);
    const confirmBtn = $("btn-confirm-placement");
    confirmBtn.disabled = !allPlaced;
    confirmBtn.textContent =
      team.index < engine.getTeamCount()
        ? `Hoàn tất & Chuyển sang Đội ${team.index + 1}`
        : "Hoàn tất & Bắt đầu chiến đấu";
  }

  function syncBattleScoreboard() {
    const teamCount = engine.getTeamCount();
    const sb = $("battle-scoreboard");
    sb.classList.toggle("mode-3teams", teamCount === 3);
    sb.classList.toggle("mode-4teams", teamCount === 4);
    $("screen-play").classList.toggle("is-multiteam", teamCount >= 3);
    $("screen-play").classList.toggle("is-3teams", teamCount === 3);
    $("screen-play").classList.toggle("is-4teams", teamCount === 4);

    [1, 2, 3, 4].forEach((idx) => {
      const cardEl = $(`team${idx}-score-card`);
      const t = engine.teams[idx];
      const showCard = idx <= teamCount && Boolean(t);
      if (cardEl) cardEl.classList.toggle("hidden", !showCard);
      if (!showCard) return;

      const alive = t.ships.filter((s) => !s.sunk).length;
      const isEliminated = Boolean(t.eliminated);
      cardEl.classList.toggle("eliminated", isEliminated);
      $(`battle-team${idx}-name`).textContent = t.name;
      $(`team${idx}-alive-badge`).textContent = isEliminated ? "ĐÃ BỊ LOẠI" : `${alive}/${t.ships.length} tàu`;
      $(`team${idx}-stats-line`).textContent = `Bắn trúng: ${t.hitsLanded} / ${t.shotsFired} phát • Đúng: ${t.questionsCorrect} câu`;

      const starBtn = $(`btn-team${idx}-hope-star`);
      const starCountEl = $(`team${idx}-star-count`);
      if (starBtn && starCountEl) {
        const showStarFeature = engine.config.hopeStarsPerTeam > 0 || t.hopeStarsLeft > 0 || t.hopeStarArmed;
        starBtn.classList.toggle("hidden", !showStarFeature || isEliminated || engine.screen === "victory");

        const isActiveHopeTurn =
          engine.screen === "battle" &&
          engine.battle.hopeStarActive &&
          engine.battle.questionOwnerTeam === idx &&
          ["question", "feedback_correct", "feedback_hope_wrong", "firing", "shot_animating"].includes(engine.subPhase);

        starBtn.classList.remove("armed", "active-turn", "empty");
        const labelEl = starBtn.querySelector(".star-btn-text");
        if (isActiveHopeTurn) {
          starBtn.classList.add("active-turn");
          starBtn.disabled = true;
          labelEl.textContent = engine.battle.ammoType === "grenade3x3" ? "Lựu đạn 3×3" : "Đang dùng ★";
          starCountEl.textContent = "ACTIVE";
        } else if (t.hopeStarArmed) {
          starBtn.classList.add("armed");
          starBtn.disabled = true;
          labelEl.textContent = "Đã bật lượt sau";
          starCountEl.textContent = "SẴN SÀNG";
        } else if (t.hopeStarsLeft > 0) {
          starBtn.disabled = false;
          labelEl.textContent = "Hi vọng";
          starCountEl.textContent = `×${t.hopeStarsLeft}`;
        } else {
          starBtn.classList.add("empty");
          starBtn.disabled = true;
          labelEl.textContent = "Hết sao";
          starCountEl.textContent = "×0";
        }
      }

      const activeTeam =
        engine.subPhase === "firing" || engine.subPhase === "shot_animating"
          ? engine.battle.shooterTeam
          : engine.battle.answeringTeam;
      cardEl.classList.toggle("active", engine.screen === "battle" && !isEliminated && activeTeam === idx);

      const pipsEl = $(`team${idx}-fleet-pips`);
      pipsEl.innerHTML = "";
      t.ships.forEach((s) => {
        const pip = document.createElement("span");
        pip.className = "ship-pip";
        if (s.sunk) pip.classList.add("sunk");
        // Hide partial hit progress until sunk so players cannot deduce ship length on hit
        pip.title = `${s.name} (${s.length} ô) — ${s.sunk ? "Đã chìm" : "Chưa bị đánh chìm"}`;
        pip.innerHTML = getShipSilhouetteSVG(s.key, s.length, idx);
        pipsEl.appendChild(pip);
      });
    });

    const activeIdx =
      engine.subPhase === "firing" || engine.subPhase === "shot_animating"
        ? engine.battle.shooterTeam
        : engine.battle.answeringTeam;
    const activeTeamObj = engine.teams[activeIdx || 1];
    const turnBadge = $("battle-turn-badge");
    turnBadge.className = `turn-badge team${activeIdx || 1}`;
    turnBadge.textContent = `Lượt: ${activeTeamObj.name}`;

    const subMap = {
      question: engine.battle.hopeStarActive
        ? `★ NGÔI SAO HI VỌNG — Câu #${engine.battle.roundNumber}`
        : `Đang trả lời câu hỏi #${engine.battle.roundNumber}`,
      steal_offer: "Cơ hội trả lời thay!",
      steal_question: `${activeTeamObj.name} đang trả lời thay`,
      feedback_correct:
        engine.battle.ammoType === "grenade3x3" ? "Mở khóa Lựu đạn 3×3!" : "Trả lời chính xác!",
      feedback_hope_wrong: "Sai Ngôi sao hi vọng — Phạt 1 phát!",
      both_wrong: "Cả hai đội đều chưa đúng",
      firing:
        engine.battle.ammoType === "grenade3x3"
          ? "💣 Đang ngắm thả Lựu đạn 3×3!"
          : engine.battle.penaltyShotsLeft > 0
          ? "⚡ Đang bắn phạt (1 phát thường)!"
          : "Đang ngắm bắn tàu đối phương",
      shot_animating: "Đang khai hỏa!",
      victory: "Trận đấu kết thúc!"
    };
    $("battle-substatus").textContent = subMap[engine.subPhase] || "";

    updateMatchTimerUI();

    const canShowToggle =
      engine.screen === "battle" &&
      ["question", "steal_offer", "steal_question", "feedback_correct", "feedback_hope_wrong", "both_wrong"].includes(
        engine.subPhase
      ) &&
      engine.battle.questionCollapsed;
    $("btn-toggle-question").classList.toggle("hidden", !canShowToggle);
  }

  function syncBattleQuestionDOM() {
    const q = engine.battle.currentQuestion;
    if (!q) return;

    const ansTeam = engine.teams[engine.battle.answeringTeam];
    const aliveOpponents = engine.getAliveOpponents(engine.battle.questionOwnerTeam);
    const firstOpp = engine.teams[aliveOpponents[0] || engine.getNextAliveTeam(engine.battle.questionOwnerTeam)];
    const badge = $("q-answering-badge");
    badge.className = `team-pill team${ansTeam.index}`;
    badge.textContent =
      engine.subPhase === "steal_question"
        ? `Trả lời thay: ${ansTeam.name}`
        : `Đội trả lời: ${ansTeam.name}`;

    const isHope = Boolean(engine.battle.hopeStarActive);
    $("question-panel").classList.toggle("hope-star-turn", isHope);
    $("q-hope-badge").classList.toggle("hidden", !isHope);

    $("q-type-badge").textContent = q.type === "tf" ? "Đúng / Sai" : q.type === "short" ? "Trả lời ngắn" : "Trắc nghiệm";
    $("q-number-badge").textContent = `Câu #${engine.battle.roundNumber}`;
    updateQuestionTimerUI();
    renderMathText($("battle-q-text"), q.prompt);

    const optsEl = $("battle-q-options");
    const shortBox = $("battle-short-box");
    const canAnswer = engine.subPhase === "question" || engine.subPhase === "steal_question";

    if (q.type === "short") {
      optsEl.classList.add("hidden");
      optsEl.innerHTML = "";
      if (shortBox) {
        shortBox.classList.remove("hidden");
        const inp = $("battle-short-input");
        const submitBtn = $("btn-submit-short");
        const gvOk = $("btn-teacher-mark-correct");
        const gvBad = $("btn-teacher-mark-wrong");
        const hasPresetAns = Boolean((q.answer || "").trim());
        inp.classList.toggle("hidden", !hasPresetAns);
        submitBtn.classList.toggle("hidden", !hasPresetAns);
        inp.disabled = !canAnswer;
        submitBtn.disabled = !canAnswer;
        if (gvOk) gvOk.disabled = !canAnswer;
        if (gvBad) gvBad.disabled = !canAnswer;
        if (canAnswer && hasPresetAns && engine.subPhase === "question" && document.activeElement !== inp) {
          inp.value = "";
        }
      }
    } else {
      optsEl.classList.remove("hidden");
      if (shortBox) shortBox.classList.add("hidden");
      optsEl.innerHTML = "";
      const letters = q.type === "tf" ? ["Đ", "S"] : ["A", "B", "C", "D"];

      q.options.forEach((optText, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "q-option-btn";

        const isWrongLocked = engine.battle.disabledIndices.includes(idx);
        const isCorrectReveal = engine.battle.chosenCorrectIndex === idx;

        if (isWrongLocked) btn.classList.add("wrong-locked");
        if (isCorrectReveal) btn.classList.add("correct-reveal");

        btn.disabled = !canAnswer || isWrongLocked;
        btn.innerHTML = `
          <span class="key-badge">${letters[idx]}</span>
          <span class="q-opt-content"></span>
        `;
        renderMathText(btn.querySelector(".q-opt-content"), optText);
        btn.addEventListener("click", () => engine.submitAnswer(idx));
        optsEl.appendChild(btn);
      });
    }

    // Steal bar (single button in 2-team mode, team-picker buttons when multiple rivals live)
    const isStealOffer = engine.subPhase === "steal_offer";
    $("steal-offer-bar").classList.toggle("hidden", !isStealOffer);
    if (isStealOffer) {
      $("steal-wrong-team").textContent = engine.teams[engine.battle.questionOwnerTeam].name;
      if ($("steal-reason-text")) {
        $("steal-reason-text").textContent = engine.battle.timedOut
          ? "đã hết giờ trả lời!"
          : "trả lời chưa chính xác!";
      }
      const choicesWrap = $("steal-team-choices");
      const acceptBtn = $("btn-accept-steal");
      const suffixEl = $("steal-prompt-suffix");
      if (aliveOpponents.length > 1) {
        $("steal-target-team").textContent = "Các đội còn lại";
        if (suffixEl) suffixEl.textContent = "— Đội nào muốn giành quyền trả lời thay?";
        acceptBtn.classList.add("hidden");
        choicesWrap.classList.remove("hidden");
        choicesWrap.innerHTML = "";
        aliveOpponents.forEach((oppIdx) => {
          const opp = engine.teams[oppIdx];
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `steal-choice-btn team${oppIdx}`;
          btn.dataset.stealTeam = String(oppIdx);
          btn.textContent = `${opp.name} trả lời thay`;
          btn.addEventListener("click", () => engine.acceptSteal(oppIdx));
          choicesWrap.appendChild(btn);
        });
      } else {
        $("steal-target-team").textContent = firstOpp.name;
        if (suffixEl) suffixEl.textContent = "có muốn giành quyền trả lời thay không?";
        choicesWrap.classList.add("hidden");
        choicesWrap.innerHTML = "";
        acceptBtn.classList.remove("hidden");
        acceptBtn.textContent = `${firstOpp.name} trả lời thay`;
      }
    }

    // Feedback bar
    const isFeedback =
      engine.subPhase === "feedback_correct" ||
      engine.subPhase === "feedback_hope_wrong" ||
      engine.subPhase === "both_wrong";
    const fbBar = $("question-feedback-bar");
    fbBar.classList.toggle("hidden", !isFeedback);
    if (isFeedback) {
      const isOk = engine.subPhase === "feedback_correct";
      fbBar.classList.toggle("is-wrong", !isOk);
      const ansText = q.type === "short" ? q.answer || "(GV chấm miệng)" : q.options[q.correctIndex];
      if (isOk) {
        $("feedback-headline").textContent =
          engine.battle.hopeStarResult === "correct_grenade"
            ? `XUẤT SẮC! ${ansTeam.name} kích hoạt LỰU ĐẠN NỔ CHÙM 3×3!`
            : `Chính xác! ${ansTeam.name} giành quyền bắn tàu!`;
      } else if (engine.subPhase === "feedback_hope_wrong") {
        const oppTeam = engine.teams[engine.battle.shooterTeam];
        const reasonPrefix = engine.battle.timedOut ? "Hết giờ" : "Sai";
        renderMathText(
          $("feedback-headline"),
          `${reasonPrefix} ở Ngôi Sao Hi Vọng! ${oppTeam.name} được bắn ngay 1 phát thường! (Đáp án: ${ansText})`
        );
      } else {
        const reasonText = engine.battle.timedOut
          ? "Hết thời gian trả lời thay"
          : "Cả hai đội đều chưa trả lời đúng";
        renderMathText(
          $("feedback-headline"),
          `${reasonText}. Đáp án đúng là: ${ansText}`
        );
      }
      renderMathText(
        $("feedback-detail"),
        engine.config.showExplanation && q.explanation ? q.explanation : ""
      );
      $("btn-proceed-after-feedback").textContent =
        engine.subPhase === "feedback_hope_wrong"
          ? "Vào bắn phạt (1 phát)"
          : engine.battle.ammoType === "grenade3x3"
          ? "Vào ném lựu đạn 3×3"
          : isOk
          ? "Vào ngắm bắn"
          : "Câu tiếp theo";
    }
  }

  function syncFiringBannerDOM() {
    if (engine.subPhase !== "firing" && engine.subPhase !== "shot_animating") return;
    const shooter = engine.teams[engine.battle.shooterTeam];
    const aliveOpps = engine.getAliveOpponents(shooter.index);
    const isMultiTarget = engine.getTeamCount() > 2 && aliveOpps.length > 1;
    const targetName = isMultiTarget ? "BẤT KỲ ĐỘI CÒN SỐNG nào" : engine.teams[aliveOpps[0] || 2].name;
    const ammo = engine.battle.ammoType || "single";
    const isArea = ammo !== "single";
    const isPenalty = engine.battle.penaltyShotsLeft > 0;

    const bannerEl = $("firing-banner");
    bannerEl.classList.toggle("grenade-mode", isArea);
    bannerEl.classList.toggle("penalty-mode", isPenalty);

    const teamDots = { 1: "#fb7185", 2: "#38bdf8", 3: "#fbbf24", 4: "#c084fc" };
    $("firing-banner-dot").style.background = isArea
      ? "#fde047"
      : isPenalty
      ? "#ef4444"
      : teamDots[shooter.index] || "#38bdf8";

    if (engine.subPhase === "shot_animating") {
      $("firing-banner-text").textContent = `${shooter.name} đang khai hỏa vào vùng biển đối phương...`;
    } else if (ammo === "grenade3x3") {
      $("firing-banner-text").textContent = `💣 LỰU ĐẠN 3×3! ${shooter.name} chọn tâm vụ nổ bên ${targetName} (nổ 3×3 ô)`;
    } else if (ammo === "cross5") {
      $("firing-banner-text").textContent = `✚ PHÁO CHỮ THẬP 5 Ô! ${shooter.name} chọn tâm bắn bên ${targetName}`;
    } else if (ammo === "quad2x2") {
      $("firing-banner-text").textContent = `❖ BOM CHÙM 2×2 (4 Ô)! ${shooter.name} chọn vị trí thả bên ${targetName}`;
    } else if (isPenalty) {
      $("firing-banner-text").textContent = `⚡ BẮN PHẠT! ${shooter.name} được bắn 1 phát thường vào vùng biển ${targetName}`;
    } else {
      $("firing-banner-text").textContent = `${shooter.name} chọn 1 ô bên ${targetName} để bắn (trúng được bắn tiếp)`;
    }

    const streakPill = $("firing-streak-pill");
    if (engine.battle.hitStreak > 0) {
      streakPill.textContent = `Trúng liên tiếp: ${engine.battle.hitStreak}`;
      streakPill.classList.remove("hidden");
    } else {
      streakPill.classList.add("hidden");
    }
  }

  function syncVictoryDOM() {
    if (!engine.winner) return;
    const winTeam = engine.teams[engine.winner];
    const teamCount = engine.getTeamCount();
    const firstLoser = engine.teams[engine.getActiveTeamIndices().find((idx) => idx !== engine.winner) || 2];

    $("victory-title").textContent = `${winTeam.name} giành chiến thắng!`;
    $("victory-subtitle").textContent =
      engine.winReason === "time_up"
        ? `Hết thời gian thi đấu (${engine.config.matchMinutes} phút)! ${winTeam.name} dẫn đầu về lực lượng hạm đội còn lại.`
        : teamCount >= 3
        ? `${winTeam.name} là hạm đội sống sót cuối cùng trên đại dương!`
        : `Toàn bộ ${firstLoser.ships.length} tàu chiến của ${firstLoser.name} đã bị đánh chìm.`;

    const statsGrid = $("victory-stats-grid");
    statsGrid.classList.toggle("cols-3", teamCount === 3);
    document.querySelector(".victory-card")?.classList.toggle("wide-3teams", teamCount === 3);
    statsGrid.innerHTML = "";
    engine.getActiveTeamIndices().forEach((idx) => {
      const t = engine.teams[idx];
      if (!t) return;
      const alive = t.ships.filter((s) => !s.sunk).length;
      const acc = t.shotsFired > 0 ? Math.round((t.hitsLanded / t.shotsFired) * 100) : 0;
      const statusTag = t.index === engine.winner ? "(Thắng)" : t.eliminated ? "(Bị loại)" : "";
      const card = document.createElement("div");
      card.className = `v-stat-card team${t.index}`;
      if (t.eliminated) card.classList.add("eliminated");
      card.innerHTML = `
        <h4>${t.name} ${statusTag}</h4>
        <p>Tàu còn lại: <strong>${alive}/${t.ships.length}</strong></p>
        <p>Phát bắn trúng: <strong>${t.hitsLanded}/${t.shotsFired}</strong> (${acc}%)</p>
        <p>Câu trả lời đúng: <strong>${t.questionsCorrect}</strong> (Cướp lượt: ${t.stealsWon})</p>
      `;
      statsGrid.appendChild(card);
    });
  }

  // ---------------- GAME LOOP & TEST HOOKS ----------------
  function stepCutInTimer(dt) {
    if (cutInRemainingSec > 0) {
      cutInRemainingSec = Math.max(0, cutInRemainingSec - dt);
      if (cutInRemainingSec === 0) {
        hideAnimeCutIn();
      }
    }
  }

  function animationLoop(ts) {
    if (lastRafTs === null) lastRafTs = ts;
    const dt = Math.min(0.1, Math.max(0, (ts - lastRafTs) / 1000));
    lastRafTs = ts;

    stepCutInTimer(dt);
    engine.stepSimulation(dt);
    if (renderer) {
      renderer.update(dt);
      renderer.render();
    }
    global.requestAnimationFrame(animationLoop);
  }

  global.render_game_to_text = () => engine.toTextState();
  global.advanceTime = (ms) => {
    const stepMs = 1000 / 60;
    const steps = Math.max(1, Math.round(ms / stepMs));
    const dt = ms / steps / 1000;
    for (let i = 0; i < steps; i++) {
      stepCutInTimer(dt);
      engine.stepSimulation(dt);
      if (renderer) renderer.update(dt);
    }
    if (renderer) renderer.render();
  };

  function bootstrap() {
    initHostUI();
    initPlayUI();
    renderer = new global.ThreeNavalArena($("game-canvas"), engine);
    applyMotionUI();
    engine.onChange((ev, detail) => syncUI(ev, detail));
    syncUI("init");
    global.requestAnimationFrame(animationLoop);
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})(window);

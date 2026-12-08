(function (global) {
  "use strict";

  const STORAGE_KEY = "hai_chien_tri_thuc_questions_v1";

  const DEFAULT_QUESTIONS = [
    {
      id: "q-def-1",
      type: "mcq",
      prompt: "Hành tinh nào lớn nhất trong Hệ Mặt Trời?",
      options: ["Sao Thổ", "Sao Mộc", "Sao Thiên Vương", "Trái Đất"],
      correctIndex: 1,
      explanation: "Sao Mộc (Jupiter) là hành tinh khí khổng lồ lớn nhất Hệ Mặt Trời."
    },
    {
      id: "q-def-2",
      type: "tf",
      prompt: "Đúng hay Sai: Nước tinh khiết sôi ở 100°C tại áp suất tiêu chuẩn (1 atm).",
      options: ["Đúng", "Sai"],
      correctIndex: 0,
      explanation: "Ở áp suất khí quyển tiêu chuẩn 1 atm, nhiệt độ sôi của nước là 100°C."
    },
    {
      id: "q-def-3",
      type: "mcq",
      prompt: "Chiến thắng Bạch Đằng năm 938 đánh dấu sự kiện lịch sử nào?",
      options: [
        "Ngô Quyền đánh tan quân Nam Hán, chấm dứt Bắc thuộc",
        "Lý Thường Kiệt đánh bại quân Tống",
        "Trần Hưng Đạo thắng quân Nguyên Mông lần 3",
        "Quang Trung đại phá quân Thanh"
      ],
      correctIndex: 0,
      explanation: "Năm 938, Ngô Quyền dùng trận địa cọc ngầm trên sông Bạch Đằng đánh bại quân Nam Hán."
    },
    {
      id: "q-def-4",
      type: "tf",
      prompt: "Đúng hay Sai: Với mọi số thực $a > 0$, ta luôn có $\\sqrt{a^2} = a$.",
      options: ["Đúng", "Sai"],
      correctIndex: 0,
      explanation: "Vì $a > 0$ nên $|a| = a$, suy ra $\\sqrt{a^2} = |a| = a$."
    },
    {
      id: "q-def-5",
      type: "mcq",
      prompt: "Đại dương nào có diện tích lớn nhất trên Trái Đất?",
      options: ["Đại Tây Dương", "Ấn Độ Dương", "Thái Bình Dương", "Bắc Băng Dương"],
      correctIndex: 2,
      explanation: "Thái Bình Dương chiếm khoảng 1/3 diện tích bề mặt Trái Đất."
    },
    {
      id: "q-def-6",
      type: "mcq",
      prompt: "Giá trị của tích phân $I = \\int_{0}^{1} 2x\\,dx$ bằng bao nhiêu?",
      options: ["$0$", "$1$", "$2$", "$\\frac{1}{2}$"],
      correctIndex: 1,
      explanation: "$I = \\left. x^2 \\right|_{0}^{1} = 1^2 - 0^2 = 1$."
    },
    {
      id: "q-def-7",
      type: "tf",
      prompt: "Đúng hay Sai: Âm thanh truyền trong chân không nhanh hơn trong không khí.",
      options: ["Đúng", "Sai"],
      correctIndex: 1,
      explanation: "Âm thanh là sóng cơ học nên không thể truyền qua môi trường chân không."
    },
    {
      id: "q-def-8",
      type: "mcq",
      prompt: "Cho tam giác $ABC$ có $\\widehat{A} = 50^{\\circ}$ và $\\widehat{B} = 60^{\\circ}$. Số đo góc $\\widehat{C}$ là:",
      options: ["$60^{\\circ}$", "$70^{\\circ}$", "$80^{\\circ}$", "$90^{\\circ}$"],
      correctIndex: 1,
      explanation: "Trong tam giác phẳng, $\\widehat{A} + \\widehat{B} + \\widehat{C} = 180^{\\circ} \\Rightarrow \\widehat{C} = 70^{\\circ}$."
    },
    {
      id: "q-def-9",
      type: "tf",
      prompt: "Đúng hay Sai: Cây xanh quang hợp ban ngày hấp thụ $\\text{CO}_2$ và giải phóng khí $\\text{O}_2$.",
      options: ["Đúng", "Sai"],
      correctIndex: 0,
      explanation: "Quang hợp dùng năng lượng ánh sáng tổng hợp chất hữu cơ từ $\\text{CO}_2$, $\\text{H}_2\\text{O}$ và nhả khí $\\text{O}_2$."
    },
    {
      id: "q-def-10",
      type: "mcq",
      prompt: "Ký hiệu hóa học của nguyên tố Vàng là gì?",
      options: ["Ag", "Fe", "Au", "Cu"],
      correctIndex: 2,
      explanation: "Vàng có ký hiệu hóa học là $\\text{Au}$ (từ tiếng Latinh Aurum)."
    },
    {
      id: "q-def-11",
      type: "mcq",
      prompt: "Vịnh Hạ Long thuộc tỉnh nào của Việt Nam?",
      options: ["Hải Phòng", "Quảng Ninh", "Thanh Hóa", "Ninh Bình"],
      correctIndex: 1,
      explanation: "Vịnh Hạ Long là di sản thiên nhiên thế giới thuộc tỉnh Quảng Ninh."
    },
    {
      id: "q-def-12",
      type: "tf",
      prompt: "Đúng hay Sai: Cá voi là một loài cá đẻ trứng sống ở biển sâu.",
      options: ["Đúng", "Sai"],
      correctIndex: 1,
      explanation: "Cá voi là động vật có vú (thú biển), hô hấp bằng phổi và đẻ con."
    },
    {
      id: "q-def-13",
      type: "mcq",
      prompt: "Tập nghiệm của phương trình bậc hai $x^2 - 5x + 6 = 0$ là:",
      options: ["$S = \\{1;\\, 6\\}$", "$S = \\{2;\\, 3\\}$", "$S = \\{-2;\\, -3\\}$", "$S = \\left\\{\\frac{5}{2}\\right\\}$"],
      correctIndex: 1,
      explanation: "Vì $\\Delta = (-5)^2 - 4 \\cdot 1 \\cdot 6 = 1 > 0$, phương trình có hai nghiệm $x = 2$ và $x = 3$."
    },
    {
      id: "q-def-14",
      type: "tf",
      prompt: "Đúng hay Sai: Thủ đô của nước Pháp là thành phố Paris.",
      options: ["Đúng", "Sai"],
      correctIndex: 0,
      explanation: "Paris là thủ đô và thành phố đông dân nhất của nước Pháp."
    }
  ];

  /** Split by `|` while ignoring pipes inside LaTeX math delimiters ($...$, $$...$$, \(...\), \[...\]). */
  function splitTopLevelPipes(str) {
    const parts = [];
    let current = "";
    let dollarMode = 0; // 0 = outside, 1 = $, 2 = $$
    let inParen = false;
    let inBracket = false;

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === "\\" && i + 1 < str.length) {
        const next = str[i + 1];
        if (next === "(" && dollarMode === 0) inParen = true;
        else if (next === ")" && dollarMode === 0) inParen = false;
        else if (next === "[" && dollarMode === 0) inBracket = true;
        else if (next === "]" && dollarMode === 0) inBracket = false;
        current += ch + next;
        i++;
        continue;
      }

      if (ch === "$" && !inParen && !inBracket) {
        if (str[i + 1] === "$") {
          if (dollarMode === 0) dollarMode = 2;
          else if (dollarMode === 2) dollarMode = 0;
          current += "$$";
          i++;
          continue;
        }
        if (dollarMode === 0) dollarMode = 1;
        else if (dollarMode === 1) dollarMode = 0;
        current += "$";
        continue;
      }

      if (ch === "|" && dollarMode === 0 && !inParen && !inBracket) {
        const trimmed = current.trim();
        if (trimmed) parts.push(trimmed);
        current = "";
        continue;
      }

      current += ch;
    }

    const tail = current.trim();
    if (tail) parts.push(tail);
    return parts;
  }

  function cloneDefaults() {
    return DEFAULT_QUESTIONS.map((q) => ({
      ...q,
      options: [...q.options]
    }));
  }

  function sanitizeQuestion(raw, fallbackIdx = 0) {
    if (!raw || typeof raw !== "object") return null;
    const prompt = String(raw.prompt || "").trim();
    if (!prompt) return null;

    const type = raw.type === "tf" ? "tf" : raw.type === "short" ? "short" : "mcq";
    let options = Array.isArray(raw.options) ? raw.options.map((o) => String(o || "").trim()) : [];
    let answer = String(raw.answer ?? "").trim();

    if (type === "tf") {
      options = ["Đúng", "Sai"];
    } else if (type === "short") {
      if (!answer && options[0]) answer = options[0];
      options = answer ? [answer] : [""];
    } else {
      options = options.slice(0, 4);
      while (options.length < 4) options.push("");
      if (options.some((o) => !o)) return null;
    }

    let correctIndex = Number.isInteger(raw.correctIndex) ? raw.correctIndex : 0;
    if (correctIndex < 0 || correctIndex >= options.length) correctIndex = 0;

    return {
      id: raw.id ? String(raw.id) : `q-${Date.now()}-${fallbackIdx}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      prompt,
      options,
      answer,
      correctIndex,
      explanation: String(raw.explanation || "").trim()
    };
  }

  function summarizeCounts(list) {
    return {
      mcq: list.filter((q) => q.type === "mcq").length,
      tf: list.filter((q) => q.type === "tf").length,
      short: list.filter((q) => q.type === "short").length
    };
  }

  class QuestionStore {
    constructor() {
      this.questions = this.load();
    }

    load() {
      try {
        const raw = global.localStorage.getItem(STORAGE_KEY);
        if (!raw) return cloneDefaults();
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) return cloneDefaults();
        const clean = parsed.map((q, i) => sanitizeQuestion(q, i)).filter(Boolean);
        return clean.length > 0 ? clean : cloneDefaults();
      } catch {
        return cloneDefaults();
      }
    }

    save() {
      try {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.questions));
      } catch {
        // Ignore storage quota errors
      }
    }

    getAll() {
      return this.questions;
    }

    resetDefaults() {
      this.questions = cloneDefaults();
      this.save();
      return this.questions;
    }

    add(question) {
      const clean = sanitizeQuestion(question, this.questions.length);
      if (!clean) return null;
      this.questions.push(clean);
      this.save();
      return clean;
    }

    update(id, patch) {
      const idx = this.questions.findIndex((q) => q.id === id);
      if (idx === -1) return null;
      const merged = sanitizeQuestion({ ...this.questions[idx], ...patch, id }, idx);
      if (!merged) return null;
      this.questions[idx] = merged;
      this.save();
      return merged;
    }

    remove(id) {
      this.questions = this.questions.filter((q) => q.id !== id);
      this.save();
    }

    _commitImported(rawQuestions, options = {}, format = "import") {
      const clean = rawQuestions.map((q, i) => sanitizeQuestion({ ...q, id: null }, i)).filter(Boolean);
      if (clean.length === 0) {
        return { added: 0, error: "Không trích xuất được câu hỏi hợp lệ nào từ dữ liệu." };
      }
      if (options.replace) {
        this.questions = clean;
      } else {
        this.questions.push(...clean);
      }
      this.save();
      return {
        added: clean.length,
        replaced: Boolean(options.replace),
        counts: summarizeCounts(clean),
        format,
        error: null
      };
    }

    async importExamFile(file, options = {}) {
      if (!file) return { added: 0, error: "Chưa chọn tệp đề." };
      if (global.ExamParser?.parseExamFile) {
        const res = await global.ExamParser.parseExamFile(file, options);
        if (res.error) return { added: 0, error: res.error };
        if (res.questions.length > 0) {
          return this._commitImported(res.questions, options, res.format);
        }
        // Fallback if plain .txt uses [TN]/[ĐS] shorthand format
        const rawText = await file.text();
        return this.importFromInput(rawText, options);
      }
      const rawText = await file.text();
      return this.importFromInput(rawText, options);
    }

    importFromInput(text, options = {}) {
      const trimmed = String(text || "").trim();
      if (!trimmed) return { added: 0, error: "Chưa có nội dung để nhập." };

      // 1. Auto-detect LaTeX (.tex), JSON, or Word/Plain Exam format via ExamParser
      if (global.ExamParser?.parseExamText) {
        const parsedRes = global.ExamParser.parseExamText(trimmed, options);
        if (parsedRes.error) return { added: 0, error: parsedRes.error };
        if (parsedRes.questions.length > 0) {
          return this._commitImported(parsedRes.questions, options, parsedRes.format);
        }
      }

      // 2. Fallback JSON
      if (trimmed.startsWith("{") || (trimmed.startsWith("[") && !/^\[(TN|MCQ|ĐS|DS|TF|TL|SHORT)\]/i.test(trimmed))) {
        try {
          const parsed = JSON.parse(trimmed);
          const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.questions) ? parsed.questions : [];
          return this._commitImported(arr, options, "json");
        } catch {
          return { added: 0, error: "Cú pháp JSON không hợp lệ." };
        }
      }

      // 3. Parse line-by-line shorthand format:
      // [TN] Prompt | OptA* | OptB | OptC | OptD
      // [ĐS] Prompt | Đúng* | Sai
      // [TL] Prompt | Answer
      const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const addedList = [];

      lines.forEach((line, lineIdx) => {
        let type = "mcq";
        let content = line;
        if (/^\[(ĐS|DS|TF)\]/i.test(content)) {
          type = "tf";
          content = content.replace(/^\[(ĐS|DS|TF)\]\s*/i, "");
        } else if (/^\[(TL|SHORT)\]/i.test(content)) {
          type = "short";
          content = content.replace(/^\[(TL|SHORT)\]\s*/i, "");
        } else if (/^\[(TN|MCQ)\]/i.test(content)) {
          type = "mcq";
          content = content.replace(/^\[(TN|MCQ)\]\s*/i, "");
        }

        const parts = splitTopLevelPipes(content);
        if (parts.length < 2) return;
        const prompt = parts[0];
        const rawOpts = parts.slice(1);

        if (rawOpts.length === 1 && type !== "mcq") {
          type = "short";
        } else if (rawOpts.length === 2 && type !== "mcq" && type !== "short") {
          type = "tf";
        }

        if (type === "short") {
          const ans = rawOpts[0].replace(/\*$/, "").trim();
          const clean = sanitizeQuestion({ type: "short", prompt, answer: ans, options: [ans], correctIndex: 0 }, lineIdx);
          if (clean) addedList.push(clean);
        } else if (type === "tf") {
          let correctIndex = 0;
          if (rawOpts[1] && rawOpts[1].includes("*")) {
            correctIndex = 1;
          } else if (rawOpts[0] && /sai/i.test(rawOpts[0]) && rawOpts[0].includes("*")) {
            correctIndex = 1;
          }
          const clean = sanitizeQuestion({ type: "tf", prompt, options: ["Đúng", "Sai"], correctIndex }, lineIdx);
          if (clean) addedList.push(clean);
        } else {
          if (rawOpts.length < 4) return;
          let correctIndex = 0;
          const opts = rawOpts.slice(0, 4).map((opt, idx) => {
            if (opt.endsWith("*")) {
              correctIndex = idx;
              return opt.slice(0, -1).trim();
            }
            return opt;
          });
          const clean = sanitizeQuestion({ type: "mcq", prompt, options: opts, correctIndex }, lineIdx);
          if (clean) addedList.push(clean);
        }
      });

      if (addedList.length === 0) {
        return {
          added: 0,
          error: "Không đọc được câu hỏi nào. Hãy chọn tệp đề (.tex / .docx / .txt / .json) hoặc tách bằng dấu | và *."
        };
      }

      return this._commitImported(addedList, options, "shorthand");
    }
  }

  global.splitTopLevelPipes = splitTopLevelPipes;
  global.QuestionStore = new QuestionStore();
})(window);

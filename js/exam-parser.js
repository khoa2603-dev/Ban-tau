(function (global) {
  "use strict";

  // ---------------- LOW-LEVEL LATEX SCANNER ----------------
  function stripTexComments(src) {
    const cleanSrc = String(src || "").replace(/\r\n/g, "\n");
    const out = [];
    let escaped = false;
    for (let i = 0; i < cleanSrc.length; i++) {
      const ch = cleanSrc[i];
      if (ch === "\\" && !escaped) {
        escaped = true;
        out.push(ch);
        continue;
      }
      if (ch === "%" && !escaped) {
        while (i < cleanSrc.length && cleanSrc[i] !== "\n") i++;
        if (i < cleanSrc.length) out.push("\n");
        escaped = false;
        continue;
      }
      escaped = false;
      out.push(ch);
    }
    return out.join("");
  }

  function skipWs(str, i) {
    while (i < str.length && /\s/.test(str[i])) i++;
    return i;
  }

  /** Read balanced {...} or [...] starting at openIdx. */
  function readBalancedGroup(str, openIdx, openCh = "{", closeCh = "}") {
    if (openIdx >= str.length || str[openIdx] !== openCh) return null;
    let depth = 0;
    let i = openIdx;
    while (i < str.length) {
      const ch = str[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === openCh) depth++;
      else if (ch === closeCh) {
        depth--;
        if (depth === 0) {
          return {
            content: str.slice(openIdx + 1, i),
            endIdx: i
          };
        }
      }
      i++;
    }
    return null;
  }

  /** Read up to `count` braced `{...}` args starting at `startIdx`, skipping optional `[...]` prefixes. */
  function readBracedArgs(str, startIdx, maxArgs = 8) {
    let idx = skipWs(str, startIdx);
    while (idx < str.length && str[idx] === "[") {
      const opt = readBalancedGroup(str, idx, "[", "]");
      if (!opt) break;
      idx = skipWs(str, opt.endIdx + 1);
    }
    const args = [];
    for (let k = 0; k < maxArgs; k++) {
      idx = skipWs(str, idx);
      if (idx >= str.length || str[idx] !== "{") break;
      const g = readBalancedGroup(str, idx, "{", "}");
      if (!g) break;
      args.push(g.content);
      idx = g.endIdx + 1;
    }
    return { args, endIdx: idx };
  }

  /** Find a macro like \autocot or \choicedstable outside nested braces or anywhere in body, and read its args. */
  function extractMacroAndArgs(str, macroNames, argCount) {
    const pattern = new RegExp(`\\\\(?:${macroNames.join("|")})(?![A-Za-z])`, "g");
    const match = pattern.exec(str);
    if (!match) return null;
    const { args, endIdx } = readBracedArgs(str, match.index + match[0].length, argCount);
    if (args.length === 0) return null;
    const stripped = str.slice(0, match.index) + "\n" + str.slice(endIdx);
    return { macro: match[0], args, stripped };
  }

  function extractEnvironmentBlocks(src, envName) {
    const blocks = [];
    const beginTag = `\\begin{${envName}}`;
    const endTag = `\\end{${envName}}`;
    let cursor = 0;

    while (cursor < src.length) {
      const start = src.indexOf(beginTag, cursor);
      if (start === -1) break;
      let innerStart = start + beginTag.length;
      if (src[innerStart] === "[") {
        const opt = readBalancedGroup(src, innerStart, "[", "]");
        if (opt) innerStart = opt.endIdx + 1;
      }
      const end = src.indexOf(endTag, innerStart);
      if (end === -1) break;
      blocks.push({
        start,
        end: end + endTag.length,
        body: src.slice(innerStart, end)
      });
      cursor = end + endTag.length;
    }
    return blocks;
  }

  function removeEnvironmentBlocks(src, envName, replacement = "") {
    const blocks = extractEnvironmentBlocks(src, envName);
    if (blocks.length === 0) return { cleaned: src, bodies: [] };
    let out = "";
    let last = 0;
    const bodies = [];
    blocks.forEach((b) => {
      out += src.slice(last, b.start);
      out += typeof replacement === "function" ? replacement(b.body) : replacement;
      last = b.end;
      bodies.push(b.body);
    });
    out += src.slice(last);
    return { cleaned: out, bodies };
  }

  /** Split row cells by `&` while preserving `{...}` and `$...$`. */
  function splitTableRowCells(rowText) {
    const cells = [];
    let cur = "";
    let depth = 0;
    let inMath = false;
    for (let i = 0; i < rowText.length; i++) {
      const ch = rowText[i];
      if (ch === "\\" && i + 1 < rowText.length) {
        cur += ch + rowText[i + 1];
        i++;
        continue;
      }
      if (ch === "$") inMath = !inMath;
      else if (ch === "{") depth++;
      else if (ch === "}" && depth > 0) depth--;
      else if (ch === "&" && depth === 0 && !inMath) {
        cells.push(cur.trim());
        cur = "";
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) cells.push(cur.trim());
    return cells;
  }

  /** Convert \begin{tabular}...\end{tabular} into readable [TABLE]...[/TABLE] markup. */
  function convertTabularToToken(body) {
    let inner = body.trim();
    const spec = readBalancedGroup(inner, 0, "{", "}");
    if (spec) {
      inner = inner.slice(spec.endIdx + 1);
    }
    inner = inner.replace(/\\hline/g, "").replace(/\\cline\{[^}]*\}/g, "");
    const rawRows = inner
      .split(/\\\\/)
      .map((r) => r.trim())
      .filter(Boolean);
    if (rawRows.length === 0) return "";
    const formattedRows = rawRows.map((row) =>
      splitTableRowCells(row)
        .map((c) => cleanLatexText(c, { unwrapInline: true }))
        .join(" | ")
    );
    return `\n[TABLE]\n${formattedRows.join("\n")}\n[/TABLE]\n`;
  }

  /** Unwrap simple text macros like \textbf{...}, \textit{...}, \emph{...} safely by balanced braces. */
  function unwrapTextMacroSafe(str, macroName) {
    const token = `\\${macroName}`;
    let out = "";
    let i = 0;
    while (i < str.length) {
      const idx = str.indexOf(token, i);
      if (idx === -1) {
        out += str.slice(i);
        break;
      }
      const nextCh = str[idx + token.length];
      if (nextCh && /[A-Za-z]/.test(nextCh)) {
        out += str.slice(i, idx + token.length);
        i = idx + token.length;
        continue;
      }
      const braceStart = skipWs(str, idx + token.length);
      if (str[braceStart] === "{") {
        const g = readBalancedGroup(str, braceStart, "{", "}");
        if (g) {
          out += str.slice(i, idx) + g.content;
          i = g.endIdx + 1;
          continue;
        }
      }
      out += str.slice(i, idx + token.length);
      i = idx + token.length;
    }
    return out;
  }

  /** Replace `\\` linebreaks outside $...$, $$...$$, \(...\), \[...\], and \begin{cases|aligned|array|matrix}. */
  function replaceProseLineBreaks(str) {
    let out = "";
    let dollarMode = 0;
    let mathEnvDepth = 0;

    for (let i = 0; i < str.length; i++) {
      if (str.startsWith("\\begin{", i)) {
        const g = readBalancedGroup(str, i + 6, "{", "}");
        if (g && /cases|aligned|align|array|matrix|split|gather/.test(g.content)) {
          mathEnvDepth++;
        }
      } else if (str.startsWith("\\end{", i)) {
        const g = readBalancedGroup(str, i + 4, "{", "}");
        if (g && /cases|aligned|align|array|matrix|split|gather/.test(g.content) && mathEnvDepth > 0) {
          mathEnvDepth--;
        }
      }

      if (str[i] === "$" && str[i - 1] !== "\\") {
        if (str[i + 1] === "$") {
          dollarMode = dollarMode === 2 ? 0 : dollarMode === 0 ? 2 : dollarMode;
          out += "$$";
          i++;
          continue;
        }
        dollarMode = dollarMode === 1 ? 0 : dollarMode === 0 ? 1 : dollarMode;
        out += "$";
        continue;
      }

      if (str[i] === "\\" && str[i + 1] === "\\") {
        if (dollarMode === 0 && mathEnvDepth === 0) {
          out += "\n";
        } else {
          out += "\\\\";
        }
        i++;
        continue;
      }

      out += str[i];
    }
    return out;
  }

  function cleanLatexText(raw, opts = {}) {
    let s = String(raw || "").replace(/\r\n/g, "\n");
    if (!s.trim()) return "";

    // Strip TikZ graphics cleanly so raw coordinates don't pollute questions
    s = removeEnvironmentBlocks(s, "tikzpicture", opts.placeholderForTikz ? "\n(Hình vẽ minh họa)\n" : "\n").cleaned;

    // Convert tabular tables to structured [TABLE]...[/TABLE] before stripping wrappers
    s = removeEnvironmentBlocks(s, "tabular", convertTabularToToken).cleaned;

    // Strip or unwrap structural wrappers
    ["center", "flushleft", "flushright"].forEach((env) => {
      s = s.replace(new RegExp(`\\\\begin\\{${env}\\}|\\\\end\\{${env}\\}`, "g"), "\n");
    });

    // Itemize & enumerate lists
    s = s.replace(/\\begin\{(?:itemize|enumerate)\}(?:\[[^\]]*\])?/g, "\n");
    s = s.replace(/\\end\{(?:itemize|enumerate)\}/g, "\n");
    s = s.replace(/\\item\b\s*/g, "\n• ");

    // Strip internal exam answer/tag macros if any remained
    ["daTN", "daDS", "daTL"].forEach((env) => {
      s = removeEnvironmentBlocks(s, env, "").cleaned;
    });
    s = s.replace(/\\khungdapan(?:TL)?(?:\{[^}]*\})*/g, "");
    s = s.replace(/\\(?:chotTN|chotDS|dapanTN|dapanDS|dapanTL)\b(?:\{[^}]*\})*/g, "");
    s = s.replace(/\\cbov\{[^}]*\}/g, "\n");

    // Quotes & non-KaTeX formatting commands (keep `\ ` space after \rq\rq intact)
    s = s.replace(/\\lq\\lq\s*/g, "“");
    s = s.replace(/\\rq\\rq\\(?=\s)/g, "”");
    s = s.replace(/\\rq\\rq\b/g, "”");
    s = s.replace(/``/g, "“").replace(/''/g, "”");
    s = s.replace(/\\True\b\s*/g, "");
    s = s.replace(/\\par\b/g, "\n");
    s = s.replace(/\\(?:noindent|allowbreak|hfill|newline|medskip|bigskip|smallskip)\b\s*/g, " ");
    s = s.replace(/\\(?:vspace|hspace)\*?\{[^}]*\}/g, " ");

    // Unwrap prose formatting braces cleanly
    ["textbf", "textit", "emph", "underline", "mbox"].forEach((cmd) => {
      for (let p = 0; p < 3; p++) {
        const next = unwrapTextMacroSafe(s, cmd);
        if (next === s) break;
        s = next;
      }
    });

    // Replace prose `\\` line breaks outside math environments
    s = replaceProseLineBreaks(s);

    // Tidy trailing period or excessive blank lines
    s = s
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();

    return s;
  }

  /** Split a Part II \begin{lgiai} block by \cbov{a}..d or a)..d) so each T/F item keeps its exact explanation. */
  function splitTfExplanations(rawLgiai) {
    const result = ["", "", "", ""];
    if (!rawLgiai) return result;
    const keys = ["a", "b", "c", "d"];
    const cbovMatches = [...rawLgiai.matchAll(/\\cbov\{([a-dA-D])\}/g)];
    if (cbovMatches.length > 0) {
      cbovMatches.forEach((m, idx) => {
        const letter = m[1].toLowerCase();
        const kIdx = keys.indexOf(letter);
        const start = m.index + m[0].length;
        const end = idx + 1 < cbovMatches.length ? cbovMatches[idx + 1].index : rawLgiai.length;
        if (kIdx !== -1) {
          result[kIdx] = cleanLatexText(rawLgiai.slice(start, end));
        }
      });
      return result;
    }
    const whole = cleanLatexText(rawLgiai);
    return [whole, whole, whole, whole];
  }

  function extractShortAnswerFromBlock(block) {
    // Check \dapanTL{idx}{c1}{c2}{c3}{c4}
    const daTL = extractMacroAndArgs(block, ["dapanTL"], 6);
    if (daTL && daTL.args.length >= 2) {
      return daTL.args.slice(1).join("").trim();
    }
    // Check \khungdapanTL{c1}{c2}{c3}{c4}
    const khungTL = extractMacroAndArgs(block, ["khungdapanTL"], 5);
    if (khungTL && khungTL.args.length >= 1) {
      return khungTL.args.join("").trim();
    }
    // Check \shortans{...} / \dapso{...}
    const shortM = extractMacroAndArgs(block, ["shortans", "dapso"], 1);
    if (shortM && shortM.args[0]) {
      return cleanLatexText(shortM.args[0]);
    }
    return "";
  }

  function mapLetterToIndex(ch) {
    const up = String(ch || "").trim().toUpperCase();
    if (up === "A") return 0;
    if (up === "B") return 1;
    if (up === "C") return 2;
    if (up === "D") return 3;
    return -1;
  }

  function isVietnameseTrueToken(tok) {
    const clean = String(tok || "").trim().toLowerCase();
    return clean === "đ" || clean === "d" || clean === "đúng" || clean === "dung" || clean === "t" || clean === "true";
  }

  /** Parse Vietnamese LaTeX exam source (.tex) into Battleship QuestionStore items. */
  function parseLatexExam(rawTex, options = {}) {
    const includeEssay = Boolean(options.includeEssay);
    const cleanedSrc = stripTexComments(String(rawTex || ""));

    // Find sections and question blocks (\begin{cau}, \begin{ex}, \begin{bt}) cleanly in source order
    const markers = [];
    for (const m of cleanedSrc.matchAll(/\\phan(IV|III|II|I)\b/g)) {
      markers.push({ pos: m.index, kind: "section", part: m[1] });
    }
    ["cau", "ex", "bt"].forEach((envName) => {
      extractEnvironmentBlocks(cleanedSrc, envName).forEach((b) => {
        markers.push({ pos: b.start, kind: "question", envName, body: b.body });
      });
    });
    markers.sort((a, b) => a.pos - b.pos);

    let currentPart = "I";
    const parsed = [];

    markers.forEach((entry) => {
      if (entry.kind === "section") {
        currentPart = entry.part;
        return;
      }

      let body = entry.body;

      // Extract solution block (\begin{lgiai}...\end{lgiai} or \loigiai{...})
      let rawSolution = "";
      const lgiaiEnv = removeEnvironmentBlocks(body, "lgiai", "");
      body = lgiaiEnv.cleaned;
      if (lgiaiEnv.bodies.length > 0) {
        rawSolution = lgiaiEnv.bodies.join("\n");
      } else {
        const loiGiaiMacro = extractMacroAndArgs(body, ["loigiai"], 1);
        if (loiGiaiMacro) {
          rawSolution = loiGiaiMacro.args[0];
          body = loiGiaiMacro.stripped;
        }
      }

      // 1. Try MCQ macros (\autocot, \haicot, \boncot, \motcot, \choice)
      const mcqMatch = extractMacroAndArgs(body, ["autocot", "haicot", "boncot", "motcot", "choice"], 4);
      if (mcqMatch && mcqMatch.args.length === 4) {
        let correctIndex = -1;
        const cleanOpts = mcqMatch.args.map((optRaw, idx) => {
          if (/\\True\b/.test(optRaw)) correctIndex = idx;
          return cleanLatexText(optRaw);
        });

        if (correctIndex === -1) {
          const daTN = extractMacroAndArgs(body, ["dapanTN"], 2);
          if (daTN && daTN.args[1]) correctIndex = mapLetterToIndex(daTN.args[1]);
        }
        if (correctIndex === -1) {
          const chotTN = extractMacroAndArgs(rawSolution + "\n" + body, ["chotTN"], 1);
          if (chotTN && chotTN.args[0]) correctIndex = mapLetterToIndex(chotTN.args[0]);
        }
        if (correctIndex < 0 || correctIndex > 3) correctIndex = 0;

        const prompt = cleanLatexText(mcqMatch.stripped, { placeholderForTikz: true });
        if (prompt && cleanOpts.every(Boolean)) {
          parsed.push({
            type: "mcq",
            prompt,
            options: cleanOpts,
            correctIndex,
            explanation: cleanLatexText(rawSolution),
            sourcePart: "I"
          });
        }
        return;
      }

      // 2. Try GDPT 2018 True/False macros (\choicedstable, \choiceTF, \choiceTFt) -> generates up to 4 T/F questions
      const tfMatch = extractMacroAndArgs(body, ["choicedstable", "choiceTFt", "choiceTF"], 4);
      if (tfMatch && tfMatch.args.length >= 2) {
        const stem = cleanLatexText(tfMatch.stripped, { placeholderForTikz: true });
        const truths = tfMatch.args.map((arg) => (/\\True\b/.test(arg) ? true : null));

        if (truths.some((t) => t === null)) {
          const daDS = extractMacroAndArgs(body, ["dapanDS"], 5);
          if (daDS && daDS.args.length >= 2) {
            daDS.args.slice(1).forEach((tok, idx) => {
              if (idx < truths.length && truths[idx] === null) {
                truths[idx] = isVietnameseTrueToken(tok);
              }
            });
          }
        }
        if (truths.some((t) => t === null)) {
          const chotDS = extractMacroAndArgs(rawSolution + "\n" + body, ["chotDS"], 4);
          if (chotDS && chotDS.args.length > 0) {
            chotDS.args.forEach((tok, idx) => {
              if (idx < truths.length && truths[idx] === null) {
                truths[idx] = isVietnameseTrueToken(tok);
              }
            });
          }
        }

        const itemExplanations = splitTfExplanations(rawSolution);
        const subLabels = ["a", "b", "c", "d"];
        tfMatch.args.forEach((stmtRaw, idx) => {
          const stmt = cleanLatexText(stmtRaw);
          if (!stmt) return;
          const isTrue = truths[idx] === null ? true : Boolean(truths[idx]);
          const prefix = stem ? `${stem}\n\nMệnh đề ${subLabels[idx]}) ` : `Đúng hay Sai: `;
          parsed.push({
            type: "tf",
            prompt: `${prefix}${stmt}`,
            options: ["Đúng", "Sai"],
            correctIndex: isTrue ? 0 : 1,
            explanation: itemExplanations[idx] || "",
            sourcePart: "II"
          });
        });
        return;
      }

      // 3. Short Answer (Part III or has \dapanTL / \khungdapanTL / \shortans / \dapso)
      const shortAns = extractShortAnswerFromBlock(body) || extractShortAnswerFromBlock(rawSolution);
      const isShortSection = currentPart === "III" || Boolean(shortAns);
      if (isShortSection) {
        const prompt = cleanLatexText(body, { placeholderForTikz: true });
        if (prompt) {
          parsed.push({
            type: "short",
            prompt,
            answer: shortAns,
            options: shortAns ? [shortAns] : [""],
            correctIndex: 0,
            explanation: cleanLatexText(rawSolution),
            sourcePart: "III"
          });
        }
        return;
      }

      // 4. Essay / Tự luận (Part IV) — optional
      if (includeEssay) {
        const prompt = cleanLatexText(body, { placeholderForTikz: true });
        if (prompt) {
          parsed.push({
            type: "short",
            prompt: `[Tự luận] ${prompt}`,
            answer: "",
            options: [""],
            correctIndex: 0,
            explanation: cleanLatexText(rawSolution),
            sourcePart: "IV"
          });
        }
      }
    });

    return parsed;
  }

  /** Parse standard Vietnamese plain-text / Word exams ("Câu 1: ... A. ... B. ... C. ... D. ... Đáp án: B"). */
  function parsePlainExamText(rawText) {
    const normalized = String(rawText || "").replace(/\r\n/g, "\n").trim();
    if (!normalized) return [];

    // Split by "Câu <n>:" / "Câu <n>." / "Bài <n>:"
    const blocks = normalized
      .split(/(?=^(?:Câu|Bài)\s*\d+\s*[:.)])/gim)
      .map((b) => b.trim())
      .filter((b) => /^(?:Câu|Bài)\s*\d+\s*[:.)]/i.test(b));

    if (blocks.length === 0) return [];

    const parsed = [];
    blocks.forEach((blk) => {
      let text = blk.replace(/^(?:Câu|Bài)\s*\d+\s*[:.)]\s*/i, "").trim();

      // Extract trailing explanation if present
      let explanation = "";
      const expMatch = text.match(/(?:^|\n)(?:Lời giải|Giải thích|Hướng dẫn)\s*[:.]\s*([\s\S]+)$/i);
      if (expMatch) {
        explanation = expMatch[1].trim();
        text = text.slice(0, expMatch.index).trim();
      }

      // Extract explicit answer key like "Đáp án: C" or "Đáp án đúng: Đúng"
      let explicitAnswer = "";
      const ansMatch = text.match(/(?:^|\n)Đáp án(?:\s*đúng)?\s*[:.]\s*([^\n]+)/i);
      if (ansMatch) {
        explicitAnswer = ansMatch[1].trim();
        text = text.slice(0, ansMatch.index).trim();
      }

      // Try A. B. C. D. options
      const optRegex = /(?:^|\n|\s)(\*?)\s*([A-D])\s*[.)]\s*([\s\S]*?)(?=(?:\n|\s)\*?\s*[A-D]\s*[.)]\s|$)/g;
      const optMatches = [...text.matchAll(optRegex)];
      const foundLetters = optMatches.map((m) => m[2].toUpperCase());

      if (optMatches.length >= 4 && ["A", "B", "C", "D"].every((l) => foundLetters.includes(l))) {
        const firstOptIdx = optMatches[0].index;
        const prompt = text.slice(0, firstOptIdx).trim();
        const optsByLetter = {};
        let correctIndex = -1;

        optMatches.slice(0, 4).forEach((m, idx) => {
          const letterIdx = mapLetterToIndex(m[2]);
          let val = m[3].trim();
          if (m[1] === "*" || val.endsWith("*")) {
            correctIndex = letterIdx;
            if (val.endsWith("*")) val = val.slice(0, -1).trim();
          }
          optsByLetter[letterIdx] = val;
        });

        if (correctIndex === -1 && explicitAnswer) {
          correctIndex = mapLetterToIndex(explicitAnswer[0]);
        }
        if (correctIndex < 0 || correctIndex > 3) correctIndex = 0;

        const options = [0, 1, 2, 3].map((i) => optsByLetter[i] || "");
        if (prompt && options.every(Boolean)) {
          parsed.push({
            type: "mcq",
            prompt,
            options,
            correctIndex,
            explanation
          });
          return;
        }
      }

      // Check Đúng / Sai
      if (/^(?:Đúng|Sai)$/i.test(explicitAnswer)) {
        parsed.push({
          type: "tf",
          prompt: text,
          options: ["Đúng", "Sai"],
          correctIndex: /^sai$/i.test(explicitAnswer) ? 1 : 0,
          explanation
        });
        return;
      }

      // Fallback Short Answer
      if (text && explicitAnswer) {
        parsed.push({
          type: "short",
          prompt: text,
          answer: explicitAnswer,
          options: [explicitAnswer],
          correctIndex: 0,
          explanation
        });
      }
    });

    return parsed;
  }

  /** Extract plain text lines from a .docx ArrayBuffer using native browser ZIP/DeflateStream. */
  async function extractTextFromDocxBuffer(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    let offset = 0;
    let xmlBytes = null;

    while (offset + 30 <= bytes.length) {
      const sig = view.getUint32(offset, true);
      if (sig !== 0x04034b50) break; // End of Local File Headers
      const method = view.getUint16(offset + 8, true);
      const compSize = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const nameStart = offset + 30;
      const dataStart = nameStart + nameLen + extraLen;
      const entryName = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLen));

      if (entryName === "word/document.xml") {
        const payload = bytes.subarray(dataStart, dataStart + compSize);
        if (method === 0) {
          xmlBytes = payload;
        } else if (method === 8 && typeof global.DecompressionStream === "function") {
          const ds = new global.DecompressionStream("deflate-raw");
          const stream = new Blob([payload]).stream().pipeThrough(ds);
          const buf = await new Response(stream).arrayBuffer();
          xmlBytes = new Uint8Array(buf);
        }
        break;
      }

      offset = dataStart + compSize;
    }

    if (!xmlBytes) {
      throw new Error("Không đọc được nội dung word/document.xml từ tệp .docx.");
    }

    const xmlText = new TextDecoder("utf-8").decode(xmlBytes);
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    const paragraphs = Array.from(doc.getElementsByTagNameNS("*", "p"));
    return paragraphs
      .map((p) =>
        Array.from(p.getElementsByTagNameNS("*", "t"))
          .map((t) => t.textContent || "")
          .join("")
          .trim()
      )
      .filter(Boolean)
      .join("\n");
  }

  /** Auto-detect file/text format (.tex, .docx, .json, plain Câu 1..N, or [TN]/[ĐS] lines) and parse cleanly. */
  async function parseExamFile(file, options = {}) {
    const name = (file?.name || "").toLowerCase();
    if (name.endsWith(".docx")) {
      const buf = await file.arrayBuffer();
      const plainText = await extractTextFromDocxBuffer(buf);
      return parseExamText(plainText, options);
    }
    const text = await file.text();
    return parseExamText(text, options);
  }

  function parseExamText(rawText, options = {}) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) return { questions: [], format: "empty" };

    // 1. LaTeX exam format (\begin{cau}, \begin{ex}, \autocot, \choicedstable, \choice)
    if (/\\begin\{(?:cau|ex|bt)\}|\\(?:autocot|choicedstable|choiceTF|choice|dapanTN|dapanDS|dapanTL)\b/.test(trimmed)) {
      const qs = parseLatexExam(trimmed, options);
      return { questions: qs, format: "latex" };
    }

    // 2. JSON format
    if (trimmed.startsWith("{") || (trimmed.startsWith("[") && !/^\[(TN|MCQ|ĐS|DS|TF|TL|SHORT)\]/i.test(trimmed))) {
      try {
        const parsed = JSON.parse(trimmed);
        const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.questions) ? parsed.questions : [];
        return { questions: arr, format: "json" };
      } catch {
        return { questions: [], format: "json_error", error: "Cú pháp JSON không hợp lệ." };
      }
    }

    // 3. Plain Word/Text "Câu 1: ... A. ... B. ... Đáp án: ..."
    const plainQs = parsePlainExamText(trimmed);
    if (plainQs.length > 0) {
      return { questions: plainQs, format: "plain_exam" };
    }

    return { questions: [], format: "shorthand" };
  }

  global.ExamParser = {
    parseLatexExam,
    parsePlainExamText,
    parseExamText,
    parseExamFile,
    cleanLatexText
  };
})(window);

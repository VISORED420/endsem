/* ML-409T study site — plain JS, no framework, no network calls. */
(() => {
  "use strict";

  const STORE = "ess.v1.progress";
  const MANUAL_KEY = "ess.v1.subject";
  const EXAM_HOURS = 3; // 14:00–17:00 IST, as stated for all three exams
  const LETTERS = ["A", "B", "C", "D"];

  const state = {
    exams: [],
    metas: {},            // subject -> meta or null
    units: {},            // subject -> [{n, title, file, data}]
    answers: {},          // subject -> [{unit, entries}]
    priorities: {},       // subject -> {repeated:[], watch:[]}
    pyq: {},              // subject -> papers json
    qobj: {},             // qid -> question object
    qctx: {},             // qid -> {subject, unit, topicId, topicTitle}
    prog: loadProg(),
    manualSubject: sessionStorage.getItem(MANUAL_KEY) || "",
    openQids: new Set(),
    today: null,          // {subject, dateKey, seed, ids}
  };

  /* ---------- storage ---------- */
  function loadProg() {
    try {
      const p = JSON.parse(localStorage.getItem(STORE) || "null");
      if (p && typeof p === "object") return { mcqs: p.mcqs || {}, descs: p.descs || {} };
    } catch (e) {}
    return { mcqs: {}, descs: {} };
  }
  function saveProg() {
    try { localStorage.setItem(STORE, JSON.stringify(state.prog)); }
    catch (e) { toast("Could not save progress (localStorage unavailable)"); }
  }

  /* ---------- small utils ---------- */
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const inl = (s) => s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");

  function md(src) {
    const lines = esc(src || "").split(/\r?\n/);
    let out = "", para = [], list = null;
    const flushPara = () => { if (para.length) { out += "<p>" + inl(para.join(" ")) + "</p>"; para = []; } };
    const closeList = () => { if (list) { out += "</" + list + ">"; list = null; } };
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      if (/^```/.test(L)) {
        flushPara(); closeList();
        let buf = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
        out += "<pre>" + buf.join("\n") + "</pre>";
        continue;
      }
      if (!L.trim()) { flushPara(); closeList(); continue; }
      if (/^####\s+/.test(L)) { flushPara(); closeList(); out += "<h4>" + inl(L.replace(/^####\s+/, "")) + "</h4>"; continue; }
      if (/^\s*[-*]\s+/.test(L)) {
        flushPara();
        if (list !== "ul") { closeList(); out += "<ul>"; list = "ul"; }
        out += "<li>" + inl(L.replace(/^\s*[-*]\s+/, "")) + "</li>";
        continue;
      }
      if (/^\s*\d+\.\s+/.test(L)) {
        flushPara();
        if (list !== "ol") { closeList(); out += "<ol>"; list = "ol"; }
        out += "<li>" + inl(L.replace(/^\s*\d+\.\s+/, "")) + "</li>";
        continue;
      }
      closeList();
      para.push(L.trim());
    }
    flushPara(); closeList();
    return out;
  }

  function toast(msg) {
    let el = document.getElementById("toast");
    if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast"; document.body.appendChild(el); }
    el.textContent = msg; el.classList.add("show");
    clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 2200);
  }

  /* ---------- time (IST) ---------- */
  function istParts(d = new Date()) {
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    const p = {};
    fmt.formatToParts(d).forEach((x) => { p[x.type] = x.value; });
    return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
  }
  // "Wall-clock in IST" in UTC milliseconds — comparable with exam timestamps.
  function istNow() {
    const p = istParts();
    return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  }
  function istDateKey() {
    const p = istParts();
    return p.y + "-" + String(p.mo).padStart(2, "0") + "-" + String(p.d).padStart(2, "0");
  }
  function istClockText() {
    const d = new Date();
    const p = istParts(d);
    const wd = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short" }).format(d);
    const mo = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", month: "short" }).format(d);
    return wd + " " + p.d + " " + mo + " " + p.y + ", " +
      String(p.h).padStart(2, "0") + ":" + String(p.mi).padStart(2, "0") + ":" + String(p.s).padStart(2, "0") + " IST";
  }
  function fmtDur(ms) {
    if (ms <= 0) return "0m";
    const m = Math.floor(ms / 60000);
    const dd = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60), mm = m % 60;
    if (dd) return dd + "d " + hh + "h " + mm + "m";
    if (hh) return hh + "h " + mm + "m";
    return mm + "m";
  }
  function fmtExamWhen(exam) {
    const dt = new Date(exam.start);
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric",
    });
    const hm = (ts) => { const d = new Date(ts); return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0"); };
    // exam timestamps were built from IST wall time and stored as UTC-based ms, so format in UTC.
    return fmt.format(dt) + " · " + hm(exam.start) + "–" + hm(exam.end) + " IST";
  }

  /* ---------- exams.csv ---------- */
  function parseExams(text) {
    const rows = text.trim().split(/\r?\n/).filter(Boolean);
    const head = rows.shift().split(",").map((s) => s.trim().toLowerCase());
    const iS = head.findIndex((h) => h.includes("subject"));
    const iD = head.findIndex((h) => h.includes("date"));
    const iT = head.findIndex((h) => h.includes("time"));
    const out = [];
    rows.forEach((r) => {
      const c = r.split(",").map((s) => s.trim());
      const subject = c[iS], date = c[iD], t = c[iT] || "14:00";
      if (!subject || !date) return;
      const [y, mo, d] = date.split("-").map(Number);
      const [hh, mm] = t.split(":").map(Number);
      const start = Date.UTC(y, mo - 1, d, hh, mm, 0);
      out.push({ subject, date, time: t, start, end: start + EXAM_HOURS * 3600 * 1000 });
    });
    out.sort((a, b) => a.start - b.start);
    return out;
  }
  function examState(e, now) { return now < e.start ? "upcoming" : now < e.end ? "active" : "over"; }
  function nextExam() {
    const now = istNow();
    return state.exams.find((e) => examState(e, now) !== "over") || null;
  }
  function activeSubject() {
    if (state.manualSubject && state.exams.some((e) => e.subject === state.manualSubject)) return state.manualSubject;
    const n = nextExam();
    return n ? n.subject : (state.exams.length ? state.exams[state.exams.length - 1].subject : "");
  }

  /* ---------- data loading ---------- */
  async function fetchJSON(url) {
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (r.ok) return await r.json();
        lastErr = new Error(url + ": HTTP " + r.status);
      } catch (e) { lastErr = e; }
      await new Promise((res) => setTimeout(res, 150 * (attempt + 1)));
    }
    throw lastErr;
  }
  async function loadSubject(subject, force) {
    if (!force && state.metas[subject] !== undefined) return state.metas[subject];
    let meta = null;
    try { meta = await fetchJSON("data/" + encodeURIComponent(subject) + "/meta.json"); }
    catch (e) { meta = null; }
    state.metas[subject] = meta;
    if (!meta) return null;
    const list = [];
    for (const u of meta.units || []) {
      try {
        const data = await fetchJSON("data/" + encodeURIComponent(subject) + "/" + u.file);
        list.push({ n: u.n, title: data.title || u.title, file: u.file, data });
      } catch (e) { /* unit missing for now — site stays usable */ }
    }
    state.units[subject] = list;
    indexQuestions(subject, list);
    return meta;
  }
  async function loadAnswers(subject) {
    const meta = state.metas[subject];
    if (!meta) return [];
    const out = [];
    for (const a of meta.answers || []) {
      try { const j = await fetchJSON("data/" + encodeURIComponent(subject) + "/" + a.file); out.push({ file: a.file, entries: j.answers || [] }); }
      catch (e) {}
    }
    state.answers[subject] = out;
    return out;
  }
  async function loadPriorities(subject) {
    try { state.priorities[subject] = await fetchJSON("data/" + encodeURIComponent(subject) + "/priorities.json"); }
    catch (e) { state.priorities[subject] = null; }
  }
  async function loadPyq(subject) {
    try { state.pyq[subject] = await fetchJSON("data/" + encodeURIComponent(subject) + "/pyq_papers.json"); }
    catch (e) { state.pyq[subject] = null; }
  }
  function indexQuestions(subject, list) {
    list.forEach((u) => {
      const d = u.data;
      (d.topics || []).forEach((t) => {
        (t.mcqs || []).forEach((q) => {
          q.unit = u.n;
          state.qobj[q.id] = q;
          state.qctx[q.id] = { subject, unit: u.n, topicId: t.id, topicTitle: t.title };
        });
      });
    });
  }
  function subjectMCQs(subject) {
    const out = [];
    (state.units[subject] || []).forEach((u) => {
      (u.data.topics || []).forEach((t) => (t.mcqs || []).forEach((q) => out.push({ q, ctx: { subject, unit: u.n, topicId: t.id, topicTitle: t.title } })));
    });
    return out;
  }
  function subjectTopicStats(subject) {
    let topics = 0, done = 0, mcqs = 0, attempted = 0, wrong = 0;
    (state.units[subject] || []).forEach((u) => {
      (u.data.topics || []).forEach((t) => {
        topics++;
        const ms = t.mcqs || [];
        mcqs += ms.length;
        let all = ms.length > 0;
        ms.forEach((q) => {
          const r = state.prog.mcqs[q.id];
          if (r && r.attempts > 0) attempted++; else all = false;
          if (r && r.everWrong) wrong++;
        });
        if (all) done++;
      });
    });
    return { topics, done, mcqs, attempted, wrong };
  }
  function topicDone(t) {
    const ms = t.mcqs || [];
    if (!ms.length) return false;
    return ms.every((q) => { const r = state.prog.mcqs[q.id]; return r && r.attempts > 0; });
  }
  function displayName(subject) {
    const m = state.metas[subject];
    return (m && m.name) || subject;
  }
  function examFor(subject) { return state.exams.find((e) => e.subject === subject) || null; }

  /* ---------- progress records ---------- */
  function recordAttempt(q, ctx, choice) {
    const prev = state.prog.mcqs[q.id] || { attempts: 0, wrongCount: 0, everWrong: false };
    const correct = choice !== null && choice === q.answer;
    state.prog.mcqs[q.id] = {
      id: q.id, subject: ctx.subject, unit: ctx.unit, topicId: ctx.topicId, topicTitle: ctx.topicTitle,
      q: q.q, options: q.options, answer: q.answer, explanation: q.explanation,
      source: q.source || "generated", year: q.year || "", confidence: q.confidence || "verified",
      attempts: (prev.attempts || 0) + 1,
      wrongCount: (prev.wrongCount || 0) + (correct ? 0 : 1),
      everWrong: !!(prev.everWrong || !correct),
      lastChoice: choice, lastCorrect: correct, ts: Date.now(),
    };
    saveProg();
    state.openQids.delete(q.id);
  }

  /* ---------- shared question card ---------- */
  function mcqSourceChip(q) {
    if (q.source === "pyq") return '<span class="tag pyq">PYQ-based' + (q.year ? " — " + esc(q.year) : "") + "</span>";
    return '<span class="tag gen">generated</span>';
  }
  function renderMcqCard(q, ctx) {
    const rec = state.prog.mcqs[q.id];
    const open = state.openQids.has(q.id);
    const answered = !!(rec && rec.attempts > 0) && !open;
    const choice = rec ? rec.lastChoice : undefined;
    const correct = rec ? rec.lastCorrect : undefined;
    let cls = "q-card";
    if (answered && correct === true) cls += " correct";
    if (answered && correct === false) cls += " wrong";

    let optsHtml = q.options.map((o, i) => {
      let c = "opt";
      if (answered) {
        if (i === q.answer) c += " is-correct";
        if (choice !== null && i === choice && i !== q.answer) c += " is-wrong";
      }
      return '<button class="' + c + '" data-opt="' + i + '"' + (answered ? " disabled" : "") + ">" +
        '<span class="k">' + LETTERS[i] + "</span><span>" + esc(o) + "</span></button>";
    }).join("");

    let explainHtml = "";
    if (answered) {
      const verdict = correct === true
        ? '<span class="verdict ok">Correct</span>'
        : (choice === null ? '<span class="verdict no">Not attempted — marked wrong</span>' : '<span class="verdict no">Wrong</span>');
      const your = choice === null ? "I don't know" : LETTERS[choice] + ". " + esc(q.options[choice]);
      explainHtml = '<div class="explain"><div>' + verdict +
        ' · correct answer: <strong>' + LETTERS[q.answer] + ". " + esc(q.options[q.answer]) + "</strong></div>" +
        '<div class="small muted" style="margin:3px 0">Your answer: ' + your + "</div>" +
        "<div>" + esc(q.explanation || "") + "</div>" +
        '<div class="q-meta" style="margin-top:7px">' +
        (q.confidence === "unverified" ? '<span class="chip warn">unverified</span>' : "") +
        (rec && rec.wrongCount ? '<span class="chip gray">missed ' + rec.wrongCount + "×</span>" : "") +
        "</div></div>";
    }
    const actions = answered
      ? '<div class="q-actions"><button class="btn small ghost" data-act="retry">Try again</button></div>'
      : '<div class="q-actions"><button class="btn small" data-act="idk">I don\'t know</button></div>';

    return '<div class="' + cls + '" data-qid="' + esc(q.id) + '">' +
      '<div class="q-meta">' + mcqSourceChip(q) +
      (q.confidence === "unverified" ? '<span class="chip warn">unverified</span>' : "") +
      (q.marks ? '<span class="chip gray">' + q.marks + " marks</span>" : "") + "</div>" +
      '<div class="q-text">' + esc(q.q) + "</div>" +
      '<div class="opts">' + optsHtml + "</div>" + actions + explainHtml + "</div>";
  }

  function renderDescCard(d, subject) {
    const rec = state.prog.descs[d.id];
    const isOpen = state.openDesc && state.openDesc.has(d.id);
    const srcChip = d.source === "pyq"
      ? '<span class="tag pyq">PYQ-based' + (d.year ? " — " + esc(d.year) : "") + "</span>"
      : '<span class="tag gen">generated</span>';
    let html = '<div class="desc-card" data-did="' + esc(d.id) + '">' +
      '<div class="q-meta">' + srcChip + '<span class="chip gray">' + (d.marks || 12.5) + " marks</span>" +
      '<span class="chip gray">' + esc(d.qno || "") + "</span>" +
      (d.confidence === "unverified" ? '<span class="chip warn">unverified</span>' : "") + "</div>" +
      '<div class="q-text">' + esc(d.q) + "</div>" +
      '<div class="q-actions"><button class="btn small" data-act="reveal">' + (isOpen ? "Hide outline" : "Reveal outline") + "</button>" +
      (d.id ? "" : "") + "</div>";
    if (isOpen) {
      html += '<div class="outline"><strong>Model answer outline</strong><ul>' +
        (d.outline || []).map((p) => "<li>" + inl(esc(p)) + "</li>").join("") + "</ul>" +
        (d.marking_guide ? '<p class="small muted" style="margin:8px 0 0">' + esc(d.marking_guide) + "</p>" : "") +
        "</div>";
      html += '<div class="selfmark"><span class="small muted">Self-mark (0–5):</span>' +
        [0, 1, 2, 3, 4, 5].map((n) => '<button class="btn small' + (rec && rec.score === n ? " on" : "") + '" data-act="selfmark" data-n="' + n + '">' + n + "</button>").join("") +
        (rec ? '<span class="chip' + (rec.score >= 4 ? " good" : rec.score >= 2 ? "" : " bad") + '">self-marked ' + rec.score + "/5</span>" : "") +
        "</div>";
    }
    html += "</div>";
    return html;
  }

  /* ---------- view: home ---------- */
  async function viewHome(app) {
    app.innerHTML = '<h1>Exams</h1><p class="lead">All times IST · 3-hour blocks (14:00–17:00). Nearest exam is highlighted.</p><div id="examList"></div>';
    const list = document.getElementById("examList");
    const now = istNow();
    const next = nextExam();
    for (const e of state.exams) {
      await loadSubject(e.subject);
      const st = examState(e, now);
      const stats = subjectTopicStats(e.subject);
      const meta = state.metas[e.subject];
      const hasData = !!meta && (state.units[e.subject] || []).length > 0;
      const card = document.createElement("div");
      card.className = "card exam-card" + (next && next.subject === e.subject ? " next" : "") + (st === "over" ? " over" : "");
      const label = st === "active" ? "ends in" : st === "over" ? "finished" : "starts in";
      const progTxt = hasData
        ? "Topics done " + stats.done + "/" + stats.topics + " · MCQs attempted " + stats.attempted + "/" + stats.mcqs + (stats.wrong ? " · missed " + stats.wrong : "")
        : "Content for this subject is not built yet";
      const pct = hasData && stats.topics ? Math.round(100 * stats.done / stats.topics) : 0;
      card.innerHTML =
        '<div><div class="subject">' + esc(displayName(e.subject)) + "</div>" +
        '<div class="small muted" style="margin-top:3px">' + esc(e.subject) + (meta && meta.code ? " · " + esc(meta.code) : "") + " · " + fmtExamWhen(e) + "</div>" +
        '<div class="chips" style="margin-top:8px">' +
        (st === "active" ? '<span class="chip warn">IN PROGRESS</span>' : st === "upcoming" && next && next.subject === e.subject ? '<span class="chip">NEXT</span>' : "") +
        '<span class="chip gray">' + label + "</span>" +
        "</div>" +
        '<div class="bar' + (pct === 100 ? " good" : "") + '"><i style="width:' + pct + '%"></i></div>' +
        '<div class="small muted">' + progTxt + "</div>" +
        '<div class="q-actions" style="margin-top:10px">' +
        (hasData ? '<a class="btn small primary" href="#subject" data-set-subject="' + esc(e.subject) + '">Open subject</a>' +
          '<a class="btn small" href="#today" data-set-subject="' + esc(e.subject) + '">Today\'s 20</a>' +
          '<a class="btn small" href="#answers" data-set-subject="' + esc(e.subject) + '">Answers</a>' : "") +
        "</div></div>" +
        '<div class="count" data-end="' + e.end + '" data-start="' + e.start + '">' +
        "<span>" + (st === "over" ? "—" : "…") + "</span><small>" + (st === "active" ? "until 17:00" : "") + "</small></div>";
      list.appendChild(card);
    }
    tickCountdowns();
  }

  function tickCountdowns() {
    const now = istNow();
    document.querySelectorAll(".count[data-end]").forEach((el) => {
      const end = +el.dataset.end, start = +el.dataset.start;
      const span = el.querySelector("span");
      if (!span) return;
      if (now >= end) { span.textContent = "done"; el.closest(".exam-card") && el.closest(".exam-card").classList.add("over"); }
      else if (now >= start) { span.textContent = fmtDur(end - now); el.querySelector("small").textContent = "until 17:00 IST"; }
      else { span.textContent = fmtDur(start - now); }
    });
    const clock = document.getElementById("istClock");
    if (clock) clock.textContent = istClockText();
  }

  /* ---------- view: subject ---------- */
  async function viewSubject(app) {
    const subject = activeSubject();
    const meta = await loadSubject(subject);
    const exam = examFor(subject);
    if (!meta || !(state.units[subject] || []).length) {
      app.innerHTML = '<h1>' + esc(subject) + '</h1><p class="lead">Exam: ' + (exam ? fmtExamWhen(exam) : "—") + "</p>" +
        '<div class="empty">Content for this subject is not built yet.<br>The site will pick it up as soon as <code>data/' + esc(subject) + '/</code> is added.</div>';
      return;
    }
    const stats = subjectTopicStats(subject);
    let html = '<h1>' + esc(meta.name) + '</h1>' +
      '<p class="lead">' + (exam ? fmtExamWhen(exam) : "") + (meta.code ? " · Paper " + esc(meta.code) : "") + "</p>" +
      '<div class="card"><div class="chips" style="margin:0 0 6px"><span class="chip gray" data-live="subject-summary">' +
      "Topics done " + stats.done + "/" + stats.topics + " · MCQs " + stats.attempted + "/" + stats.mcqs + "</span></div>" +
      '<div class="bar" data-live="subject-bar"><i style="width:' + (stats.topics ? Math.round(100 * stats.done / stats.topics) : 0) + '%"></i></div>' +
      '<div class="small muted">A topic counts as done when every MCQ in it has been attempted at least once.</div></div>' +
      '<div class="unit-nav">' + state.units[subject].map((u) => '<a href="#unit-' + u.n + '">Unit ' + ["I", "II", "III", "IV"][u.n - 1] + "</a>").join("") + "</div>";

    state.units[subject].forEach((u) => {
      const d = u.data;
      html += '<section class="unit" id="unit-' + u.n + '"><div class="unit-head"><h2>Unit ' + ["I", "II", "III", "IV"][u.n - 1] + " — " + esc(d.title || u.title) + "</h2>" +
        '<span class="small muted" data-live="unit-progress" data-unit="' + u.n + '"></span></div>';
      (d.topics || []).forEach((t) => {
        const done = topicDone(t);
        const n = t.notes || {};
        const noteRow = (lbl, key) => n[key] ? '<div class="note-row"><span class="lbl">' + lbl + '</span> <p>' + (key === "formula" || key === "diagram" ? '<pre>' + esc(n[key]) + "</pre>" : inl(esc(n[key]))) + "</p></div>" : "";
        html += '<article class="topic' + (done ? " done" : "") + '" data-tid="' + esc(t.id) + '" id="t-' + esc(t.id) + '">' +
          '<div class="topic-head"><span class="t-title">' + esc(t.title) + '</span><span class="chip' + (done ? " good" : " gray") + '" data-live="topic-badge" data-tid="' + esc(t.id) + '">' + (done ? "done" : "not done") + "</span></div>" +
          '<div class="topic-grid"><div class="notes">' +
          noteRow("Definition", "definition") + noteRow("Simple explanation", "simple") + noteRow("Example", "example") +
          noteRow("Key formula / diagram", "formula") + noteRow("Common confusion", "confusion") +
          "</div><div class=\"qs\">" +
          (t.mcqs || []).map((q) => renderMcqCard(q, { subject, unit: u.n, topicId: t.id, topicTitle: t.title })).join("") +
          ((t.mcqs || []).length ? "" : '<div class="answer-missing">No MCQs yet for this topic.</div>') +
          "</div></div></article>";
      });
      const descs = d.descriptive || [];
      if (descs.length) {
        html += '<h3 style="margin:16px 0 8px">Descriptive questions — Unit ' + ["I", "II", "III", "IV"][u.n - 1] + ' (reveal the outline, then self-mark)</h3>' +
          descs.map((x) => renderDescCard(x, subject)).join("");
      }
      html += "</section>";
    });
    app.innerHTML = html;
    updateDerivedUI(subject);
  }

  function updateDerivedUI(subject) {
    const stats = subjectTopicStats(subject);
    document.querySelectorAll('[data-live="subject-summary"]').forEach((el) => {
      el.textContent = "Topics done " + stats.done + "/" + stats.topics + " · MCQs " + stats.attempted + "/" + stats.mcqs;
    });
    document.querySelectorAll('[data-live="subject-bar"]').forEach((el) => {
      const i = el.querySelector("i"); if (i) i.style.width = (stats.topics ? Math.round(100 * stats.done / stats.topics) : 0) + "%";
    });
    (state.units[subject] || []).forEach((u) => {
      document.querySelectorAll('[data-live="unit-progress"][data-unit="' + u.n + '"]').forEach((el) => {
        const ts = (u.data.topics || []);
        const done = ts.filter(topicDone).length;
        el.textContent = done + "/" + ts.length + " topics done";
      });
      (u.data.topics || []).forEach((t) => {
        document.querySelectorAll('[data-live="topic-badge"][data-tid="' + CSS.escape(t.id) + '"]').forEach((el) => {
          const d = topicDone(t);
          el.textContent = d ? "done" : "not done";
          el.className = "chip " + (d ? "good" : "gray");
          const card = el.closest(".topic"); if (card) card.classList.toggle("done", d);
        });
      });
    });
    updateTodayStats();
  }
  function updateTodayStats() {
    if (!state.today) return;
    const ids = state.today.ids;
    let att = 0, correct = 0, wrong = 0;
    ids.forEach((id) => {
      const r = state.prog.mcqs[id];
      if (r && r.attempts > 0) { att++; if (r.lastCorrect) correct++; else wrong++; }
    });
    document.querySelectorAll('[data-live="today-stats"]').forEach((el) => {
      el.textContent = "Answered " + att + "/" + ids.length + " · correct " + correct + " · wrong " + wrong;
    });
    document.querySelectorAll('[data-live="today-bar"] i').forEach((el) => { el.style.width = Math.round(100 * att / Math.max(1, ids.length)) + "%"; });
  }

  /* ---------- view: answers ---------- */
  async function viewAnswers(app) {
    const subject = activeSubject();
    const meta = await loadSubject(subject);
    await Promise.all([loadPriorities(subject), loadAnswers(subject), loadPyq(subject)]);
    if (!meta) {
      app.innerHTML = '<h1>Model answers</h1><p class="lead">' + esc(subject) + '</p><div class="empty">No content yet for this subject.</div>';
      return;
    }
    const pr = state.priorities[subject];
    let html = '<h1>Model answers &amp; PYQ priorities — ' + esc(meta.name) + "</h1>" +
      '<p class="lead">Priority table from the three papers in <code>pyq/</code>. Marks are the printed marks; years are as printed on the paper.</p>';

    if (pr) {
      html += "<h2>Repeated topics (appear in 2 or 3 papers) — highest priority first</h2><div class=\"table-wrap\"><table class=\"prio\"><thead><tr>" +
        '<th>#</th><th>Topic</th><th>Papers &amp; marks</th><th class="num">Papers</th><th class="num">Total marks</th></tr></thead><tbody>';
      (pr.repeated || []).forEach((p, i) => {
        html += "<tr><td>" + (i + 1) + "</td><td><strong>" + esc(p.topic) + "</strong>" +
          (p.comment ? '<div class="small muted">' + esc(p.comment) + "</div>" : "") + "</td>" +
          '<td class="papers">' + p.appearances.map((a) => "<span><strong>" + esc(a.paper) + "</strong> " + esc(a.qno) + " (" + a.marks + ")</span>").join("") + "</td>" +
          '<td class="num">' + p.count + '</td><td class="num">' + p.total_marks + "</td></tr>";
      });
      html += "</tbody></table></div>";
      if ((pr.watch || []).length) {
        html += "<h2>Seen in one paper only — worth knowing (mid-term items are from this semester)</h2><div class=\"table-wrap\"><table class=\"prio\"><thead><tr>" +
          '<th>Topic</th><th>Paper</th><th class="num">Marks</th></tr></thead><tbody>';
        pr.watch.forEach((p) => {
          p.appearances.forEach((a) => {
            html += "<tr><td>" + esc(p.topic) + (a.note ? '<div class="small muted">' + esc(a.note) + "</div>" : "") + "</td><td>" + esc(a.paper) + " " + esc(a.qno) + '</td><td class="num">' + a.marks + "</td></tr>";
          });
        });
        html += "</tbody></table></div>";
      }
    }

    html += "<h2>Model answers</h2>";
    const all = (state.answers[subject] || []).flatMap((b) => b.entries);
    if (!all.length) html += '<div class="empty">Answers are still being written.</div>';
    all.forEach((e, idx) => {
      html += '<div class="ans-entry" data-aid="' + esc(e.id) + '"><h3>' + esc(e.title) + "</h3>" +
        '<div class="chips">' + (e.priority ? '<span class="chip">priority ' + e.priority + "</span>" : "") +
        (e.papers || []).map((p) => '<span class="chip gray">' + esc(p) + "</span>").join("") + "</div>";
      (e.versions || []).forEach((v, vi) => {
        html += '<div class="ver"><div class="ver-head"><span class="chip">' + v.marks + " marks</span>" +
          "<strong class=\"small\">" + esc(v.label || "") + "</strong>" +
          '<button class="btn small" data-act="showanswer" data-target="ans-' + idx + "-" + vi + '">Show answer</button></div>' +
          (v.question ? '<div class="ver-q">' + esc(v.question) + "</div>" : "") +
          '<div class="ver-body" id="ans-' + idx + "-" + vi + '" hidden>' + md(v.body) +
          (v.keywords ? '<div class="small muted" style="margin-top:8px"><strong>Key terms to write:</strong> ' + esc(v.keywords) + "</div>" : "") +
          "</div></div>";
      });
      if (e.note) html += '<div class="small muted" style="margin-top:8px">' + inl(esc(e.note)) + "</div>";
      html += "</div>";
    });

    const pyq = state.pyq[subject];
    if (pyq && pyq.papers) {
      html += "<h2>PYQ papers — verbatim questions</h2>";
      pyq.papers.forEach((p) => {
        html += '<details class="pyq-paper card"><summary>' + esc(p.exam) + " — " + esc(p.cycle) + " (" + esc(p.paper_code) + ", " + p.max_marks + " marks, " + esc(p.time) + ")</summary>" +
          '<div class="small muted" style="margin:6px 0 8px">Note: ' + esc(p.note) + " · file: <code>" + esc(p.file) + "</code></div>";
        p.questions.forEach((q) => {
          html += '<div class="pyq-q"><span class="qn">' + esc(q.qno) + "</span>" + esc(q.text) + ' <span class="mk">[' + q.marks + " marks" + (q.co ? ", " + q.co : "") + "]</span></div>";
        });
        (p.printed_oddities || []).forEach((o) => { html += '<div class="small muted" style="margin-top:6px">Printed as-is: ' + esc(o) + "</div>"; });
        html += "</details>";
      });
    }
    app.innerHTML = html;
  }

  /* ---------- view: today ---------- */
  function shuffled(arr, r) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function seedRng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  function pickTodaySet(subject, seed) {
    const all = subjectMCQs(subject).map((x) => x.q.id);
    const unattempted = [], wrong = [], rest = [];
    all.forEach((id) => {
      const r = state.prog.mcqs[id];
      if (!r || r.attempts === 0) unattempted.push(id);
      else if (!r.lastCorrect) wrong.push(id);
      else rest.push(id);
    });
    const rng = seedRng(hashStr(subject + "|" + istDateKey() + "|" + seed));
    const order = [...shuffled(unattempted, rng), ...shuffled(wrong, rng), ...shuffled(rest, rng)];
    return order.slice(0, 20);
  }

  async function viewToday(app) {
    const subject = activeSubject();
    const meta = await loadSubject(subject);
    if (!meta || !(state.units[subject] || []).length) {
      app.innerHTML = '<h1>Today</h1><div class="empty">No content yet for ' + esc(subject) + ".</div>";
      return;
    }
    const dateKey = istDateKey();
    if (!state.today || state.today.subject !== subject || state.today.dateKey !== dateKey) {
      state.today = { subject, dateKey, seed: 0, ids: pickTodaySet(subject, 0) };
    }
    state.today.ids.forEach((id) => {
      const q = state.qobj[id];
      if (!q) { // from snapshot only (unit not loaded)
        const r = state.prog.mcqs[id];
        if (r) state.qobj[id] = { id: r.id, q: r.q, options: r.options, answer: r.answer, explanation: r.explanation, source: r.source, year: r.year, confidence: r.confidence };
        const ctx = state.qctx[id] || (r ? (state.qctx[id] = { subject: r.subject, unit: r.unit, topicId: r.topicId, topicTitle: r.topicTitle }) : null);
      }
    });
    const total = subjectMCQs(subject).length;
    const exam = examFor(subject);
    const now = istNow();
    let html = '<h1>Today — ' + esc(displayName(subject)) + "</h1>" +
      '<p class="lead">' + (exam ? fmtExamWhen(exam) + " · " + fmtDur(Math.max(0, exam.start - now)) + " to go" : "") + "</p>" +
      '<div class="today-head"><div><div class="chips"><span class="chip gray">' + state.today.ids.length + " questions</span>" +
      '<span class="chip gray">pool ' + total + "</span>" +
      '<span class="chip gray">unattempted → previously wrong → the rest</span></div>' +
      '<div class="progress-line" data-live="today-stats"></div><div class="bar" data-live="today-bar"><i style="width:0%"></i></div></div>' +
      '<div class="q-actions"><button class="btn small" data-act="newset">Shuffle a new set</button></div></div>';
    html += state.today.ids.map((id) => {
      const q = state.qobj[id], ctx = state.qctx[id];
      return renderMcqCard(q, ctx);
    }).join("");
    app.innerHTML = html;
    updateTodayStats();
  }

  /* ---------- view: mistakes ---------- */
  function viewMistakes(app) {
    const recs = Object.values(state.prog.mcqs).filter((r) => r.everWrong);
    const subjects = [...new Set(recs.map((r) => r.subject))].sort();
    const filter = state.mistakeFilter || "all";
    const shown = recs.filter((r) => filter === "all" || r.subject === filter).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    let html = '<h1>Mistakes</h1><p class="lead">Every question you got wrong or answered "I don\'t know". Filter, re-read the explanation, retry.</p>' +
      '<div class="filters"><label class="small muted">Subject <select id="mistakeFilter"><option value="all"' + (filter === "all" ? " selected" : "") + ">All subjects</option>" +
      subjects.map((s) => '<option value="' + esc(s) + '"' + (filter === s ? " selected" : "") + ">" + esc(displayName(s)) + "</option>").join("") +
      "</select></label>" +
      '<span class="small muted">' + shown.length + " of " + recs.length + "</span></div>";
    if (!shown.length) {
      html += '<div class="empty">No mistakes recorded yet. Answer a few questions on Today or a Subject page.</div>';
      app.innerHTML = html;
      const sel = document.getElementById("mistakeFilter");
      if (sel) sel.onchange = () => { state.mistakeFilter = sel.value; viewMistakes(app); };
      return;
    }
    html += shown.map((r) => {
      const ctx = { subject: r.subject, unit: r.unit, topicId: r.topicId, topicTitle: r.topicTitle };
      const q = { id: r.id, q: r.q, options: r.options, answer: r.answer, explanation: r.explanation, source: r.source, year: r.year, confidence: r.confidence };
      state.qobj[r.id] = q; state.qctx[r.id] = ctx;
      return '<div class="mistake-wrap" data-mid="' + esc(r.id) + '"><div class="small muted" style="margin:2px 2px 5px">' + esc(r.subject) + " · Unit " + r.unit + " · " + esc(r.topicTitle || "") +
        ' · <span class="chip ' + (r.lastCorrect ? " good" : " bad") + '">' + (r.lastCorrect ? "now correct" : "still wrong") + " · missed " + r.wrongCount + "×</span></div>" +
        renderMcqCard(q, ctx) + "</div>";
    }).join("");
    app.innerHTML = html;
    const sel = document.getElementById("mistakeFilter");
    if (sel) sel.onchange = () => { state.mistakeFilter = sel.value; viewMistakes(app); };
    updateTodayStats();
  }

  /* ---------- routing ---------- */
  function parseHash() {
    const h = location.hash.replace(/^#/, "");
    if (!h || h === "home") return { route: "home" };
    if (h.startsWith("subject")) return { route: "subject" };
    if (h.startsWith("answers")) return { route: "answers" };
    if (h.startsWith("today")) return { route: "today" };
    if (h.startsWith("mistakes")) return { route: "mistakes" };
    return { route: "home" };
  }
  function setActiveNav(route) {
    document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === route));
  }
  async function render() {
    const app = document.getElementById("app");
    const { route } = parseHash();
    setActiveNav(route);
    try {
      if (route === "home") await viewHome(app);
      else if (route === "subject") await viewSubject(app);
      else if (route === "answers") await viewAnswers(app);
      else if (route === "today") await viewToday(app);
      else if (route === "mistakes") viewMistakes(app);
    } catch (e) {
      console.error(e);
      app.innerHTML = '<div class="empty">Something went wrong rendering this page: ' + esc(e.message) + "</div>";
    }
    syncSubjectSelect();
    tickCountdowns();
  }

  function syncSubjectSelect() {
    const sel = document.getElementById("subjectSelect");
    if (!sel) return;
    const act = activeSubject();
    const n = nextExam();
    let html = '<option value="">Auto — next: ' + (n ? esc(n.subject) : "none") + "</option>";
    state.exams.forEach((e) => {
      html += '<option value="' + esc(e.subject) + '"' + (state.manualSubject === e.subject ? " selected" : "") + ">" + esc(e.subject) + " — " + esc(displayName(e.subject)) + "</option>";
    });
    sel.innerHTML = html;
    sel.value = state.manualSubject || "";
    document.getElementById("footData").textContent = "Active subject: " + (act || "—") + (state.manualSubject ? " (manual)" : " (auto — nearest exam)");
  }

  /* ---------- events ---------- */
  document.addEventListener("click", (e) => {
    // subject links
    const sl = e.target.closest("[data-set-subject]");
    if (sl) {
      state.manualSubject = sl.dataset.setSubject;
      sessionStorage.setItem(MANUAL_KEY, state.manualSubject);
      syncSubjectSelect();
      return; // allow hash navigation
    }
    const opt = e.target.closest(".opt[data-opt]");
    if (opt && !opt.disabled) {
      const card = opt.closest(".q-card");
      const qid = card.dataset.qid;
      const q = state.qobj[qid], ctx = state.qctx[qid];
      if (!q || !ctx) return;
      recordAttempt(q, ctx, +opt.dataset.opt);
      refreshCard(qid);
      updateDerivedUI(ctx.subject);
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (actEl) {
      const act = actEl.dataset.act;
      if (act === "idk") {
        const qid = actEl.closest(".q-card").dataset.qid;
        const q = state.qobj[qid], ctx = state.qctx[qid];
        if (!q || !ctx) return;
        recordAttempt(q, ctx, null);
        refreshCard(qid); updateDerivedUI(ctx.subject);
      } else if (act === "retry") {
        const qid = actEl.closest(".q-card").dataset.qid;
        state.openQids.add(qid);
        refreshCard(qid);
      } else if (act === "reveal") {
        const did = actEl.closest(".desc-card").dataset.did;
        if (!state.openDesc) state.openDesc = new Set();
        if (state.openDesc.has(did)) state.openDesc.delete(did); else state.openDesc.add(did);
        const el = document.querySelector('.desc-card[data-did="' + CSS.escape(did) + '"]');
        if (el) el.outerHTML = renderDescCard(findDesc(did), activeSubject());
      } else if (act === "selfmark") {
        const el = actEl.closest(".desc-card");
        const did = el.dataset.did;
        const d = findDesc(did);
        state.prog.descs[did] = { score: +actEl.dataset.n, ts: Date.now() };
        saveProg();
        el.outerHTML = renderDescCard(d, activeSubject());
      } else if (act === "showanswer") {
        const body = document.getElementById(actEl.dataset.target);
        if (body) { body.hidden = !body.hidden; actEl.textContent = body.hidden ? "Show answer" : "Hide answer"; }
      } else if (act === "newset") {
        if (state.today) {
          state.today.seed = (state.today.seed + 1);
          state.today.ids = pickTodaySet(state.today.subject, state.today.seed);
          render();
        }
      }
    }
  });

  function findDesc(id) {
    for (const s of Object.keys(state.units)) {
      for (const u of state.units[s]) {
        const d = (u.data.descriptive || []).find((x) => x.id === id);
        if (d) return d;
      }
    }
    return { id, outline: [], q: "" };
  }

  function refreshCard(qid) {
    const el = document.querySelector('.q-card[data-qid="' + CSS.escape(qid) + '"]');
    if (!el) return;
    const q = state.qobj[qid], ctx = state.qctx[qid];
    if (!q || !ctx) return;
    el.outerHTML = renderMcqCard(q, ctx);
    if ((location.hash || "#home").includes("today")) updateTodayStats();
  }

  document.getElementById("subjectSelect").addEventListener("change", (e) => {
    state.manualSubject = e.target.value;
    if (state.manualSubject) sessionStorage.setItem(MANUAL_KEY, state.manualSubject);
    else sessionStorage.removeItem(MANUAL_KEY);
    state.today = null;
    render();
    if (state.manualSubject && ["#home", "#", ""].includes(location.hash)) location.hash = "subject";
  });

  window.addEventListener("hashchange", render);

  // clock tick
  setInterval(tickCountdowns, 1000);

  /* ---------- boot ---------- */
  (async function boot() {
    try {
      const r = await fetch("exams.csv", { cache: "no-store" });
      if (!r.ok) throw new Error("exams.csv missing");
      state.exams = parseExams(await r.text());
    } catch (e) {
      document.getElementById("app").innerHTML = '<div class="empty">Could not read exams.csv: ' + esc(e.message) + "</div>";
      return;
    }
    render();
  })();
})();

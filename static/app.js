// 모의면접 도우미 화면 로직
const $ = (id) => document.getElementById(id);
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const IS_PC_LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);

// 휴대폰 접속 열쇠: QR 주소의 ?key= 를 저장하고 주소창에서는 지움
const KEY_STORE = "interview-access-key";
(() => {
  const k = new URLSearchParams(location.search).get("key");
  if (k) { localStorage.setItem(KEY_STORE, k); history.replaceState(null, "", location.pathname); }
})();
function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const key = localStorage.getItem(KEY_STORE);
  if (key) headers["X-Access-Key"] = key;
  return fetch(path, { ...opts, headers }).then((r) => {
    if (r.status === 401) throw new Error("접속 열쇠 없음. PC 화면의 QR로 다시 접속");
    if (r.status === 503 || r.status === 502) throw new Error("PC 도우미가 꺼져 있음. PC에서 모의면접 도우미 실행 후 다시 시도");
    return r;
  });
}

const state = {
  setup: null,
  history: [],     // {role: 'interviewer'|'candidate', text, kind}
  coachings: [],
  lastSay: "",
  mainCount: 0,
  ended: false,
};

/* ---------------- 면접관 선택 (히어로) ---------------- */
const INTERVIEWERS = [
  { voice: "female", name: "선희", en: "SUNHEE · 01", desc: "여성 · 부드러운 목소리" },
  { voice: "male", name: "인준", en: "INJOON · 02", desc: "남성 · 또렷한 목소리" },
  { voice: "male2", name: "현수", en: "HYUNSU · 03", desc: "남성 · 낮고 차분한 목소리" },
];
const TOTALS = [3, 5, 7, 10];
const RATES = { "-10%": "느리게", "+0%": "보통", "+10%": "빠르게" };
const SAVE_KEY = "interview-setup-v1";
const ui = { voice: "male", mode: "real", rate: "+0%", total: 5 };

function interviewer(voice = ui.voice) { return INTERVIEWERS.find((i) => i.voice === voice) || INTERVIEWERS[0]; }

// 3D 로봇 면접관 (불러오기 실패 시 회색 배경만 표시)
let robots = null;
function activeStage() { return robots && ($("setup").classList.contains("hidden") ? robots.room : robots.hero); }
import("/orb.js").then(async (m) => {
  robots = {
    hero: new m.OrbStage($("heroStage")),
    room: new m.OrbStage($("roomStage")),
  };
  robots.hero.setLevelSource(voiceLevel);
  robots.room.setLevelSource(voiceLevel);
  robots.hero.setVariant(ui.voice, true);
  const thumbs = await m.makeThumbs(INTERVIEWERS.map((i) => i.voice));
  INTERVIEWERS.forEach((i) => (i.thumb = thumbs[i.voice]));
  renderRoster();
}).catch((e) => { console.warn("3D 면접관 불러오기 실패", e); document.body.classList.add("no3d"); });

function renderRoster() {
  $("interviewerList").innerHTML = "";
  for (const it of INTERVIEWERS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "roster-card"; b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(it.voice === ui.voice));
    b.innerHTML = `<span class="thumb"${it.thumb ? ` style="background-image:url('${it.thumb}')"` : ""}></span>
      <span class="roster-text"><b>${it.name}</b><span class="en">${it.en}</span><small>${it.desc}</small></span>`;
    b.onclick = () => { ui.voice = it.voice; renderAll(true); };
    $("interviewerList").appendChild(b);
  }
}
function renderHeroImage(animate) { if (robots) robots.hero.setVariant(ui.voice, animate); }
function renderSettings() {
  const it = interviewer();
  $("whoName").textContent = `${it.name} 면접관`;
  $("whoDesc").textContent = it.desc;
  $("totalNum").textContent = String(ui.total).padStart(2, "0");
  $("totalDown").disabled = ui.total === TOTALS[0];
  $("totalUp").disabled = ui.total === TOTALS[TOTALS.length - 1];
  document.querySelectorAll(".mode-toggle button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === ui.mode)));
  const rateKeys = Object.keys(RATES), ri = rateKeys.indexOf(ui.rate);
  document.querySelectorAll("#rateMeter button").forEach((b, i) => { b.classList.toggle("on", i <= ri); b.setAttribute("aria-checked", String(i === ri)); });
  $("rateLabel").textContent = RATES[ui.rate];
  const practice = ui.mode === "practice";
  $("feedbackLabel").textContent = practice ? "답변마다 코칭" : "종료 후 리포트";
  $("feedbackBar").style.width = practice ? "100%" : "50%";
  const mins = Math.round(ui.total * (practice ? 3 : 2.5));
  $("durationLabel").textContent = `약 ${mins}분`;
  $("durationBar").style.width = `${Math.min(100, (mins / 30) * 100)}%`;
}
function renderMaterialsCount() {
  const n = ["org", "posting", "resume"].filter((k) => $(k).value.trim()).length;
  $("materialsCount").textContent = `기관·공고·자소서 ${n}/3`;
}
function renderAll(animate) { renderRoster(); renderHeroImage(animate); renderSettings(); renderMaterialsCount(); }

function loadSetup() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || "{}");
    for (const k of ["org", "posting", "resume"]) if (s[k] != null) $(k).value = s[k];
    if (INTERVIEWERS.some((i) => i.voice === s.voice)) ui.voice = s.voice;
    if (s.mode === "practice" || s.mode === "real") ui.mode = s.mode;
    if (s.rate in RATES) ui.rate = s.rate;
    if (TOTALS.includes(Number(s.total))) ui.total = Number(s.total);
  } catch (_) {}
}
function readSetup() {
  return { ...ui, org: $("org").value.trim(), posting: $("posting").value.trim(), resume: $("resume").value.trim() };
}
function stepTotal(d) {
  const i = Math.max(0, Math.min(TOTALS.length - 1, TOTALS.indexOf(ui.total) + d));
  ui.total = TOTALS[i]; renderSettings();
}
$("totalDown").onclick = () => stepTotal(-1);
$("totalUp").onclick = () => stepTotal(1);
document.querySelectorAll(".mode-toggle button").forEach((b) => (b.onclick = () => { ui.mode = b.dataset.mode; renderSettings(); }));
document.querySelectorAll("#rateMeter button").forEach((b) => (b.onclick = () => { ui.rate = b.dataset.rate; renderSettings(); }));

function openMaterials(open) {
  $("materials").classList.toggle("hidden", !open);
  if (open) $("org").focus(); else { renderMaterialsCount(); $("openMaterials").focus(); }
}
$("openMaterials").onclick = () => openMaterials(true);
$("closeMaterials").onclick = () => openMaterials(false);
$("materials").onclick = (e) => { if (e.target === $("materials")) openMaterials(false); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("materials").classList.contains("hidden")) openMaterials(false); });

// 휴대폰 연결 (PC에서 직접 열었을 때만 표시)
function openPhone(open) {
  $("phoneSheet").classList.toggle("hidden", !open);
  if (!open) $("phoneBtn").focus();
}
function renderPhone(d) {
  const on = !!(d && d.running);
  $("phoneOn").classList.toggle("hidden", !on);
  $("phoneOff").classList.toggle("hidden", on);
  if (on) {
    $("phoneQr").innerHTML = d.qr; $("phoneUrl").textContent = d.url;
    $("phoneNote").textContent = d.fixed
      ? "고정 주소. 휴대폰에서 한 번 QR로 접속한 뒤 즐겨찾기에 추가하면 다음부터는 바로 접속. QR 주소에 접속 열쇠 포함, 다른 사람에게 공유 금지."
      : "임시 주소. 연결을 다시 켜면 주소가 바뀜. QR 주소에 접속 열쇠 포함, 다른 사람에게 공유 금지.";
  }
  if (!on && d && d.error) $("phoneMsg").textContent = `연결 오류: ${d.error}`;
  $("phoneBtn").querySelector("span").textContent = on ? "휴대폰 연결됨" : "휴대폰 연결";
}
async function phoneCall(path, method = "GET") {
  const opts = method === "POST" ? { method, headers: { "Content-Type": "application/json" }, body: "{}" } : {};
  const r = await api(path, opts);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}
if (IS_PC_LOCAL) {
  $("phoneBtn").classList.remove("hidden");
  phoneCall("/api/tunnel").then(renderPhone).catch(() => {});
}
$("phoneBtn").onclick = () => { openPhone(true); phoneCall("/api/tunnel").then(renderPhone).catch(() => {}); };
$("closePhone").onclick = () => openPhone(false);
$("phoneSheet").onclick = (e) => { if (e.target === $("phoneSheet")) openPhone(false); };
$("phoneStart").onclick = async () => {
  $("phoneStart").disabled = true;
  $("phoneMsg").textContent = "주소 발급 중… (10~30초)";
  try { renderPhone(await phoneCall("/api/tunnel/start", "POST")); $("phoneMsg").textContent = ""; }
  catch (e) { $("phoneMsg").textContent = `연결 실패: ${e.message}`; }
  finally { $("phoneStart").disabled = false; }
};
$("phoneStop").onclick = async () => {
  try { renderPhone(await phoneCall("/api/tunnel/stop", "POST")); } catch (_) {}
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("phoneSheet").classList.contains("hidden")) openPhone(false); });

const micPill = $("micState");
if (SR) { micPill.classList.add("ok"); micPill.querySelector("span").textContent = "음성 인식 사용 가능"; }
else { micPill.classList.add("bad"); micPill.querySelector("span").textContent = "음성 인식 미지원 · 크롬/엣지 권장"; }

loadSetup();
renderAll(false);

$("previewVoice").onclick = () => {
  primeAudio();
  speak(`안녕하세요. 오늘 면접을 진행할 ${interviewer().name}입니다. 편하게 말씀해 주세요.`, readSetup());
};

$("start").onclick = () => {
  primeAudio();
  state.setup = readSetup();
  localStorage.setItem(SAVE_KEY, JSON.stringify(state.setup));
  Object.assign(state, { history: [], coachings: [], lastSay: "", mainCount: 0, ended: false });
  $("log").innerHTML = "";
  $("modeTag").textContent = state.setup.mode === "practice" ? "연습 모드" : "실전 모드";
  const it = interviewer(state.setup.voice);
  if (robots) robots.room.setVariant(it.voice, false);
  $("roomName").textContent = `${it.name} 면접관`;
  show("interview");
  nextTurn();
};

function show(view) {
  for (const v of ["setup", "interview", "report"]) $(v).classList.toggle("hidden", v !== view);
  window.scrollTo(0, 0);
}

/* ---------------- 면접관 음성 (edge-tts) ---------------- */
const player = new Audio();
player.setAttribute("playsinline", "");
let audioPrimed = false;
// 면접관 목소리 크기(0~1): 오브가 흐물거리는 정도에 사용
let audioCtx = null, analyser = null, levelBuf = null, levelSmooth = 0;
function setupAnalyser() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    const src = audioCtx.createMediaElementSource(player);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    levelBuf = new Uint8Array(analyser.fftSize);
    src.connect(analyser);
    analyser.connect(audioCtx.destination);
  } catch (_) { audioCtx = null; analyser = null; }
}
function voiceLevel() {
  if (!analyser || player.paused) return 0;
  analyser.getByteTimeDomainData(levelBuf);
  let sum = 0;
  for (let i = 0; i < levelBuf.length; i++) { const d = (levelBuf[i] - 128) / 128; sum += d * d; }
  const rms = Math.sqrt(sum / levelBuf.length);
  levelSmooth += (Math.min(1, rms * 5) - levelSmooth) * 0.5;
  return Math.max(0.02, levelSmooth);
}
function primeAudio() {
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  if (audioPrimed) return;
  audioPrimed = true;
  setupAnalyser();
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  player.src = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  player.play().catch(() => {});
}
let speakToken = 0;
function splitSentences(text) {
  return text.replace(/\s+/g, " ").split(/(?<=[.?!。？！])\s+/).map((s) => s.trim()).filter(Boolean);
}
function ttsUrl(text, s) {
  const q = new URLSearchParams({ text, voice: s.voice, rate: s.rate });
  return `/api/tts?${q}`;
}
async function speak(text, s = state.setup) {
  const token = ++speakToken;
  player.pause();
  const parts = splitSentences(text);
  // 문장별 음성을 동시에 미리 받아두고 순서대로 재생
  const blobs = parts.map((p) => api(ttsUrl(p, s)).then((r) => (r.ok ? r.blob() : null)).catch(() => null));
  setAvatar("speaking");
  for (const b of blobs) {
    const blob = await b;
    if (token !== speakToken) return false;
    if (!blob) continue;
    const url = URL.createObjectURL(blob);
    player.src = url;
    try {
      const done = new Promise((res) => { player.onended = res; player.onpause = res; });
      await player.play();
      await done;
    } catch (_) { /* 재생 실패 시 다음 문장 */ }
    URL.revokeObjectURL(url);
    if (token !== speakToken) return false;
  }
  setAvatar("");
  return true;
}
function stopSpeaking() { speakToken++; player.pause(); setAvatar(""); }
function setAvatar(mode) {
  $("interview").classList.toggle("speaking", mode === "speaking");
  $("interview").classList.toggle("thinking", mode === "thinking");
  const st = activeStage(); if (st) st.setState(mode);
}

/* ---------------- 내 답변 음성 인식 ---------------- */
let rec = null, recording = false, baseText = "", finalText = "";
function startRec() {
  if (!SR) { setStatus("음성 인식 미지원 브라우저. 키보드로 입력"); return; }
  stopSpeaking();
  rec = new SR();
  rec.lang = "ko-KR"; rec.continuous = !IS_MOBILE; rec.interimResults = true;
  baseText = $("answerText").value ? $("answerText").value.trimEnd() + " " : "";
  finalText = "";
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript + " ";
      else interim += r[0].transcript;
    }
    $("answerText").value = baseText + finalText + interim;
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      recording = false; updateMic(); setStatus("마이크 권한 필요. 주소창 왼쪽 자물쇠에서 허용");
    }
  };
  rec.onend = () => {
    if (recording) { // 잠깐 조용하면 브라우저가 끊으므로 자동 재시작
      baseText = baseText + finalText; finalText = "";
      try { rec.start(); } catch (_) {}
    }
  };
  recording = true;
  try { rec.start(); } catch (_) {}
  updateMic();
  setStatus("듣는 중. 답변이 끝나면 '답변 전송'");
  startTimer();
}
function stopRec() {
  recording = false;
  if (rec) { try { rec.stop(); } catch (_) {} }
  updateMic();
}
function updateMic() {
  $("micBtn").classList.toggle("rec", recording);
  $("micBtn").textContent = recording ? "말하기 멈춤" : "말하기 시작";
}
$("micBtn").onclick = () => (recording ? stopRec() : startRec());

/* ---------------- 타이머 ---------------- */
let timerId = null, timerStart = 0;
function startTimer() {
  if (timerId) return;
  timerStart = Date.now();
  timerId = setInterval(() => {
    const s = Math.floor((Date.now() - timerStart) / 1000);
    $("timer").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }, 500);
}
function stopTimer() { clearInterval(timerId); timerId = null; }

/* ---------------- 면접 진행 ---------------- */
function setStatus(text, retry) {
  const el = $("status");
  el.textContent = text;
  if (retry) {
    const b = document.createElement("button");
    b.className = "ghost small"; b.textContent = "다시 시도"; b.style.marginLeft = "8px";
    b.onclick = retry; el.appendChild(b);
  }
}
function setAnswerEnabled(on) {
  for (const id of ["micBtn", "sendBtn", "replayBtn"]) $(id).disabled = !on;
  $("answerText").disabled = !on;
}
function updateProgress() {
  $("progress").textContent = `본질문 ${Math.min(state.mainCount, state.setup.total)} / ${state.setup.total}`;
}

async function nextTurn() {
  setAnswerEnabled(false);
  setAvatar("thinking");
  setStatus("면접관 생각 중…");
  let data;
  try {
    const r = await api("/api/turn", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setup: state.setup, history: state.history }),
    });
    data = await r.json();
    if (!r.ok) throw new Error(data.error || r.statusText);
  } catch (e) {
    setAvatar("");
    setStatus(`오류: ${e.message}`, nextTurn);
    $("endBtn").disabled = false;
    return;
  }
  if (state.ended) return;

  if (data.coaching) {
    state.coachings.push(data.coaching);
    addCoach(data.coaching);
  }
  state.mainCount = data.mainCount;
  state.history.push({ role: "interviewer", text: data.say, kind: data.kind });
  state.lastSay = data.say;
  addBubble("q", data.say, data.kind);
  updateProgress();

  setStatus(data.kind === "end" ? "면접 마무리" : "질문 중");
  const finished = await speak(data.say);
  if (state.ended) return;

  if (data.kind === "end") {
    makeReport();
    return;
  }
  $("timer").textContent = "0:00";
  setAnswerEnabled(true);
  $("answerText").value = "";
  stopTimer(); startTimer();
  if (state.setup.mode === "real" && finished && SR && !IS_MOBILE) startRec();
  else setStatus("답변 차례. '말하기 시작'을 누르고 답변");
}

$("sendBtn").onclick = () => {
  stopRec();
  const text = $("answerText").value.trim();
  if (!text) { setStatus("답변 내용 없음. 말하거나 입력 후 전송"); return; }
  stopTimer();
  const secs = Math.floor((Date.now() - timerStart) / 1000);
  state.history.push({ role: "candidate", text });
  addBubble("a", text, null, secs);
  $("answerText").value = "";
  nextTurn();
};
$("replayBtn").onclick = () => { stopRec(); speak(state.lastSay); };
$("endBtn").onclick = () => makeReport();
$("restartBtn").onclick = () => show("setup");

function addBubble(cls, text, kind, secs) {
  const d = document.createElement("div");
  d.className = `bubble ${cls}`;
  if (cls === "q") {
    const k = document.createElement("span");
    k.className = "kind";
    k.textContent = { main: `본질문 ${state.mainCount}`, follow: "꼬리질문", end: "마무리" }[kind] || "";
    d.appendChild(k);
  }
  d.appendChild(document.createTextNode(text));
  if (secs) {
    const t = document.createElement("small");
    t.style.cssText = "display:block;opacity:.7;margin-top:4px;font-size:12px";
    t.textContent = `답변 시간 ${Math.floor(secs / 60)}분 ${secs % 60}초`;
    d.appendChild(t);
  }
  $("log").appendChild(d);
  d.scrollIntoView({ behavior: "smooth", block: "end" });
}
function addCoach(c) {
  const d = document.createElement("div");
  d.className = "coach";
  d.innerHTML = `<h4>직전 답변 코칭</h4>
    <p><b>잘한 점</b> ${esc(c.good || "")}</p>
    <p><b>고칠 점</b> ${esc(c.fix || "")}</p>
    <div class="better"><b>이렇게 말해보기</b>\n${esc(c.better || "")}</div>`;
  const b = document.createElement("button");
  b.className = "ghost small"; b.textContent = "예시 답변 듣기";
  b.onclick = () => { stopRec(); speak(c.better || ""); };
  d.appendChild(b);
  $("log").appendChild(d);
}

/* ---------------- 리포트 ---------------- */
async function makeReport() {
  state.ended = true;
  stopRec(); stopTimer(); stopSpeaking(); setAnswerEnabled(false);
  if (!state.history.some((h) => h.role === "candidate")) {
    show("report");
    $("reportFile").textContent = "";
    $("scoreBox").classList.add("hidden");
    $("reportBody").innerHTML = "<p>답변 기록이 없어 리포트 생략.</p>";
    return;
  }
  show("report");
  $("reportFile").textContent = "";
  $("scoreBox").classList.add("hidden");
  $("reportBody").innerHTML = "<p>리포트 작성 중… (1~2분 소요)</p>";
  try {
    const r = await api("/api/report", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setup: state.setup, history: state.history, coachings: state.coachings }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || r.statusText);
    $("reportBody").innerHTML = renderMd(data.markdown);
    const sm = data.markdown.match(/총점\s*[:：]?\s*\**\s*(\d{1,3})\s*\/\s*100/);
    if (sm) { $("scoreNum").textContent = sm[1].padStart(2, "0"); $("scoreBox").classList.remove("hidden"); }
    $("reportFile").textContent = `저장: results\\${data.file}`;
  } catch (e) {
    $("reportBody").innerHTML = `<p>리포트 작성 실패: ${esc(e.message)}</p>`;
    const b = document.createElement("button");
    b.className = "primary"; b.textContent = "다시 시도"; b.onclick = makeReport;
    $("reportBody").appendChild(b);
  }
}

/* ---------------- 간단 마크다운 변환 ---------------- */
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function inline(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); }
function renderMd(md) {
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^(#{1,3})\s+(.*)/))) { close(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    else if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (list !== "ul") { close(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== "ol") { close(); out.push("<ol>"); list = "ol"; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^>\s?(.*)/))) { close(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); }
    else if (/^-{3,}$/.test(line)) { close(); out.push("<hr>"); }
    else if (line.trim()) { close(); out.push(`<p>${inline(line)}</p>`); }
    else close();
  }
  close();
  return out.join("\n");
}
const DB_NAME = "voice-diary-db";
const STORE = "entries";
const SETTINGS_KEY = "voice-diary-settings-v3";
const LEGACY_SETTINGS_KEY = "voice-diary-settings-v2";
const SEED_KEY = "voice-diary-seeded-v3";

const DEFAULT_MOODS = [
  { id: "happy", name: "开心", color: "#F3B65A" },
  { id: "calm", name: "平静", color: "#69B8FF" },
  { id: "sad", name: "难过", color: "#7C86FF" },
  { id: "anxious", name: "焦虑", color: "#FF7E9F" }
];

const PALETTE = [
  "#F3B65A", "#FF9A7A", "#FF7E9F", "#D89DFF", "#8D8CFF", "#69B8FF",
  "#61D4C0", "#78D27B", "#A6D36F", "#D6B16C", "#C88D7D", "#98A6D9"
];

const S = {
  entries: [],
  page: "today",
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selectedDate: null,
  recorder: null,
  chunks: [],
  recordStartedAt: null,
  recordTimer: null,
  pendingBlob: null,
  activeAudio: null,
  activeAudioId: null,
  gestureStartX: 0,
  gestureStartY: 0,
  settings: {
    theme: "deep",
    moods: DEFAULT_MOODS
  }
};

const $ = (id) => document.getElementById(id);
const R = {
  body: document.body,
  pageTitle: $("pageTitle"),
  pageSubtitle: $("pageSubtitle"),
  todayDate: $("todayDate"),
  settingsTrigger: $("settingsTrigger"),
  pagerShell: $("pagerShell"),
  pagerTrack: $("pagerTrack"),
  monthLabel: $("monthLabel"),
  grid: $("grid"),
  overlay: $("overlay"),
  recTime: $("recTime"),
  colorModal: $("colorModal"),
  swatchGrid: $("swatchGrid"),
  dayDrawer: $("dayDrawer"),
  drawerTitle: $("drawerTitle"),
  drawerSub: $("drawerSub"),
  dayList: $("dayList"),
  settingsModal: $("settingsModal"),
  moodList: $("moodList"),
  palette: $("palette"),
  moodName: $("moodName"),
  moodColor: $("moodColor"),
  previewColor: $("previewColor")
};

const pad = (n) => String(n).padStart(2, "0");
const formatDuration = (ms) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
};
const formatDate = (date) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
const formatToday = (date) => new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" }).format(date);
const formatTime = (date) => new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(date);
const dateKey = (value) => {
  const date = new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const sorted = (list) => [...list].sort((a, b) => new Date(b.date) - new Date(a.date));
const uuid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

function readSettings() {
  const candidates = [SETTINGS_KEY, LEGACY_SETTINGS_KEY];
  for (const key of candidates) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const theme = parsed.theme === "light" || parsed.theme === "dim" ? "light" : "deep";
      const moods = Array.isArray(parsed.moods) && parsed.moods.length ? parsed.moods : DEFAULT_MOODS;
      return { theme, moods };
    } catch (error) {
      console.error(error);
    }
  }
  return { theme: "deep", moods: DEFAULT_MOODS };
}

function writeSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(S.settings));
}

function applyTheme() {
  R.body.dataset.theme = S.settings.theme;
  document.querySelectorAll(".theme-btn").forEach((button) => {
    button.classList.toggle("on", button.dataset.theme === S.settings.theme);
  });
}

function moodById(id) {
  return S.settings.moods.find((mood) => mood.id === id) || S.settings.moods[0] || DEFAULT_MOODS[0];
}

function normalizeEntry(entry) {
  return {
    ...entry,
    moodId: entry.moodId || entry.emotion || DEFAULT_MOODS[0].id
  };
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getAllEntries() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
    request.onsuccess = () => resolve((request.result || []).map(normalizeEntry));
    request.onerror = () => reject(request.error);
  });
}

async function saveEntry(entry) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function removeEntry(entryId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(entryId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function setPage(page) {
  S.page = page;
  const offset = page === "today" ? 0 : -50;
  R.pagerTrack.style.transform = `translateX(${offset}%)`;

  document.querySelectorAll(".dot-btn").forEach((button) => {
    button.classList.toggle("on", button.dataset.page === page);
  });

  if (page === "today") {
    R.pageTitle.textContent = "Today";
    R.pageSubtitle.textContent = "左右滑动切换今天和日历。";
    R.settingsTrigger.classList.remove("show");
  } else {
    R.pageTitle.textContent = "Calendar";
    R.pageSubtitle.textContent = "右上角打开设置。";
    R.settingsTrigger.classList.add("show");
  }
}

function stopActiveAudio(exceptId = null) {
  if (S.activeAudio && S.activeAudioId !== exceptId) {
    S.activeAudio.pause();
    S.activeAudio.currentTime = 0;
    S.activeAudio = null;
    S.activeAudioId = null;
  }
}

function bindPlayer(container, entry) {
  const play = container.querySelector("[data-play]");
  const fill = container.querySelector("[data-fill]");
  const time = container.querySelector("[data-time]");
  const durationText = formatDuration(entry.duration);
  time.textContent = durationText;

  if (!entry.audioBlob) {
    play.disabled = true;
    play.textContent = "·";
    play.title = "示例数据不含真实音频";
    return;
  }

  const audio = new Audio(URL.createObjectURL(entry.audioBlob));
  audio.addEventListener("timeupdate", () => {
    const ratio = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
    fill.style.width = `${ratio}%`;
    time.textContent = `${formatDuration(audio.currentTime * 1000)} / ${durationText}`;
  });

  audio.addEventListener("ended", () => {
    fill.style.width = "0%";
    time.textContent = durationText;
    play.textContent = "▶";
    if (S.activeAudioId === entry.id) {
      S.activeAudio = null;
      S.activeAudioId = null;
    }
  });

  play.addEventListener("click", () => {
    if (S.activeAudioId === entry.id && !audio.paused) {
      audio.pause();
      play.textContent = "▶";
      return;
    }
    stopActiveAudio(entry.id);
    S.activeAudio = audio;
    S.activeAudioId = entry.id;
    audio.play();
    play.textContent = "⏸";
  });
}

function entriesByDate(keyValue) {
  return sorted(S.entries.filter((entry) => dateKey(entry.date) === keyValue));
}

function dayColor(keyValue) {
  const items = entriesByDate(keyValue);
  if (!items.length) return null;
  return moodById(items[0].moodId).color;
}

function renderCalendar() {
  R.monthLabel.textContent = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(S.month);
  R.grid.innerHTML = "";

  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach((weekday) => {
    const cell = document.createElement("div");
    cell.className = "wk";
    cell.textContent = weekday;
    R.grid.appendChild(cell);
  });

  const first = new Date(S.month.getFullYear(), S.month.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());

  for (let index = 0; index < 42; index += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const keyValue = dateKey(date);
    const color = dayColor(keyValue);
    const button = document.createElement("button");
    button.className = `day${date.getMonth() !== S.month.getMonth() ? " out" : ""}${S.selectedDate === keyValue ? " sel" : ""}${color ? "" : " empty-day"}`;
    button.type = "button";
    button.innerHTML = `
      <span class="day-fill" style="background:${color || "transparent"}"></span>
      <span class="num">${date.getDate()}</span>
    `;
    button.addEventListener("click", () => openDayDrawer(date));
    R.grid.appendChild(button);
  }
}

function renderDayDrawer(day) {
  const date = new Date(day);
  const items = entriesByDate(dateKey(date));
  R.drawerTitle.textContent = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(date);
  R.drawerSub.textContent = items.length ? `当天共 ${items.length} 条语音。` : "这一天还没有语音日记。";
  R.dayList.innerHTML = "";

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "setting-card";
    empty.textContent = "还没有内容，下一次情绪到来时可以留在这里。";
    R.dayList.appendChild(empty);
    return;
  }

  items.forEach((entry) => {
    const mood = moodById(entry.moodId);
    const item = document.createElement("div");
    item.className = "day-item";
    item.innerHTML = `
      <div class="row">
        <div>
          <div class="date">${formatTime(new Date(entry.date))}</div>
          <div class="meta">${formatDuration(entry.duration)}</div>
        </div>
        <div class="entry-actions">
          <span class="mood-chip" style="background:${mood.color}"></span>
          <button class="trash-btn" data-delete type="button" aria-label="删除这条录音">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M9 3h6M4 7h16M10 11v6M14 11v6M7 7l1 12h8l1-12" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </button>
        </div>
      </div>
      <div class="player">
        <button class="play" data-play type="button" aria-label="播放">▶</button>
        <div class="bar"><div class="fill" data-fill></div></div>
        <div class="time" data-time>${formatDuration(entry.duration)}</div>
      </div>
    `;
    R.dayList.appendChild(item);
    bindPlayer(item, entry);
    item.querySelector("[data-delete]").addEventListener("click", async () => {
      await deleteEntry(entry.id);
    });
  });
}

function openDayDrawer(day) {
  S.selectedDate = dateKey(day);
  renderCalendar();
  renderDayDrawer(day);
  R.dayDrawer.classList.add("show");
}

function renderMoodLibrary() {
  R.moodList.innerHTML = "";
  S.settings.moods.forEach((mood) => {
    const row = document.createElement("div");
    row.className = "mood-row";
    row.innerHTML = `
      <span class="mood-chip" style="background:${mood.color}"></span>
      <div>
        <div class="mood-name">${mood.name}</div>
        <div class="color-code">${mood.color}</div>
      </div>
    `;
    R.moodList.appendChild(row);
  });
}

function renderPalette() {
  R.palette.innerHTML = "";
  PALETTE.forEach((color) => {
    const button = document.createElement("button");
    button.type = "button";
    button.style.background = color;
    button.title = color;
    button.addEventListener("click", () => {
      R.moodColor.value = color;
      R.previewColor.style.background = color;
    });
    R.palette.appendChild(button);
  });
}

function renderMoodSwatches() {
  R.swatchGrid.innerHTML = "";
  S.settings.moods.forEach((mood) => {
    const button = document.createElement("button");
    button.className = "swatch-btn";
    button.type = "button";
    button.title = mood.name;
    button.setAttribute("aria-label", mood.name);
    button.innerHTML = `<span style="background:${mood.color}"></span>`;
    button.addEventListener("click", () => saveMoodForPendingEntry(mood.id));
    R.swatchGrid.appendChild(button);
  });
}

async function refresh() {
  S.entries = await getAllEntries();
  renderCalendar();
  R.todayDate.textContent = formatToday(new Date());
}

function tickRecording() {
  if (S.recordStartedAt) {
    R.recTime.textContent = formatDuration(Date.now() - S.recordStartedAt);
  }
}

async function startRecording() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    window.alert("当前浏览器不支持录音。你仍然可以先查看交互原型。");
    return;
  }

  try {
    stopActiveAudio();
    S.chunks = [];
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    S.recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    S.recordStartedAt = Date.now();
    tickRecording();
    S.recordTimer = window.setInterval(tickRecording, 250);

    S.recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        S.chunks.push(event.data);
      }
    };

    S.recorder.onstop = () => {
      clearInterval(S.recordTimer);
      R.overlay.classList.remove("show");
      S.pendingBlob = new Blob(S.chunks, { type: S.chunks[0]?.type || "audio/webm" });
      stream.getTracks().forEach((track) => track.stop());
      renderMoodSwatches();
      R.colorModal.classList.add("show");
    };

    R.overlay.classList.add("show");
    S.recorder.start();
  } catch (error) {
    console.error(error);
    window.alert("没有拿到麦克风权限，录音没能开始。");
  }
}

function stopRecording() {
  if (S.recorder && S.recorder.state !== "inactive") {
    S.recorder.stop();
  }
}

async function saveMoodForPendingEntry(moodId) {
  if (!S.pendingBlob || !S.recordStartedAt) return;
  await saveEntry({
    id: uuid(),
    date: new Date().toISOString(),
    duration: Date.now() - S.recordStartedAt,
    audioBlob: S.pendingBlob,
    moodId
  });
  S.pendingBlob = null;
  S.recordStartedAt = null;
  R.recTime.textContent = "00:00";
  R.colorModal.classList.remove("show");
  await refresh();
}

async function deleteEntry(entryId) {
  if (S.activeAudioId === entryId) {
    stopActiveAudio();
  }
  await removeEntry(entryId);
  await refresh();
  if (S.selectedDate) {
    renderDayDrawer(S.selectedDate);
  }
}

async function seedEntries() {
  if (localStorage.getItem(SEED_KEY)) return;
  const existing = await getAllEntries();
  if (existing.length) {
    localStorage.setItem(SEED_KEY, "1");
    return;
  }

  const now = Date.now();
  const samples = [
    { offset: 1000 * 60 * 48, moodId: "calm", duration: 32000 },
    { offset: 1000 * 60 * 60 * 3, moodId: "happy", duration: 18000 },
    { offset: 1000 * 60 * 60 * 26, moodId: "sad", duration: 48000 },
    { offset: 1000 * 60 * 60 * 54, moodId: "anxious", duration: 21000 }
  ].map((sample, index) => ({
    id: `seed-${index}`,
    date: new Date(now - sample.offset).toISOString(),
    duration: sample.duration,
    moodId: sample.moodId,
    audioBlob: null
  }));

  await Promise.all(samples.map(saveEntry));
  localStorage.setItem(SEED_KEY, "1");
}

function addMood() {
  const name = R.moodName.value.trim();
  const color = R.moodColor.value;
  if (!name) {
    window.alert("先给这个心情起一个名字。");
    return;
  }

  S.settings.moods = [...S.settings.moods, { id: uuid(), name, color }];
  writeSettings();
  renderMoodLibrary();
  renderMoodSwatches();
  R.moodName.value = "";
  R.moodColor.value = "#d7a6ff";
  R.previewColor.style.background = "#d7a6ff";
}

function closeBackdrop(event) {
  if (event.target === R.colorModal) {
    R.colorModal.classList.remove("show");
    S.pendingBlob = null;
    S.recordStartedAt = null;
    R.recTime.textContent = "00:00";
  }
  if (event.target === R.dayDrawer) {
    R.dayDrawer.classList.remove("show");
  }
  if (event.target === R.settingsModal) {
    R.settingsModal.classList.remove("show");
  }
}

function handleGestureStart(event) {
  const touch = event.touches[0];
  S.gestureStartX = touch.clientX;
  S.gestureStartY = touch.clientY;
}

function handleGestureEnd(event) {
  const touch = event.changedTouches[0];
  const deltaX = touch.clientX - S.gestureStartX;
  const deltaY = touch.clientY - S.gestureStartY;

  if (Math.abs(deltaX) < 48 || Math.abs(deltaX) < Math.abs(deltaY)) return;
  if (deltaX < 0) setPage("calendar");
  if (deltaX > 0) setPage("today");
}

function initEvents() {
  $("startRecord").addEventListener("click", startRecording);
  $("stop").addEventListener("click", stopRecording);
  $("prev").addEventListener("click", () => {
    S.month = new Date(S.month.getFullYear(), S.month.getMonth() - 1, 1);
    renderCalendar();
  });
  $("next").addEventListener("click", () => {
    S.month = new Date(S.month.getFullYear(), S.month.getMonth() + 1, 1);
    renderCalendar();
  });
  $("addMood").addEventListener("click", addMood);
  R.moodColor.addEventListener("input", () => {
    R.previewColor.style.background = R.moodColor.value;
  });
  R.settingsTrigger.addEventListener("click", () => {
    R.settingsModal.classList.add("show");
  });
  document.querySelectorAll(".dot-btn").forEach((button) => {
    button.addEventListener("click", () => setPage(button.dataset.page));
  });
  document.querySelectorAll(".theme-btn").forEach((button) => {
    button.addEventListener("click", () => {
      S.settings.theme = button.dataset.theme;
      writeSettings();
      applyTheme();
    });
  });
  R.pagerShell.addEventListener("touchstart", handleGestureStart, { passive: true });
  R.pagerShell.addEventListener("touchend", handleGestureEnd, { passive: true });
  R.colorModal.addEventListener("click", closeBackdrop);
  R.dayDrawer.addEventListener("click", closeBackdrop);
  R.settingsModal.addEventListener("click", closeBackdrop);
}

async function init() {
  S.settings = readSettings();
  applyTheme();
  renderPalette();
  renderMoodLibrary();
  renderMoodSwatches();
  initEvents();
  await seedEntries();
  await refresh();
  setPage("today");
}

init().catch((error) => {
  console.error(error);
  window.alert("原型初始化失败，请刷新页面重试。");
});

import { listSongs, getSong, putSong, deleteSong, renumberOrders } from "./db.js";

const appEl = document.getElementById("app");
const hdrTitle = document.getElementById("hdrTitle");
const hdrActions = document.getElementById("hdrActions");

const state = {
  route: { name: "list", id: null },
  songs: [],
};

function uuid() {
  return crypto.randomUUID?.() ?? String(Date.now()) + Math.random().toString(16).slice(2);
}
function nowIso() { return new Date().toISOString(); }

function setHeader(title, actions = []) {
  hdrTitle.textContent = title;
  hdrActions.innerHTML = "";
  for (const a of actions) hdrActions.appendChild(a);
}

function btn(label, opts = {}) {
  const b = document.createElement("button");
  b.className = "btn" + (opts.variant ? " " + opts.variant : "");
  b.textContent = label;
  if (opts.onClick) b.addEventListener("click", opts.onClick);
  return b;
}

function navigate(name, id = null) {
  state.route = { name, id };
  render();
}

// -------------------- Chord Parsing & Rendering --------------------
/**
 * 1行のテキストから:
 * - 表示用歌詞 (コード除去)
 * - コード位置配列 [{idx, chord}]
 */
function parseLine(line) {
  const chords = [];
  let lyric = "";
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    if (ch === "[") {
      const end = line.indexOf("]", i + 1);
      if (end !== -1) {
        const chord = line.slice(i + 1, end).trim();
        if (chord) chords.push({ idx: lyric.length, chord });
        i = end + 1;
        continue;
      }
    }
    lyric += ch;
    i++;
  }
  return { lyric, chords };
}

/**
 * body を pages に分割
 * - {section: XXX} でページ開始
 * - section が無い場合は空行2連続でも分割
 */
function splitToPages(body) {
  const lines = body.replace(/\r\n/g, "\n").split("\n");

  const pages = [];
  let current = { label: "", lines: [] };

  const pushCurrent = () => {
    // 空ページは入れない
    const hasContent = current.lines.some(l => l.trim().length > 0);
    if (hasContent || current.label) pages.push(current);
    current = { label: "", lines: [] };
  };

  let blankStreak = 0;

  for (const raw of lines) {
    const line = raw ?? "";
    const sec = line.match(/^\s*\{section:\s*(.+?)\s*\}\s*$/i);
    if (sec) {
      pushCurrent();
      current.label = sec[1];
      blankStreak = 0;
      continue;
    }

    if (line.trim() === "") blankStreak++;
    else blankStreak = 0;

    current.lines.push(line);

    // section無し運用のため：空行2回でページ分割（任意の保険）
    if (blankStreak >= 2) {
      pushCurrent();
      blankStreak = 0;
    }
  }
  pushCurrent();

  // 何もなかった場合の保険
  if (pages.length === 0) pages.push({ label: "", lines: [""] });
  return pages;
}

function renderChordLine(container, rawLine) {
  const { lyric, chords } = parseLine(rawLine);

  const lineBlock = document.createElement("div");
  lineBlock.className = "lineBlock";

  const lineCanvas = document.createElement("div");
  lineCanvas.className = "lineCanvas";

  // 歌詞（1文字=1emセル）
  const lyricRow = document.createElement("div");
  lyricRow.className = "lyricRow";
  const chars = Array.from(lyric); // サロゲート対策

  for (const c of chars.length ? chars : [" "]) {
    const cell = document.createElement("span");
    cell.className = "chCell";
    cell.textContent = c === " " ? "\u00A0" : c;
    lyricRow.appendChild(cell);
  }

  // コード（absolute配置）
  const chordsLayer = document.createElement("div");
  chordsLayer.className = "chordsLayer";

  for (const { idx, chord } of chords) {
    const chordEl = document.createElement("span");
    chordEl.className = "chord";
    chordEl.textContent = chord;
    chordEl.style.left = `${idx}em`;
    chordsLayer.appendChild(chordEl);
  }

  lineCanvas.appendChild(chordsLayer);
  lineCanvas.appendChild(lyricRow);
  lineBlock.appendChild(lineCanvas);

  container.appendChild(lineBlock);
}

// -------------------- Screens --------------------
async function loadSongs() {
  state.songs = await listSongs();
  // order が未設定なら採番
  if (state.songs.some(s => typeof s.order !== "number")) {
    await renumberOrders();
    state.songs = await listSongs();
  }
  state.songs.sort((a,b)=> (a.order ?? 0) - (b.order ?? 0));
}

function screenList() {
  setHeader("曲リスト", [
    btn("追加", { variant: "primary", onClick: () => navigate("edit", "new") }),
  ]);

  const wrap = document.createElement("div");
  wrap.className = "list";

  const addCard = document.createElement("div");
  addCard.className = "addCard";
  addCard.innerHTML = `
    <div>
      <div class="label">＋ 曲を追加する</div>
      <div class="hint">タップしてタイトルと歌詞/コードを保存</div>
    </div>
    <div class="pill">NEW</div>
  `;
  addCard.addEventListener("click", () => navigate("edit", "new"));
  wrap.appendChild(addCard);

  const listEl = document.createElement("div");
  listEl.id = "songList";
  listEl.className = "list";

  for (const s of state.songs) {
    const card = document.createElement("div");
    card.className = "card";
    card.dataset.id = s.id;

    const subParts = [];
    if (s.key) subParts.push(`Key:${s.key}`);
    if (s.tempo) subParts.push(`BPM:${s.tempo}`);
    const sub = subParts.length ? subParts.join(" / ") : "タップで表示";

    card.innerHTML = `
      <div class="meta">
        <div class="name">${escapeHtml(s.title || "(no title)")}</div>
        <div class="sub">${escapeHtml(sub)}</div>
      </div>
      <div class="handle" title="長押ししてドラッグ">≡</div>
    `;

    card.addEventListener("click", (e) => {
      // ハンドル操作はクリック遷移しない
      if (e.target?.classList?.contains("handle")) return;
      navigate("view", s.id);
    });

    listEl.appendChild(card);
  }
  wrap.appendChild(listEl);

  // SortableJS
  new Sortable(listEl, {
    animation: 150,
    handle: ".handle",
    delay: 150,            // 長押し開始に寄せる
    delayOnTouchOnly: true,
    onEnd: async () => {
      const ids = Array.from(listEl.children).map(el => el.dataset.id);
      // 間隔採番（1000刻み）
      let order = 1000;
      for (const id of ids) {
        const song = state.songs.find(s => s.id === id);
        if (!song) continue;
        song.order = order;
        order += 1000;
        song.updatedAt = nowIso();
        await putSong(song);
      }
      await loadSongs();
      // 画面はそのまま
    },
  });

  return wrap;
}

function screenEdit(songId) {
  const isNew = songId === "new";
  const song = isNew
    ? { id: uuid(), title: "", artist: "", key: "", tempo: "", body: sampleBody(), order: (state.songs.at(-1)?.order ?? 0) + 1000, updatedAt: nowIso() }
    : state.songs.find(s => s.id === songId);

  if (!song) {
    const d = document.createElement("div");
    d.textContent = "曲が見つかりません。";
    return d;
  }

  setHeader(isNew ? "曲を追加" : "曲を編集", [
    btn("戻る", { onClick: () => navigate("list") }),
  ]);

  const form = document.createElement("div");
  form.className = "form";

  const title = inputField("タイトル（必須）", "例：奏", song.title);
  const key = inputField("Key（任意）", "例：G", song.key ?? "");
  const tempo = inputField("BPM（任意）", "例：75", song.tempo ?? "");
  const body = textareaField("本文（歌詞＋コード）", song.body ?? "");

  const help = document.createElement("div");
  help.className = "help";
  help.innerHTML = `
    <div>書き方：</div>
    <div>・コードは <b>[G]</b> のように書くと、その位置の「上」に表示します。</div>
    <div>・ページ（ワンコーラス）を分けるには <b>{section: A}</b> のように書きます。</div>
  `;

  const row = document.createElement("div");
  row.className = "row";

  const saveBtn = btn("保存", { variant: "primary", onClick: async () => {
    const t = title.input.value.trim();
    if (!t) { alert("タイトルを入力してください"); return; }

    const updated = {
      ...song,
      title: t,
      key: key.input.value.trim(),
      tempo: tempo.input.value.trim(),
      body: body.textarea.value,
      updatedAt: nowIso(),
    };
    await putSong(updated);
    await loadSongs();
    navigate("view", updated.id);
  }});

  const previewBtn = btn("プレビュー", { onClick: async () => {
    // 保存せず一時的に表示したい場合は簡易保存（本運用ならOK）
    const t = title.input.value.trim() || "(no title)";
    const tmp = {
      ...song,
      title: t,
      key: key.input.value.trim(),
      tempo: tempo.input.value.trim(),
      body: body.textarea.value,
      updatedAt: nowIso(),
    };
    await putSong(tmp);
    await loadSongs();
    navigate("view", tmp.id);
  }});

  const delBtn = btn("削除", { variant: "danger", onClick: async () => {
    if (isNew) { navigate("list"); return; }
    if (!confirm("この曲を削除しますか？")) return;
    await deleteSong(song.id);
    await loadSongs();
    navigate("list");
  }});

  row.append(saveBtn, previewBtn);
  if (!isNew) row.append(delBtn);

  form.append(title.wrap, key.wrap, tempo.wrap, body.wrap, help, row);
  return form;
}

function screenView(songId) {
  const song = state.songs.find(s => s.id === songId);
  if (!song) {
    const d = document.createElement("div");
    d.textContent = "曲が見つかりません。";
    return d;
  }

  let pages = splitToPages(song.body || "");
  let pageIndex = 0;

  const wrap = document.createElement("div");
  wrap.className = "viewerWrap";

  setHeader("表示", [
    btn("戻る", { onClick: () => navigate("list") }),
    btn("編集", { variant: "primary", onClick: () => navigate("edit", song.id) }),
  ]);

  const vh = document.createElement("div");
  vh.className = "viewerHeader";
  const title = document.createElement("div");
  title.className = "songTitle";
  title.textContent = song.title;

  const pageInfo = document.createElement("div");
  pageInfo.className = "pageInfo";

  vh.append(title, pageInfo);

  const page = document.createElement("div");
  page.className = "page";

  const footer = document.createElement("div");
  footer.className = "footerBar";
  footer.innerHTML = `
    <div class="pill">上：前 / 下：次</div>
    <div class="pill">${escapeHtml(song.key ? `Key:${song.key}` : "Key:-")}</div>
  `;

  // タップ領域
  const prevZone = document.createElement("div");
  prevZone.className = "tapZone prev";
  const nextZone = document.createElement("div");
  nextZone.className = "tapZone next";

  prevZone.addEventListener("click", () => {
    if (pageIndex > 0) {
      pageIndex--;
      draw();
    }
  });
  nextZone.addEventListener("click", () => {
    if (pageIndex < pages.length - 1) {
      pageIndex++;
      draw();
    }
  });

  // draw
  function draw() {
    page.innerHTML = "";
    page.append(prevZone, nextZone);

    const p = pages[pageIndex];
    pageInfo.textContent = `${pageIndex + 1} / ${pages.length}`;

    if (p.label) {
      const sec = document.createElement("div");
      sec.className = "sectionLabel";
      sec.textContent = `SECTION: ${p.label}`;
      page.appendChild(sec);
    }

    const content = document.createElement("div");
    for (const line of p.lines) {
      // 空行は少し間をあける
      if (line.trim() === "") {
        const spacer = document.createElement("div");
        spacer.style.height = "10px";
        content.appendChild(spacer);
        continue;
      }
      renderChordLine(content, line);
    }
    page.appendChild(content);
  }

  draw();
  wrap.append(vh, page, footer);
  return wrap;
}

// -------------------- UI Helpers --------------------
function inputField(label, placeholder, value) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const lab = document.createElement("label");
  lab.textContent = label;
  const input = document.createElement("input");
  input.placeholder = placeholder;
  input.value = value ?? "";
  wrap.append(lab, input);
  return { wrap, input };
}
function textareaField(label, value) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const lab = document.createElement("label");
  lab.textContent = label;
  const textarea = document.createElement("textarea");
  textarea.value = value ?? "";
  wrap.append(lab, textarea);
  return { wrap, textarea };
}
function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function sampleBody() {
  return `{section: A}
[G]改札の前 つなぐ手と手
[Em]いつものざわめき

{section: B}
[C]ふとした仕草に [D]目を奪われて
[G]心が追いつかない
`;
}

// -------------------- App bootstrap --------------------
async function ensureSeed() {
  await loadSongs();
  if (state.songs.length === 0) {
    const seed = {
      id: uuid(),
      title: "サンプル曲",
      key: "G",
      tempo: "75",
      body: sampleBody(),
      order: 1000,
      updatedAt: nowIso(),
    };
    await putSong(seed);
    await loadSongs();
  }
}

async function render() {
  await loadSongs();

  appEl.innerHTML = "";
  const r = state.route;

  if (r.name === "list") appEl.appendChild(screenList());
  if (r.name === "edit") appEl.appendChild(screenEdit(r.id));
  if (r.name === "view") appEl.appendChild(screenView(r.id));
}

(async function init() {
  await ensureSeed();
  render();
})();

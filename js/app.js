import { CONFIG } from "./config.js";
import { decryptJson, encryptJson } from "./crypto.js";
import {
  clearToken,
  fetchContent,
  getToken,
  listDataCommits,
  putJsonFile,
  setToken,
  testToken,
} from "./github.js";

const PASS_KEY = "xinghong-kb.sessionPassword";
const TITLES = {
  kb: "知識庫",
  map: "知識地圖",
  inbox: "未收錄問題",
  guide: "使用說明",
  history: "版本紀錄",
};
const CAT_COLORS = ["#f2c14e", "#e8a838", "#f0d78c", "#7fd1c7", "#6eb0e0", "#e7a3b8", "#c7b0ea", "#8fd18a", "#f0a06a", "#d98b8b"];

const state = {
  password: "",
  kb: null,
  inbox: null,
  kbSha: null,
  inboxSha: null,
  route: "kb",
  routeArg: "",
  filters: { q: "", category: "", status: "" },
  inboxFilters: { q: "", status: "" },
  mapQuery: "",
  mapCategory: "",
  mapLabels: false,
  saving: false,
};

const mapState = { sig: "", nodes: [], links: [], cam: { x: 0, y: 0, k: 1 }, drag: null, hover: -1, raf: 0 };

function $(id) { return document.getElementById(id); }

function h(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "hidden") node.hidden = !!value;
    else node.setAttribute(key, String(value));
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function nowIso() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}+08:00`;
}

function formatTaipei(iso, withTime = true) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  const day = `${get("year")}-${get("month")}-${get("day")}`;
  return withTime ? `${day} ${get("hour")}:${get("minute")}` : day;
}

function norm(value) { return String(value || "").toLowerCase().replace(/\s+/g, ""); }

function categoriesOf(entries) {
  const list = [];
  for (const entry of entries) if (!list.includes(entry.category)) list.push(entry.category);
  return list;
}

function idNum(id) {
  const match = /^Q(\d+)$/.exec(id || "");
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function sortedEntries() {
  return [...state.kb.entries].sort((a, b) => idNum(a.id) - idNum(b.id) || a.id.localeCompare(b.id));
}

function snippet(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, 88);
}

function badge(status) {
  const kind = status === "確認" || status === "已補進知識庫" ? "ok"
    : status === "待確認" || status === "未處理" ? "wait"
    : status === "不用補" ? "muted" : "amber";
  return h("span", { class: "badge badge-" + kind, text: status });
}

function appendRichText(parent, text) {
  const source = String(text || "");
  const re = /https?:\/\/[^\s<>"']+/g;
  let last = 0;
  let match;
  while ((match = re.exec(source))) {
    if (match.index > last) parent.append(document.createTextNode(source.slice(last, match.index)));
    const raw = match[0];
    const url = raw.replace(/[)）\]】.,，。；;]+$/g, "");
    const link = document.createElement("a");
    link.href = url;
    link.textContent = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    parent.append(link);
    if (url.length < raw.length) parent.append(document.createTextNode(raw.slice(url.length)));
    last = match.index + raw.length;
  }
  if (last < source.length) parent.append(document.createTextNode(source.slice(last)));
}

function matchEntry(entry, query) {
  if (!query) return true;
  const needle = norm(query);
  const hay = norm([entry.id, entry.question, entry.answer, entry.category, entry.sourceText, ...(entry.sources || [])].join("\n"));
  if (/^q\d+$/.test(needle)) return new RegExp(needle + "(?!\\d)").test(hay);
  return hay.includes(needle);
}

function visibleEntries() {
  return sortedEntries().filter((entry) => {
    if (state.filters.category && entry.category !== state.filters.category) return false;
    if (state.filters.status && entry.status !== state.filters.status) return false;
    return matchEntry(entry, state.filters.q);
  });
}

function humanize(error) {
  const status = error && error.status;
  if (status === 401) return "權杖無效或已過期，請重新管理登入。";
  if (status === 403) return "權杖沒有寫入這個儲存庫的權限。";
  if (status === 404) return "找不到 GitHub 上的資料檔。";
  if (status === 409) return "遠端已有較新版本，請重新整理後再改。";
  return String((error && error.message) || "操作失敗").replace(/github_pat_\w+|ghp_\w+|ghs_\w+/g, "…").slice(0, 180);
}

let toastTimer = 0;
function toast(message, bad = false) {
  const node = $("toast");
  node.hidden = false;
  node.textContent = message;
  node.classList.toggle("bad", bad);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3600);
}

function hasToken() { return !!getToken(); }

function updateChrome() {
  document.querySelectorAll(".tabs a").forEach((link) => {
    const active = link.dataset.route === state.route;
    link.classList.toggle("active", active);
    link.setAttribute("aria-current", active ? "page" : "false");
  });
  const admin = $("admin-btn");
  admin.textContent = hasToken() ? "管理中" : "管理登入";
  admin.classList.toggle("is-on", hasToken());
  document.title = (TITLES[state.route] || "知識庫") + " · 星鴻知識庫";
}

function parseRoute() {
  const hash = location.hash.replace(/^#\/?/, "");
  const [page, arg] = hash.split("/");
  const known = { kb: 1, map: 1, inbox: 1, guide: 1, history: 1 };
  return { page: known[page] ? page : "kb", arg: arg ? decodeURIComponent(arg) : "" };
}

function showPage(name) {
  for (const id of ["kb", "map", "inbox", "guide", "history"]) {
    $("page-" + id).hidden = id !== name;
  }
}

async function loadEncrypted(path) {
  const token = getToken();
  try {
    return await fetchContent(path, { token });
  } catch (error) {
    const response = await fetch(path, { cache: "no-store" });
    if (!response.ok) throw error;
    return { sha: null, json: await response.json(), fallback: true };
  }
}

function showLoginForm(errorMessage = "") {
  $("login").hidden = false;
  $("app").hidden = true;
  $("login-status").hidden = true;
  $("login-submit").disabled = false;
  const error = $("login-error");
  error.hidden = !errorMessage;
  error.textContent = errorMessage;
  document.title = "請輸入管理密碼 · 星鴻知識庫";
}

async function unlock(password) {
  const kbFile = await loadEncrypted(CONFIG.kbPath);
  const inboxFile = await loadEncrypted(CONFIG.inboxPath);
  const kb = await decryptJson(kbFile.json, password);
  const inbox = await decryptJson(inboxFile.json, password);
  if (!kb || !Array.isArray(kb.entries) || !inbox || !Array.isArray(inbox.items)) {
    const error = new Error("bad-format");
    error.code = "bad-format";
    throw error;
  }
  state.password = password;
  state.kb = kb;
  state.inbox = inbox;
  state.kbSha = kbFile.sha;
  state.inboxSha = inboxFile.sha;
  sessionStorage.setItem(PASS_KEY, password);
  $("login-password").value = "";
  $("login").hidden = true;
  $("app").hidden = false;
  applyRoute();
}

async function onLogin(event) {
  event.preventDefault();
  const password = $("login-password").value.trim();
  if (!password) return;
  $("login-error").hidden = true;
  $("login-status").hidden = false;
  $("login-status").textContent = "正在解開資料…";
  $("login-submit").disabled = true;
  await new Promise((resolve) => setTimeout(resolve, 20));
  try {
    await unlock(password);
  } catch (error) {
    sessionStorage.removeItem(PASS_KEY);
    if (error && (error.code === "bad-password" || error.name === "OperationError")) {
      showLoginForm("密碼不正確，請再試一次。");
    } else if (error && error.code === "bad-format") {
      showLoginForm("資料格式不對，無法解開。");
    } else {
      showLoginForm(humanize(error));
    }
  }
}

function logout() {
  state.password = "";
  state.kb = null;
  state.inbox = null;
  state.kbSha = null;
  state.inboxSha = null;
  sessionStorage.removeItem(PASS_KEY);
  closeModal();
  for (const id of ["kb", "map", "inbox", "guide", "history"]) $("page-" + id).replaceChildren();
  $("page-map").dataset.ready = "";
  mapState.sig = "";
  showLoginForm();
}

function fillSelect(select, options, current) {
  select.replaceChildren();
  for (const option of options) {
    const node = document.createElement("option");
    node.value = option.value;
    node.textContent = option.label;
    select.append(node);
  }
  select.value = current;
}

function statButton(label, num, attrs, active) {
  return h("button", { class: "stat" + (attrs.className || "") + (active ? " active" : ""), type: "button", ...attrs }, [
    h("div", { class: "label", text: label }),
    h("div", { class: "num", text: String(num) }),
  ]);
}

function renderKb(force) {
  const page = $("page-kb");
  if (force || !page.querySelector("#kb-q")) {
    page.replaceChildren(...[
      h("div", { class: "card filters" }, [
        h("div", { class: "filter-row" }, [
          h("input", { id: "kb-q", type: "search", placeholder: "搜尋編號、關鍵字或來源代碼", value: state.filters.q, autocomplete: "off" }),
        ]),
        h("div", { class: "filter-actions" }, [
          h("select", { id: "kb-category" }),
          h("select", { id: "kb-status" }),
          h("span", { class: "grow" }),
          hasToken() ? h("button", { class: "btn btn-primary", type: "button", "data-action": "create-entry", text: "＋ 新增條目" }) : null,
        ]),
        h("p", { class: "sync", id: "kb-sync" }),
      ]),
      h("div", { class: "stats", id: "kb-stats" }),
      h("div", { class: "stats-cat", id: "kb-cats" }),
      h("p", { class: "count-line", id: "kb-count" }),
      hasToken() ? null : h("p", { class: "hint", text: "修改資料需要右上角「管理登入」。沒有權杖時只能閱讀和搜尋。" }),
      h("div", { id: "kb-list" }),
    ].filter(Boolean));
  }
  const entries = state.kb.entries;
  const cats = categoriesOf(entries);
  const confirmed = entries.filter((entry) => entry.status === "確認").length;
  const pending = entries.filter((entry) => entry.status === "待確認").length;
  fillSelect($("kb-category"), [
    { value: "", label: "所有分類" },
    ...cats.map((cat) => ({ value: cat, label: `${cat} (${entries.filter((entry) => entry.category === cat).length})` })),
  ], state.filters.category);
  fillSelect($("kb-status"), [
    { value: "", label: "所有狀態" },
    { value: "確認", label: `確認 (${confirmed})` },
    { value: "待確認", label: `待確認 (${pending})` },
  ], state.filters.status);
  if (document.activeElement !== $("kb-q")) $("kb-q").value = state.filters.q;
  $("kb-sync").textContent = `資料時間：${formatTaipei(state.kb.meta?.updatedAt)}（台北時間）。修改會加密後提交到 GitHub。`;
  const stats = $("kb-stats");
  stats.replaceChildren(
    statButton("全部條目", entries.length, { "data-action": "filter-status", "data-status": "" }, !state.filters.status && !state.filters.category),
    statButton("確認", confirmed, { "data-action": "filter-status", "data-status": "確認" }, state.filters.status === "確認"),
    statButton("待確認", pending, { "data-action": "filter-status", "data-status": "待確認" }, state.filters.status === "待確認"),
    statButton("分類", cats.length, {}),
  );
  const catRow = $("kb-cats");
  catRow.replaceChildren(...cats.map((cat, index) => {
    const count = entries.filter((entry) => entry.category === cat).length;
    const button = statButton(cat.replace(/^[一二三四五六七八九十]+、/, ""), count, {
      className: " small",
      "data-action": "filter-category",
      "data-category": cat,
      title: cat,
    }, state.filters.category === cat);
    button.style.boxShadow = `inset 3px 0 0 ${CAT_COLORS[index % CAT_COLORS.length]}`;
    return button;
  }));
  const shown = visibleEntries();
  $("kb-count").textContent = `符合 ${shown.length} 筆`;
  const list = $("kb-list");
  list.replaceChildren(...(shown.length ? shown.map((entry) => h("article", {
    class: "row", tabindex: "0", role: "button", "data-action": "open-entry", "data-id": entry.id,
  }, [
    h("div", { class: "row-top" }, [
      h("div", { class: "row-main" }, [
        h("div", { class: "qid", text: entry.id }),
        h("div", { class: "qtext", text: entry.question }),
      ]),
      badge(entry.status),
    ]),
    h("div", { class: "row-sub" }, [
      h("span", { class: "pill", text: entry.category }),
      h("span", { class: "snippet", text: snippet(entry.answer) }),
    ]),
  ])) : [h("p", { class: "empty", text: "沒有符合的條目。" })]));
}

function inboxItems() {
  const items = [...state.inbox.items].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const counts = { "": items.length };
  for (const status of ["未處理", "已補進知識庫", "不用補"]) {
    counts[status] = items.filter((item) => item.status === status).length;
  }
  const filtered = items.filter((item) => {
    if (state.inboxFilters.status && item.status !== state.inboxFilters.status) return false;
    if (!state.inboxFilters.q) return true;
    return norm(item.question + "\n" + (item.note || "")).includes(norm(state.inboxFilters.q));
  });
  return { items, counts, filtered };
}

function inboxCard(item) {
  return h("article", { class: "card item" }, [
    h("div", { class: "item-top" }, [
      h("div", { class: "row-main" }, [
        h("div", { class: "qid", text: formatTaipei(item.createdAt, false), title: formatTaipei(item.createdAt) + "（台北時間）" }),
        h("p", { text: item.question }),
        item.note ? h("p", { class: "note", text: item.note }) : null,
      ]),
      badge(item.status),
    ]),
    hasToken() ? h("div", { class: "item-actions" }, [
      h("button", { class: "btn sm btn-primary", type: "button", "data-action": "inbox-status", "data-id": item.id, "data-status": "已補進知識庫", text: "已補進知識庫" }),
      h("button", { class: "btn sm", type: "button", "data-action": "inbox-status", "data-id": item.id, "data-status": "不用補", text: "不用補" }),
      h("span", { class: "grow" }),
      h("button", { class: "btn sm btn-danger", type: "button", "data-action": "inbox-delete", "data-id": item.id, text: "刪除" }),
    ]) : null,
  ]);
}

function renderInbox(force = false) {
  const page = $("page-inbox");
  const { items, counts, filtered } = inboxItems();
  if (force || !page.querySelector("#inbox-q")) {
    page.replaceChildren(
      h("div", { class: "banner", text: "客服回答不出來的問題記在這裡。未來的機器人若要寫入，需用管理密碼解密，並以 GitHub 權杖提交加密檔。也可以在這裡手動新增。" }),
      h("div", { class: "card filters" }, [
        h("div", { class: "filter-actions" }, [
          h("input", { id: "inbox-q", type: "search", placeholder: "搜尋題目或備註", autocomplete: "off" }),
          h("select", { id: "inbox-status" }),
        ]),
      ]),
      h("div", { class: "stats", id: "inbox-stats" }),
      h("p", { class: "count-line", id: "inbox-count" }),
      h("div", { id: "inbox-form-slot" }),
      h("div", { class: "stack", id: "inbox-list" }),
    );
  }
  fillSelect($("inbox-status"), [
    { value: "", label: `所有狀態 (${counts[""]})` },
    { value: "未處理", label: `未處理 (${counts["未處理"]})` },
    { value: "已補進知識庫", label: `已補進知識庫 (${counts["已補進知識庫"]})` },
    { value: "不用補", label: `不用補 (${counts["不用補"]})` },
  ], state.inboxFilters.status);
  const query = $("inbox-q");
  if (document.activeElement !== query) query.value = state.inboxFilters.q;
  $("inbox-count").textContent = `顯示 ${filtered.length} 筆（共 ${items.length} 筆）`;
  $("inbox-stats").replaceChildren(
    statButton("全部", counts[""], { "data-action": "inbox-filter", "data-status": "" }, !state.inboxFilters.status),
    statButton("未處理", counts["未處理"], { "data-action": "inbox-filter", "data-status": "未處理" }, state.inboxFilters.status === "未處理"),
    statButton("已補進知識庫", counts["已補進知識庫"], { "data-action": "inbox-filter", "data-status": "已補進知識庫" }, state.inboxFilters.status === "已補進知識庫"),
    statButton("不用補", counts["不用補"], { "data-action": "inbox-filter", "data-status": "不用補" }, state.inboxFilters.status === "不用補"),
  );
  const slot = $("inbox-form-slot");
  const formOpen = slot.querySelector("#inbox-question") && document.activeElement && slot.contains(document.activeElement);
  if (!formOpen) {
    slot.replaceChildren(hasToken()
      ? h("form", { class: "card pad", id: "inbox-form" }, [
        h("h2", { text: "手動新增" }),
        h("label", { class: "field" }, [h("span", { text: "題目" }), h("textarea", { id: "inbox-question", required: "true" })]),
        h("label", { class: "field" }, [h("span", { text: "備註" }), h("textarea", { id: "inbox-note" })]),
        h("button", { class: "btn btn-primary", type: "submit", text: "新增未收錄問題" }),
      ])
      : h("p", { class: "hint", text: "變更狀態、刪除或新增，需要先管理登入。" }));
  }
  $("inbox-list").replaceChildren(...(filtered.length
    ? filtered.map(inboxCard)
    : [h("p", { class: "empty", text: "目前沒有未收錄問題。" })]));
}

function renderGuide() {
  const page = $("page-guide");
  const preamble = state.kb.preamble || { sections: [] };
  page.replaceChildren(h("article", { class: "card pad" }, [
    h("div", { class: "qid", text: state.kb.meta?.org || "" }),
    h("h2", { text: preamble.heading || "使用說明" }),
    h("p", { class: "lead", text: state.kb.meta?.title || "" }),
    ...((preamble.sections || []).map((section) => h("section", { class: "section" }, [
      h("h3", { text: section.heading }),
      h("div", { class: "prose", text: section.body }),
    ]))),
  ]));
}

async function renderHistory() {
  const page = $("page-history");
  page.replaceChildren(h("article", { class: "card pad" }, [
    h("h2", { text: "版本紀錄" }),
    h("p", { class: "lead", text: "每次儲存、刪除或改狀態，都會先把上一版留在 Git 歷史。這裡列出 data 目錄的提交，可以檢視並還原。" }),
    h("p", { text: "讀取版本紀錄…" }),
  ]));
  try {
    const commits = await listDataCommits(getToken());
    const table = h("table", { class: "table" }, [
      h("thead", {}, [h("tr", {}, [
        h("th", { text: "備份時間" }),
        h("th", { text: "當時動作" }),
        h("th", { text: "" }),
      ])]),
      h("tbody", {}, commits.length ? commits.map((commit) => h("tr", {}, [
        h("td", { text: formatTaipei(commit.commit?.author?.date) + "（台北時間）" }),
        h("td", { text: (commit.commit?.message || "更新資料").split("\n")[0] }),
        h("td", {}, [h("button", { class: "btn sm", type: "button", "data-action": "view-backup", "data-sha": commit.sha, text: "檢視" })]),
      ])) : [h("tr", {}, [h("td", { colspan: "3", text: "還沒有提交紀錄。" })])]),
    ]);
    page.replaceChildren(h("article", { class: "card pad" }, [
      h("h2", { text: "版本紀錄" }),
      h("p", { class: "lead", text: "每次儲存、刪除或改狀態，都會先把上一版留在 Git 歷史。這裡列出 data 目錄的提交，可以檢視並還原。" }),
      table,
    ]));
  } catch (error) {
    page.replaceChildren(h("article", { class: "card pad" }, [
      h("h2", { text: "版本紀錄" }),
      h("p", { class: "lead", text: "還讀不到 GitHub 上的提交紀錄。" }),
      h("p", { text: humanize(error) }),
    ]));
  }
}

function ensureMap() {
  const page = $("page-map");
  if (page.dataset.ready !== "1") {
    page.replaceChildren(
      h("div", { class: "map-tools" }, [
        h("input", { id: "map-q", type: "search", placeholder: "搜尋題目、編號或分類", autocomplete: "off" }),
        h("select", { id: "map-category" }),
        h("label", {}, [h("input", { id: "map-labels", type: "checkbox" }), "顯示題目"]),
        h("button", { class: "btn sm", type: "button", "data-action": "map-reset", text: "重設視角" }),
        h("span", { class: "count-line", id: "map-count" }),
      ]),
      h("div", { class: "map-card" }, [
        h("aside", { class: "legend", id: "map-legend" }),
        h("div", { class: "stage" }, [
          h("canvas", { id: "map-canvas" }),
          h("div", { class: "map-tip", id: "map-tip", hidden: true }),
        ]),
      ]),
    );
    page.dataset.ready = "1";
    bindMap();
  }
  const cats = categoriesOf(state.kb.entries);
  fillSelect($("map-category"), [{ value: "", label: "全部" }, ...cats.map((cat) => ({ value: cat, label: cat }))], state.mapCategory);
  $("map-q").value = state.mapQuery;
  $("map-labels").checked = state.mapLabels;
  const legend = $("map-legend");
  legend.replaceChildren(
    h("h3", { text: "分類（點一下聚焦）" }),
    ...cats.map((cat, index) => h("button", {
      type: "button", "data-action": "legend-cat", "data-category": cat, class: state.mapCategory === cat ? "active" : "",
    }, [
      h("i", { class: "swatch", style: `background:${CAT_COLORS[index % CAT_COLORS.length]};color:${CAT_COLORS[index % CAT_COLORS.length]}` }),
      cat.replace(/^[一二三四五六七八九十]+、/, ""),
      h("span", { class: "count", text: String(state.kb.entries.filter((entry) => entry.category === cat).length) }),
    ])),
    h("p", { text: "同分類會聚在一起。連線代表共用來源，或題目裡相近的關鍵字。" }),
  );
  const sig = `${state.kb.meta?.updatedAt || ""}:${state.kb.entries.length}`;
  requestAnimationFrame(() => {
    resizeCanvas();
    if (mapState.sig !== sig) {
      buildMap();
      mapState.sig = sig;
      simulate(280);
    }
    drawMap();
  });
}

function keywordsOf(text) {
  const grams = new Set();
  const chunks = String(text || "").match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const chunk of chunks) {
    for (let size = 2; size <= 3; size++) {
      for (let i = 0; i + size <= chunk.length; i++) grams.add(chunk.slice(i, i + size));
    }
  }
  return grams;
}

function buildMap() {
  const entries = sortedEntries();
  const cats = categoriesOf(entries);
  const width = $("map-canvas").clientWidth || 800;
  const height = $("map-canvas").clientHeight || 680;
  const nodes = entries.map((entry, index) => {
    const catIndex = Math.max(0, cats.indexOf(entry.category));
    const angle = -Math.PI / 2 + (catIndex / cats.length) * Math.PI * 2;
    const ring = 150 + (catIndex % 2) * 30;
    const homeX = Math.cos(angle) * ring;
    const homeY = Math.sin(angle) * ring * 0.78;
    const members = entries.filter((item) => item.category === entry.category);
    const offset = members.indexOf(entry);
    const spin = offset * 2.399;
    const radius = 18 + (offset % 5) * 10;
    return {
      index, entry, catIndex,
      color: CAT_COLORS[catIndex % CAT_COLORS.length],
      x: homeX + Math.cos(spin) * radius,
      y: homeY + Math.sin(spin) * radius,
      vx: 0, vy: 0, homeX, homeY,
    };
  });
  const links = [];
  const seen = new Set();
  const add = (a, b, kind) => {
    if (a === b) return;
    const key = Math.min(a, b) + ":" + Math.max(a, b);
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ a, b, kind });
  };
  const bySource = new Map();
  nodes.forEach((node, index) => {
    for (const source of node.entry.sources || []) {
      if (!bySource.has(source)) bySource.set(source, []);
      bySource.get(source).push(index);
    }
  });
  for (const group of bySource.values()) {
    if (group.length < 2 || group.length > 5) continue;
    for (let i = 1; i < group.length; i++) add(group[0], group[i], "source");
  }
  nodes.forEach((node, index) => {
    const refs = (node.entry.answer + "\n" + node.entry.question).match(/Q\d+/g) || [];
    for (const ref of refs) {
      const other = nodes.findIndex((item) => item.entry.id === ref);
      if (other >= 0) add(index, other, "ref");
    }
  });
  const docs = nodes.map((node) => keywordsOf(node.entry.question));
  const df = new Map();
  docs.forEach((set) => set.forEach((gram) => df.set(gram, (df.get(gram) || 0) + 1)));
  const used = new Array(nodes.length).fill(0);
  for (const [gram, count] of df) {
    if (count < 2 || count > 4) continue;
    const group = [];
    docs.forEach((set, index) => { if (set.has(gram)) group.push(index); });
    for (let i = 1; i < group.length; i++) {
      if (used[group[0]] > 3 || used[group[i]] > 3) continue;
      add(group[0], group[i], "keyword");
      used[group[0]]++; used[group[i]]++;
    }
  }
  cats.forEach((cat) => {
    const group = nodes.filter((node) => node.entry.category === cat).map((node) => node.index);
    for (let i = 1; i < group.length; i += 2) add(group[i - 1], group[i], "category");
  });
  mapState.nodes = nodes;
  mapState.links = links;
  mapState.cam = { x: 0, y: 0, k: Math.min(1, width / 760) };
  $("map-count").textContent = `${nodes.length} 筆 · ${links.length} 條連線`;
  void height;
}

function simulate(steps) {
  const nodes = mapState.nodes;
  for (let step = 0; step < steps; step++) {
    for (const node of nodes) { node.vx *= 0.72; node.vy *= 0.72; }
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        let dx = nodes[j].x - nodes[i].x;
        let dy = nodes[j].y - nodes[i].y;
        let dist = Math.hypot(dx, dy) || 0.1;
        const force = 520 / (dist * dist);
        dx /= dist; dy /= dist;
        nodes[i].vx -= dx * force; nodes[i].vy -= dy * force;
        nodes[j].vx += dx * force; nodes[j].vy += dy * force;
      }
    }
    for (const link of mapState.links) {
      const a = nodes[link.a];
      const b = nodes[link.b];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.1;
      const force = (dist - (link.kind === "category" ? 36 : 78)) * 0.012;
      dx /= dist; dy /= dist;
      a.vx += dx * force; a.vy += dy * force;
      b.vx -= dx * force; b.vy -= dy * force;
    }
    for (const node of nodes) {
      node.vx += (node.homeX - node.x) * 0.02;
      node.vy += (node.homeY - node.y) * 0.02;
      node.x += node.vx;
      node.y += node.vy;
    }
  }
}

function resizeCanvas() {
  const canvas = $("map-canvas");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  mapState.dpr = dpr;
  mapState.width = rect.width;
  mapState.height = rect.height;
}

function nodeScreen(node) {
  const cam = mapState.cam;
  return {
    x: (node.x + cam.x) * cam.k + mapState.width / 2,
    y: (node.y + cam.y) * cam.k + mapState.height / 2,
  };
}

function nodeVisible(node) {
  if (state.mapCategory && node.entry.category !== state.mapCategory) return false;
  if (!state.mapQuery) return true;
  return matchEntry(node.entry, state.mapQuery);
}

function drawMap() {
  const canvas = $("map-canvas");
  if (!canvas || !mapState.nodes.length) return;
  const ctx = canvas.getContext("2d");
  const dpr = mapState.dpr || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const width = mapState.width;
  const height = mapState.height;
  const gradient = ctx.createRadialGradient(width * 0.55, height * 0.45, 40, width * 0.5, height * 0.5, width * 0.7);
  gradient.addColorStop(0, "#2a2118");
  gradient.addColorStop(0.5, "#16110d");
  gradient.addColorStop(1, "#0c0907");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  const active = mapState.nodes.map(nodeVisible);
  const anyFilter = !!(state.mapQuery || state.mapCategory);
  ctx.lineWidth = 1;
  for (const link of mapState.links) {
    if (anyFilter && (!active[link.a] || !active[link.b])) continue;
    const a = nodeScreen(mapState.nodes[link.a]);
    const b = nodeScreen(mapState.nodes[link.b]);
    ctx.strokeStyle = link.kind === "source" ? "rgba(255,214,150,0.38)" : "rgba(255,220,180,0.14)";
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  mapState.nodes.forEach((node, index) => {
    const point = nodeScreen(node);
    const on = active[index];
    ctx.globalAlpha = !anyFilter || on ? 1 : 0.12;
    ctx.shadowColor = node.color;
    ctx.shadowBlur = on ? 16 : 4;
    ctx.fillStyle = node.color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, index === mapState.hover ? 6.5 : 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (state.mapLabels && on) {
      ctx.fillStyle = "rgba(255,244,230,0.88)";
      ctx.font = "11px sans-serif";
      ctx.fillText(node.entry.id + " " + node.entry.question.slice(0, 10), point.x + 7, point.y - 7);
    }
  });
  ctx.globalAlpha = 1;
}

function hitNode(x, y) {
  for (let i = mapState.nodes.length - 1; i >= 0; i--) {
    const point = nodeScreen(mapState.nodes[i]);
    if (Math.hypot(point.x - x, point.y - y) <= 10) return i;
  }
  return -1;
}

function bindMap() {
  const canvas = $("map-canvas");
  canvas.addEventListener("pointerdown", (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const index = hitNode(x, y);
    mapState.drag = { x: event.clientX, y: event.clientY, ox: event.clientX, oy: event.clientY, index, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (mapState.drag) {
      const dx = event.clientX - mapState.drag.x;
      const dy = event.clientY - mapState.drag.y;
      if (Math.hypot(event.clientX - mapState.drag.ox, event.clientY - mapState.drag.oy) > 4) mapState.drag.moved = true;
      if (mapState.drag.index >= 0) {
        const node = mapState.nodes[mapState.drag.index];
        node.x += dx / mapState.cam.k;
        node.y += dy / mapState.cam.k;
      } else {
        mapState.cam.x += dx / mapState.cam.k;
        mapState.cam.y += dy / mapState.cam.k;
      }
      mapState.drag.x = event.clientX;
      mapState.drag.y = event.clientY;
      drawMap();
    }
    const index = hitNode(x, y);
    mapState.hover = index;
    const tip = $("map-tip");
    if (index >= 0) {
      tip.hidden = false;
      tip.textContent = mapState.nodes[index].entry.id + "  " + mapState.nodes[index].entry.question;
      tip.style.left = x + "px";
      tip.style.top = y + "px";
    } else tip.hidden = true;
    canvas.style.cursor = index >= 0 ? "pointer" : "grab";
  });
  canvas.addEventListener("pointerup", () => {
    if (mapState.drag && !mapState.drag.moved && mapState.drag.index >= 0) {
      openEntry(mapState.nodes[mapState.drag.index].entry.id);
    }
    mapState.drag = null;
  });
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.08 : 0.92;
    mapState.cam.k = Math.min(2.6, Math.max(0.35, mapState.cam.k * factor));
    drawMap();
  }, { passive: false });
  window.addEventListener("resize", () => {
    if (state.route === "map") { resizeCanvas(); drawMap(); }
  });
}

function closeModal() {
  $("modal-root").replaceChildren();
  document.body.classList.remove("modal-open");
}

function showModal(node) {
  $("modal-root").replaceChildren(h("div", { class: "overlay", "data-action": "close-overlay" }, [node]));
  document.body.classList.add("modal-open");
}

function findEntry(id) { return state.kb.entries.find((entry) => entry.id === id); }

function openEntry(id, updateHash = true) {
  const entry = findEntry(id);
  if (!entry) { toast("找不到這個條目", true); return; }
  if (updateHash) {
    const next = "#/kb/" + encodeURIComponent(id);
    if (location.hash !== next) location.hash = next;
  }
  const body = h("div", { class: "prose" });
  appendRichText(body, entry.answer);
  const actions = [h("span", { class: "grow" })];
  if (hasToken()) {
    actions.unshift(
      h("label", { text: "狀態" }),
      h("select", { id: "status-select" }),
      h("button", { class: "btn sm", type: "button", "data-action": "save-status", "data-id": entry.id, text: "改狀態" }),
    );
    actions.push(
      h("button", { class: "btn sm", type: "button", "data-action": "edit-entry", "data-id": entry.id, text: "編輯" }),
      h("button", { class: "btn sm btn-danger", type: "button", "data-action": "delete-entry", "data-id": entry.id, text: "刪除" }),
    );
  }
  showModal(h("article", { class: "modal" }, [
    h("div", { class: "modal-head" }, [
      h("div", {}, [h("div", { class: "qid", text: entry.id }), h("h2", { text: entry.question })]),
      h("button", { class: "btn sm", type: "button", "data-action": "close-modal", text: "關閉" }),
    ]),
    h("p", { class: "meta-line", text: `${entry.category} · 最後更新 ${formatTaipei(entry.updatedAt)}（台北時間）` }),
    h("p", { class: "sources", text: "來源： " + (entry.sourceText || (entry.sources || []).join("、") || "（無）") }),
    h("div", { class: "modal-actions" }, actions),
    hasToken() ? null : h("p", { class: "hint", text: "若要修改，請先按右上角「管理登入」。" }),
    body,
  ]));
  const select = $("status-select");
  if (select) fillSelect(select, [{ value: "確認", label: "確認" }, { value: "待確認", label: "待確認" }], entry.status);
}

function openEditor(entry) {
  const creating = !entry;
  const draft = entry || {
    id: nextId(),
    category: categoriesOf(state.kb.entries)[0] || "",
    question: "",
    answer: "",
    sourceText: "",
    status: "確認",
  };
  showModal(h("form", { class: "modal", id: "edit-form" }, [
    h("div", { class: "modal-head" }, [
      h("div", {}, [h("div", { class: "qid", text: creating ? "新增條目" : draft.id }), h("h2", { text: creating ? "新增知識庫條目" : "編輯條目" })]),
      h("button", { class: "btn sm", type: "button", "data-action": "close-modal", text: "關閉" }),
    ]),
    creating ? h("p", { class: "hint", text: "將編為 " + draft.id }) : null,
    h("label", { class: "field" }, [h("span", { text: "分類" }), h("input", { id: "edit-category", type: "text", value: draft.category, required: "true", list: "cat-list" })]),
    h("datalist", { id: "cat-list" }, categoriesOf(state.kb.entries).map((cat) => h("option", { value: cat }))),
    h("label", { class: "field" }, [h("span", { text: "問題" }), h("textarea", { id: "edit-question", required: "true", text: draft.question })]),
    h("label", { class: "field" }, [h("span", { text: "答案" }), h("textarea", { id: "edit-answer", required: "true", text: draft.answer })]),
    h("label", { class: "field" }, [h("span", { text: "來源（KB、TB 代碼，可用頓號或逗號分隔）" }), h("input", { id: "edit-source", type: "text", value: draft.sourceText || "" })]),
    h("label", { class: "field" }, [h("span", { text: "狀態" }), h("select", { id: "edit-status" })]),
    h("div", { class: "modal-actions" }, [
      h("button", { class: "btn btn-primary", type: "submit", text: creating ? "新增加密並提交" : "儲存加密並提交" }),
      h("button", { class: "btn", type: "button", "data-action": "close-modal", text: "取消" }),
    ]),
  ]));
  $("edit-form").dataset.id = creating ? "" : draft.id;
  $("edit-form").dataset.mode = creating ? "create" : "edit";
  fillSelect($("edit-status"), [{ value: "確認", label: "確認" }, { value: "待確認", label: "待確認" }], draft.status);
}

function nextId() {
  let max = 0;
  for (const entry of state.kb.entries) max = Math.max(max, idNum(entry.id) === Number.MAX_SAFE_INTEGER ? 0 : idNum(entry.id));
  return "Q" + (max + 1);
}

function parseSources(text) {
  const sources = [];
  const re = /(?:KB|TB)-\d+/g;
  let match;
  while ((match = re.exec(text || ""))) if (!sources.includes(match[0])) sources.push(match[0]);
  return { sourceText: (text || "").trim(), sources };
}

async function commitFile(path, value, sha, message, which) {
  const token = getToken();
  if (!token) { toast("請先管理登入", true); return null; }
  const remote = await fetchContent(path, { token });
  if (sha && remote.sha !== sha) {
    const error = new Error("遠端已有較新版本，請重新整理後再改。");
    error.status = 409;
    throw error;
  }
  const encrypted = await encryptJson(value, state.password);
  const result = await putJsonFile(path, encrypted, { token, sha: remote.sha, message });
  if (which === "kb") {
    state.kb = value;
    state.kbSha = result.content.sha;
    state.kb.meta = state.kb.meta || {};
  } else {
    state.inbox = value;
    state.inboxSha = result.content.sha;
  }
  return result;
}

async function commitKb(next, message) {
  if (state.saving) return;
  state.saving = true;
  toast("正在加密並提交…");
  try {
    await commitFile(CONFIG.kbPath, next, state.kbSha, message, "kb");
    toast("已提交到 GitHub");
    closeModal();
    mapState.sig = "";
    if (location.hash && location.hash !== "#/kb") location.hash = "#/kb";
    else renderRoute(true);
  } catch (error) {
    toast(humanize(error), true);
  } finally {
    state.saving = false;
  }
}

async function commitInbox(next, message) {
  if (state.saving) return;
  state.saving = true;
  toast("正在加密並提交…");
  try {
    await commitFile(CONFIG.inboxPath, next, state.inboxSha, message, "inbox");
    toast("已提交到 GitHub");
    closeModal();
    renderRoute(true);
  } catch (error) {
    toast(humanize(error), true);
  } finally {
    state.saving = false;
  }
}

function confirmDialog({ title, body, confirmText, onConfirm }) {
  showModal(h("div", { class: "modal" }, [
    h("h2", { text: title }),
    h("p", { class: "lead", text: body }),
    h("div", { class: "modal-actions" }, [
      h("button", { class: "btn btn-danger", type: "button", id: "confirm-yes", text: confirmText }),
      h("button", { class: "btn", type: "button", "data-action": "close-modal", text: "取消" }),
    ]),
  ]));
  $("confirm-yes").addEventListener("click", onConfirm);
}

function saveEditor(event) {
  event.preventDefault();
  const form = event.target;
  const question = $("edit-question").value.trim();
  const answer = $("edit-answer").value.trim();
  const category = $("edit-category").value.trim();
  if (!question || !answer || !category) { toast("分類、問題和答案都要填", true); return; }
  const source = parseSources($("edit-source").value);
  const status = $("edit-status").value;
  const next = clone(state.kb);
  const stamp = nowIso();
  next.meta = next.meta || {};
  next.meta.updatedAt = stamp;
  if (form.dataset.mode === "create") {
    const id = nextId();
    next.entries.push({ id, category, question, answer, ...source, status, updatedAt: stamp });
    commitKb(next, "新增知識庫條目 " + id);
    return;
  }
  const entry = next.entries.find((item) => item.id === form.dataset.id);
  if (!entry) return;
  Object.assign(entry, { category, question, answer, ...source, status, updatedAt: stamp });
  commitKb(next, "更新知識庫條目 " + entry.id);
}

function changeStatus(id) {
  const status = $("status-select").value;
  const current = findEntry(id);
  if (!current || current.status === status) { toast("狀態沒有變更"); return; }
  const next = clone(state.kb);
  const entry = next.entries.find((item) => item.id === id);
  entry.status = status;
  entry.updatedAt = nowIso();
  next.meta.updatedAt = entry.updatedAt;
  commitKb(next, "更新 " + id + " 狀態");
}

function deleteEntry(id) {
  confirmDialog({
    title: "刪除 " + id,
    body: "刪除後會重新加密並提交到 GitHub。版本紀錄可以還原。",
    confirmText: "刪除",
    onConfirm: () => {
      const next = clone(state.kb);
      next.entries = next.entries.filter((entry) => entry.id !== id);
      next.meta.updatedAt = nowIso();
      commitKb(next, "刪除知識庫條目 " + id);
    },
  });
}

async function viewBackup(sha) {
  showModal(h("article", { class: "modal" }, [h("p", { text: "正在解開這個版本…" })]));
  try {
    const token = getToken();
    const [kbFile, inboxFile] = await Promise.all([
      fetchContent(CONFIG.kbPath, { ref: sha, token }),
      fetchContent(CONFIG.inboxPath, { ref: sha, token }),
    ]);
    const kb = await decryptJson(kbFile.json, state.password);
    const inbox = await decryptJson(inboxFile.json, state.password);
    const current = new Map(state.kb.entries.map((entry) => [entry.id, entry.question + "\n" + entry.answer + "\n" + entry.status]));
    const rows = (kb.entries || []).map((entry) => {
      const now = current.get(entry.id);
      const fp = entry.question + "\n" + entry.answer + "\n" + entry.status;
      const tag = now == null ? "目前已刪除" : now === fp ? "" : "與目前不同";
      return h("div", { class: "row" }, [
        h("div", { class: "qid", text: entry.id + (tag ? " · " + tag : "") }),
        h("div", { text: entry.question }),
      ]);
    });
    showModal(h("article", { class: "modal" }, [
      h("div", { class: "modal-head" }, [
        h("div", {}, [h("div", { class: "qid", text: sha.slice(0, 7) }), h("h2", { text: "檢視備份" })]),
        h("button", { class: "btn sm", type: "button", "data-action": "close-modal", text: "關閉" }),
      ]),
      h("p", { class: "lead", text: `這個版本有 ${(kb.entries || []).length} 筆知識庫、${(inbox.items || []).length} 筆未收錄問題。目前是 ${state.kb.entries.length} 筆。` }),
      h("div", { class: "backup-list" }, rows),
      hasToken() ? h("div", { class: "modal-actions" }, [
        h("button", { class: "btn btn-primary", type: "button", "data-action": "restore", "data-sha": sha, text: "還原此版本" }),
      ]) : h("p", { class: "hint", text: "還原需要管理登入。" }),
    ]));
  } catch (error) {
    showModal(h("article", { class: "modal" }, [
      h("h2", { text: "無法檢視" }),
      h("p", { text: error && error.code === "bad-password" ? "這個版本無法用目前的密碼解開。" : humanize(error) }),
      h("button", { class: "btn", type: "button", "data-action": "close-modal", text: "關閉" }),
    ]));
  }
}

async function restore(sha) {
  if (state.saving) return;
  state.saving = true;
  toast("正在還原並重新加密…");
  try {
    const token = getToken();
    const [kbFile, inboxFile, curKb, curInbox] = await Promise.all([
      fetchContent(CONFIG.kbPath, { ref: sha, token }),
      fetchContent(CONFIG.inboxPath, { ref: sha, token }),
      fetchContent(CONFIG.kbPath, { token }),
      fetchContent(CONFIG.inboxPath, { token }),
    ]);
    const kb = await decryptJson(kbFile.json, state.password);
    const inbox = await decryptJson(inboxFile.json, state.password);
    const short = sha.slice(0, 7);
    const kbResult = await putJsonFile(CONFIG.kbPath, await encryptJson(kb, state.password), {
      token, sha: curKb.sha, message: "還原知識庫至 " + short,
    });
    const inboxResult = await putJsonFile(CONFIG.inboxPath, await encryptJson(inbox, state.password), {
      token, sha: curInbox.sha, message: "還原未收錄問題至 " + short,
    });
    state.kb = kb;
    state.inbox = inbox;
    state.kbSha = kbResult.content.sha;
    state.inboxSha = inboxResult.content.sha;
    mapState.sig = "";
    toast("已還原並提交");
    closeModal();
    renderRoute(true);
  } catch (error) {
    toast(humanize(error), true);
  } finally {
    state.saving = false;
  }
}

function openAdmin() {
  showModal(h("form", { class: "modal", id: "admin-form" }, [
    h("div", { class: "modal-head" }, [
      h("h2", { text: "管理登入" }),
      h("button", { class: "btn sm", type: "button", "data-action": "close-modal", text: "關閉" }),
    ]),
    h("p", { class: "lead", text: `貼上只限 ${CONFIG.owner}/${CONFIG.repo} 的 fine-grained token，Contents 需要 Read and write。權杖只存在這台瀏覽器，不會提交。` }),
    h("label", { class: "field" }, [
      h("span", { text: "GitHub token" }),
      h("input", { id: "admin-token", type: "password", autocomplete: "off", placeholder: hasToken() ? "已儲存，貼上新的可取代" : "github_pat_…" }),
    ]),
    h("p", { class: "hint", id: "admin-result", text: hasToken() ? "這台瀏覽器已有權杖。" : "" }),
    h("div", { class: "modal-actions" }, [
      h("button", { class: "btn btn-primary", type: "submit", text: "儲存並測試" }),
      hasToken() ? h("button", { class: "btn btn-danger", type: "button", "data-action": "clear-token", text: "清除權杖" }) : null,
    ]),
  ]));
}

async function saveAdmin(event) {
  event.preventDefault();
  const token = $("admin-token").value.trim();
  if (!token) { toast("請貼上權杖", true); return; }
  $("admin-result").textContent = "測試連線…";
  try {
    const info = await testToken(token);
    setToken(token);
    $("admin-token").value = "";
    const who = info.login ? "已連接 " + info.login : "已儲存權杖";
    const push = info.push === false ? "，但這個權杖看起來不能推送。" : "。";
    $("admin-result").textContent = who + push;
    updateChrome();
    toast(who);
    renderRoute(true);
  } catch (error) {
    $("admin-result").textContent = humanize(error);
  }
}

function renderRoute(force = false) {
  if (!state.kb) return;
  updateChrome();
  showPage(state.route);
  if (state.route === "kb") renderKb(force);
  else if (state.route === "map") ensureMap();
  else if (state.route === "inbox") renderInbox(force);
  else if (state.route === "guide") renderGuide();
  else if (state.route === "history") renderHistory();
}

function applyRoute() {
  const route = parseRoute();
  state.route = route.page;
  state.routeArg = route.arg;
  closeModal();
  renderRoute(false);
  if (state.route === "kb" && state.routeArg && findEntry(state.routeArg)) openEntry(state.routeArg, false);
}

document.body.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "close-overlay") {
    if (event.target === button) closeModal();
    return;
  }
  if (action === "close-modal") { closeModal(); if (state.routeArg) location.hash = "#/kb"; return; }
  if (action === "open-entry") { openEntry(button.dataset.id); return; }
  if (action === "create-entry") { openEditor(null); return; }
  if (action === "edit-entry") { openEditor(findEntry(button.dataset.id)); return; }
  if (action === "delete-entry") { deleteEntry(button.dataset.id); return; }
  if (action === "save-status") { changeStatus(button.dataset.id); return; }
  if (action === "filter-status") {
    state.filters.status = button.dataset.status || "";
    state.filters.category = "";
    renderKb(false);
    return;
  }
  if (action === "filter-category") {
    state.filters.category = state.filters.category === button.dataset.category ? "" : button.dataset.category;
    renderKb(false);
    return;
  }
  if (action === "inbox-filter") { state.inboxFilters.status = button.dataset.status || ""; renderInbox(); return; }
  if (action === "inbox-status") {
    const next = clone(state.inbox);
    const item = next.items.find((row) => row.id === button.dataset.id);
    if (!item) return;
    item.status = button.dataset.status;
    commitInbox(next, "更新未收錄問題狀態");
    return;
  }
  if (action === "inbox-delete") {
    confirmDialog({
      title: "刪除未收錄問題",
      body: "刪除後會重新加密並提交。",
      confirmText: "刪除",
      onConfirm: () => {
        const next = clone(state.inbox);
        next.items = next.items.filter((item) => item.id !== button.dataset.id);
        commitInbox(next, "刪除未收錄問題");
      },
    });
    return;
  }
  if (action === "view-backup") { viewBackup(button.dataset.sha); return; }
  if (action === "restore") { restore(button.dataset.sha); return; }
  if (action === "clear-token") { clearToken(); updateChrome(); closeModal(); renderRoute(true); toast("已清除權杖"); return; }
  if (action === "legend-cat") {
    state.mapCategory = state.mapCategory === button.dataset.category ? "" : button.dataset.category;
    ensureMap();
    return;
  }
  if (action === "map-reset") {
    mapState.cam = { x: 0, y: 0, k: 1 };
    state.mapQuery = "";
    state.mapCategory = "";
    state.mapLabels = false;
    ensureMap();
  }
});

document.body.addEventListener("input", (event) => {
  if (event.target.id === "kb-q") { state.filters.q = event.target.value; renderKb(false); }
  if (event.target.id === "inbox-q") { state.inboxFilters.q = event.target.value; renderInbox(false); }
  if (event.target.id === "map-q") { state.mapQuery = event.target.value; drawMap(); }
});

document.body.addEventListener("change", (event) => {
  if (event.target.id === "kb-category") { state.filters.category = event.target.value; renderKb(false); }
  if (event.target.id === "kb-status") { state.filters.status = event.target.value; renderKb(false); }
  if (event.target.id === "inbox-status") { state.inboxFilters.status = event.target.value; renderInbox(); }
  if (event.target.id === "map-category") { state.mapCategory = event.target.value; ensureMap(); }
  if (event.target.id === "map-labels") { state.mapLabels = event.target.checked; drawMap(); }
});

document.body.addEventListener("submit", (event) => {
  if (event.target.id === "edit-form") saveEditor(event);
  if (event.target.id === "admin-form") saveAdmin(event);
  if (event.target.id === "inbox-form") {
    event.preventDefault();
    const question = $("inbox-question").value.trim();
    if (!question) { toast("請填題目", true); return; }
    const next = clone(state.inbox);
    next.items.push({
      id: crypto.randomUUID(),
      createdAt: nowIso(),
      question,
      note: $("inbox-note").value.trim(),
      status: "未處理",
    });
    commitInbox(next, "新增未收錄問題");
  }
});

document.body.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeModal();
  if (event.key === "Enter" && event.target.dataset && event.target.dataset.action === "open-entry") event.target.click();
});

$("login-form").addEventListener("submit", onLogin);
$("logout-btn").addEventListener("click", logout);
$("admin-btn").addEventListener("click", openAdmin);
window.addEventListener("hashchange", () => { if (state.kb) applyRoute(); });

const saved = sessionStorage.getItem(PASS_KEY) || "";
if (saved) {
  $("login-status").hidden = false;
  $("login-status").textContent = "正在解開資料…";
  unlock(saved).catch(() => {
    sessionStorage.removeItem(PASS_KEY);
    showLoginForm("上次的密碼無法解開資料，請重新輸入。");
  });
}

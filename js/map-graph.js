export const KM_COLORS = ["#C46A3A", "#D4A04A", "#6B8F6A", "#8B4A2B", "#C48A5A", "#3D6B5C", "#A35A3A", "#7A5A2E", "#E0C9A0", "#5C6B8F", "#9C3F24", "#8A6A3A", "#4A6B5C", "#6D6458"];

const STOP = new Set([
  "的", "了", "是", "在", "和", "與", "或", "及", "也", "就", "都", "而", "被", "把", "對", "從", "以", "為", "有", "不", "沒", "很",
  "這", "那", "個", "之", "其", "於", "可", "能", "會", "要", "需", "請", "若", "如", "等", "並", "但", "又", "才", "再", "已", "將",
  "給", "到", "去", "來", "用", "您", "你", "我", "他", "她", "們", "什麼", "怎麼", "如何", "是否", "可以", "需要", "我們", "他們",
  "一個", "這個", "那個", "以及", "因為", "所以", "如果", "但是", "然後", "還是", "不是", "沒有", "哪裡", "為什麼", "請問", "就是",
  "這樣", "那樣", "自己", "進行", "相關", "目前", "已經", "不會", "不能", "不要", "一下", "一些", "一種", "時候", "方面", "問題",
  "內容", "資料", "情況", "方式", "包括", "其中", "另外", "此外", "因此", "由於", "關於", "對於", "透過", "經過", "根據",
]);

const MAX_DEGREE = 7;

function gramsOf(text) {
  const out = [];
  const chunks = String(text || "").match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const chunk of chunks) {
    for (const size of [2, 3]) {
      if (chunk.length < size) continue;
      for (let i = 0; i + size <= chunk.length; i++) {
        const gram = chunk.slice(i, i + size);
        if (STOP.has(gram)) continue;
        if ([...gram].every((ch) => STOP.has(ch))) continue;
        out.push(gram);
      }
    }
  }
  return out;
}

export function categoryColorMap(entries) {
  const counts = new Map();
  for (const entry of entries || []) {
    const name = entry.category || "未分類";
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const names = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b, "zh-Hant"));
  const colors = new Map();
  names.forEach((name, index) => colors.set(name, KM_COLORS[index % KM_COLORS.length]));
  return colors;
}

export function buildEntryGraph(entries) {
  const nodes = (entries || []).map((entry) => ({
    id: entry.id,
    title: entry.question || entry.id,
    group: entry.category || "未分類",
    section: entry.category || "",
    part: "1",
    pending: entry.status === "待確認",
    status: entry.status || "",
    answer: entry.answer || "",
  }));
  const count = nodes.length;
  const links = [];
  if (!count) return { nodes, links };
  const scores = new Map();
  const add = (i, j, weight) => {
    if (i === j || weight <= 0) return;
    const a = i < j ? i : j;
    const b = i < j ? j : i;
    const key = a + ":" + b;
    scores.set(key, (scores.get(key) || 0) + weight);
  };
  const docs = (entries || []).map((entry) => {
    const counts = new Map();
    for (const gram of gramsOf(`${entry.question}\n${entry.answer}`)) counts.set(gram, (counts.get(gram) || 0) + 1);
    return counts;
  });
  const df = new Map();
  docs.forEach((counts) => counts.forEach((_n, gram) => df.set(gram, (df.get(gram) || 0) + 1)));
  const maxDf = Math.max(3, Math.floor(count * 0.28));
  const postings = new Map();
  docs.forEach((counts, index) => {
    const terms = [...counts.entries()]
      .filter(([gram]) => gram.length >= 2 && (df.get(gram) || 0) >= 2 && (df.get(gram) || 0) <= maxDf)
      .sort((a, b) => b[1] * b[0].length - a[1] * a[0].length)
      .slice(0, 8)
      .map(([gram]) => gram);
    for (const gram of terms) {
      let list = postings.get(gram);
      if (!list) postings.set(gram, list = []);
      list.push(index);
    }
  });
  for (const list of postings.values()) {
    if (list.length < 2 || list.length > 28) continue;
    const weight = list.length > 14 ? 0.55 : 1;
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) add(list[a], list[b], weight);
    }
  }
  const byCat = new Map();
  nodes.forEach((node, index) => {
    let list = byCat.get(node.group);
    if (!list) byCat.set(node.group, list = []);
    list.push(index);
  });
  for (const list of byCat.values()) {
    if (list.length > 64) continue;
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const i = list[a];
        const j = list[b];
        const key = (i < j ? i : j) + ":" + (i < j ? j : i);
        if (scores.has(key)) scores.set(key, scores.get(key) + 0.9);
      }
    }
  }
  const idIndex = new Map(nodes.map((node, index) => [node.id, index]));
  const sourceBuckets = new Map();
  (entries || []).forEach((entry, index) => {
    const text = `${entry.question}\n${entry.answer}\n${entry.sourceText || ""}\n${(entry.sources || []).join(" ")}`;
    for (const code of new Set(text.match(/(?:KB|TB)-\d+/g) || [])) {
      let list = sourceBuckets.get(code);
      if (!list) sourceBuckets.set(code, list = []);
      list.push(index);
    }
    for (const ref of new Set(text.match(/Q\d+/g) || [])) {
      const other = idIndex.get(ref);
      if (other != null) add(index, other, 4.2);
    }
  });
  for (const list of sourceBuckets.values()) {
    if (list.length < 2 || list.length > 24) continue;
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) add(list[a], list[b], 3.4);
    }
  }
  const candidates = [];
  for (const [key, score] of scores) {
    if (score < 0.95) continue;
    const [i, j] = key.split(":").map(Number);
    candidates.push({ i, j, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  const degree = new Array(count).fill(0);
  const seen = new Set();
  const link = (i, j, weight) => {
    if (i === j || degree[i] >= MAX_DEGREE || degree[j] >= MAX_DEGREE) return false;
    const key = (i < j ? i : j) + ":" + (i < j ? j : i);
    if (seen.has(key)) return false;
    seen.add(key);
    links.push({ source: nodes[i].id, target: nodes[j].id, w: weight });
    degree[i]++;
    degree[j]++;
    return true;
  };
  for (const candidate of candidates) link(candidate.i, candidate.j, candidate.score);
  for (const list of byCat.values()) {
    for (let a = 0; a < list.length; a++) {
      const i = list[a];
      if (degree[i] >= 2) continue;
      for (let step = 1; step < list.length && degree[i] < 2; step++) link(i, list[(a + step) % list.length], 0.45);
    }
  }
  return { nodes, links };
}

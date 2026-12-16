import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  LineBasicMaterial,
  LineSegments,
  NoToneMapping,
  PerspectiveCamera,
  Points,
  Raycaster,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "./vendor/three.module.js";

export const MAP_SWATCHES = ["#f2c14e", "#e8a04a", "#fff1c9", "#7fd1c7", "#f0d78c", "#f6b38a", "#ffe7c2", "#9ad7cf", "#f8d27a", "#e7c4a8"];

const STOP = new Set([
  "的", "了", "是", "在", "和", "與", "或", "及", "也", "就", "都", "而", "被", "把", "對", "從", "以", "為", "有", "不", "沒", "很",
  "這", "那", "個", "之", "其", "於", "可", "能", "會", "要", "需", "請", "若", "如", "等", "並", "但", "又", "才", "再", "已", "將",
  "給", "到", "去", "來", "用", "您", "你", "我", "他", "她", "們", "什麼", "怎麼", "如何", "是否", "可以", "需要", "我們", "他們",
  "一個", "這個", "那個", "以及", "因為", "所以", "如果", "但是", "然後", "還是", "不是", "沒有", "哪裡", "為什麼", "請問", "就是",
  "這樣", "那樣", "自己", "進行", "相關", "目前", "已經", "不會", "不能", "不要", "一下", "一些", "一種", "時候", "方面", "問題",
  "內容", "資料", "情況", "方式", "包括", "其中", "另外", "此外", "因此", "由於", "關於", "對於", "透過", "經過", "根據",
]);

const POINT_VERT = `
  attribute float aSize;
  varying vec3 vColor;
  void main() {
    vColor = color;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * (28.0 / -mv.z), 1.0, 22.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const POINT_FRAG = `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = dot(p, p);
    if (d > 0.25) discard;
    float glow = exp(-d * 14.0);
    gl_FragColor = vec4(vColor, glow);
  }
`;

const HOME_RADIUS = 2.62;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function norm(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, "");
}

function matchEntry(entry, query) {
  if (!query) return true;
  const needle = norm(query);
  const hay = norm([entry.id, entry.question, entry.answer, entry.category, entry.sourceText, ...(entry.sources || [])].join("\n"));
  if (/^q\d+$/.test(needle)) return new RegExp(needle + "(?!\\d)").test(hay);
  return hay.includes(needle);
}

function idNum(id) {
  const match = /^Q(\d+)$/.exec(id || "");
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function shortCat(category) {
  return String(category || "").replace(/^[一二三四五六七八九十]+、/, "");
}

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

function insideBrain(x, y, z) {
  const side = x >= 0 ? 1 : -1;
  const hx = x - side * 0.2;
  const ellipsoid = (hx * hx) / (0.9 * 0.9) + (y * y) / (0.78 * 0.78) + ((z - 0.02) * (z - 0.02)) / (0.62 * 0.62);
  const fissure = Math.abs(x) < 0.045 * (0.7 + Math.max(y, 0)) && y > 0.02 && z > -0.4;
  const cx = x * 0.9;
  const cy = y + 0.8;
  const cz = z + 0.26;
  const cerebellum = (cx * cx) / (0.64 * 0.64) + (cy * cy) / (0.28 * 0.28) + (cz * cz) / (0.46 * 0.46);
  if (fissure && ellipsoid < 1.15) return false;
  return ellipsoid <= 1 || cerebellum <= 1;
}

function randomInBrain(rng) {
  for (let i = 0; i < 80; i++) {
    const x = (rng() * 2 - 1) * 1.35;
    const y = (rng() * 2 - 1) * 0.95;
    const z = (rng() * 2 - 1) * 0.85;
    if (insideBrain(x, y, z)) return [x, y, z];
  }
  return [0, 0.05, 0];
}

function around(rng, origin, spread) {
  for (let i = 0; i < 24; i++) {
    const x = origin[0] + (rng() + rng() - 1) * spread;
    const y = origin[1] + (rng() + rng() - 1) * spread * 0.85;
    const z = origin[2] + (rng() + rng() - 1) * spread;
    if (insideBrain(x, y, z)) return [x, y, z];
  }
  return origin.slice();
}

function dustColor(rng, hot) {
  const roll = rng();
  let color;
  if (roll < 0.08) color = [0.4, 0.86, 0.78];
  else if (roll < 0.2) color = [1, 0.97, 0.9];
  else if (roll < 0.58) color = [1, 0.78, 0.34];
  else if (roll < 0.84) color = [1, 0.55, 0.18];
  else color = [0.98, 0.88, 0.55];
  const gain = (hot ? 0.85 + rng() * 0.35 : 0.35 + rng() * 0.65);
  return color.map((channel) => Math.min(1, channel * gain));
}

function hexRgb(hex) {
  const color = new Color(hex);
  return [color.r, color.g, color.b];
}

function buildGraph(rawEntries) {
  const entries = [...rawEntries].sort((a, b) => idNum(a.id) - idNum(b.id) || String(a.id).localeCompare(String(b.id)));
  const categories = [];
  for (const entry of entries) if (entry.category && !categories.includes(entry.category)) categories.push(entry.category);
  let seed = 2166136261;
  for (const entry of entries) {
    const text = entry.id + "\0" + entry.category;
    for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619);
  }
  const rng = mulberry32(seed);
  const perDoc = entries.map((entry) => {
    const counts = new Map();
    for (const gram of gramsOf(`${entry.question}\n${entry.answer}`)) counts.set(gram, (counts.get(gram) || 0) + 1);
    return counts;
  });
  const df = new Map();
  perDoc.forEach((counts) => counts.forEach((_n, gram) => df.set(gram, (df.get(gram) || 0) + 1)));
  const maxDf = Math.max(4, Math.floor(entries.length * 0.34));
  const ranked = [...df.entries()]
    .filter(([gram, count]) => count >= 2 && count <= maxDf)
    .sort((a, b) => (b[1] * b[0].length) - (a[1] * a[0].length));
  const kept = new Set(ranked.slice(0, 220).map(([gram]) => gram));
  const assigned = perDoc.map((counts, index) => {
    const picked = [...counts.entries()]
      .filter(([gram]) => kept.has(gram))
      .sort((a, b) => (b[1] * b[0].length) - (a[1] * a[0].length))
      .slice(0, 4)
      .map(([gram]) => gram);
    if (picked.length < 2) {
      for (const gram of gramsOf(entries[index].question)) {
        if (gram.length < 2 || STOP.has(gram) || picked.includes(gram)) continue;
        picked.push(gram);
        if (picked.length >= 3) break;
      }
    }
    return picked;
  });

  const nodes = [];
  const categorySlot = new Map();
  categories.forEach((category, catIndex) => {
    categorySlot.set(category, nodes.length);
    nodes.push({ kind: "category", category, catIndex, qaIndexes: [] });
  });
  const qaSlot = [];
  entries.forEach((entry, entryIndex) => {
    qaSlot[entryIndex] = nodes.length;
    const catIndex = Math.max(0, categories.indexOf(entry.category));
    nodes.push({
      kind: "qa",
      entry,
      entryIndex,
      catIndex,
      category: entry.category,
      keywords: assigned[entryIndex],
    });
    const slot = categorySlot.get(entry.category);
    if (slot != null) nodes[slot].qaIndexes.push(entryIndex);
  });
  const keywordSlot = new Map();
  assigned.forEach((list, entryIndex) => {
    for (const term of list) {
      if (!keywordSlot.has(term)) {
        keywordSlot.set(term, nodes.length);
        nodes.push({ kind: "keyword", term, catIndex: -1, qaIndexes: [] });
      }
      nodes[keywordSlot.get(term)].qaIndexes.push(entryIndex);
    }
  });

  const edges = [];
  const seen = new Set();
  const link = (a, b) => {
    if (a == null || b == null || a === b) return;
    const key = (a < b ? a : b) + ":" + (a < b ? b : a);
    if (seen.has(key)) return;
    seen.add(key);
    edges.push([a, b]);
  };
  entries.forEach((entry, entryIndex) => {
    link(qaSlot[entryIndex], categorySlot.get(entry.category));
    for (const term of assigned[entryIndex]) link(qaSlot[entryIndex], keywordSlot.get(term));
  });
  const sets = assigned.map((list) => new Set(list));
  entries.forEach((_entry, index) => {
    let best = [];
    for (let other = index + 1; other < entries.length; other++) {
      let inter = 0;
      for (const term of sets[index]) if (sets[other].has(term)) inter++;
      const union = sets[index].size + sets[other].size - inter;
      const score = union ? inter / union : 0;
      if (score >= 0.22) best.push([score, other]);
    }
    best.sort((a, b) => b[0] - a[0]);
    for (const [, other] of best.slice(0, 2)) link(qaSlot[index], qaSlot[other]);
  });

  const catPos = categories.map((_category, index) => {
    const angle = -Math.PI / 2 + (index / Math.max(1, categories.length)) * Math.PI * 2;
    const lift = ((index % 3) - 1) * 0.34;
    return [Math.cos(angle) * 0.7, lift, Math.sin(angle) * 0.52];
  });
  const positions = new Array(nodes.length);
  nodes.forEach((node, index) => {
    if (node.kind === "category") positions[index] = around(rng, catPos[node.catIndex] || [0, 0, 0], 0.08);
  });
  nodes.forEach((node, index) => {
    if (node.kind !== "qa") return;
    const home = catPos[node.catIndex] || [0, 0, 0];
    positions[index] = around(rng, home, 0.48);
  });
  nodes.forEach((node, index) => {
    if (node.kind !== "keyword") return;
    const groups = new Map();
    for (const entryIndex of node.qaIndexes) {
      const category = entries[entryIndex].category;
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push(entryIndex);
    }
    let best = [];
    for (const group of groups.values()) if (group.length > best.length) best = group;
    const acc = [0, 0, 0];
    for (const entryIndex of best) {
      const at = positions[qaSlot[entryIndex]];
      if (!at) continue;
      acc[0] += at[0]; acc[1] += at[1]; acc[2] += at[2];
    }
    const home = best.length ? acc.map((value) => value / best.length) : randomInBrain(rng);
    positions[index] = around(rng, home, 0.1);
  });

  return { entries, categories, nodes, edges, positions, rng };
}

function pointMaterial() {
  return new ShaderMaterial({
    uniforms: {},
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
}

function makePoints(positions, colors, sizes) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setAttribute("aSize", new BufferAttribute(sizes, 1));
  const points = new Points(geometry, pointMaterial());
  points.frustumCulled = false;
  return points;
}

function makeLines(positions, colors) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  const lines = new LineSegments(geometry, new LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  }));
  lines.frustumCulled = false;
  return lines;
}

export function mountKnowledgeMap(canvas, { onDetail } = {}) {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setClearColor(0x100c09, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.toneMapping = NoToneMapping;
  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 1, 0.1, 40);
  const raycaster = new Raycaster();
  raycaster.params.Points.threshold = 0.07;
  const pointer = new Vector2();
  const look = new Vector3(0, 0.04, 0);
  const lookGoal = new Vector3(0, 0.04, 0);
  let azimuth = 0.22;
  let polar = 1.22;
  let radius = HOME_RADIUS;
  let radiusGoal = HOME_RADIUS;
  let raf = 0;
  let running = false;
  let graph = null;
  let realPoints = null;
  let dustPoints = null;
  let starPoints = null;
  let edgeLines = null;
  let dustLines = null;
  let pinned = null;
  let signature = "";
  const pointerState = { down: false, x: 0, y: 0, moved: false };

  function placeCamera() {
    const sin = Math.sin(polar);
    camera.position.set(
      look.x + radius * sin * Math.sin(azimuth),
      look.y + radius * Math.cos(polar),
      look.z + radius * sin * Math.cos(azimuth),
    );
    camera.lookAt(look);
  }

  function resize() {
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
  }

  function clearScene() {
    for (const object of [realPoints, dustPoints, starPoints, edgeLines, dustLines]) {
      if (!object) continue;
      scene.remove(object);
      object.geometry.dispose();
      object.material.dispose();
    }
    realPoints = dustPoints = starPoints = edgeLines = dustLines = null;
    graph = null;
    pinned = null;
  }

  function paintActive() {
    if (!graph) return;
    const { nodes, entries, edges, positions } = graph;
    const query = graph.query || "";
    const category = graph.category || "";
    const on = new Uint8Array(nodes.length);
    const filtering = !!(query || category);
    if (!filtering) on.fill(1);
    else {
      const qaOn = entries.map((entry) => (!category || entry.category === category) && matchEntry(entry, query));
      nodes.forEach((node, index) => {
        if (node.kind === "qa") on[index] = qaOn[node.entryIndex] ? 1 : 0;
        else if (node.kind === "category") {
          const named = query && norm(node.category).includes(norm(query));
          on[index] = node.qaIndexes.some((entryIndex) => qaOn[entryIndex]) || (named && (!category || node.category === category)) ? 1 : 0;
        } else {
          const termHit = query && norm(node.term).includes(norm(query));
          const linked = node.qaIndexes.some((entryIndex) => qaOn[entryIndex]);
          const inCategory = !category || node.qaIndexes.some((entryIndex) => entries[entryIndex].category === category);
          on[index] = inCategory && (linked || termHit) ? 1 : 0;
        }
      });
    }
    const realColors = realPoints.geometry.attributes.color.array;
    const realSizes = realPoints.geometry.attributes.aSize.array;
    nodes.forEach((node, index) => {
      const base = graph.realBase[index];
      const dim = !filtering || on[index] ? 1 : 0.08;
      const boost = filtering && on[index] ? 1.28 : 1;
      realColors[index * 3] = base[0] * dim;
      realColors[index * 3 + 1] = base[1] * dim;
      realColors[index * 3 + 2] = base[2] * dim;
      realSizes[index] = base[3] * (!filtering || on[index] ? boost : 0.45);
    });
    realPoints.geometry.attributes.color.needsUpdate = true;
    realPoints.geometry.attributes.aSize.needsUpdate = true;

    const dustColors = dustPoints.geometry.attributes.color.array;
    const dustSizes = dustPoints.geometry.attributes.aSize.array;
    for (let i = 0; i < graph.dustCount; i++) {
      const anchor = graph.dustAnchor[i];
      const lit = !filtering || (anchor >= 0 && on[anchor]);
      const dim = lit ? 1 : anchor < 0 ? 0.14 : 0.07;
      const base = graph.dustBase;
      dustColors[i * 3] = base[i * 3] * dim;
      dustColors[i * 3 + 1] = base[i * 3 + 1] * dim;
      dustColors[i * 3 + 2] = base[i * 3 + 2] * dim;
      dustSizes[i] = graph.dustSize[i] * (lit ? 1 : 0.55);
    }
    dustPoints.geometry.attributes.color.needsUpdate = true;
    dustPoints.geometry.attributes.aSize.needsUpdate = true;

    const edgeColors = edgeLines.geometry.attributes.color.array;
    edges.forEach(([a, b], index) => {
      const lit = !filtering || (on[a] && on[b]);
      const color = lit ? [0.22, 0.15, 0.07] : [0.03, 0.02, 0.015];
      for (let end = 0; end < 2; end++) {
        const offset = (index * 2 + end) * 3;
        edgeColors[offset] = color[0];
        edgeColors[offset + 1] = color[1];
        edgeColors[offset + 2] = color[2];
      }
    });
    edgeLines.geometry.attributes.color.needsUpdate = true;

    if (dustLines) {
      const colors = dustLines.geometry.attributes.color.array;
      for (let i = 0; i < graph.dustLineAnchor.length; i++) {
        const anchor = graph.dustLineAnchor[i];
        const lit = !filtering || (anchor >= 0 && on[anchor]);
        const color = lit ? [0.16, 0.11, 0.05] : [0.008, 0.006, 0.004];
        for (let end = 0; end < 2; end++) {
          const offset = (i * 2 + end) * 3;
          colors[offset] = color[0];
          colors[offset + 1] = color[1];
          colors[offset + 2] = color[2];
        }
      }
      dustLines.geometry.attributes.color.needsUpdate = true;
    }

    graph.active = on;
    if (!filtering) {
      lookGoal.set(0, 0.04, 0);
      radiusGoal = HOME_RADIUS;
      return;
    }
    const acc = [0, 0, 0];
    let count = 0;
    nodes.forEach((node, index) => {
      if (!on[index] || node.kind === "keyword") return;
      const at = positions[index];
      acc[0] += at[0]; acc[1] += at[1]; acc[2] += at[2];
      count++;
    });
    if (!count) {
      lookGoal.set(0, 0.04, 0);
      radiusGoal = HOME_RADIUS;
      return;
    }
    lookGoal.set(acc[0] / count, acc[1] / count, acc[2] / count);
    radiusGoal = count < 8 ? 2.25 : count < 30 ? 2.4 : 2.55;
  }

  function detailFor(index) {
    if (!graph || index < 0) return null;
    const node = graph.nodes[index];
    if (node.kind === "qa") {
      return {
        kicker: `${node.entry.id} · ${shortCat(node.entry.category)}`,
        title: node.entry.question,
        body: node.entry.answer || "",
        entryId: node.entry.id,
      };
    }
    if (node.kind === "category") {
      return {
        kicker: "分類",
        title: shortCat(node.category),
        body: `${node.qaIndexes.length} 筆問答聚在這一區。`,
        entryId: "",
      };
    }
    return {
      kicker: "關鍵詞",
      title: node.term,
      body: `連到 ${node.qaIndexes.length} 筆問答。`,
      entryId: "",
    };
  }

  function pick(event) {
    if (!realPoints) return -1;
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(realPoints, false);
    return hits.length ? hits[0].index : -1;
  }

  function emit(detail) {
    if (onDetail) onDetail(detail);
  }

  function setEntries(rawEntries) {
    clearScene();
    pinned = null;
    emit(null);
    const built = buildGraph(rawEntries || []);
    graph = built;
    graph.query = "";
    graph.category = "";
    const { nodes, edges, positions, rng } = built;
    const realPos = new Float32Array(nodes.length * 3);
    const realCol = new Float32Array(nodes.length * 3);
    const realSize = new Float32Array(nodes.length);
    const realBase = [];
    nodes.forEach((node, index) => {
      const at = positions[index];
      realPos[index * 3] = at[0];
      realPos[index * 3 + 1] = at[1];
      realPos[index * 3 + 2] = at[2];
      const swatch = hexRgb(MAP_SWATCHES[(node.catIndex >= 0 ? node.catIndex : index) % MAP_SWATCHES.length]);
      let color = swatch;
      let size = 2.6;
      if (node.kind === "category") {
        color = swatch.map((channel) => Math.min(1, channel * 1.05 + 0.15));
        size = 4.4;
      } else if (node.kind === "keyword") {
        color = [1, 0.9, 0.62];
        size = 1.7;
      } else {
        color = [
          Math.min(1, swatch[0] * 0.45 + 0.62),
          Math.min(1, swatch[1] * 0.35 + 0.48),
          Math.min(1, swatch[2] * 0.25 + 0.22),
        ];
        size = 2.8;
      }
      realBase[index] = [color[0], color[1], color[2], size];
      realCol[index * 3] = color[0];
      realCol[index * 3 + 1] = color[1];
      realCol[index * 3 + 2] = color[2];
      realSize[index] = size;
    });
    graph.realBase = realBase;
    realPoints = makePoints(realPos, realCol, realSize);
    realPoints.renderOrder = 4;

    const dust = [];
    const pushDust = (at, color, size, anchor) => dust.push({ at, color, size, anchor });
    for (let i = 0; i < 6800; i++) pushDust(randomInBrain(rng), dustColor(rng, false), 0.85 + rng() * 0.9, -1);
    for (let i = 0; i < 3200; i++) {
      const at = around(rng, [-0.48, 0.04, 0.02], 0.46);
      pushDust(at, dustColor(rng, true), 0.9 + rng() * 0.85, -1);
    }
    nodes.forEach((node, index) => {
      const copies = node.kind === "category" ? 18 : node.kind === "qa" ? 7 : 3;
      for (let i = 0; i < copies; i++) {
        pushDust(around(rng, positions[index], node.kind === "category" ? 0.16 : 0.07), dustColor(rng, node.kind !== "keyword"), 0.8 + rng() * 0.55, index);
      }
    });
    const dustPos = new Float32Array(dust.length * 3);
    const dustCol = new Float32Array(dust.length * 3);
    const dustSize = new Float32Array(dust.length);
    const dustAnchor = new Int16Array(dust.length);
    dust.forEach((speck, index) => {
      dustPos[index * 3] = speck.at[0];
      dustPos[index * 3 + 1] = speck.at[1];
      dustPos[index * 3 + 2] = speck.at[2];
      dustCol[index * 3] = speck.color[0];
      dustCol[index * 3 + 1] = speck.color[1];
      dustCol[index * 3 + 2] = speck.color[2];
      dustSize[index] = speck.size;
      dustAnchor[index] = speck.anchor;
    });
    graph.dustCount = dust.length;
    graph.dustBase = dustCol.slice();
    graph.dustSize = dustSize.slice();
    graph.dustAnchor = dustAnchor;
    dustPoints = makePoints(dustPos, dustCol, dustSize);
    dustPoints.renderOrder = 3;

    const stars = 720;
    const starPos = new Float32Array(stars * 3);
    const starCol = new Float32Array(stars * 3);
    const starSize = new Float32Array(stars);
    for (let i = 0; i < stars; i++) {
      const theta = rng() * Math.PI * 2;
      const phi = Math.acos(2 * rng() - 1);
      const r = 4.2 + rng() * 3.4;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi) * 0.72;
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const teal = rng() < 0.12;
      const dim = 0.25 + rng() * 0.55;
      starCol[i * 3] = (teal ? 0.45 : 1) * dim;
      starCol[i * 3 + 1] = (teal ? 0.75 : 0.82) * dim;
      starCol[i * 3 + 2] = (teal ? 0.7 : 0.45) * dim;
      starSize[i] = 0.45 + rng() * 0.35;
    }
    starPoints = makePoints(starPos, starCol, starSize);
    starPoints.material.blending = AdditiveBlending;
    starPoints.renderOrder = 0;

    const edgePos = new Float32Array(Math.max(1, edges.length) * 6);
    const edgeCol = new Float32Array(Math.max(1, edges.length) * 6);
    edges.forEach(([a, b], index) => {
      edgePos.set(positions[a], index * 6);
      edgePos.set(positions[b], index * 6 + 3);
    });
    edgeLines = makeLines(edgePos, edgeCol);
    edgeLines.renderOrder = 2;

    const hair = [];
    for (let n = 0; n < 3600; n++) {
      const speck = dust[Math.floor(rng() * dust.length)];
      const next = around(rng, speck.at, 0.14 + rng() * 0.08);
      hair.push([speck.at, next]);
    }
    const whiskerPos = new Float32Array(Math.max(1, hair.length) * 6);
    const whiskerCol = new Float32Array(Math.max(1, hair.length) * 6);
    hair.forEach(([a, b], index) => {
      whiskerPos.set(a, index * 6);
      whiskerPos.set(b, index * 6 + 3);
    });
    graph.dustLineAnchor = hair.map(() => -1);
    dustLines = makeLines(whiskerPos, whiskerCol);
    dustLines.renderOrder = 1;
    scene.add(starPoints);
    scene.add(dustLines);
    scene.add(edgeLines);
    scene.add(dustPoints);
    scene.add(realPoints);

    canvas.dataset.nodes = String(nodes.length);
    canvas.dataset.edges = String(edges.length);
    canvas.dataset.points = String(nodes.length + dust.length + stars);
    paintActive();
    resize();
  }

  function setFilter({ query = "", category = "" } = {}) {
    if (!graph) return;
    graph.query = query.trim();
    graph.category = category;
    pinned = null;
    paintActive();
    emit(null);
  }

  function resetView() {
    azimuth = 0.22;
    polar = 1.22;
    radius = HOME_RADIUS;
    radiusGoal = HOME_RADIUS;
    look.set(0, 0.04, 0);
    lookGoal.set(0, 0.04, 0);
    pinned = null;
    emit(null);
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    if (!pointerState.down) azimuth += 0.00115;
    look.lerp(lookGoal, 0.06);
    radius += (radiusGoal - radius) * 0.06;
    placeCamera();
    renderer.render(scene, camera);
  }

  function start() {
    if (running) return;
    running = true;
    resize();
    frame();
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }

  function onPointerDown(event) {
    pointerState.down = true;
    pointerState.moved = false;
    pointerState.x = event.clientX;
    pointerState.y = event.clientY;
    canvas.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event) {
    if (pointerState.down) {
      const dx = event.clientX - pointerState.x;
      const dy = event.clientY - pointerState.y;
      if (Math.hypot(dx, dy) > 2) pointerState.moved = true;
      azimuth -= dx * 0.005;
      polar = Math.min(Math.PI - 0.18, Math.max(0.22, polar + dy * 0.005));
      pointerState.x = event.clientX;
      pointerState.y = event.clientY;
      return;
    }
    if (pinned) return;
    emit(detailFor(pick(event)));
  }

  function onPointerUp(event) {
    const moved = pointerState.moved;
    pointerState.down = false;
    if (moved) return;
    const detail = detailFor(pick(event));
    pinned = detail;
    emit(detail);
  }

  function onWheel(event) {
    event.preventDefault();
    const next = radiusGoal * (event.deltaY > 0 ? 1.08 : 0.92);
    radiusGoal = Math.min(7.2, Math.max(1.45, next));
  }

  function onPointerLeave() {
    pointerState.down = false;
    if (!pinned) emit(null);
  }

  function onVisibility() {
    if (document.hidden) stop();
    else if (canvas.isConnected && !canvas.closest("[hidden]")) start();
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointerleave", onPointerLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  const observer = new ResizeObserver(() => { if (running) resize(); });
  observer.observe(canvas);
  document.addEventListener("visibilitychange", onVisibility);

  return {
    setEntries,
    setFilter,
    resetView,
    resize,
    start,
    stop,
    get signature() { return signature; },
    set signature(value) { signature = value; },
    stats() {
      return {
        nodes: graph ? graph.nodes.length : 0,
        edges: graph ? graph.edges.length : 0,
        points: Number(canvas.dataset.points || 0),
      };
    },
    dispose() {
      stop();
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("wheel", onWheel);
      document.removeEventListener("visibilitychange", onVisibility);
      clearScene();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

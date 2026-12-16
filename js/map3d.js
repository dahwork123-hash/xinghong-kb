import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  LineBasicMaterial,
  LinearFilter,
  LineSegments,
  Mesh,
  NoToneMapping,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Raycaster,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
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
    gl_PointSize = clamp(aSize * (8.2 / -mv.z), 1.0, 2.8);
    gl_Position = projectionMatrix * mv;
  }
`;

const POINT_FRAG = `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = dot(p, p);
    if (d > 0.25) discard;
    float glow = exp(-d * 5.0);
    gl_FragColor = vec4(vColor, glow);
  }
`;

const QUAD_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const BRIGHT_FRAG = `
  uniform sampler2D tDiffuse;
  uniform float threshold;
  varying vec2 vUv;
  void main() {
    vec4 color = texture2D(tDiffuse, vUv);
    float luma = max(color.r, max(color.g, color.b));
    float keep = smoothstep(threshold, threshold + 0.28, luma);
    gl_FragColor = vec4(color.rgb * keep, 1.0);
  }
`;

const BLUR_FRAG = `
  uniform sampler2D tDiffuse;
  uniform vec2 direction;
  uniform vec2 resolution;
  varying vec2 vUv;
  void main() {
    vec2 offset = direction / resolution;
    vec4 sum = texture2D(tDiffuse, vUv) * 0.227027;
    sum += texture2D(tDiffuse, vUv + offset * 1.384615) * 0.194594;
    sum += texture2D(tDiffuse, vUv - offset * 1.384615) * 0.194594;
    sum += texture2D(tDiffuse, vUv + offset * 3.230769) * 0.121622;
    sum += texture2D(tDiffuse, vUv - offset * 3.230769) * 0.121622;
    sum += texture2D(tDiffuse, vUv + offset * 5.076923) * 0.070270;
    sum += texture2D(tDiffuse, vUv - offset * 5.076923) * 0.070270;
    gl_FragColor = sum;
  }
`;

const COMPOSITE_FRAG = `
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform float strength;
  varying vec2 vUv;
  void main() {
    vec3 scene = texture2D(tScene, vUv).rgb;
    vec3 bloom = texture2D(tBloom, vUv).rgb;
    gl_FragColor = vec4(scene + bloom * strength, 1.0);
  }
`;

const HOME_RADIUS = 2.95;
const HOME_AZIMUTH = 1.55;
const HOME_POLAR = 1.5;
const HOME_LOOK = [0, -0.04, 0.02];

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

function sdEllipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
  const px = x - cx;
  const py = y - cy;
  const pz = z - cz;
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return k0 * (k0 - 1) / Math.max(1e-6, k1);
}

function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function sdStem(x, y, z) {
  const ax = 0;
  const ay = -0.04;
  const az = 0.02;
  const bx = 0;
  const by = -0.62;
  const bz = 0.06;
  const ra = 0.26;
  const rb = 0.07;
  const pax = x - ax;
  const pay = y - ay;
  const paz = z - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const height = Math.hypot(bax, bay, baz) || 1;
  const ux = bax / height;
  const uy = bay / height;
  const uz = baz / height;
  const t = Math.max(0, Math.min(1, (pax * ux + pay * uy + paz * uz) / height));
  const radius = ra + (rb - ra) * t;
  const cx = ax + ux * height * t;
  const cy = ay + uy * height * t;
  const cz = az + uz * height * t;
  return Math.hypot(x - cx, y - cy, z - cz) - radius;
}

function hemi(x, y, z, side) {
  let distance = sdEllipsoid(x, y, z, side * 0.06, 0.16, 0.04, 0.38, 0.46, 0.66);
  distance = smin(distance, sdEllipsoid(x, y, z, side * 0.04, 0.18, 0.5, 0.28, 0.3, 0.26), 0.52);
  distance = smin(distance, sdEllipsoid(x, y, z, side * 0.15, -0.06, 0.2, 0.24, 0.16, 0.32), 0.48);
  distance = smin(distance, sdEllipsoid(x, y, z, side * 0.05, 0.1, -0.4, 0.22, 0.28, 0.22), 0.5);
  return distance;
}

function brainSdf(x, y, z) {
  let distance = smin(hemi(x, y, z, -1), hemi(x, y, z, 1), 0.42);
  distance = smin(distance, sdEllipsoid(x, y, z, 0, -0.24, -0.46, 0.36, 0.16, 0.24), 0.5);
  distance = smin(distance, sdStem(x, y, z), 0.42);
  const fold = Math.sin(x * 5.2 + 0.3) * Math.sin(y * 4.6) * Math.cos(z * 5.0);
  return distance + fold * 0.004;
}

function sampleBox(rng, x0, x1, y0, y1, z0, z1) {
  return [x0 + rng() * (x1 - x0), y0 + rng() * (y1 - y0), z0 + rng() * (z1 - z0)];
}

function sampleVolume(rng) {
  for (let i = 0; i < 16; i++) {
    const [x, y, z] = sampleBox(rng, -0.75, 0.75, -0.88, 0.82, -0.9, 0.98);
    if (brainSdf(x, y, z) < 0.012) return [x, y, z];
  }
  return null;
}

function sampleShell(rng) {
  for (let i = 0; i < 18; i++) {
    const [x, y, z] = sampleBox(rng, -0.75, 0.75, -0.88, 0.82, -0.9, 0.98);
    const distance = brainSdf(x, y, z);
    if (distance < 0.015 && distance > -0.045) return [x, y, z];
  }
  return null;
}

function sampleFront(rng) {
  for (let i = 0; i < 14; i++) {
    const [x, y, z] = sampleBox(rng, -0.65, 0.65, -0.42, 0.68, -0.5, 0.95);
    if (brainSdf(x, y, z) < 0.01) return [x, y, z];
  }
  return null;
}

function sampleInside(rng) {
  return sampleVolume(rng);
}

function nearbyHairs(dust, rng, count) {
  const cell = 0.22;
  const bins = new Map();
  for (let i = 0; i < dust.length; i++) {
    const at = dust[i].at;
    const key = `${Math.floor(at[0] / cell)}|${Math.floor(at[1] / cell)}|${Math.floor(at[2] / cell)}`;
    let list = bins.get(key);
    if (!list) {
      list = [];
      bins.set(key, list);
    }
    list.push(i);
  }
  const hairs = [];
  for (let n = 0; n < count * 4 && hairs.length < count; n++) {
    const index = Math.floor(rng() * dust.length);
    const from = dust[index].at;
    const cx = Math.floor(from[0] / cell);
    const cy = Math.floor(from[1] / cell);
    const cz = Math.floor(from[2] / cell);
    const list = bins.get(`${cx + Math.floor(rng() * 3) - 1}|${cy + Math.floor(rng() * 3) - 1}|${cz + Math.floor(rng() * 3) - 1}`);
    if (!list || !list.length) continue;
    const other = list[Math.floor(rng() * list.length)];
    if (other === index) continue;
    const to = dust[other].at;
    const dist = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
    if (dist < 0.06 || dist > 0.32) continue;
    hairs.push([from, to]);
  }
  if (!hairs.length) hairs.push([[0, 0, 0], [0.01, 0, 0]]);
  return hairs;
}

function around(rng, origin, spread) {
  for (let i = 0; i < 24; i++) {
    const x = origin[0] + (rng() + rng() - 1) * spread;
    const y = origin[1] + (rng() + rng() - 1) * spread * 0.85;
    const z = origin[2] + (rng() + rng() - 1) * spread;
    if (brainSdf(x, y, z) < 0.01) return [x, y, z];
  }
  return origin.slice();
}

const LOBES = [
  [0.22, 0.28, 0.4],
  [0.3, -0.06, 0.18],
  [0.2, 0.22, 0],
  [0.16, 0.12, -0.32],
  [0.12, -0.16, -0.4],
];

function dustColorAt(rng, x, y, z) {
  const front = Math.min(1, Math.max(0, (z + 0.08) / 0.72));
  const heat = front * front;
  const roll = rng();
  const tealChance = 0.11 - heat * 0.07;
  let color;
  if (roll < tealChance) color = [0.32, 0.9, 0.78];
  else if (roll < tealChance + 0.13) color = [1, 0.42, 0.12];
  else if (roll < tealChance + 0.38) color = [1, 0.7, 0.26];
  else color = [1, 0.93, 0.74];
  const gain = (0.92 - heat * 0.58) * (0.82 + rng() * 0.18);
  return {
    color: color.map((channel) => Math.min(1, channel * gain)),
    size: 0.52 + rng() * 0.38,
    heat,
  };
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
    const lobe = LOBES[index % LOBES.length];
    const side = index % 2 === 0 ? -1 : 1;
    return [lobe[0] * side, lobe[1], lobe[2]];
  });
  const positions = new Array(nodes.length);
  nodes.forEach((node, index) => {
    if (node.kind === "category") positions[index] = around(rng, catPos[node.catIndex] || [0, 0, 0], 0.08);
  });
  nodes.forEach((node, index) => {
    if (node.kind !== "qa") return;
    const home = catPos[node.catIndex] || [0, 0, 0];
    positions[index] = around(rng, home, 0.26);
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
    const home = best.length ? acc.map((value) => value / best.length) : (sampleInside(rng) || LOBES[0].slice());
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

const WASH_VERT = `
  attribute float aSize;
  varying vec3 vColor;
  void main() {
    vColor = color;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * (78.0 / -mv.z), 26.0, 96.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const WASH_FRAG = `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = dot(p, p);
    if (d > 0.25) discard;
    float glow = exp(-d * 8.0);
    gl_FragColor = vec4(vColor * glow, glow);
  }
`;

function makeWash(positions, colors, sizes) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setAttribute("aSize", new BufferAttribute(sizes, 1));
  const points = new Points(geometry, new ShaderMaterial({
    vertexShader: WASH_VERT,
    fragmentShader: WASH_FRAG,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  }));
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
    opacity: 0.22,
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
  raycaster.params.Points.threshold = 0.11;
  const pointer = new Vector2();
  const look = new Vector3(...HOME_LOOK);
  const lookGoal = new Vector3(...HOME_LOOK);
  let azimuth = HOME_AZIMUTH;
  let polar = HOME_POLAR;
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
  const targetOptions = { minFilter: LinearFilter, magFilter: LinearFilter, format: RGBAFormat, depthBuffer: true };
  const sceneTarget = new WebGLRenderTarget(2, 2, targetOptions);
  const bloomA = new WebGLRenderTarget(2, 2, { ...targetOptions, depthBuffer: false });
  const bloomB = new WebGLRenderTarget(2, 2, { ...targetOptions, depthBuffer: false });
  const quadScene = new Scene();
  const quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new Mesh(new PlaneGeometry(2, 2));
  quadScene.add(quad);
  const brightMaterial = new ShaderMaterial({
    uniforms: { tDiffuse: { value: null }, threshold: { value: 0.9 } },
    vertexShader: QUAD_VERT,
    fragmentShader: BRIGHT_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const blurMaterial = new ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      direction: { value: new Vector2(1, 0) },
      resolution: { value: new Vector2(1, 1) },
    },
    vertexShader: QUAD_VERT,
    fragmentShader: BLUR_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const compositeMaterial = new ShaderMaterial({
    uniforms: { tScene: { value: null }, tBloom: { value: null }, strength: { value: 0.7 } },
    vertexShader: QUAD_VERT,
    fragmentShader: COMPOSITE_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  function blurPass(source, horizontal) {
    blurMaterial.uniforms.tDiffuse.value = source.texture;
    blurMaterial.uniforms.direction.value.set(horizontal ? 1 : 0, horizontal ? 0 : 1);
    blurMaterial.uniforms.resolution.value.set(source.width, source.height);
    quad.material = blurMaterial;
    renderer.setRenderTarget(horizontal ? bloomB : bloomA);
    renderer.render(quadScene, quadCamera);
    return horizontal ? bloomB : bloomA;
  }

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
    const bufferWidth = renderer.domElement.width;
    const bufferHeight = renderer.domElement.height;
    sceneTarget.setSize(bufferWidth, bufferHeight);
    bloomA.setSize(bufferWidth, bufferHeight);
    bloomB.setSize(bufferWidth, bufferHeight);
  }

  function clearScene() {
    for (const object of [realPoints, dustPoints, graph && graph.washPoints, starPoints, edgeLines, dustLines]) {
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
      const color = lit ? [0.78, 0.52, 0.22] : [0.06, 0.04, 0.016];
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
        const color = lit ? [0.7, 0.46, 0.18] : [0.05, 0.03, 0.012];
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
      lookGoal.set(...HOME_LOOK);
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
      lookGoal.set(...HOME_LOOK);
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
      let size = 1.15;
      if (node.kind === "category") {
        color = swatch.map((channel) => Math.min(1, channel * 0.35 + 0.7));
        size = 1.55;
      } else if (node.kind === "keyword") {
        color = [1, 0.92, 0.7];
        size = 0.95;
      } else {
        color = [
          Math.min(1, swatch[0] * 0.25 + 0.78),
          Math.min(1, swatch[1] * 0.2 + 0.68),
          Math.min(1, swatch[2] * 0.12 + 0.4),
        ];
        size = 1.2;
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
    const pushDust = (at, anchor) => {
      if (brainSdf(at[0], at[1], at[2]) > 0.02) return;
      const speck = dustColorAt(rng, at[0], at[1], at[2]);
      dust.push({ at, color: speck.color, size: speck.size, anchor });
    };
    for (let i = 0; i < 22000; i++) {
      const at = sampleVolume(rng);
      if (at) pushDust(at, -1);
    }
    for (let i = 0; i < 9000; i++) {
      const at = sampleShell(rng);
      if (at) pushDust(at, -1);
    }
    for (let i = 0; i < 8000; i++) {
      const at = sampleVolume(rng);
      if (at && at[2] < 0.08) pushDust(at, -1);
    }
    nodes.forEach((node, index) => {
      const copies = node.kind === "category" ? 10 : node.kind === "qa" ? 4 : 2;
      for (let i = 0; i < copies; i++) pushDust(around(rng, positions[index], node.kind === "category" ? 0.12 : 0.06), index);
    });
    for (let i = 0; i < 2800; i++) {
      const t = Math.pow(rng(), 0.75);
      const y = -0.08 + (-0.62 + 0.08) * t;
      const z = 0.03 + 0.04 * t;
      const radius = (0.3 + (0.07 - 0.3) * t) * Math.sqrt(rng());
      const angle = rng() * Math.PI * 2;
      const at = [Math.cos(angle) * radius, y, z + Math.sin(angle) * radius * 0.5];
      const speck = dustColorAt(rng, at[0], at[1], at[2]);
      dust.push({
        at,
        color: speck.color.map((channel) => Math.min(1, channel * 1.4)),
        size: speck.size * 1.05,
        anchor: -1,
      });
    }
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

    const wash = [];
    for (let i = 0; i < 9000; i++) {
      const at = sampleFront(rng);
      if (!at) continue;
      const heat = Math.min(1, Math.max(0, (at[2] + 0.45) / 1.05));
      const down = Math.min(1, Math.max(0, (at[1] + 0.4) / 0.85));
      const glow = Math.pow(heat, 0.85) * (0.4 + 0.6 * down);
      if (glow < 0.08) continue;
      wash.push({
        at,
        color: [0.06 + glow * 0.12, 0.044 + glow * 0.085, 0.012 + glow * 0.02],
        size: 0.4 + glow * 2.5,
      });
    }
    const washPos = new Float32Array(Math.max(1, wash.length) * 3);
    const washCol = new Float32Array(Math.max(1, wash.length) * 3);
    const washSize = new Float32Array(Math.max(1, wash.length));
    wash.forEach((speck, index) => {
      washPos[index * 3] = speck.at[0];
      washPos[index * 3 + 1] = speck.at[1];
      washPos[index * 3 + 2] = speck.at[2];
      washCol[index * 3] = speck.color[0];
      washCol[index * 3 + 1] = speck.color[1];
      washCol[index * 3 + 2] = speck.color[2];
      washSize[index] = speck.size;
    });
    const washPoints = makeWash(washPos, washCol, washSize);
    washPoints.renderOrder = 4;
    graph.washPoints = washPoints;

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
      starSize[i] = 0.85 + rng() * 0.45;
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

    const hair = nearbyHairs(dust, rng, 11000);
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
    scene.add(graph.washPoints);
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
    azimuth = HOME_AZIMUTH;
    polar = HOME_POLAR;
    radius = HOME_RADIUS;
    radiusGoal = HOME_RADIUS;
    look.set(...HOME_LOOK);
    lookGoal.set(...HOME_LOOK);
    pinned = null;
    emit(null);
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    if (!pointerState.down) azimuth += 0.00115;
    look.lerp(lookGoal, 0.06);
    radius += (radiusGoal - radius) * 0.06;
    placeCamera();
    renderer.setRenderTarget(sceneTarget);
    renderer.render(scene, camera);
    quad.material = brightMaterial;
    brightMaterial.uniforms.tDiffuse.value = sceneTarget.texture;
    renderer.setRenderTarget(bloomA);
    renderer.render(quadScene, quadCamera);
    let source = bloomA;
    for (let pass = 0; pass < 2; pass++) {
      source = blurPass(source, true);
      source = blurPass(source, false);
    }
    compositeMaterial.uniforms.tScene.value = sceneTarget.texture;
    compositeMaterial.uniforms.tBloom.value = source.texture;
    quad.material = compositeMaterial;
    renderer.setRenderTarget(null);
    renderer.render(quadScene, quadCamera);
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
    radiusGoal = Math.min(8.2, Math.max(1.9, next));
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
      sceneTarget.dispose();
      bloomA.dispose();
      bloomB.dispose();
      quad.geometry.dispose();
      brightMaterial.dispose();
      blurMaterial.dispose();
      compositeMaterial.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

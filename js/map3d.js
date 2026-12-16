import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  LinearSRGBColorSpace,
  LineSegments,
  LinearFilter,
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

export const MAP_SWATCHES = ["#f2c14e", "#e8883a", "#fff1d6", "#7fd1c7", "#f0a06a", "#f6d7a8", "#e07a45", "#9ad7cf"];

const PALETTE = MAP_SWATCHES.map((hex) => {
  const value = parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
});

const STOP = new Set([
  "的", "了", "是", "在", "和", "與", "或", "及", "也", "就", "都", "而", "被", "把", "對", "從", "以", "為", "有", "不", "沒", "很",
  "這", "那", "個", "之", "其", "於", "可", "能", "會", "要", "需", "請", "若", "如", "等", "並", "但", "又", "才", "再", "已", "將",
  "給", "到", "去", "來", "用", "您", "你", "我", "他", "她", "們", "什麼", "怎麼", "如何", "是否", "可以", "需要", "我們", "他們",
  "一個", "這個", "那個", "以及", "因為", "所以", "如果", "但是", "然後", "還是", "不是", "沒有", "哪裡", "為什麼", "請問", "就是",
  "這樣", "那樣", "自己", "進行", "相關", "目前", "已經", "不會", "不能", "不要", "一下", "一些", "一種", "時候", "方面", "問題",
  "內容", "資料", "情況", "方式", "包括", "其中", "另外", "此外", "因此", "由於", "關於", "對於", "透過", "經過", "根據",
]);

const MAX_DEGREE = 7;
const HOME_RADIUS = 2.78;
const HOME_AZIMUTH = 1.18;
const HOME_POLAR = 1.36;
const HOME_LOOK = [0, -0.04, -0.02];

const REGIONS = [
  [-0.48, 0.02, 0.62],
  [0.48, 0.06, 0.58],
  [-0.40, 0.44, -0.02],
  [0.40, 0.46, 0.04],
  [-0.58, -0.34, 0.2],
  [0.58, -0.32, 0.16],
  [-0.30, 0.1, -0.52],
  [0.30, 0.12, -0.5],
  [0.02, -0.34, -0.64],
  [-0.2, 0.02, 0.28],
  [0.22, 0.04, 0.22],
  [-0.12, 0.24, 0.18],
];

const FOCI = [
  [-0.42, 0.16, 0.48],
  [0.42, 0.18, 0.46],
  [-0.36, 0.4, -0.08],
  [0.36, 0.42, 0.0],
  [-0.52, -0.28, 0.18],
  [0.52, -0.26, 0.14],
  [-0.28, 0.1, -0.46],
  [0.28, 0.12, -0.44],
  [-0.16, -0.32, -0.58],
  [0.16, -0.32, -0.58],
  [0, 0.08, 0.08],
  [0, -0.2, 0.02],
];

const POINT_VERT = `
  attribute float aSize;
  varying vec3 vColor;
  void main() {
    vColor = color;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * (10.4 / -mv.z), 1.2, 7.4);
    gl_Position = projectionMatrix * mv;
  }
`;

const POINT_FRAG = `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = dot(p, p);
    if (d > 0.25) discard;
    float glow = exp(-d * 10.0);
    gl_FragColor = vec4(vColor, glow);
  }
`;

const LINE_VERT = `
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = color;
    vAlpha = aAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LINE_FRAG = `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    gl_FragColor = vec4(vColor, vAlpha);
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
    float knee = threshold * 0.5;
    float soft = clamp(luma - threshold + knee, 0.0, 2.0 * knee);
    soft = (soft * soft) / (4.0 * knee + 0.0001);
    float contrib = max(luma - threshold, soft) / max(luma, 0.0001);
    gl_FragColor = vec4(color.rgb * clamp(contrib, 0.0, 1.0), 1.0);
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
    vec3 color = scene + bloom * strength;
    float peak = max(color.r, max(color.g, color.b));
    color *= 1.0 / (1.0 + max(peak - 0.92, 0.0) * 1.35);
    gl_FragColor = vec4(color, 1.0);
  }
`;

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
  const px = (x - cx) / rx;
  const py = (y - cy) / ry;
  const pz = (z - cz) / rz;
  const k0 = Math.hypot(px, py, pz);
  const k1 = Math.hypot(px / rx, py / ry, pz / rz);
  return k0 * (k0 - 1) / Math.max(1e-5, k1);
}

function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function sdCapsule(x, y, z, ax, ay, az, bx, by, bz, ra, rb) {
  const pax = x - ax;
  const pay = y - ay;
  const paz = z - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const height = Math.hypot(bax, bay, baz) || 1;
  const t = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (height * height)));
  const radius = ra + (rb - ra) * t;
  const cx = ax + bax * t;
  const cy = ay + bay * t;
  const cz = az + baz * t;
  return Math.hypot(x - cx, y - cy, z - cz) - radius;
}

function hemi(x, y, z, side) {
  const lx = x - side * 0.38;
  let d = sdEllipsoid(lx, y, z, 0, 0.12, -0.02, 0.34, 0.46, 0.56);
  d = smin(d, sdEllipsoid(lx, y, z, side * 0.06, -0.08, 0.6, 0.34, 0.3, 0.28), 0.15);
  d = smin(d, sdEllipsoid(lx, y, z, 0, 0.4, -0.14, 0.28, 0.16, 0.34), 0.13);
  d = smin(d, sdEllipsoid(lx, y, z, side * 0.1, -0.38, 0.18, 0.22, 0.16, 0.34), 0.12);
  d = smin(d, sdEllipsoid(lx, y, z, 0, 0.06, -0.52, 0.24, 0.28, 0.22), 0.13);
  return d;
}

function cerebellum(x, y, z) {
  const left = sdEllipsoid(x, y, z, -0.18, -0.32, -0.6, 0.2, 0.145, 0.16);
  const right = sdEllipsoid(x, y, z, 0.18, -0.32, -0.6, 0.2, 0.145, 0.16);
  const mid = sdEllipsoid(x, y, z, 0, -0.3, -0.64, 0.08, 0.11, 0.12);
  return smin(smin(left, right, 0.1), mid, 0.08);
}

function longitudinal(x, y, z) {
  const ax = Math.abs(x);
  const band = Math.exp(-(ax * ax) / (0.045 * 0.045));
  const upper = y > 0.02 && y < 0.62 ? 1 : 0;
  const along = z > -0.45 && z < 0.62 ? 1 : 0;
  return band * upper * along * 0.09;
}

function sylvian(x, y, z) {
  const ax = Math.abs(x);
  if (ax < 0.22) return 0;
  const gy = (y + 0.02) * 0.86 - (z - 0.12) * 0.22;
  const gz = (y + 0.02) * 0.22 + (z - 0.12) * 0.86;
  const lateral = Math.max(0, ax - 0.22);
  const d = Math.hypot(lateral / 0.22, gy / 0.045, gz / 0.38);
  return d < 1 ? (1 - d) * 0.055 : 0;
}

function wrinkles(x, y, z) {
  const s1 = Math.sin(z * 11 + y * 2.2) * Math.cos(x * 4);
  const s2 = Math.sin(y * 9 + z * 2) * 0.7;
  const s3 = Math.sin((z * 0.8 + y) * 16) * 0.35;
  return (s1 * 0.5 + s2 * 0.35 + s3) * 0.012;
}

function brainSdf(x, y, z) {
  let d = Math.min(hemi(x, y, z, -1), hemi(x, y, z, 1));
  d = Math.min(d, sdEllipsoid(x, y, z, 0, 0.02, 0.02, 0.14, 0.055, 0.36));
  d = smin(d, cerebellum(x, y, z), 0.1);
  d = smin(d, sdCapsule(x, y, z, 0, -0.16, -0.02, 0, -0.58, 0.05, 0.09, 0.035), 0.1);
  d = Math.max(d, -sdEllipsoid(x, y, z, 0, -0.52, 0.08, 0.2, 0.14, 0.26));
  d += longitudinal(x, y, z);
  d += sylvian(x, y, z);
  d += wrinkles(x, y, z);
  return d;
}

function unit(rng) {
  const z = rng() * 2 - 1;
  const angle = rng() * Math.PI * 2;
  const radius = Math.sqrt(Math.max(0, 1 - z * z));
  return [radius * Math.cos(angle), z, radius * Math.sin(angle)];
}

function lightFactor(x, y, z) {
  const front = Math.max(0, Math.min(1, (z + 0.12) / 1.15));
  const near = Math.max(0, Math.min(1, (x + 0.08) / 1.1));
  const t = Math.max(0, Math.min(1, front * 0.62 + near * 0.5));
  return 0.3 + 1.45 * t * t;
}

function anchorFor(index) {
  const region = REGIONS[index % REGIONS.length];
  const turn = Math.floor(index / REGIONS.length);
  if (!turn) return region.slice();
  const angle = turn * 2.399963;
  return [
    region[0] + Math.cos(angle) * 0.12,
    region[1] + Math.sin(angle) * 0.08,
    region[2] + Math.sin(angle * 0.7) * 0.1,
  ];
}

function projectToShell(point) {
  let x = point[0];
  let y = point[1];
  let z = point[2];
  for (let i = 0; i < 8; i++) {
    const distance = brainSdf(x, y, z);
    if (Math.abs(distance) < 0.018) break;
    const e = 0.02;
    const gx = brainSdf(x + e, y, z) - brainSdf(x - e, y, z);
    const gy = brainSdf(x, y + e, z) - brainSdf(x, y - e, z);
    const gz = brainSdf(x, y, z + e) - brainSdf(x, y, z - e);
    const length = Math.hypot(gx, gy, gz) || 1;
    const step = Math.max(-0.08, Math.min(0.08, distance));
    x -= (gx / length) * step;
    y -= (gy / length) * step;
    z -= (gz / length) * step;
  }
  return [x, y, z];
}

function scatter(rng, anchor) {
  const onShell = rng() < 0.75;
  for (let i = 0; i < 24; i++) {
    const point = [
      anchor[0] + (rng() + rng() - 1) * 0.2,
      anchor[1] + (rng() + rng() - 1) * 0.16,
      anchor[2] + (rng() + rng() - 1) * 0.2,
    ];
    const distance = brainSdf(point[0], point[1], point[2]);
    if (onShell && distance < 0.016 && distance > -0.05) return point;
    if (!onShell && distance < -0.045) return point;
  }
  return projectToShell(anchor);
}

function sampleShell(rng) {
  const focus = FOCI[(rng() * FOCI.length) | 0];
  const dir = unit(rng);
  let x = focus[0] + (rng() - 0.5) * 0.16;
  let y = focus[1] + (rng() - 0.5) * 0.16;
  let z = focus[2] + (rng() - 0.5) * 0.16;
  for (let i = 0; i < 16; i++) {
    const distance = brainSdf(x, y, z);
    if (distance > -0.012 && distance < 0.02) {
      const sink = 0.008 + rng() * 0.028;
      return [x - dir[0] * sink, y - dir[1] * sink, z - dir[2] * sink];
    }
    if (distance > 0.05) return null;
    const step = Math.max(0.018, Math.min(0.07, -distance * 0.75 + 0.02));
    x += dir[0] * step;
    y += dir[1] * step;
    z += dir[2] * step;
  }
  return null;
}

function sampleInner(rng) {
  const x = (rng() - 0.5) * 1.55;
  const y = (rng() - 0.5) * 1.35 - 0.02;
  const z = (rng() - 0.5) * 1.55;
  if (brainSdf(x, y, z) < -0.055) return [x, y, z];
  return null;
}

function collect(rng, count, sample) {
  const out = [];
  const max = count * 14;
  for (let tries = 0; out.length < count && tries < max; tries++) {
    const point = sample(rng);
    if (point && brainSdf(point[0], point[1], point[2]) < 0.03) out.push(point);
  }
  return out;
}

function nearestCat(point, anchors) {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    const d = (point[0] - anchor[0]) ** 2 + (point[1] - anchor[1]) ** 2 + (point[2] - anchor[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function crossesFissure(a, b) {
  return a[0] * b[0] < 0 && Math.abs(a[0]) < 0.16 && Math.abs(b[0]) < 0.16 && Math.min(a[1], b[1]) > -0.08;
}

function buildFibers(points, cats, rng, limit) {
  const cell = 0.14;
  const bins = new Map();
  const keyOf = (x, y, z) => `${Math.floor(x / cell)}|${Math.floor(y / cell)}|${Math.floor(z / cell)}`;
  points.forEach((point, index) => {
    const key = keyOf(point[0], point[1], point[2]);
    let list = bins.get(key);
    if (!list) bins.set(key, list = []);
    list.push(index);
  });
  const order = points.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const swap = order[i];
    order[i] = order[j];
    order[j] = swap;
  }
  const degree = new Uint8Array(points.length);
  const used = new Set();
  const fibers = [];
  for (const index of order) {
    if (fibers.length >= limit || degree[index] >= 2) continue;
    const from = points[index];
    const cx = Math.floor(from[0] / cell);
    const cy = Math.floor(from[1] / cell);
    const cz = Math.floor(from[2] / cell);
    let best = -1;
    let bestD = 0.15;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let oz = -1; oz <= 1; oz++) {
          const list = bins.get(`${cx + ox}|${cy + oy}|${cz + oz}`);
          if (!list) continue;
          for (const other of list) {
            if (other === index || degree[other] >= 2) continue;
            const to = points[other];
            if (crossesFissure(from, to)) continue;
            const dist = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
            if (dist < 0.04 || dist >= bestD) continue;
            const edgeKey = index < other ? index + ":" + other : other + ":" + index;
            if (used.has(edgeKey)) continue;
            best = other;
            bestD = dist;
          }
        }
      }
    }
    if (best < 0) continue;
    const edgeKey = index < best ? index + ":" + best : best + ":" + index;
    used.add(edgeKey);
    degree[index]++;
    degree[best]++;
    fibers.push({ a: from, b: points[best], cat: cats[index] });
  }
  return fibers;
}

function buildEdges(entries) {
  const count = entries.length;
  const empty = { edges: [], neighbors: [], maxDegree: 0 };
  if (!count) return empty;
  const scores = new Map();
  const add = (i, j, weight) => {
    if (i === j || weight <= 0) return;
    const a = i < j ? i : j;
    const b = i < j ? j : i;
    const key = a + ":" + b;
    scores.set(key, (scores.get(key) || 0) + weight);
  };
  const picked = entries.map((entry) => {
    const counts = new Map();
    for (const gram of gramsOf(`${entry.question}\n${entry.answer}`)) counts.set(gram, (counts.get(gram) || 0) + 1);
    return counts;
  });
  const df = new Map();
  picked.forEach((counts) => counts.forEach((_n, gram) => df.set(gram, (df.get(gram) || 0) + 1)));
  const maxDf = Math.max(3, Math.floor(count * 0.28));
  const postings = new Map();
  picked.forEach((counts, index) => {
    const terms = [...counts.entries()]
      .filter(([gram, n]) => n > 0 && gram.length >= 2 && (df.get(gram) || 0) >= 2 && (df.get(gram) || 0) <= maxDf)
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
  entries.forEach((entry, index) => {
    let list = byCat.get(entry.category);
    if (!list) byCat.set(entry.category, list = []);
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
  const idIndex = new Map(entries.map((entry, index) => [entry.id, index]));
  const sourceBuckets = new Map();
  entries.forEach((entry, index) => {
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
  const edges = [];
  const seen = new Set();
  const link = (i, j) => {
    if (i === j || degree[i] >= MAX_DEGREE || degree[j] >= MAX_DEGREE) return false;
    const key = (i < j ? i : j) + ":" + (i < j ? j : i);
    if (seen.has(key)) return false;
    seen.add(key);
    edges.push([i, j]);
    degree[i]++;
    degree[j]++;
    return true;
  };
  for (const candidate of candidates) link(candidate.i, candidate.j);
  for (const list of byCat.values()) {
    for (let a = 0; a < list.length; a++) {
      const i = list[a];
      if (degree[i] >= 2) continue;
      for (let step = 1; step < list.length && degree[i] < 2; step++) {
        link(i, list[(a + step) % list.length]);
      }
    }
  }
  const neighbors = entries.map(() => []);
  edges.forEach(([a, b], index) => {
    neighbors[a].push(index);
    neighbors[b].push(index);
  });
  return { edges, neighbors, maxDegree: degree.reduce((max, value) => Math.max(max, value), 0) };
}

function tint(base, x, y, z, rng, gain) {
  const light = lightFactor(x, y, z);
  const jitter = 0.88 + rng() * 0.16;
  return base.map((channel) => Math.min(1, channel * jitter * gain * light));
}

function pointMaterial() {
  return new ShaderMaterial({
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
}

function lineMaterial() {
  return new ShaderMaterial({
    vertexShader: LINE_VERT,
    fragmentShader: LINE_FRAG,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
    toneMapped: false,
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

function makeLines(positions, colors, alphas) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setAttribute("aAlpha", new BufferAttribute(alphas, 1));
  const lines = new LineSegments(geometry, lineMaterial());
  lines.frustumCulled = false;
  return lines;
}

export function mountKnowledgeMap(canvas, { onHover, onSelect, onDetail } = {}) {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    premultipliedAlpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  const background = new Color();
  background.setRGB(0x1a / 255, 0x14 / 255, 0x10 / 255, LinearSRGBColorSpace);
  renderer.setClearColor(background, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  const scene = new Scene();
  const camera = new PerspectiveCamera(36, 1, 0.08, 40);
  const raycaster = new Raycaster();
  raycaster.params.Points.threshold = 0.072;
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
  let fiberLines = null;
  let pinned = -1;
  let hoverIndex = -1;
  let signature = "";
  let lastInteract = 0;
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
    uniforms: { tDiffuse: { value: null }, threshold: { value: 0.2 } },
    vertexShader: QUAD_VERT,
    fragmentShader: BRIGHT_FRAG,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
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
    toneMapped: false,
  });
  const compositeMaterial = new ShaderMaterial({
    uniforms: { tScene: { value: null }, tBloom: { value: null }, strength: { value: 1.05 } },
    vertexShader: QUAD_VERT,
    fragmentShader: COMPOSITE_FRAG,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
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

  function disposeObject(object) {
    if (!object) return;
    scene.remove(object);
    object.geometry.dispose();
    object.material.dispose();
  }

  function clearScene() {
    disposeObject(realPoints);
    disposeObject(dustPoints);
    disposeObject(starPoints);
    disposeObject(edgeLines);
    disposeObject(fiberLines);
    realPoints = dustPoints = starPoints = edgeLines = fiberLines = null;
    graph = null;
    pinned = -1;
    hoverIndex = -1;
  }

  function emitHover(detail) {
    if (onHover) onHover(detail);
  }

  function emitSelect(detail) {
    if (onSelect) onSelect(detail);
    else if (onDetail) onDetail(detail);
  }

  function hoverPayload(index, event) {
    if (!graph || index < 0) return null;
    const entry = graph.entries[index];
    const rect = canvas.getBoundingClientRect();
    return {
      title: entry.question || entry.id,
      category: shortCat(entry.category),
      x: event ? event.clientX - rect.left : 0,
      y: event ? event.clientY - rect.top : 0,
    };
  }

  function selectPayload(index) {
    if (!graph || index < 0) return null;
    const entry = graph.entries[index];
    if (!entry) return null;
    const related = [];
    for (const edgeIndex of graph.neighbors[index] || []) {
      const [a, b] = graph.edges[edgeIndex];
      const other = graph.entries[a === index ? b : a];
      if (!other || related.length >= 6) continue;
      related.push({
        id: other.id,
        question: other.question || other.id,
        category: shortCat(other.category),
      });
    }
    return {
      kicker: `${entry.id} · ${shortCat(entry.category)}`,
      title: entry.question || entry.id,
      body: entry.answer || "",
      category: shortCat(entry.category),
      entryId: entry.id,
      related,
    };
  }

  function paint() {
    if (!graph || !realPoints) return;
    const filtering = !!(graph.query || graph.category);
    const nodeOn = graph.entries.map((entry) => (!graph.category || entry.category === graph.category) && matchEntry(entry, graph.query));
    const catOn = graph.categories.map((category) => graph.entries.some((entry, index) => entry.category === category && nodeOn[index]));
    graph.nodeOn = nodeOn;
    const realColors = realPoints.geometry.attributes.color.array;
    const realSizes = realPoints.geometry.attributes.aSize.array;
    graph.entries.forEach((_entry, index) => {
      const base = graph.realBase[index];
      const lit = !filtering || nodeOn[index];
      const hot = index === hoverIndex || index === pinned;
      const dim = lit ? (hot ? 1.35 : 1) : 0.08;
      realColors[index * 3] = Math.min(1, base[0] * dim);
      realColors[index * 3 + 1] = Math.min(1, base[1] * dim);
      realColors[index * 3 + 2] = Math.min(1, base[2] * dim);
      realSizes[index] = base[3] * (lit ? (hot ? 1.28 : 1) : 0.55);
    });
    realPoints.geometry.attributes.color.needsUpdate = true;
    realPoints.geometry.attributes.aSize.needsUpdate = true;

    const dustColors = dustPoints.geometry.attributes.color.array;
    const dustSizes = dustPoints.geometry.attributes.aSize.array;
    for (let i = 0; i < graph.dustCount; i++) {
      const cat = graph.dustCat[i];
      const lit = !filtering || (cat >= 0 && catOn[cat]);
      const dim = lit ? 1 : 0.2;
      dustColors[i * 3] = graph.dustBase[i * 3] * dim;
      dustColors[i * 3 + 1] = graph.dustBase[i * 3 + 1] * dim;
      dustColors[i * 3 + 2] = graph.dustBase[i * 3 + 2] * dim;
      dustSizes[i] = graph.dustSize[i] * (lit ? 1 : 0.6);
    }
    dustPoints.geometry.attributes.color.needsUpdate = true;
    dustPoints.geometry.attributes.aSize.needsUpdate = true;

    const edgeAlpha = edgeLines.geometry.attributes.aAlpha.array;
    graph.edges.forEach(([a, b], index) => {
      const lit = !filtering || (nodeOn[a] && nodeOn[b]);
      const hot = hoverIndex >= 0 && (a === hoverIndex || b === hoverIndex);
      const alpha = hot ? 0.38 : lit ? 0.11 : 0.014;
      edgeAlpha[index * 2] = alpha;
      edgeAlpha[index * 2 + 1] = alpha;
    });
    edgeLines.geometry.attributes.aAlpha.needsUpdate = true;

    if (fiberLines) {
      const fiberAlpha = fiberLines.geometry.attributes.aAlpha.array;
      for (let i = 0; i < graph.fiberCat.length; i++) {
        const cat = graph.fiberCat[i];
        const lit = !filtering || (cat >= 0 && catOn[cat]);
        const alpha = lit ? 0.07 : 0.01;
        fiberAlpha[i * 2] = alpha;
        fiberAlpha[i * 2 + 1] = alpha;
      }
      fiberLines.geometry.attributes.aAlpha.needsUpdate = true;
    }

    if (!filtering) {
      lookGoal.set(...HOME_LOOK);
      radiusGoal = HOME_RADIUS;
      return;
    }
    const acc = [0, 0, 0];
    let count = 0;
    nodeOn.forEach((on, index) => {
      if (!on) return;
      const at = graph.positions[index];
      acc[0] += at[0];
      acc[1] += at[1];
      acc[2] += at[2];
      count++;
    });
    if (!count) {
      lookGoal.set(...HOME_LOOK);
      radiusGoal = HOME_RADIUS;
      return;
    }
    lookGoal.set(acc[0] / count, acc[1] / count, acc[2] / count);
    radiusGoal = count < 8 ? 2.2 : count < 24 ? 2.45 : 2.7;
  }

  function pick(event) {
    if (!realPoints || !graph || !graph.entries.length) return -1;
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(realPoints, false);
    const filtering = graph.query || graph.category;
    for (const hit of hits) {
      if (hit.index >= graph.entries.length) continue;
      if (!filtering || (graph.nodeOn && graph.nodeOn[hit.index])) return hit.index;
    }
    return -1;
  }

  function setHover(index, event) {
    if (hoverIndex === index && index < 0) return;
    const moved = hoverIndex !== index;
    hoverIndex = index;
    canvas.classList.toggle("is-hot", index >= 0);
    if (moved) paint();
    emitHover(index >= 0 ? hoverPayload(index, event) : null);
  }

  function setEntries(rawEntries) {
    clearScene();
    emitHover(null);
    emitSelect(null);
    const entries = [...(rawEntries || [])].sort((a, b) => idNum(a.id) - idNum(b.id) || String(a.id).localeCompare(String(b.id)));
    const categories = [];
    for (const entry of entries) if (entry.category && !categories.includes(entry.category)) categories.push(entry.category);
    let seed = 2166136261;
    for (const entry of entries) {
      const text = entry.id + "\0" + entry.category;
      for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619);
    }
    const rng = mulberry32(seed || 1);
    const dustRng = mulberry32(0x51a7c0de);
    const anchors = categories.map((_, index) => anchorFor(index));
    const positions = entries.map((entry) => scatter(rng, anchors[Math.max(0, categories.indexOf(entry.category))] || REGIONS[0]));
    const linked = buildEdges(entries);
    const dustBudget = Math.max(4600, Math.min(7600, 8400 - entries.length));
    const shell = collect(dustRng, Math.round(dustBudget * 0.7), sampleShell);
    const inner = collect(dustRng, dustBudget - Math.round(dustBudget * 0.7), sampleInner);
    const dust = shell.concat(inner);
    const dustCat = dust.map((point) => nearestCat(point, anchors));
    const fibers = buildFibers(shell, shell.map((point) => nearestCat(point, anchors)), dustRng, Math.min(3200, Math.round(shell.length * 0.5)));

    const realPos = new Float32Array(Math.max(1, entries.length) * 3);
    const realCol = new Float32Array(Math.max(1, entries.length) * 3);
    const realSize = new Float32Array(Math.max(1, entries.length));
    const realBase = [];
    entries.forEach((entry, index) => {
      const at = positions[index];
      realPos[index * 3] = at[0];
      realPos[index * 3 + 1] = at[1];
      realPos[index * 3 + 2] = at[2];
      const catIndex = Math.max(0, categories.indexOf(entry.category));
      const color = tint(PALETTE[catIndex % PALETTE.length], at[0], at[1], at[2], rng, 1.15);
      const size = 2.15 + lightFactor(at[0], at[1], at[2]) * 0.55;
      realBase[index] = [color[0], color[1], color[2], size];
      realCol[index * 3] = color[0];
      realCol[index * 3 + 1] = color[1];
      realCol[index * 3 + 2] = color[2];
      realSize[index] = size;
    });
    realPoints = makePoints(realPos, realCol, realSize);
    realPoints.renderOrder = 4;

    const dustPos = new Float32Array(Math.max(1, dust.length) * 3);
    const dustCol = new Float32Array(Math.max(1, dust.length) * 3);
    const dustSize = new Float32Array(Math.max(1, dust.length));
    dust.forEach((point, index) => {
      dustPos[index * 3] = point[0];
      dustPos[index * 3 + 1] = point[1];
      dustPos[index * 3 + 2] = point[2];
      const cat = dustCat[index];
      const base = cat >= 0 ? PALETTE[cat % PALETTE.length] : PALETTE[dustRng() < 0.08 ? 3 : (dustRng() * 3) | 0];
      const color = tint(base, point[0], point[1], point[2], dustRng, index < shell.length ? 1.08 : 0.7);
      const size = (index < shell.length ? 0.95 : 0.72) + dustRng() * 0.35;
      dustCol[index * 3] = color[0];
      dustCol[index * 3 + 1] = color[1];
      dustCol[index * 3 + 2] = color[2];
      dustSize[index] = size;
    });

    const starCount = 80;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    const starSize = new Float32Array(starCount);
    for (let i = 0; i < starCount; i++) {
      const dir = unit(dustRng);
      const r = 7.2 + dustRng() * 5.5;
      starPos[i * 3] = dir[0] * r;
      starPos[i * 3 + 1] = dir[1] * r * 0.72;
      starPos[i * 3 + 2] = dir[2] * r;
      const dim = 0.16 + dustRng() * 0.22;
      const teal = dustRng() < 0.12;
      starCol[i * 3] = (teal ? 0.45 : 0.9) * dim;
      starCol[i * 3 + 1] = (teal ? 0.7 : 0.75) * dim;
      starCol[i * 3 + 2] = (teal ? 0.66 : 0.45) * dim;
      starSize[i] = 0.55 + dustRng() * 0.35;
    }
    starPoints = makePoints(starPos, starCol, starSize);
    starPoints.renderOrder = 0;
    dustPoints = makePoints(dustPos, dustCol, dustSize);
    dustPoints.renderOrder = 2;

    const edgeCount = Math.max(1, linked.edges.length);
    const edgePos = new Float32Array(edgeCount * 6);
    const edgeCol = new Float32Array(edgeCount * 6);
    const edgeAlpha = new Float32Array(edgeCount * 2);
    linked.edges.forEach(([a, b], index) => {
      edgePos.set(positions[a], index * 6);
      edgePos.set(positions[b], index * 6 + 3);
      const colorA = realBase[a] || PALETTE[0];
      const colorB = realBase[b] || PALETTE[0];
      edgeCol.set(colorA.slice(0, 3), index * 6);
      edgeCol.set(colorB.slice(0, 3), index * 6 + 3);
      edgeAlpha[index * 2] = edgeAlpha[index * 2 + 1] = 0.12;
    });
    edgeLines = makeLines(edgePos, edgeCol, edgeAlpha);
    edgeLines.renderOrder = 3;

    const fiberCount = Math.max(1, fibers.length);
    const fiberPos = new Float32Array(fiberCount * 6);
    const fiberCol = new Float32Array(fiberCount * 6);
    const fiberAlpha = new Float32Array(fiberCount * 2);
    const fiberCat = [];
    fibers.forEach((fiber, index) => {
      fiberPos.set(fiber.a, index * 6);
      fiberPos.set(fiber.b, index * 6 + 3);
      const base = fiber.cat >= 0 ? PALETTE[fiber.cat % PALETTE.length] : PALETTE[0];
      const color = base.map((channel) => channel * 0.72);
      fiberCol.set(color, index * 6);
      fiberCol.set(color, index * 6 + 3);
      fiberAlpha[index * 2] = fiberAlpha[index * 2 + 1] = 0.07;
      fiberCat.push(fiber.cat);
    });
    fiberLines = makeLines(fiberPos, fiberCol, fiberAlpha);
    fiberLines.renderOrder = 1;

    graph = {
      entries,
      categories,
      positions,
      edges: linked.edges,
      neighbors: linked.neighbors,
      maxDegree: linked.maxDegree,
      realBase,
      dustCount: dust.length,
      dustBase: dustCol.slice(0, dust.length * 3),
      dustSize: dustSize.slice(0, dust.length),
      dustCat,
      fiberCat,
      shellCount: shell.length,
      innerCount: inner.length,
      query: "",
      category: "",
      nodeOn: entries.map(() => true),
    };
    scene.add(starPoints);
    scene.add(fiberLines);
    scene.add(dustPoints);
    scene.add(edgeLines);
    scene.add(realPoints);
    canvas.dataset.nodes = String(entries.length);
    canvas.dataset.edges = String(linked.edges.length);
    canvas.dataset.points = String(entries.length + dust.length + starCount);
    canvas.dataset.shell = String(shell.length);
    canvas.dataset.inner = String(inner.length);
    canvas.dataset.maxDegree = String(linked.maxDegree);
    paint();
    resize();
  }

  function setFilter({ query = "", category = "" } = {}) {
    if (!graph) return;
    graph.query = query.trim();
    graph.category = category;
    pinned = -1;
    hoverIndex = -1;
    paint();
    emitHover(null);
    emitSelect(null);
  }

  function clearSelection() {
    pinned = -1;
    paint();
    emitSelect(null);
  }

  function resetView() {
    azimuth = HOME_AZIMUTH;
    polar = HOME_POLAR;
    radius = HOME_RADIUS;
    radiusGoal = HOME_RADIUS;
    look.set(...HOME_LOOK);
    lookGoal.set(...HOME_LOOK);
    pinned = -1;
    hoverIndex = -1;
    lastInteract = 0;
    emitHover(null);
    emitSelect(null);
    if (graph) {
      graph.query = graph.query || "";
      paint();
    }
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    const idle = performance.now() - lastInteract;
    if (!pointerState.down && hoverIndex < 0 && idle > 1100) azimuth += 0.00062;
    look.lerp(lookGoal, 0.06);
    radius += (radiusGoal - radius) * 0.06;
    placeCamera();
    renderer.setRenderTarget(sceneTarget);
    renderer.clear();
    renderer.render(scene, camera);
    quad.material = brightMaterial;
    brightMaterial.uniforms.tDiffuse.value = sceneTarget.texture;
    renderer.setRenderTarget(bloomA);
    renderer.clear();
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
    lastInteract = performance.now();
    canvas.classList.add("is-dragging");
    canvas.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event) {
    if (pointerState.down) {
      const dx = event.clientX - pointerState.x;
      const dy = event.clientY - pointerState.y;
      if (Math.hypot(dx, dy) > 2) pointerState.moved = true;
      azimuth -= dx * 0.005;
      polar = Math.min(Math.PI - 0.22, Math.max(0.22, polar + dy * 0.0045));
      pointerState.x = event.clientX;
      pointerState.y = event.clientY;
      lastInteract = performance.now();
      return;
    }
    setHover(pick(event), event);
  }

  function onPointerUp(event) {
    const moved = pointerState.moved;
    pointerState.down = false;
    canvas.classList.remove("is-dragging");
    lastInteract = performance.now();
    if (moved) return;
    const index = pick(event);
    pinned = index;
    paint();
    emitSelect(index >= 0 ? selectPayload(index) : null);
    if (index >= 0) emitHover(hoverPayload(index, event));
  }

  function onWheel(event) {
    event.preventDefault();
    lastInteract = performance.now();
    const next = radiusGoal * (event.deltaY > 0 ? 1.08 : 0.92);
    radiusGoal = Math.min(8, Math.max(1.85, next));
  }

  function onPointerLeave() {
    pointerState.down = false;
    canvas.classList.remove("is-dragging");
    setHover(-1, null);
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
    clearSelection,
    resize,
    start,
    stop,
    get signature() { return signature; },
    set signature(value) { signature = value; },
    stats() {
      return {
        nodes: graph ? graph.entries.length : 0,
        edges: graph ? graph.edges.length : 0,
        points: Number(canvas.dataset.points || 0),
        maxDegree: graph ? graph.maxDegree : 0,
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

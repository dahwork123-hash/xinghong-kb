/* Knowledge map as a 3D brain point cloud.
 *
 * Visual technique (not Dala's proprietary source):
 *   - Sample an anatomically correct brain mesh, instance small wireframe
 *     tetrahedra on the surface, Unreal-style bloom, mixed gold/violet/teal
 *     palette, local glowing links, slow orbit + cursor proximity scale.
 *   - Inspired by the public Dala hero at https://dala.craftedbygc.com/
 *     (Unseen Studio, proprietary). We did not copy their theme.js,
 *     pyramid GLBs, or shaders.
 *   - Same instancing-on-mesh approach as kekkorider/threejs-dala (MIT).
 *     Our renderer is written for this admin map (knowledge nodes, links,
 *     drag/zoom/reset/click) and does not include that repo's files.
 *
 * Mesh samples: Grab3D "Human Brain" light GLB, CC0 1.0.
 *   https://grab3d.com/models/anatomy/human-brain/
 *   Origin: AI-assisted (Meshy) then cleaned in Blender by Grab3D.
 * three.js r147 + examples/js postprocessing: MIT.
 */
(function (global) {
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const REGION_CATS = {
    frontal: [
      { name: "其他", color: "#ffb829", n: 420 },
      { name: "人事與行政", color: "#ffe08a", n: 75 },
      { name: "獎金、考核與績效", color: "#ff6f61", n: 95 }
    ],
    parietal: [
      { name: "考勤與請假", color: "#c4b5ff", n: 240 },
      { name: "業務與租售", color: "#a78bfa", n: 48 },
      { name: "補助、租金與稅務", color: "#8052ff", n: 180 }
    ],
    temporal: [
      { name: "物件與房東房客", color: "#2dd4bf", n: 170 },
      { name: "LINE 群組補助", color: "#5eead4", n: 140 },
      { name: "進件、審件與送審", color: "#15846e", n: 110 }
    ],
    occipital: [
      { name: "稅率與要點", color: "#f5e6c8", n: 200 }
    ],
    cerebellum: [
      { name: "合約與買賣登錄", color: "#963CBD", n: 85 },
      { name: "系統與試算表", color: "#c5299b", n: 72 }
    ],
    stem: [
      { name: "催收與法務", color: "#ffffff", n: 80 },
      { name: "解約、點交與簽約", color: "#e8e0ff", n: 70 }
    ]
  };
  const CATEGORIES = Object.values(REGION_CATS).flat();
  const TITLES = [
    "範例：租約審閱要先看哪些條款？", "範例：押金退還通常要準備什麼？",
    "範例：房客申請換約該怎麼回？", "範例：轉租與轉讓如何說明？",
    "範例：請假流程要附哪些文件？", "範例：考核分數怎麼計算？",
    "範例：補助請款截止日是哪天？", "範例：稅率表要到哪裡下載？",
    "範例：點交時屋況怎麼記錄？", "範例：買賣登錄常見錯誤？",
    "範例：LINE 群組補助怎麼申請？", "範例：催收信件範本在哪？",
    "範例：系統帳號權限誰能開？", "範例：解約違約金怎麼算？",
    "範例：進件缺件要如何退件？", "範例：房東聯繫不到怎麼辦？"
  ];
  const FILL_PALETTE = [
    0xD4A04A, 0xD4A04A, 0xD4A04A, 0xD4A04A, 0xC46A3A, 0xC46A3A,
    0xC48A5A, 0xC48A5A, 0xE0C9A0, 0xE0C9A0, 0xD4B15A,
    0xF5E6C8, 0x8B4A2B,
    0x6B8F6A, 0x7A5A2E, 0xA35A3A, 0x3D6B5C, 0x9C3F24
  ];

  function hexToColor(hex) {
    return new THREE.Color(hex);
  }

  function buildConstellation(seed) {
    const rng = mulberry32(seed || 0x51A70);
    const cloud = global.BRAIN_CLOUD;
    if (!cloud || !cloud.positions) {
      console.warn("BRAIN_CLOUD missing");
      return { categories: CATEGORIES, regions: Object.keys(REGION_CATS), nodes: [], entries: [], list: [], links: [], fillers: [], ambient: [] };
    }
    const nCloud = (cloud.region && cloud.region.length) || (cloud.positions.length / 3);
    const buckets = { frontal: [], parietal: [], temporal: [], occipital: [], cerebellum: [], stem: [] };
    const used = new Uint8Array(nCloud);
    for (let i = 0; i < nCloud; i++) {
      const r = cloud.regions[cloud.region[i]] || "parietal";
      (buckets[r] || buckets.parietal).push(i);
    }

    const nodes = [];
    const list = [];
    let idn = 1;
    const usedList = new Set();
    function takePoint(reg) {
      const b = buckets[reg] || buckets.parietal;
      while (b.length) {
        const idx = b.pop();
        if (!used[idx]) { used[idx] = 1; return idx; }
      }
      for (const k of Object.keys(buckets)) {
        while (buckets[k].length) {
          const idx = buckets[k].pop();
          if (!used[idx]) { used[idx] = 1; return idx; }
        }
      }
      return 0;
    }

    for (const [reg, cats] of Object.entries(REGION_CATS)) {
      cats.forEach((cat) => {
        for (let k = 0; k < cat.n; k++) {
          const idx = takePoint(reg);
          const x = cloud.positions[idx * 3], y = cloud.positions[idx * 3 + 1], z = cloud.positions[idx * 3 + 2];
          const part = /稅|法/.test(cat.name) ? 3 : /系統|LINE/.test(cat.name) ? 2 : 1;
          const pending = rng() < 0.03;
          const node = {
            id: (part === 1 ? "KB" : "TB") + "-" + String(9000 + idn).slice(-4),
            title: TITLES[idn % TITLES.length],
            group: cat.name, section: cat.name, color: cat.color, part,
            status: pending ? "待確認" : (rng() < 0.08 ? "推定" : "確認"),
            pending, region: reg, cloudIndex: idx,
            x, y, z, r: 1, shell: true
          };
          idn++;
          nodes.push(node);
          if (!usedList.has(cat.name) || (list.length < 48 && rng() < 0.04)) {
            usedList.add(cat.name);
            list.push({
              ...node,
              snippet: "此列為樣式預覽用，不是正式知識庫內容。",
              updated: "115/11/01",
              block: `### ${node.id} ${node.title}\n- 狀態：${node.status}\n- 分類：${node.group}\n- 腦區：${reg}\n**答案：**\n這是樣式預覽用的範例答案，非正式知識庫內容。`
            });
          }
        }
      });
    }

    const fillers = [];
    for (let i = 0; i < nCloud; i++) {
      if (used[i]) continue;
      const color = FILL_PALETTE[(rng() * FILL_PALETTE.length) | 0];
      fillers.push({
        x: cloud.positions[i * 3],
        y: cloud.positions[i * 3 + 1],
        z: cloud.positions[i * 3 + 2],
        color, region: cloud.regions[cloud.region[i]] || "parietal",
        r: 0.55 + rng() * 0.7
      });
    }
    const ambient = [];
    const amb = cloud.ambient || [];
    for (let i = 0; i < amb.length; i += 3) {
      const color = FILL_PALETTE[(rng() * FILL_PALETTE.length) | 0];
      ambient.push({ x: amb[i], y: amb[i + 1], z: amb[i + 2], color, r: 0.25 + rng() * 0.45 });
    }

    const links = [];
    const maxD = 0.11, cell = 0.11, maxD2 = maxD * maxD;
    const grid = new Map();
    const gk = (x, y, z) => ((x / cell) | 0) + "," + ((y / cell) | 0) + "," + ((z / cell) | 0);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i], k = gk(n.x, n.y, n.z);
      (grid.get(k) || grid.set(k, []).get(k)).push(i);
    }
    const seen = new Set();
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const cx = (a.x / cell) | 0, cy = (a.y / cell) | 0, cz = (a.z / cell) | 0;
      const near = [];
      for (let ox = -1; ox <= 1; ox++)
        for (let oy = -1; oy <= 1; oy++)
          for (let oz = -1; oz <= 1; oz++) {
            const bucket = grid.get((cx + ox) + "," + (cy + oy) + "," + (cz + oz));
            if (!bucket) continue;
            for (const j of bucket) {
              if (j <= i) continue;
              const b = nodes[j];
              const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
              if (d < maxD2) near.push({ b, d });
            }
          }
      near.sort((p, q) => p.d - q.d);
      for (let t = 0; t < near.length && t < 2; t++) {
        const b = near[t].b;
        const key = a.id < b.id ? a.id + ">" + b.id : b.id + ">" + a.id;
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ source: a.id, target: b.id, key, w: 1 });
      }
    }

    const regionLabels = [
      { id: "lbl-frontal", hub: true, title: "額葉", region: "frontal" },
      { id: "lbl-parietal", hub: true, title: "頂葉", region: "parietal" },
      { id: "lbl-temporal", hub: true, title: "顳葉", region: "temporal" },
      { id: "lbl-occipital", hub: true, title: "枕葉", region: "occipital" },
      { id: "lbl-cerebellum", hub: true, title: "小腦", region: "cerebellum" },
      { id: "lbl-stem", hub: true, title: "腦幹", region: "stem" }
    ];
    regionLabels.forEach((lab) => {
      const pts = nodes.filter((n) => n.region === lab.region);
      let x = 0, y = 0, z = 0;
      pts.forEach((p) => { x += p.x; y += p.y; z += p.z; });
      const c = pts.length || 1;
      lab.x = x / c; lab.y = y / c; lab.z = z / c;
    });

    return {
      categories: CATEGORIES,
      regions: Object.keys(REGION_CATS),
      nodes: nodes.concat(regionLabels),
      entries: nodes,
      fillers, ambient,
      list, links
    };
  }

  function makeLabelSprite(text) {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 64;
    const g = c.getContext("2d");
    g.clearRect(0, 0, 256, 64);
    g.font = "600 32px Inter, 'Noto Sans TC', sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "rgba(0,0,0,0.4)";
    g.fillText(text, 129, 35);
    g.fillStyle = "rgba(255,255,255,0.92)";
    g.fillText(text, 128, 32);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const spr = new THREE.Sprite(mat);
    spr.scale.set(0.32, 0.08, 1);
    return spr;
  }


  const GROUP_REGION = {
    "其他": "frontal",
    "人事與行政": "frontal",
    "獎金、考核與績效": "frontal",
    "考題與試題": "frontal",
    "考勤與請假": "parietal",
    "業務與租管": "parietal",
    "業務與租售": "parietal",
    "補助、租金與稅務": "parietal",
    "物件與房東房客": "temporal",
    "LINE 群組補充": "temporal",
    "LINE 群組補助": "temporal",
    "進件、審件與送審": "temporal",
    "規章與要點": "occipital",
    "稅率與要點": "occipital",
    "合約與實價登錄": "cerebellum",
    "合約與買賣登錄": "cerebellum",
    "系統與試算表": "cerebellum",
    "催收與法務": "stem",
    "解約、點交與續約": "stem",
    "解約、點交與簽約": "stem"
  };

  function hashId(s) {
    let h = 2166136261;
    const t = String(s || "");
    for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  function graphToBrainCloud(graph, opts) {
    const cloud = global.BRAIN_CLOUD;
    const colorOf = (opts && opts.colorOf) || ((g) => "#ffb829");
    const part = opts && opts.part;
    if (!cloud || !graph || !graph.nodes) {
      return { categories: [], nodes: [], entries: [], fillers: [], ambient: [], links: [], list: [] };
    }
    const nCloud = cloud.region.length;
    const buckets = { frontal: [], parietal: [], temporal: [], occipital: [], cerebellum: [], stem: [] };
    for (let i = 0; i < nCloud; i++) {
      const r = cloud.regions[cloud.region[i]] || "parietal";
      (buckets[r] || buckets.parietal).push(i);
    }
    Object.keys(buckets).forEach((k) => buckets[k].sort((a, b) => a - b));

    const raw = graph.nodes.filter((n) => !n.hub && (!part || String(n.part) === String(part)));
    raw.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const used = new Uint8Array(nCloud);
    const entries = [];
    for (const n of raw) {
      const lobeNames = ["frontal", "parietal", "temporal", "occipital", "cerebellum", "stem"];
      const reg = GROUP_REGION[n.group] || lobeNames[hashId(n.group || "parietal") % lobeNames.length];
      const b = buckets[reg] && buckets[reg].length ? buckets[reg] : buckets.parietal;
      // pick a stable unused index in the region
      let idx = null;
      const start = b.length ? (hashId(n.id) % b.length) : 0;
      for (let k = 0; k < b.length; k++) {
        const cand = b[(start + k) % b.length];
        if (!used[cand]) { idx = cand; break; }
      }
      if (idx == null) {
        for (let i = 0; i < nCloud; i++) if (!used[i]) { idx = i; break; }
      }
      if (idx == null) idx = 0;
      used[idx] = 1;
      entries.push({
        ...n,
        color: n.color || colorOf(n.group),
        region: cloud.regions[cloud.region[idx]] || reg,
        x: cloud.positions[idx * 3],
        y: cloud.positions[idx * 3 + 1],
        z: cloud.positions[idx * 3 + 2],
        r: n.pending || n.dup ? 1.15 : 1,
        shell: true
      });
    }
    const fillers = [];
    const pal = FILL_PALETTE;
    for (let i = 0; i < nCloud; i++) {
      if (used[i]) continue;
      fillers.push({
        x: cloud.positions[i * 3],
        y: cloud.positions[i * 3 + 1],
        z: cloud.positions[i * 3 + 2],
        color: pal[hashId("f" + i) % pal.length],
        region: cloud.regions[cloud.region[i]] || "parietal",
        r: 0.55 + (hashId("s" + i) % 70) / 100
      });
    }
    const ambient = [];
    const amb = cloud.ambient || [];
    for (let i = 0; i < amb.length; i += 3) {
      ambient.push({
        x: amb[i], y: amb[i + 1], z: amb[i + 2],
        color: pal[hashId("a" + i) % pal.length],
        r: 0.25 + (hashId("as" + i) % 45) / 100
      });
    }
    const ids = new Set(entries.map((e) => e.id));
    const links = (graph.links || []).filter((l) => {
      const a = l.source && l.source.id ? l.source.id : l.source;
      const b = l.target && l.target.id ? l.target.id : l.target;
      return ids.has(a) && ids.has(b) && !l.hubl;
    }).map((l) => ({
      source: l.source && l.source.id ? l.source.id : l.source,
      target: l.target && l.target.id ? l.target.id : l.target,
      w: l.w, dup: !!l.dup, key: null
    }));

    const regionLabels = [
      { id: "lbl-frontal", hub: true, title: "額葉", region: "frontal" },
      { id: "lbl-parietal", hub: true, title: "頂葉", region: "parietal" },
      { id: "lbl-temporal", hub: true, title: "顳葉", region: "temporal" },
      { id: "lbl-occipital", hub: true, title: "枕葉", region: "occipital" },
      { id: "lbl-cerebellum", hub: true, title: "小腦", region: "cerebellum" },
      { id: "lbl-stem", hub: true, title: "腦幹", region: "stem" }
    ];
    regionLabels.forEach((lab) => {
      const pts = entries.filter((n) => n.region === lab.region);
      let x = 0, y = 0, z = 0;
      pts.forEach((p) => { x += p.x; y += p.y; z += p.z; });
      const c = pts.length || 1;
      lab.x = x / c; lab.y = y / c; lab.z = z / c;
    });

    const groups = {};
    entries.forEach((e) => { groups[e.group] = (groups[e.group] || 0) + 1; });
    const categories = Object.keys(groups).sort((a, b) => groups[b] - groups[a]).map((name) => ({ name, color: colorOf(name), n: groups[name] }));

    return {
      categories,
      nodes: entries.concat(regionLabels),
      entries, fillers, ambient, links, list: entries,
      dups: graph.dups || [],
      builtAt: graph.builtAt
    };
  }

  function startKnowledgeMap(wrap, data, opts) {
    const canvas = wrap.querySelector("canvas") || wrap.appendChild(document.createElement("canvas"));
    canvas.style.touchAction = "none";
    wrap.style.touchAction = "none";
    const tip = wrap.querySelector(".kmtip") || Object.assign(wrap.appendChild(document.createElement("div")), { className: "kmtip" });

    if (!global.THREE) {
      wrap.insertAdjacentHTML("beforeend", '<div class="kmload">載入 3D 元件失敗，請重新整理。</div>');
      return { fit() {}, reset() {}, setQuery() {}, setFocus() {}, setShowHubs() {}, clearSel() {}, highlight() {}, destroy() {}, getView() { return {}; } };
    }

    const entries = data.entries || [];
    const fillers = data.fillers || [];
    const ambient = data.ambient || [];
    const byId = new Map(data.nodes.map((n) => [n.id, n]));

    function pixelRatio() { return Math.min(window.devicePixelRatio || 1, 2); }

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    const clearCol = (opts && opts.clearColor != null) ? opts.clearColor : 0x1F1A14;
    renderer.setClearColor(clearCol, 1);
    renderer.setPixelRatio(pixelRatio());
    renderer.autoClear = true;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.08, 30);
    const DEFAULT_YAW = 0.05;
    const DEFAULT_PITCH = 0.12;
    const DEFAULT_DIST = 4.35;
    const state = {
      yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH, dist: DEFAULT_DIST,
      hover: null, sel: null, focus: null, q: "",
      showHubs: !!(opts && opts.showHubs),
      only: "",
      interacting: false, lastInteract: 0
    };

    const visuals = [];
    function pushVisual(item, kind, scaleMul, clickIndex) {
      visuals.push({
        x: item.x, y: item.y, z: item.z,
        color: item.color, kind, clickIndex,
        baseScale: (item.r || 1) * scaleMul
      });
    }
    entries.forEach((n, i) => pushVisual(n, "node", 1.05, i));
    fillers.forEach((n) => pushVisual(n, "fill", 0.8, -1));
    ambient.forEach((n) => pushVisual(n, "amb", 0.42, -1));

    const geo = new THREE.TetrahedronGeometry(0.011, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      wireframe: true,
      transparent: false,
      toneMapped: false
    });
    const mesh = new THREE.InstancedMesh(geo, mat, visuals.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();
    const basePos = new Float32Array(visuals.length * 3);
    const baseScale = new Float32Array(visuals.length);
    const curScale = new Float32Array(visuals.length);
    const baseRot = new Float32Array(visuals.length * 3);
    for (let i = 0; i < visuals.length; i++) {
      const v = visuals[i];
      basePos[i * 3] = v.x; basePos[i * 3 + 1] = v.y; basePos[i * 3 + 2] = v.z;
      baseScale[i] = v.baseScale;
      curScale[i] = v.baseScale;
      baseRot[i * 3] = Math.random() * Math.PI * 2;
      baseRot[i * 3 + 1] = Math.random() * Math.PI * 2;
      baseRot[i * 3 + 2] = Math.random() * Math.PI * 2;
      dummy.position.set(v.x, v.y, v.z);
      dummy.rotation.set(baseRot[i * 3], baseRot[i * 3 + 1], baseRot[i * 3 + 2]);
      dummy.scale.setScalar(v.baseScale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (typeof v.color === "string") tmpColor.set(v.color);
      else tmpColor.setHex(v.color);
      mesh.setColorAt(i, tmpColor);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
    scene.add(mesh);

    const linePos = [];
    const lineCol = [];
    for (const l of data.links) {
      const a = byId.get(l.source), b = byId.get(l.target);
      if (!a || !b || a.hub || b.hub) continue;
      linePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const ca = hexToColor(a.color), cb = hexToColor(b.color);
      lineCol.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b);
    }
    const lGeom = new THREE.BufferGeometry();
    lGeom.setAttribute("position", new THREE.Float32BufferAttribute(linePos, 3));
    lGeom.setAttribute("color", new THREE.Float32BufferAttribute(lineCol, 3));
    const lMat = new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.22,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    const lines = new THREE.LineSegments(lGeom, lMat);
    scene.add(lines);

    const labelGroup = new THREE.Group();
    data.nodes.filter((n) => n.hub).forEach((lab) => {
      const spr = makeLabelSprite(lab.title);
      spr.position.set(lab.x, lab.y, lab.z);
      labelGroup.add(spr);
    });
    labelGroup.visible = state.showHubs;
    scene.add(labelGroup);

    const composer = new THREE.EffectComposer(renderer);
    const renderPass = new THREE.RenderPass(scene, camera);
    composer.addPass(renderPass);
    const bloomPass = new THREE.UnrealBloomPass(new THREE.Vector2(1, 1), 0.4, 0.7, 0.28);
    bloomPass.threshold = 0.28;
    bloomPass.strength = 0.42;
    bloomPass.radius = 0.65;
    composer.addPass(bloomPass);

    const raycaster = new THREE.Raycaster();
    raycaster.params.Mesh = { threshold: 0.02 };

    function placeCamera() {
      const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
      const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
      camera.position.set(state.dist * cp * cy, state.dist * sp, state.dist * cp * sy);
      if (Math.abs(sp) > 0.85) {
        const t = Math.min(1, (Math.abs(sp) - 0.85) / 0.13);
        const sign = state.pitch >= 0 ? 1 : -1;
        camera.up.set(0, 1 - t, sign * t);
      } else camera.up.set(0, 1, 0);
      camera.lookAt(0, 0, 0);
    }
    function visibleIndex(i) {
      const n = entries[i];
      if (state.focus && n.group !== state.focus) return false;
      if (state.only === "pending" && !n.pending) return false;
      if (state.only === "dup" && !n.dup) return false;
      if (state.q) {
        const hay = (n.id + " " + (n.title || "") + " " + (n.group || "") + " " + (n.section || "") + " " + (n.region || "")).toLowerCase();
        const terms = state.q.split(/\s+/).filter(Boolean);
        if (!terms.every((term) => hay.includes(term))) return false;
      }
      return true;
    }
    function applyFilter() {
      const hidden = !!(state.focus || state.q);
      for (let i = 0; i < visuals.length; i++) {
        const v = visuals[i];
        let s = baseScale[i];
        if (v.clickIndex >= 0) {
          if (!visibleIndex(v.clickIndex)) s = 0;
        } else if (hidden) {
          s *= 0.15;
        }
        curScale[i] = s;
        dummy.position.set(basePos[i * 3], basePos[i * 3 + 1], basePos[i * 3 + 2]);
        dummy.rotation.set(baseRot[i * 3], baseRot[i * 3 + 1], baseRot[i * 3 + 2]);
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      lines.visible = !hidden;
    }
    function applyScales() {
      for (let i = 0; i < visuals.length; i++) {
        dummy.position.set(basePos[i * 3], basePos[i * 3 + 1], basePos[i * 3 + 2]);
        dummy.rotation.set(baseRot[i * 3], baseRot[i * 3 + 1], baseRot[i * 3 + 2]);
        dummy.scale.setScalar(curScale[i]);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    function resize() {
      const r = wrap.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width));
      const h = Math.max(1, Math.round(r.height));
      const pr = pixelRatio();
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      composer.setSize(w, h);
      bloomPass.setSize(w, h);
    }

    const pointers = new Map();
    let mode = null, moved = 0, downPt = null, downNode = null;
    let pinch0 = 0, pinchDist = 0;
    let running = true, raf = 0, hoverPt = null;

    function markInteract() {
      state.interacting = true;
      state.lastInteract = performance.now();
    }
    function evPos(e) {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    function pickNode(sx, sy) {
      const rec = canvas.getBoundingClientRect();
      const mouse = new THREE.Vector2((sx / rec.width) * 2 - 1, -(sy / rec.height) * 2 + 1);
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObject(mesh);
      for (const h of hits) {
        const id = h.instanceId;
        if (id == null) continue;
        const v = visuals[id];
        if (v && v.clickIndex >= 0 && visibleIndex(v.clickIndex) && curScale[id] > 0) {
          return entries[v.clickIndex];
        }
      }
      // screen-space fallback among knowledge nodes
      let best = null, bestD = 14 * 14;
      const tmp = new THREE.Vector3();
      for (let i = 0; i < entries.length; i++) {
        if (!visibleIndex(i)) continue;
        tmp.set(entries[i].x, entries[i].y, entries[i].z).project(camera);
        const px = (tmp.x * 0.5 + 0.5) * rec.width;
        const py = (-tmp.y * 0.5 + 0.5) * rec.height;
        const d = (px - sx) * (px - sx) + (py - sy) * (py - sy);
        if (d < bestD) { bestD = d; best = entries[i]; }
      }
      return best;
    }
    function hoverScaleAt(sx, sy) {
      if (mode === "rotate" || mode === "pinch") { hoverPt = null; return; }
      const rec = canvas.getBoundingClientRect();
      const mouse = new THREE.Vector2((sx / rec.width) * 2 - 1, -(sy / rec.height) * 2 + 1);
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObject(mesh);
      if (!hits.length) {
        if (hoverPt) {
          hoverPt = null;
          for (let i = 0; i < visuals.length; i++) curScale[i] = (visuals[i].clickIndex >= 0 && !visibleIndex(visuals[i].clickIndex)) ? 0 : baseScale[i];
          if (state.focus || state.q) applyFilter(); else applyScales();
        }
        return;
      }
      const p = hits[0].point;
      hoverPt = p;
      const R = 0.22, R2 = R * R;
      for (let i = 0; i < visuals.length; i++) {
        if (visuals[i].clickIndex >= 0 && !visibleIndex(visuals[i].clickIndex)) { curScale[i] = 0; continue; }
        const dx = basePos[i * 3] - p.x, dy = basePos[i * 3 + 1] - p.y, dz = basePos[i * 3 + 2] - p.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const boost = d2 < R2 ? (1 - d2 / R2) * 1.8 : 0;
        curScale[i] = baseScale[i] * (1 + boost);
      }
      applyScales();
    }
    function resetView() {
      state.yaw = DEFAULT_YAW; state.pitch = DEFAULT_PITCH; state.dist = DEFAULT_DIST;
      state.interacting = false;
      placeCamera();
    }

    function onPointerDown(e) {
      if (e.button != null && e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      markInteract();
      tip.style.display = "none";
      if (pointers.size === 2) {
        const pts = [...pointers.values()];
        pinch0 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        pinchDist = state.dist;
        mode = "pinch";
        return;
      }
      mode = "pending";
      downPt = evPos(e);
      moved = 0;
      downNode = pickNode(downPt.x, downPt.y);
      canvas.style.cursor = "grabbing";
    }
    function onPointerMove(e) {
      if (!pointers.has(e.pointerId)) {
        if (pointers.size === 0 && e.pointerType === "mouse") {
          const p = evPos(e);
          hoverScaleAt(p.x, p.y);
          const n = pickNode(p.x, p.y);
          state.hover = n;
          canvas.style.cursor = n ? "pointer" : "grab";
          if (n) {
            tip.style.display = "block";
            tip.textContent = n.id + "  " + (n.title || "") + (n.group ? " · " + n.group : "");
            tip.style.left = Math.min(p.x + 14, wrap.clientWidth - 280) + "px";
            tip.style.top = Math.max(8, p.y - 28) + "px";
          } else tip.style.display = "none";
        }
        return;
      }
      const prev = pointers.get(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      markInteract();
      if (pointers.size >= 2) {
        const pts = [...pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        if (mode !== "pinch") { pinch0 = dist; pinchDist = state.dist; mode = "pinch"; }
        state.dist = Math.max(2.0, Math.min(8, pinchDist * ((pinch0 || 1) / dist)));
        placeCamera();
        return;
      }
      const p = evPos(e);
      if (downPt) moved = Math.max(moved, Math.hypot(p.x - downPt.x, p.y - downPt.y));
      if (mode === "pending" && moved > 6) mode = "rotate";
      if (mode === "rotate") {
        state.yaw -= (e.clientX - prev.x) * 0.008;
        state.pitch = Math.max(-1.42, Math.min(1.42, state.pitch + (e.clientY - prev.y) * 0.006));
        tip.style.display = "none";
        placeCamera();
      }
    }
    function onPointerUp(e) {
      pointers.delete(e.pointerId);
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
      if (pointers.size === 0) {
        if (mode === "pending" && moved < 6) {
          const p = evPos(e);
          const n = pickNode(p.x, p.y) || downNode;
          if (n) {
            state.sel = n;
            if (opts && opts.onSelect) opts.onSelect(n);
          }
        }
        mode = null; downPt = null; downNode = null;
        canvas.style.cursor = "grab";
        markInteract();
      } else if (pointers.size === 1) mode = "rotate";
    }
    function onWheel(e) {
      e.preventDefault();
      markInteract();
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;
      if (e.deltaMode === 2) dy *= 800;
      const factor = Math.min(1.4, Math.max(0.72, Math.exp(dy * 0.0016)));
      state.dist = Math.max(2.0, Math.min(8, state.dist * factor));
      placeCamera();
    }

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    function loop(now) {
      if (!running) return;
      if (state.interacting && now - state.lastInteract > 1600) state.interacting = false;
      if (!state.interacting) state.yaw += 0.0016;
      // gentle self-rotation of tetrahedra
      const t = now * 0.00015;
      for (let i = 0; i < visuals.length; i += 7) {
        dummy.position.set(basePos[i * 3], basePos[i * 3 + 1], basePos[i * 3 + 2]);
        dummy.rotation.set(baseRot[i * 3] + t, baseRot[i * 3 + 1] + t * 0.7, baseRot[i * 3 + 2]);
        dummy.scale.setScalar(curScale[i]);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      placeCamera();
      composer.render();
      raf = requestAnimationFrame(loop);
    }

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();
    placeCamera();
    raf = requestAnimationFrame(loop);

    wrap.__getView = () => ({
      yaw: state.yaw, pitch: state.pitch, dist: state.dist,
      k: DEFAULT_DIST / state.dist, interacting: state.interacting,
      pixelRatio: renderer.getPixelRatio(),
      drawingBufferWidth: renderer.domElement.width,
      drawingBufferHeight: renderer.domElement.height,
      cssWidth: Math.round(wrap.getBoundingClientRect().width),
      cssHeight: Math.round(wrap.getBoundingClientRect().height)
    });
    wrap.__setView = (yaw, pitch, dist) => {
      if (yaw != null) state.yaw = yaw;
      if (pitch != null) state.pitch = pitch;
      if (dist != null) state.dist = dist;
      state.interacting = true;
      state.lastInteract = performance.now() + 8000;
      placeCamera();
    };

    return {
      fit() { resetView(); },
      reset() { resetView(); },
      start() {
        if (running) return;
        running = true;
        raf = requestAnimationFrame(loop);
      },
      stop() {
        running = false;
        cancelAnimationFrame(raf);
      },
      getView() { return wrap.__getView(); },
      setView(y, p, d) { wrap.__setView(y, p, d); },
      setQuery(q) { state.q = (q || "").trim().toLowerCase(); applyFilter(); },
      setFocus(g) { state.focus = g || null; applyFilter(); },
      setOnly(k) { state.only = k || ""; applyFilter(); },
      hits() { return entries.filter((_, i) => visibleIndex(i)); },
      setShowHubs(v) { state.showHubs = !!v; labelGroup.visible = !!v; },
      clearSel() { state.sel = null; },
      highlight(id) { state.sel = byId.get(id) || null; },
      destroy() {
        running = false;
        cancelAnimationFrame(raf);
        ro.disconnect();
        canvas.removeEventListener("pointerdown", onPointerDown);
        canvas.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("pointerup", onPointerUp);
        canvas.removeEventListener("pointercancel", onPointerUp);
        canvas.removeEventListener("wheel", onWheel);
        geo.dispose(); mat.dispose(); lGeom.dispose(); lMat.dispose();
        mesh.dispose();
        renderer.dispose();
      }
    };
  }

  global.buildConstellation = buildConstellation;
  global.graphToBrainCloud = graphToBrainCloud;
  global.startKnowledgeMap = startKnowledgeMap;
})(window);

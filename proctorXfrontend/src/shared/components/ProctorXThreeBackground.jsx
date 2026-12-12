import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";

const NODE_COUNT = 420;
const MAX_LINES = 680;

const SHAPE_META = {
  hero: { label: "AI Cortical Sphere & Proctor Ring", accent: "#6366F1" },
  pipeline: { label: "4-Stage WASM & AI Conduit", accent: "#06B6D4" },
  pillars: { label: "4-Tier Governance Hierarchy Tree", accent: "#F59E0B" },
  telemetry: { label: "20-D Cognitive Vector Manifold", accent: "#10B981" },
  features: { label: "Isolated WASM Voxel Sandbox", accent: "#38BDF8" },
  benchmarks: { label: "Cryptographic Verification Torus", accent: "#818CF8" },
  cta: { label: "Integrity Convergence Ring", accent: "#34D399" },
  login: { label: "Zero-Trust Session Shield", accent: "#6366F1" },
  register: { label: "Multi-Tenant Role Constellation", accent: "#34D399" }
};

const INTERACTION_MODES = ["ASSEMBLED", "DISASSEMBLED", "VORTEX"];
const MODE_LABELS = {
  ASSEMBLED: "Assembled",
  DISASSEMBLED: "Disassembled",
  VORTEX: "Vortex Orbit"
};

/**
 * Generates target (x, y, z), scale, color, and structural line segments for each
 * project-themed 3D formation without allocating per-frame garbage.
 */
function buildFormationData(shapeKey, pipelineStage = 0) {
  const positions = new Float32Array(NODE_COUNT * 3);
  const scales = new Float32Array(NODE_COUNT);
  const colors = new Float32Array(NODE_COUNT * 3);
  const lineIndices = [];
  const c = new THREE.Color();

  const setNode = (idx, x, y, z, scale, hexColor) => {
    positions[idx * 3] = x;
    positions[idx * 3 + 1] = y;
    positions[idx * 3 + 2] = z;
    scales[idx] = scale;
    c.set(hexColor);
    colors[idx * 3] = c.r;
    colors[idx * 3 + 1] = c.g;
    colors[idx * 3 + 2] = c.b;
  };

  if (shapeKey === "hero") {
    // 0..339: Fibonacci AI Cortical Sphere | 340..419: Tilted Geodesic Scanner Halo
    const sphereCount = 340;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < sphereCount; i++) {
      const t = i / sphereCount;
      const y = 1 - t * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      const r = 7.4;
      const px = Math.cos(theta) * radiusAtY * r;
      const py = y * r * 0.92;
      const pz = Math.sin(theta) * radiusAtY * r;
      const color = i % 5 === 0 ? "#34D399" : i % 2 === 0 ? "#38BDF8" : "#6366F1";
      setNode(i, px, py, pz, i % 7 === 0 ? 1.25 : 0.72, color);
      if (i > 0 && i % 2 === 0 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(i, Math.max(0, i - 1));
      }
      if (i >= 13 && i % 3 === 0 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(i, i - 13);
      }
    }
    const ringCount = NODE_COUNT - sphereCount;
    for (let j = 0; j < ringCount; j++) {
      const idx = sphereCount + j;
      const a = (j / ringCount) * Math.PI * 2;
      const r = 10.8;
      const rx = Math.cos(a) * r;
      const ry = Math.sin(a) * 3.1;
      const rz = Math.sin(a) * r * 0.65;
      setNode(idx, rx, ry, rz, j % 4 === 0 ? 1.1 : 0.6, j % 4 === 0 ? "#34D399" : "#22D3EE");
      if (j > 0 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(idx - 1, idx);
      }
    }
    if (ringCount > 2 && lineIndices.length < MAX_LINES * 2) {
      lineIndices.push(NODE_COUNT - 1, sphereCount);
    }
  } else if (shapeKey === "pipeline") {
    // 4 Aligned Toroidal Stage Gates + Flowing Data Conduit
    const stageCenters = [-10.5, -3.5, 3.5, 10.5];
    const stageColors = ["#34D399", "#22D3EE", "#818CF8", "#F59E0B"];
    const nodesPerGate = 70;
    for (let s = 0; s < 4; s++) {
      const isStageActive = s === pipelineStage;
      const ringR = isStageActive ? 5.2 : 3.9;
      for (let k = 0; k < nodesPerGate; k++) {
        const idx = s * nodesPerGate + k;
        const a = (k / nodesPerGate) * Math.PI * 2;
        const px = stageCenters[s] + Math.sin(a * 2) * 0.45;
        const py = Math.cos(a) * ringR;
        const pz = Math.sin(a) * ringR;
        setNode(
          idx,
          px,
          py,
          pz,
          isStageActive ? 1.15 : 0.72,
          isStageActive ? stageColors[s] : "#475569"
        );
        if (k > 0 && lineIndices.length < MAX_LINES * 2) {
          lineIndices.push(idx - 1, idx);
        }
      }
      if (lineIndices.length < MAX_LINES * 2) {
        lineIndices.push((s + 1) * nodesPerGate - 1, s * nodesPerGate);
      }
    }
    // Remaining 140 nodes form the central S-curve execution stream connecting the 4 stages
    const streamStart = 4 * nodesPerGate;
    const streamCount = NODE_COUNT - streamStart;
    for (let m = 0; m < streamCount; m++) {
      const idx = streamStart + m;
      const t = m / (streamCount - 1);
      const px = -13 + t * 26;
      const py = Math.sin(t * Math.PI * 4) * 1.4;
      const pz = Math.cos(t * Math.PI * 4) * 1.4;
      setNode(idx, px, py, pz, m % 5 === 0 ? 1.15 : 0.55, m % 3 === 0 ? "#22D3EE" : "#A5B4FC");
      if (m > 0 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(idx - 1, idx);
      }
    }
  } else if (shapeKey === "pillars") {
    // 4-Tier Hierarchical Tree (SUPER_ADMIN -> COLLEGE_ADMIN -> COORDINATOR -> STUDENT)
    const apexCount = 12;
    const collegeCount = 48;
    const coordCount = 120;
    const studentCount = NODE_COUNT - apexCount - collegeCount - coordCount;

    // Tier 0: Apex Super Admin core cluster
    for (let i = 0; i < apexCount; i++) {
      const a = (i / apexCount) * Math.PI * 2;
      setNode(i, Math.cos(a) * 1.1, 7.6 + Math.sin(i) * 0.4, Math.sin(a) * 1.1, 1.35, "#F59E0B");
      if (i > 0 && lineIndices.length < MAX_LINES * 2) lineIndices.push(i - 1, i);
    }

    // Tier 1: 4 College Admin clusters
    const collegeCenters = [
      [-6.5, 3.2, -3.5],
      [6.5, 3.2, -3.5],
      [-6.5, 3.2, 3.5],
      [6.5, 3.2, 3.5]
    ];
    for (let i = 0; i < collegeCount; i++) {
      const idx = apexCount + i;
      const branch = i % 4;
      const a = (i / collegeCount) * Math.PI * 4;
      const cx = collegeCenters[branch][0] + Math.cos(a) * 1.1;
      const cy = collegeCenters[branch][1] + Math.sin(a * 0.5) * 0.5;
      const cz = collegeCenters[branch][2] + Math.sin(a) * 1.1;
      setNode(idx, cx, cy, cz, 0.98, "#818CF8");
      if (i < 4 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(branch * 3, idx);
      }
    }

    // Tier 2: 12 Coordinator hubs branching from colleges
    const coordBase = apexCount + collegeCount;
    for (let i = 0; i < coordCount; i++) {
      const idx = coordBase + i;
      const collegeIdx = i % 4;
      const subBranch = Math.floor(i / 10) % 3 - 1;
      const a = (i / coordCount) * Math.PI * 6;
      const x = collegeCenters[collegeIdx][0] + subBranch * 2.4 + Math.cos(a) * 0.9;
      const y = -1.2 + Math.sin(a) * 0.4;
      const z = collegeCenters[collegeIdx][2] + Math.sin(a) * 1.2;
      setNode(idx, x, y, z, 0.8, "#06B6D4");
      if (i % 10 === 0 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(apexCount + collegeIdx, idx);
      }
    }

    // Tier 3: Student leaf orbit / hex grid at base
    const studentBase = coordBase + coordCount;
    for (let i = 0; i < studentCount; i++) {
      const idx = studentBase + i;
      const ring = i % 3;
      const a = (i / studentCount) * Math.PI * 2;
      const r = 6.5 + ring * 2.4;
      setNode(idx, Math.cos(a) * r, -6.2 + ring * 0.35, Math.sin(a) * r, 0.65, "#34D399");
      if (i % 4 === 0 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(coordBase + (i % coordCount), idx);
      }
    }
  } else if (shapeKey === "telemetry") {
    // 20-D Cognitive Vector Star-Manifold (20 radial axes x 21 nodes per axis)
    const axes = 20;
    const perAxis = Math.floor(NODE_COUNT / axes);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let ax = 0; ax < axes; ax++) {
      const yDir = 1 - (ax / (axes - 1)) * 2;
      const rXZ = Math.sqrt(Math.max(0, 1 - yDir * yDir));
      const theta = goldenAngle * ax;
      const dx = Math.cos(theta) * rXZ;
      const dy = yDir;
      const dz = Math.sin(theta) * rXZ;
      const masteryWeight = 0.55 + ((ax * 37) % 45) / 100;

      for (let step = 0; step < perAxis; step++) {
        const idx = ax * perAxis + step;
        if (idx >= NODE_COUNT) break;
        const dist = (1.1 + step * 0.45) * masteryWeight * 1.25;
        const color = step > perAxis * 0.72 ? "#34D399" : step > perAxis * 0.38 ? "#22D3EE" : "#6366F1";
        setNode(idx, dx * dist, dy * dist, dz * dist, step === perAxis - 1 ? 1.3 : 0.68, color);
        if (step > 0 && lineIndices.length < MAX_LINES * 2) {
          lineIndices.push(idx - 1, idx);
        }
      }
      if (ax > 0 && lineIndices.length < MAX_LINES * 2) {
        const tipCurr = Math.min(NODE_COUNT - 1, (ax + 1) * perAxis - 1);
        const tipPrev = Math.min(NODE_COUNT - 1, ax * perAxis - 1);
        lineIndices.push(tipPrev, tipCurr);
      }
    }
  } else if (shapeKey === "features") {
    // Isolated WASM & Compiler Voxel Sandbox Grid (10 x 6 x 7 = 420 isolated cubes)
    const gx = 10;
    const gy = 6;
    const gz = 7;
    const spacing = 2.35;
    let idx = 0;
    for (let x = 0; x < gx; x++) {
      for (let y = 0; y < gy; y++) {
        for (let z = 0; z < gz; z++) {
          if (idx >= NODE_COUNT) break;
          const px = (x - (gx - 1) / 2) * spacing;
          const py = (y - (gy - 1) / 2) * spacing;
          const pz = (z - (gz - 1) / 2) * spacing;
          const isEdge = x === 0 || x === gx - 1 || y === 0 || y === gy - 1;
          const color = (x + y + z) % 5 === 0 ? "#34D399" : isEdge ? "#38BDF8" : "#6366F1";
          setNode(idx, px, py, pz, isEdge ? 0.85 : 0.62, color);
          if (x > 0 && (y + z) % 2 === 0 && lineIndices.length < MAX_LINES * 2) {
            lineIndices.push(idx - gy * gz, idx);
          }
          idx++;
        }
      }
    }
  } else if (shapeKey === "login") {
    // Zero-Trust Auth Shield Lattice + Concentric Key Ring
    const shieldCount = 300;
    for (let i = 0; i < shieldCount; i++) {
      const row = Math.floor(i / 20);
      const col = i % 20;
      const u = col / 19 - 0.5;
      const v = row / 14 - 0.5;
      const shieldWidth = 1.0 - Math.max(0, -v) * 0.72;
      const px = u * 13 * shieldWidth;
      const py = v * 13;
      const pz = Math.cos(u * Math.PI) * 2.2 - 1.5;
      const border = row === 0 || row === 14 || col === 0 || col === 19;
      setNode(i, px, py, pz, border ? 1.05 : 0.65, border ? "#34D399" : i % 3 === 0 ? "#22D3EE" : "#6366F1");
      if (col > 0 && row % 2 === 0 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(i - 1, i);
      }
    }
    const orbitCount = NODE_COUNT - shieldCount;
    for (let j = 0; j < orbitCount; j++) {
      const idx = shieldCount + j;
      const a = (j / orbitCount) * Math.PI * 2;
      const r = 10.6;
      setNode(idx, Math.cos(a) * r, Math.sin(a * 2) * 1.8, Math.sin(a) * r * 0.55, 0.75, j % 4 === 0 ? "#A5B4FC" : "#22D3EE");
      if (j > 0 && lineIndices.length < MAX_LINES * 2) lineIndices.push(idx - 1, idx);
    }
  } else if (shapeKey === "register") {
    // Multi-Tenant Onboarding Constellation (3 role rings spiraling into central hub)
    for (let i = 0; i < NODE_COUNT; i++) {
      const arm = i % 3;
      const t = Math.floor(i / 3) / (NODE_COUNT / 3);
      const angle = t * Math.PI * 5 + (arm * Math.PI * 2) / 3;
      const r = 2.2 + t * 10.4;
      const px = Math.cos(angle) * r;
      const py = (t - 0.5) * 9.5 + Math.sin(angle * 2) * 0.7;
      const pz = Math.sin(angle) * r * 0.75;
      const armColors = ["#34D399", "#38BDF8", "#A78BFA"];
      setNode(i, px, py, pz, i % 6 === 0 ? 1.15 : 0.72, armColors[arm]);
      if (i >= 3 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(i - 3, i);
      }
    }
  } else {
    // "benchmarks" & "cta": Cryptographic Verification Double Torus Knot
    for (let i = 0; i < NODE_COUNT; i++) {
      const t = (i / NODE_COUNT) * Math.PI * 2;
      const p = 2;
      const q = 3;
      const major = 7.8 + 2.6 * Math.cos(q * t);
      const px = major * Math.cos(p * t);
      const py = 2.8 * Math.sin(q * t);
      const pz = major * Math.sin(p * t) * 0.85;
      const color = i % 4 === 0 ? "#34D399" : i % 2 === 0 ? "#22D3EE" : "#818CF8";
      setNode(i, px, py, pz, i % 5 === 0 ? 1.18 : 0.74, color);
      if (i > 0 && lineIndices.length < MAX_LINES * 2) {
        lineIndices.push(i - 1, i);
      }
    }
    if (lineIndices.length < MAX_LINES * 2) {
      lineIndices.push(NODE_COUNT - 1, 0);
    }
  }

  return { positions, scales, colors, lineIndices };
}

export default function ProctorXThreeBackground({
  initialShape = "hero",
  showHud = true,
  opacity = 0.88
}) {
  const mountRef = useRef(null);

  const activeShapeRef = useRef(initialShape);
  const pipelineStageRef = useRef(0);
  const interactionModeRef = useRef("ASSEMBLED");
  const shockwaveRef = useRef({ active: false, time: 0, origin: new THREE.Vector3(0, 0, 0) });

  const [sectionShape, setSectionShape] = useState(null);
  const [interactionMode, setInteractionMode] = useState("ASSEMBLED");

  const activeShape = initialShape === "hero" && sectionShape ? sectionShape : initialShape;

  // Update target shape ref on route transitions (Landing <-> Login <-> Register)
  useEffect(() => {
    activeShapeRef.current = activeShape;
  }, [activeShape]);

  // Listen to custom section/stage updates emitted from Landing.jsx
  useEffect(() => {
    function handleSectionEvent(e) {
      const { shape, pipelineStage } = e.detail || {};
      if (shape && shape !== activeShapeRef.current) {
        activeShapeRef.current = shape;
        setSectionShape(shape);
      }
      if (typeof pipelineStage === "number") {
        pipelineStageRef.current = pipelineStage;
        window.dispatchEvent(new CustomEvent("proctorx:3d-rebuild"));
      }
    }
    window.addEventListener("proctorx:3d-state", handleSectionEvent);
    return () => window.removeEventListener("proctorx:3d-state", handleSectionEvent);
  }, []);

  const cycleInteractionMode = (clientX, clientY) => {
    const currIdx = INTERACTION_MODES.indexOf(interactionModeRef.current);
    const nextMode = INTERACTION_MODES[(currIdx + 1) % INTERACTION_MODES.length];
    interactionModeRef.current = nextMode;
    setInteractionMode(nextMode);

    if (typeof clientX === "number" && typeof clientY === "number") {
      const nx = (clientX / window.innerWidth) * 2 - 1;
      const ny = -(clientY / window.innerHeight) * 2 + 1;
      shockwaveRef.current = {
        active: true,
        time: performance.now(),
        origin: new THREE.Vector3(nx * 11, ny * 7, 0)
      };
    }
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    let width = window.innerWidth;
    let height = window.innerHeight;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x060810, 0.022);

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 140);
    camera.position.set(0, 1.5, 25);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "high-performance"
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);

    // Lighting
    const ambientLight = new THREE.AmbientLight(0x1e293b, 2.2);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xe0e7ff, 3.6);
    keyLight.position.set(14, 20, 18);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x34d399, 2.2);
    rimLight.position.set(-18, -12, -10);
    scene.add(rimLight);

    const cursorLight = new THREE.PointLight(0x38bdf8, 5.5, 28);
    cursorLight.position.set(0, 0, 8);
    scene.add(cursorLight);

    // Root rotating group
    const group = new THREE.Group();
    scene.add(group);

    // Crystalline octahedral shards (single InstancedMesh draw call)
    const nodeGeometry = new THREE.OctahedronGeometry(0.28, 0);
    const nodeMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.2,
      metalness: 0.78
    });
    const instancedMesh = new THREE.InstancedMesh(nodeGeometry, nodeMaterial, NODE_COUNT);
    instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(instancedMesh);

    // Structural wireframe edges between formation nodes
    const linePositions = new Float32Array(MAX_LINES * 6);
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));
    lineGeometry.setDrawRange(0, 0);
    const lineMaterial = new THREE.LineBasicMaterial({
      color: 0x6366f1,
      transparent: true,
      opacity: 0.24
    });
    const lineSegments = new THREE.LineSegments(lineGeometry, lineMaterial);
    group.add(lineSegments);

    // Buffers for smooth morph interpolation
    const currPos = new Float32Array(NODE_COUNT * 3);
    const currScale = new Float32Array(NODE_COUNT);
    const currCol = new Float32Array(NODE_COUNT * 3);
    const explodeDirs = new Float32Array(NODE_COUNT * 3);

    for (let i = 0; i < NODE_COUNT; i++) {
      const a = i * 2.39996;
      const y = (i % 17) / 8 - 1;
      explodeDirs[i * 3] = Math.cos(a);
      explodeDirs[i * 3 + 1] = y;
      explodeDirs[i * 3 + 2] = Math.sin(a);
    }

    let targetData = buildFormationData(activeShapeRef.current, pipelineStageRef.current);
    currPos.set(targetData.positions);
    currScale.set(targetData.scales);
    currCol.set(targetData.colors);
    let lastShapeKey = activeShapeRef.current;

    const refreshTarget = () => {
      targetData = buildFormationData(activeShapeRef.current, pipelineStageRef.current);
      lastShapeKey = activeShapeRef.current;
    };

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();
    const mouse = { x: 0, y: 0, targetX: 0, targetY: 0 };

    const handleMouseMove = (e) => {
      mouse.targetX = (e.clientX / window.innerWidth) * 2 - 1;
      mouse.targetY = -(e.clientY / window.innerHeight) * 2 + 1;
    };

    const handleBackgroundClick = (e) => {
      // Ignore clicks on interactive controls so buttons, links, and form inputs never misfire
      const interactive = e.target?.closest?.("a, button, input, select, textarea, label, [role='button']");
      if (interactive) return;
      cycleInteractionMode(e.clientX, e.clientY);
    };

    const handleResize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };

    const handleRebuild = () => refreshTarget();

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("click", handleBackgroundClick);
    window.addEventListener("resize", handleResize);
    window.addEventListener("proctorx:3d-rebuild", handleRebuild);

    let rafId = null;
    const startTime = performance.now();

    const renderFrame = (now) => {
      if (document.hidden) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      if (lastShapeKey !== activeShapeRef.current) {
        refreshTarget();
      }

      const t = (now - startTime) * 0.001;
      const lerpSpeed = prefersReducedMotion ? 0.16 : 0.065;
      const mode = interactionModeRef.current;

      mouse.x += (mouse.targetX - mouse.x) * 0.08;
      mouse.y += (mouse.targetY - mouse.y) * 0.08;

      cursorLight.position.x = mouse.x * 13;
      cursorLight.position.y = mouse.y * 8;

      // Smooth camera parallax + scroll drift
      const scrollRatio = Math.min(1, window.scrollY / Math.max(1, document.body.scrollHeight - window.innerHeight));
      camera.position.x += (mouse.x * 2.4 - camera.position.x) * 0.05;
      camera.position.y += (1.2 + mouse.y * 1.8 - scrollRatio * 1.4 - camera.position.y) * 0.05;
      camera.lookAt(0, 0, 0);

      // Gentle group rotation
      if (!prefersReducedMotion) {
        group.rotation.y += mode === "VORTEX" ? 0.011 : 0.0028;
        group.rotation.x += (mouse.y * 0.22 - group.rotation.x) * 0.04;
      }

      const shock = shockwaveRef.current;
      const shockElapsed = shock.active ? (now - shock.time) * 0.001 : 99;
      if (shock.active && shockElapsed > 1.6) {
        shock.active = false;
      }

      // Morph nodes & apply interactive hover + assemble/disassemble/vortex physics
      for (let i = 0; i < NODE_COUNT; i++) {
        const i3 = i * 3;
        let tx = targetData.positions[i3];
        let ty = targetData.positions[i3 + 1];
        let tz = targetData.positions[i3 + 2];

        if (mode === "DISASSEMBLED") {
          const burst = 1.95 + Math.sin(t * 1.4 + i * 0.15) * 0.18;
          tx = tx * burst + explodeDirs[i3] * 3.8;
          ty = ty * burst + explodeDirs[i3 + 1] * 3.2;
          tz = tz * burst + explodeDirs[i3 + 2] * 3.8;
        } else if (mode === "VORTEX") {
          const r = Math.max(3.2, Math.sqrt(tx * tx + tz * tz) * 1.15);
          const swirlAngle = t * 1.3 + i * 0.075;
          tx = Math.cos(swirlAngle) * r;
          tz = Math.sin(swirlAngle) * r;
          ty = ty * 0.65 + Math.sin(t * 2 + i * 0.12) * 1.4;
        }

        // Subtle organic float
        if (!prefersReducedMotion) {
          ty += Math.sin(t * 1.4 + i * 0.21) * 0.14;
        }

        // Cursor proximity perturbation in 3D space
        const dx = tx - mouse.x * 11;
        const dy = ty - mouse.y * 7;
        const distSq = dx * dx + dy * dy;
        let scaleBoost = 1;
        if (distSq < 18) {
          const factor = (1 - distSq / 18) * 1.35;
          tx += dx * factor * 0.22;
          ty += dy * factor * 0.22;
          tz += factor * 1.2;
          scaleBoost = 1 + factor * 0.45;
        }

        // Click shockwave ripple
        if (shock.active) {
          const sdx = tx - shock.origin.x;
          const sdy = ty - shock.origin.y;
          const sdist = Math.sqrt(sdx * sdx + sdy * sdy + 0.01);
          const wave = Math.exp(-Math.pow(sdist - shockElapsed * 16, 2) * 0.12);
          tx += (sdx / sdist) * wave * 2.1;
          ty += (sdy / sdist) * wave * 2.1;
          tz += wave * 1.8;
          scaleBoost += wave * 0.6;
        }

        currPos[i3] += (tx - currPos[i3]) * lerpSpeed;
        currPos[i3 + 1] += (ty - currPos[i3 + 1]) * lerpSpeed;
        currPos[i3 + 2] += (tz - currPos[i3 + 2]) * lerpSpeed;

        const targetS = targetData.scales[i] * scaleBoost * (mode === "DISASSEMBLED" ? 0.85 : 1);
        currScale[i] += (targetS - currScale[i]) * 0.1;

        currCol[i3] += (targetData.colors[i3] - currCol[i3]) * 0.06;
        currCol[i3 + 1] += (targetData.colors[i3 + 1] - currCol[i3 + 1]) * 0.06;
        currCol[i3 + 2] += (targetData.colors[i3 + 2] - currCol[i3 + 2]) * 0.06;

        dummy.position.set(currPos[i3], currPos[i3 + 1], currPos[i3 + 2]);
        dummy.rotation.set(
          t * 0.4 + i * 0.05,
          t * 0.6 + i * 0.03,
          mode === "DISASSEMBLED" ? t * 1.2 + i : 0
        );
        dummy.scale.setScalar(currScale[i]);
        dummy.updateMatrix();
        instancedMesh.setMatrixAt(i, dummy.matrix);

        tmpColor.setRGB(currCol[i3], currCol[i3 + 1], currCol[i3 + 2]);
        instancedMesh.setColorAt(i, tmpColor);
      }

      instancedMesh.instanceMatrix.needsUpdate = true;
      if (instancedMesh.instanceColor) instancedMesh.instanceColor.needsUpdate = true;

      // Update structural wireframe lines to follow morphed nodes
      const pairCount = Math.min(MAX_LINES, Math.floor(targetData.lineIndices.length / 2));
      const lineAttr = lineGeometry.getAttribute("position");
      const arr = lineAttr.array;
      for (let p = 0; p < pairCount; p++) {
        const a = targetData.lineIndices[p * 2] * 3;
        const b = targetData.lineIndices[p * 2 + 1] * 3;
        const o = p * 6;
        arr[o] = currPos[a];
        arr[o + 1] = currPos[a + 1];
        arr[o + 2] = currPos[a + 2];
        arr[o + 3] = currPos[b];
        arr[o + 4] = currPos[b + 1];
        arr[o + 5] = currPos[b + 2];
      }
      lineAttr.needsUpdate = true;
      lineGeometry.setDrawRange(0, pairCount * 2);
      lineMaterial.opacity = mode === "DISASSEMBLED" ? 0.1 : mode === "VORTEX" ? 0.14 : 0.25;
      lineMaterial.color.set(SHAPE_META[activeShapeRef.current]?.accent || "#6366F1");

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("click", handleBackgroundClick);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("proctorx:3d-rebuild", handleRebuild);

      nodeGeometry.dispose();
      nodeMaterial.dispose();
      lineGeometry.dispose();
      lineMaterial.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const meta = SHAPE_META[activeShape] || SHAPE_META.hero;

  return (
    <>
      <div
        ref={mountRef}
        aria-hidden="true"
        style={{
          position: "fixed",
          inset: 0,
          width: "100vw",
          height: "100vh",
          zIndex: 0,
          pointerEvents: "none",
          opacity,
          transition: "opacity 0.5s ease"
        }}
      />

      {showHud && (
        <button
          type="button"
          onClick={(e) => cycleInteractionMode(e.clientX, e.clientY)}
          title="Click anywhere or click here to Assemble / Disassemble / Orbit 3D formation"
          style={{
            position: "fixed",
            right: 20,
            bottom: 20,
            zIndex: 45,
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "8px 14px",
            borderRadius: 999,
            background: "rgba(15, 23, 42, 0.78)",
            border: "1px solid rgba(148, 163, 184, 0.22)",
            backdropFilter: "blur(14px)",
            color: "#E2E8F0",
            fontSize: "12px",
            fontWeight: 600,
            cursor: "pointer",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.38)",
            transition: "transform 0.2s ease, border-color 0.2s ease"
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              backgroundColor: meta.accent,
              boxShadow: `0 0 10px ${meta.accent}`
            }}
          />
          <span>{meta.label}</span>
          <span style={{ color: "#64748B" }}>•</span>
          <span style={{ color: "#34D399" }}>{MODE_LABELS[interactionMode]}</span>
        </button>
      )}
    </>
  );
}

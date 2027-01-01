// Interactive 3D Neural Core for NOVA's starting page & ambient chat backdrop.
// Uses Three.js from CDN with a built-in 3D projection Canvas fallback if offline.

export function createNovaScene(canvas) {
  const state = {
    mode: 'landing', // 'landing' | 'chat'
    dragActive: false,
    thinking: false,
    listening: false,
    speaking: false,
    hasDocs: false,
    pointerX: 0,
    pointerY: 0,
    smoothX: 0,
    smoothY: 0,
    pulseBoost: 0
  };

  window.addEventListener('pointermove', e => {
    state.pointerX = (e.clientX / window.innerWidth) * 2 - 1;
    state.pointerY = -((e.clientY / window.innerHeight) * 2 - 1);
  });

  const controller = {
    setMode(mode) {
      state.mode = mode;
    },
    setDragActive(active) {
      state.dragActive = Boolean(active);
    },
    setThinking(thinking) {
      state.thinking = Boolean(thinking);
    },
    setListening(listening) {
      state.listening = Boolean(listening);
    },
    setSpeaking(speaking) {
      state.speaking = Boolean(speaking);
    },
    setHasDocs(hasDocs) {
      state.hasDocs = Boolean(hasDocs);
    },
    pulse() {
      state.pulseBoost = 1;
    }
  };

  initThree(canvas, state).catch(() => {
    initCanvasFallback(canvas, state);
  });

  return controller;
}

async function initThree(canvas, state) {
  const THREE = await import('https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x050714, 0.045);

  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 0.2, 6.4);

  // Lighting
  scene.add(new THREE.AmbientLight(0x8fa8ff, 0.7));
  const keyLight = new THREE.PointLight(0x22d3ee, 4.2, 24);
  keyLight.position.set(3.5, 3, 4);
  scene.add(keyLight);

  const rimLight = new THREE.PointLight(0x6366f1, 4.5, 24);
  rimLight.position.set(-4, -2.5, 2.5);
  scene.add(rimLight);

  // Root group for NOVA core
  const coreGroup = new THREE.Group();
  coreGroup.position.set(0, 0.35, 0);
  scene.add(coreGroup);

  // Inner breathing plasma icosahedron
  const innerGeo = new THREE.IcosahedronGeometry(1.05, 3);
  const basePositions = Float32Array.from(innerGeo.attributes.position.array);
  const innerMat = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    emissive: 0x22d3ee,
    emissiveIntensity: 0.75,
    roughness: 0.22,
    metalness: 0.75,
    flatShading: true
  });
  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  coreGroup.add(innerMesh);

  // Outer geodesic crystal wireframe shell
  const outerGeo = new THREE.IcosahedronGeometry(1.56, 1);
  const outerMat = new THREE.MeshBasicMaterial({
    color: 0x67e8f9,
    wireframe: true,
    transparent: true,
    opacity: 0.32
  });
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  coreGroup.add(outerMesh);

  // Outer translucent faceted crystal
  const crystalMat = new THREE.MeshPhysicalMaterial({
    color: 0x6366f1,
    transparent: true,
    opacity: 0.14,
    roughness: 0.1,
    metalness: 0.1,
    side: THREE.DoubleSide
  });
  const crystalMesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.88, 0), crystalMat);
  coreGroup.add(crystalMesh);

  // Orbital rings with satellite energy nodes
  const rings = [];
  const ringConfigs = [
    { radius: 2.3, tube: 0.016, color: 0x22d3ee, tiltX: 1.1, tiltY: 0.35, speed: 0.42 },
    { radius: 2.75, tube: 0.013, color: 0x818cf8, tiltX: -0.85, tiltY: 0.65, speed: -0.32 },
    { radius: 3.15, tube: 0.011, color: 0x34d399, tiltX: 0.45, tiltY: -1.05, speed: 0.24 }
  ];

  for (const cfg of ringConfigs) {
    const holder = new THREE.Group();
    holder.rotation.set(cfg.tiltX, cfg.tiltY, 0);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(cfg.radius, cfg.tube, 12, 120),
      new THREE.MeshBasicMaterial({
        color: cfg.color,
        transparent: true,
        opacity: 0.5
      })
    );
    holder.add(ring);

    const node = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 16, 16),
      new THREE.MeshBasicMaterial({ color: cfg.color })
    );
    node.position.set(cfg.radius, 0, 0);
    holder.add(node);

    coreGroup.add(holder);
    rings.push({ holder, node, radius: cfg.radius, speed: cfg.speed, mat: ring.material });
  }

  // 3D Starfield / Neural Particle Cloud
  const starCount = 1300;
  const starPositions = new Float32Array(starCount * 3);
  const starColors = new Float32Array(starCount * 3);
  const palette = [
    new THREE.Color(0xa5f3fc),
    new THREE.Color(0x818cf8),
    new THREE.Color(0xe0e7ff),
    new THREE.Color(0x34d399)
  ];

  for (let i = 0; i < starCount; i++) {
    const r = 4.5 + Math.random() * 18;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    starPositions[i * 3 + 2] = r * Math.cos(phi) - 2;

    const c = palette[i % palette.length];
    starColors[i * 3] = c.r;
    starColors[i * 3 + 1] = c.g;
    starColors[i * 3 + 2] = c.b;
  }

  const starsGeo = new THREE.BufferGeometry();
  starsGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starsGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starsMat = new THREE.PointsMaterial({
    size: 0.055,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending
  });
  const stars = new THREE.Points(starsGeo, starsMat);
  scene.add(stars);

  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  };
  window.addEventListener('resize', onResize);

  const clock = new THREE.Clock();
  const cyanColor = new THREE.Color(0x22d3ee);
  const emeraldColor = new THREE.Color(0x34d399);
  const indigoColor = new THREE.Color(0x6366f1);
  const voiceColor = new THREE.Color(0xf43f5e);

  function animate() {
    requestAnimationFrame(animate);
    const t = clock.getElapsedTime();

    state.smoothX += (state.pointerX - state.smoothX) * 0.06;
    state.smoothY += (state.pointerY - state.smoothY) * 0.06;
    state.pulseBoost *= 0.94;

    const isChat = state.mode === 'chat';
    const targetZ = isChat ? 10.2 : (state.dragActive ? 5.6 : 6.4);
    const targetY = isChat ? 0.55 : 0.2;

    camera.position.z += (targetZ - camera.position.z) * 0.055;
    camera.position.x += (state.smoothX * (isChat ? 0.25 : 0.65) - camera.position.x) * 0.055;
    camera.position.y += (targetY + state.smoothY * (isChat ? 0.15 : 0.45) - camera.position.y) * 0.055;
    camera.lookAt(0, isChat ? 0.15 : 0.25, 0);

    // Morph inner core vertices gently
    const voiceActive = state.listening || state.speaking;
    const waveSpeed = state.listening ? 6.2 : (state.speaking ? 5.0 : (state.thinking ? 3.8 : (state.dragActive ? 3.0 : 1.5)));
    const waveAmp = state.listening ? 0.13 : (state.speaking ? 0.11 : (state.thinking ? 0.095 : (state.dragActive ? 0.08 : 0.045)));
    const pos = innerGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const bx = basePositions[i * 3];
      const by = basePositions[i * 3 + 1];
      const bz = basePositions[i * 3 + 2];
      const offset = 1 + Math.sin(t * waveSpeed + bx * 2.4 + by * 2.1 + bz * 1.9) * waveAmp;
      pos.setXYZ(i, bx * offset, by * offset, bz * offset);
    }
    pos.needsUpdate = true;
    innerGeo.computeVertexNormals();

    const voicePulse = voiceActive ? Math.sin(t * 7) * 0.05 : 0;
    const targetScale = (state.dragActive ? 1.15 : (1 + state.pulseBoost * 0.14)) + voicePulse;
    coreGroup.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.08);

    const spin = state.dragActive ? 2.4 : (state.listening ? 2.2 : (state.thinking || state.speaking ? 1.9 : 1));
    innerMesh.rotation.y += 0.006 * spin;
    innerMesh.rotation.x += 0.003 * spin;
    outerMesh.rotation.y -= 0.0045 * spin;
    outerMesh.rotation.z += 0.0025 * spin;
    crystalMesh.rotation.y += 0.003 * spin;
    crystalMesh.rotation.x -= 0.002 * spin;

    coreGroup.rotation.y = state.smoothX * 0.28;
    coreGroup.rotation.x = -state.smoothY * 0.22;

    const targetEmissive = state.listening
      ? voiceColor
      : (state.dragActive ? emeraldColor : (state.speaking || state.hasDocs ? cyanColor : indigoColor));
    innerMat.emissive.lerp(targetEmissive, 0.08);
    innerMat.emissiveIntensity = (isChat && !voiceActive ? 0.45 : 0.82) + state.pulseBoost * 0.6;
    outerMat.opacity = isChat ? 0.16 : 0.34;
    starsMat.opacity = isChat ? 0.52 : 0.88;

    rings.forEach((r, idx) => {
      r.holder.rotation.z += 0.005 * r.speed * spin * 2.2;
      const angle = t * r.speed * spin + idx * 2.1;
      r.node.position.set(Math.cos(angle) * r.radius, Math.sin(angle) * r.radius, 0);
      r.mat.opacity = isChat ? 0.22 : (state.dragActive ? 0.8 : 0.5);
    });

    stars.rotation.y = t * 0.025 + state.smoothX * 0.08;
    stars.rotation.x = state.smoothY * 0.06;

    renderer.render(scene, camera);
  }

  animate();
}

function initCanvasFallback(canvas, state) {
  const ctx = canvas.getContext('2d');
  const points = Array.from({ length: 180 }, () => ({
    x: (Math.random() - 0.5) * 1400,
    y: (Math.random() - 0.5) * 900,
    z: Math.random() * 900 + 100
  }));

  const resize = () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener('resize', resize);

  let angle = 0;
  function frame() {
    requestAnimationFrame(frame);
    angle += state.dragActive ? 0.025 : 0.01;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2 + state.pointerX * 35;
    const cy = h / 2 - state.pointerY * 25;

    for (const p of points) {
      p.z -= state.thinking ? 3.5 : 1.5;
      if (p.z <= 1) p.z = 1000;
      const scale = 380 / p.z;
      const sx = cx + p.x * scale;
      const sy = cy + p.y * scale;
      const alpha = Math.max(0.1, 1 - p.z / 1000) * (state.mode === 'chat' ? 0.45 : 0.85);
      ctx.fillStyle = `rgba(125, 211, 252, ${alpha})`;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.8, scale * 1.4), 0, Math.PI * 2);
      ctx.fill();
    }

    // 3D wireframe ring illusion
    const baseR = Math.min(w, h) * (state.mode === 'chat' ? 0.14 : 0.19);
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle * (i % 2 === 0 ? 1 : -0.7) + i * 1.05);
      ctx.scale(1, 0.42 + i * 0.12);
      ctx.strokeStyle = state.dragActive
        ? 'rgba(52, 211, 153, 0.55)'
        : `rgba(103, 232, 249, ${state.mode === 'chat' ? 0.16 : 0.38})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, baseR + i * 26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  frame();
}

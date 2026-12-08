(function (global) {
  "use strict";

  const THREE = global.THREE;
  const COL_LABELS = "ABCDEFGHIJKLMNOPQRST".split("");
  const CELL = 1.25;
  const BOARD_GAP = 2.0;
  const PARTICLE_POOL_SIZE = 220;
  const TEAM_PALETTE = {
    1: { hex: 0xf43f5e, floorHex: 0x1e2b4d, css: "#fda4af" },
    2: { hex: 0x0ea5e9, floorHex: 0x0e3459, css: "#7dd3fc" },
    3: { hex: 0xf59e0b, floorHex: 0x2c2414, css: "#fcd34d" },
    4: { hex: 0xa855f7, floorHex: 0x251a40, css: "#d8b4fe" }
  };

  function createLabelTexture(text, bgColor, fgColor, fontSize = 44) {
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 96;
    const ctx = c.getContext("2d");
    if (bgColor) {
      ctx.fillStyle = bgColor;
      ctx.beginPath();
      ctx.roundRect(8, 8, 80, 80, 18);
      ctx.fill();
    }
    ctx.font = `800 ${fontSize}px "JetBrains Mono", "Be Vietnam Pro", sans-serif`;
    ctx.fillStyle = fgColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 48, 50);
    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    else if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    tex.needsUpdate = true;
    return tex;
  }

  const OCEAN_VERTEX_SHADER = `
    uniform float uTime;
    uniform float uMotion;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vWaveH;

    void main() {
      vec4 worldPosition = modelMatrix * vec4(position, 1.0);
      float x = worldPosition.x;
      float z = worldPosition.z;

      float w1 = sin(x * 0.28 + uTime * 0.68) * 0.032;
      float w2 = cos(z * 0.34 + uTime * 0.56) * 0.025;
      float w3 = sin((x * 0.44 - z * 0.32) + uTime * 0.85) * 0.012;

      float h = (w1 + w2 + w3) * uMotion;
      worldPosition.y += h;

      float dhdx = (
        cos(x * 0.28 + uTime * 0.68) * 0.032 * 0.28 +
        cos((x * 0.44 - z * 0.32) + uTime * 0.85) * 0.012 * 0.44
      ) * uMotion;
      float dhdz = (
        -sin(z * 0.34 + uTime * 0.56) * 0.025 * 0.34 -
        cos((x * 0.44 - z * 0.32) + uTime * 0.85) * 0.012 * 0.32
      ) * uMotion;

      vWaveH = h;
      vWorldPos = worldPosition.xyz;
      vNormal = normalize(vec3(-dhdx, 1.0, -dhdz));
      gl_Position = projectionMatrix * viewMatrix * worldPosition;
    }
  `;

  const OCEAN_FRAGMENT_SHADER = `
    uniform float uTime;
    uniform float uMotion;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vWaveH;

    void main() {
      vec3 N = normalize(vNormal);
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(vec3(0.35, 0.85, 0.40));
      vec3 H = normalize(L + V);

      // Calm, clean light sea-blue palette (easy on the eyes)
      vec3 deepCol = vec3(0.24, 0.57, 0.78);
      vec3 midCol = vec3(0.34, 0.68, 0.87);
      vec3 crestCol = vec3(0.45, 0.77, 0.92);

      float hNorm = clamp((vWaveH + 0.07) / 0.14, 0.0, 1.0);
      vec3 waterCol = mix(deepCol, midCol, smoothstep(0.0, 0.55, hNorm));
      waterCol = mix(waterCol, crestCol, smoothstep(0.5, 1.0, hNorm));

      // Gentle Fresnel sky reflection
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
      vec3 skyCol = vec3(0.60, 0.84, 0.96);
      waterCol = mix(waterCol, skyCol, fresnel * 0.22);

      // Soft warm daylight sheen without harsh sparkles
      float specSoft = pow(max(dot(N, H), 0.0), 16.0);
      waterCol += vec3(0.78, 0.92, 0.98) * specSoft * 0.08 * uMotion;

      // Soft horizon blend into calm coastal blue
      float dist = length(vWorldPos.xz);
      float fogFactor = smoothstep(22.0, 46.0, dist);
      vec3 fogCol = vec3(0.17, 0.43, 0.62);
      waterCol = mix(waterCol, fogCol, fogFactor);

      gl_FragColor = vec4(waterCol, 1.0);
    }
  `;

  const FIRE_VERTEX_SHADER = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const FIRE_FRAGMENT_SHADER = `
    uniform float uTime;
    uniform float uSeed;
    uniform float uIntensity;
    varying vec2 vUv;

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float noise2D(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        v += a * noise2D(p);
        p = p * 2.04 + vec2(11.3, 7.1);
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec2 uv = vUv;
      float dx = (uv.x - 0.5) * 2.0;

      // Upward turbulent flame advection
      vec2 nUv = vec2(uv.x * 3.1 + uSeed, uv.y * 2.6 - uTime * 3.2);
      float n1 = fbm(nUv);
      float n2 = fbm(nUv * 2.1 + vec2(3.7, -uTime * 1.9));
      float turb = n1 * 0.65 + n2 * 0.35;

      // Tapered organic flame envelope
      float width = mix(0.88, 0.14, pow(uv.y, 0.85));
      float sway = (turb - 0.5) * 0.62 * smoothstep(0.08, 0.85, uv.y);
      float distX = abs(dx + sway) / max(0.08, width);
      float mask = (1.0 - distX) * (1.0 - pow(uv.y, 1.12)) + turb * 0.52 - 0.24;

      float baseFade = smoothstep(0.02, 0.16, uv.y);
      float tipFade = smoothstep(1.0, 0.68, uv.y);
      float alpha = smoothstep(0.06, 0.52, mask) * baseFade * tipFade;

      if (alpha < 0.01) discard;

      // Blackbody temperature color ramp: white-gold core -> amber -> deep crimson tips
      float heat = clamp(mask * 1.35 - uv.y * 0.32, 0.0, 1.0);
      vec3 outerRed = vec3(0.78, 0.12, 0.02);
      vec3 midOrange = vec3(1.0, 0.44, 0.04);
      vec3 hotGold = vec3(1.0, 0.84, 0.28);
      vec3 coreWhite = vec3(1.0, 0.98, 0.86);

      vec3 col = mix(outerRed, midOrange, smoothstep(0.05, 0.42, heat));
      col = mix(col, hotGold, smoothstep(0.38, 0.76, heat));
      col = mix(col, coreWhite, smoothstep(0.72, 1.0, heat));

      gl_FragColor = vec4(col * uIntensity, alpha * 0.95);
    }
  `;

  function createSoftCloudTexture(kind) {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext("2d");

    // Multi-lobe radial gradient puff for organic smoke & fireballs
    const lobes = [
      [64, 64, 54, 1.0],
      [50, 56, 36, 0.65],
      [78, 58, 34, 0.65],
      [62, 76, 36, 0.6],
      [64, 46, 32, 0.55]
    ];

    lobes.forEach(([lx, ly, r, strength]) => {
      const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, r);
      if (kind === "fire") {
        g.addColorStop(0, `rgba(255, 252, 230, ${0.9 * strength})`);
        g.addColorStop(0.28, `rgba(255, 196, 64, ${0.75 * strength})`);
        g.addColorStop(0.62, `rgba(249, 90, 20, ${0.42 * strength})`);
        g.addColorStop(1, "rgba(180, 20, 0, 0)");
      } else {
        g.addColorStop(0, `rgba(235, 240, 245, ${0.65 * strength})`);
        g.addColorStop(0.45, `rgba(185, 195, 208, ${0.4 * strength})`);
        g.addColorStop(1, "rgba(100, 116, 139, 0)");
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.fill();
    });

    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    else if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    tex.needsUpdate = true;
    return tex;
  }

  function buildPointedHullGeometry(length, beam, height) {
    const halfL = length * 0.5;
    const halfB = beam * 0.5;
    const shoulderX = length * 0.2;
    const shape = new THREE.Shape();
    shape.moveTo(-halfL, -halfB * 0.82);
    shape.lineTo(shoulderX, -halfB);
    shape.lineTo(halfL, 0);
    shape.lineTo(shoulderX, halfB);
    shape.lineTo(-halfL, halfB * 0.82);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: height,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 2
    });
    geo.rotateX(-Math.PI / 2);
    return geo;
  }

  function createBannerTexture(text, accentColor) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 72;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "rgba(6, 20, 40, 0.86)";
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 60, 18);
    ctx.fill();
    ctx.stroke();

    ctx.font = '800 28px "Be Vietnam Pro", sans-serif';
    ctx.fillStyle = accentColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 256, 37);
    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    else if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    tex.needsUpdate = true;
    return tex;
  }

  class ThreeNavalArena {
    constructor(canvas, engine) {
      this.canvas = canvas;
      this.engine = engine;
      this.time = 0;
      this.seaTime = 0;
      this.motionEnabled = true;
      this.motionFactor = 1.0;

      this.width = 960;
      this.height = 520;
      this.cameraMode = "3d"; // '3d' | 'top'

      // Camera smooth targets
      this.camPos = new THREE.Vector3(0, 14, 10);
      this.camLook = new THREE.Vector3(0, 0, 0);
      this.targetCamPos = new THREE.Vector3(0, 14, 10);
      this.targetCamLook = new THREE.Vector3(0, 0, 0);
      this.shakeMag = 0;

      // Scene setup
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x2b6e9e);
      this.scene.fog = new THREE.FogExp2(0x2b6e9e, 0.0052);

      this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 360);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance"
      });
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.12;

      this.raycaster = new THREE.Raycaster();
      this.pointerNdc = new THREE.Vector2();
      this.waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

      // Shared PBR materials (zero per-frame material allocation)
      this._initMaterials();
      this._initLighting();
      this._initOcean();
      this._initParticlePool();

      // Dynamic board groups
      this.boardsRoot = new THREE.Group();
      this.scene.add(this.boardsRoot);
      this.fxRoot = new THREE.Group();
      this.scene.add(this.fxRoot);

      this.boardState = {
        gridSize: 0,
        teamCount: 2,
        mode: "",
        teamIndex: 0,
        grids: {},
        flagships: {}, // 1..4 escort firing flagships
        buoys: [], // center channel navigation buoys
        lighthouses: [], // distant coastal lighthouse beacons
        gulls: [], // ambient circling seagulls
        shipMeshes: new Map(), // shipKey -> { group, turrets, ship, teamIndex, sunk, sunkProgress }
        shotMarkers: new Map() // `${teamIndex}-${r}-${c}` -> mesh group
      };

      this.ghostGroup = null;
      this.ghostKey = "";
      this.targetReticle = this._buildTargetReticle();
      this.scene.add(this.targetReticle);
      this.grenadeReticle = this._buildGrenadeReticle();
      this.scene.add(this.grenadeReticle);

      // Animated FX lists
      this.projectiles = [];
      this.rings = [];
      this.runners = [];
      this.callouts = [];
      this.fireworkCooldown = 0;

      // Drag state
      this.dragState = null;

      this._bindEvents();
      this.resize();
    }

    _initMaterials() {
      this.mats = {
        steelDark: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.45 }),
        steelMid: new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.45, metalness: 0.55 }),
        steelLight: new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.6 }),
        steelBright: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.65 }),
        stealth: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.4 }),
        teak: new THREE.MeshStandardMaterial({ color: 0xc68642, roughness: 0.78, metalness: 0.08 }),
        flightDeck: new THREE.MeshStandardMaterial({ color: 0x3f4c5c, roughness: 0.72, metalness: 0.25 }),
        glassCyan: new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0ea5e9,
          emissiveIntensity: 0.85,
          roughness: 0.15,
          metalness: 0.8
        }),
        yellowStripe: new THREE.MeshStandardMaterial({
          color: 0xfbbf24,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.25,
          roughness: 0.4
        }),
        team1: new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0x881337, emissiveIntensity: 0.25, roughness: 0.4 }),
        team2: new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0369a1, emissiveIntensity: 0.25, roughness: 0.4 }),
        team3: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x92400e, emissiveIntensity: 0.25, roughness: 0.4 }),
        team4: new THREE.MeshStandardMaterial({ color: 0xa855f7, emissive: 0x581c87, emissiveIntensity: 0.25, roughness: 0.4 }),
        charred: new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.9, metalness: 0.15 }),
        ember: new THREE.MeshStandardMaterial({
          color: 0xf97316,
          emissive: 0xea580c,
          emissiveIntensity: 1.5,
          roughness: 0.4
        }),
        flame: new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.92 }),
        islandSand: new THREE.MeshStandardMaterial({ color: 0xe6c88a, roughness: 0.9, metalness: 0.04 }),
        islandRock: new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85, metalness: 0.12 }),
        islandGreen: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85, metalness: 0.04 }),
        lighthouseWhite: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5, metalness: 0.1 }),
        lighthouseBeam: new THREE.MeshBasicMaterial({
          color: 0xfef08a,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide
        }),
        ghostValid: new THREE.MeshStandardMaterial({
          color: 0x22c55e,
          emissive: 0x16a34a,
          emissiveIntensity: 0.65,
          transparent: true,
          opacity: 0.6
        }),
        ghostInvalid: new THREE.MeshStandardMaterial({
          color: 0xef4444,
          emissive: 0xdc2626,
          emissiveIntensity: 0.75,
          transparent: true,
          opacity: 0.6
        }),
        buoyWhite: new THREE.MeshStandardMaterial({ color: 0xe0f2fe, roughness: 0.3, emissive: 0x38bdf8, emissiveIntensity: 0.35 })
      };

      this.labelCache = new Map();
    }

    _getLabelTexture(text, bg, fg, size = 44) {
      const k = `${text}|${bg}|${fg}|${size}`;
      if (!this.labelCache.has(k)) {
        this.labelCache.set(k, createLabelTexture(text, bg, fg, size));
      }
      return this.labelCache.get(k);
    }

    _initLighting() {
      const hemi = new THREE.HemisphereLight(0xbae6fd, 0x071e36, 0.96);
      this.scene.add(hemi);

      const sun = new THREE.DirectionalLight(0xfffbeb, 1.15);
      sun.position.set(10, 28, 12);
      sun.castShadow = true;
      sun.shadow.mapSize.width = 1024;
      sun.shadow.mapSize.height = 1024;
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 65;
      sun.shadow.camera.left = -24;
      sun.shadow.camera.right = 24;
      sun.shadow.camera.top = 20;
      sun.shadow.camera.bottom = -20;
      this.sunLight = sun;
      this.scene.add(sun);

      const rim = new THREE.DirectionalLight(0x38bdf8, 0.55);
      rim.position.set(-14, 10, -16);
      this.scene.add(rim);
    }

    _initOcean() {
      const geo = new THREE.PlaneGeometry(320, 260, 120, 96);
      geo.rotateX(-Math.PI / 2);

      this.oceanUniforms = {
        uTime: { value: 0 },
        uMotion: { value: 1.0 }
      };

      const oceanMat = new THREE.ShaderMaterial({
        uniforms: this.oceanUniforms,
        vertexShader: OCEAN_VERTEX_SHADER,
        fragmentShader: OCEAN_FRAGMENT_SHADER
      });

      this.oceanMesh = new THREE.Mesh(geo, oceanMat);
      this.oceanMesh.position.y = -0.14;
      this.scene.add(this.oceanMesh);
    }

    setMotionEnabled(enabled) {
      this.motionEnabled = Boolean(enabled);
    }

    _updateOceanWaves() {
      if (this.oceanUniforms) {
        this.oceanUniforms.uTime.value = this.seaTime;
        this.oceanUniforms.uMotion.value = this.motionFactor;
      }
    }

    _getWaveHeight(x, z) {
      const t = this.seaTime;
      const wave =
        Math.sin(x * 0.28 + t * 0.68) * 0.032 +
        Math.cos(z * 0.34 + t * 0.56) * 0.025 +
        Math.sin((x * 0.44 - z * 0.32) + t * 0.85) * 0.012;
      return wave * this.motionFactor - 0.08;
    }

    _initParticlePool() {
      const flameTex = createSoftCloudTexture("fire");
      const smokeTex = createSoftCloudTexture("smoke");
      this.flameSpriteTex = flameTex;
      this.smokeSpriteTex = smokeTex;

      const quadGeo = new THREE.PlaneGeometry(0.42, 0.42);
      const fireMat = new THREE.MeshBasicMaterial({
        map: flameTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      });
      const smokeMat = new THREE.MeshBasicMaterial({
        map: smokeTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide
      });

      this.firePoolSize = 180;
      this.smokePoolSize = 150;
      this.debrisPoolSize = 64;

      this.fireMesh = new THREE.InstancedMesh(quadGeo, fireMat, this.firePoolSize);
      this.smokeMesh = new THREE.InstancedMesh(quadGeo, smokeMat, this.smokePoolSize);
      this.debrisMesh = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.16, 0.04, 0.12),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.4 }),
        this.debrisPoolSize
      );

      [this.fireMesh, this.smokeMesh, this.debrisMesh].forEach((mesh) => {
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        this.scene.add(mesh);
      });

      const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
      const white = new THREE.Color(0xffffff);
      const makePool = (mesh, count) => {
        for (let i = 0; i < count; i++) {
          mesh.setMatrixAt(i, zeroMat);
          mesh.setColorAt(i, white);
        }
        return Array.from({ length: count }, () => ({
          active: false,
          x: 0,
          y: 0,
          z: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          gravity: 8.5,
          drag: 0.98,
          rotX: 0,
          rotY: 0,
          rotZ: 0,
          vRot: 0,
          scale: 1,
          grow: 0,
          life: 0,
          maxLife: 1,
          color: new THREE.Color(0xffffff)
        }));
      };

      this.firePool = makePool(this.fireMesh, this.firePoolSize);
      this.smokePool = makePool(this.smokeMesh, this.smokePoolSize);
      this.debrisPool = makePool(this.debrisMesh, this.debrisPoolSize);
      this.fireCursor = 0;
      this.smokeCursor = 0;
      this.debrisCursor = 0;
      this._dummy = new THREE.Object3D();

      // Reusable fire geometry & dynamic warm fire lights (max 4 active lights for high FPS)
      this.fireBillboardGeo = new THREE.PlaneGeometry(1.1, 1.4);
      this.fireBillboardGeo.translate(0, 0.52, 0);
      this.fireLights = [];
      for (let i = 0; i < 4; i++) {
        const fl = new THREE.PointLight(0xff7a1a, 0, 4.8);
        fl.position.set(0, -10, 0);
        this.scene.add(fl);
        this.fireLights.push(fl);
      }
    }

    _createFireBillboard(scale = 1.0, seed = Math.random() * 20) {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: this.time },
          uSeed: { value: seed },
          uIntensity: { value: 1.35 }
        },
        vertexShader: FIRE_VERTEX_SHADER,
        fragmentShader: FIRE_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(this.fireBillboardGeo, mat);
      mesh.scale.setScalar(scale);
      mesh.renderOrder = 4;
      return mesh;
    }

    _spawnParticle(opts) {
      const kind = opts.kind || (opts.color === 0x334155 || opts.color === 0x64748b || opts.color === 0x94a3b8 || opts.color === 0xe2e8f0 || opts.color === 0xe0f2fe || opts.color === 0x7dd3fc ? "smoke" : "fire");
      let pool;
      let p;
      if (kind === "debris") {
        pool = this.debrisPool;
        p = pool[this.debrisCursor];
        this.debrisCursor = (this.debrisCursor + 1) % this.debrisPoolSize;
      } else if (kind === "smoke") {
        pool = this.smokePool;
        p = pool[this.smokeCursor];
        this.smokeCursor = (this.smokeCursor + 1) % this.smokePoolSize;
      } else {
        pool = this.firePool;
        p = pool[this.fireCursor];
        this.fireCursor = (this.fireCursor + 1) % this.firePoolSize;
      }

      p.active = true;
      p.x = opts.x;
      p.y = opts.y;
      p.z = opts.z;
      p.vx = opts.vx;
      p.vy = opts.vy;
      p.vz = opts.vz;
      p.gravity = opts.gravity ?? 8.5;
      p.drag = opts.drag ?? 0.985;
      p.rotX = Math.random() * Math.PI;
      p.rotY = Math.random() * Math.PI;
      p.rotZ = Math.random() * Math.PI * 2;
      p.vRot = opts.vRot ?? (Math.random() - 0.5) * 4;
      p.scale = opts.scale ?? 1;
      p.grow = opts.grow ?? (kind === "smoke" ? 1.15 : 0.25);
      p.life = -(opts.delay || 0);
      p.maxLife = opts.maxLife ?? 0.7;
      p.color.setHex(opts.color ?? 0xffffff);
    }

    _buildTargetReticle() {
      const grp = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: 0xfde047, side: THREE.DoubleSide });
      const armLen = CELL * 0.28;
      const thick = 0.065;
      const half = CELL * 0.46;

      const corners = [
        [-half, -half, 1, 1],
        [half, -half, -1, 1],
        [-half, half, 1, -1],
        [half, half, -1, -1]
      ];
      corners.forEach(([cx, cz, dx, dz]) => {
        const hBar = new THREE.Mesh(new THREE.PlaneGeometry(armLen, thick), mat);
        hBar.rotation.x = -Math.PI / 2;
        hBar.position.set(cx + dx * armLen * 0.5, 0.14, cz);
        grp.add(hBar);

        const vBar = new THREE.Mesh(new THREE.PlaneGeometry(thick, armLen), mat);
        vBar.rotation.x = -Math.PI / 2;
        vBar.position.set(cx, 0.14, cz + dz * armLen * 0.5);
        grp.add(vBar);
      });

      const fill = new THREE.Mesh(
        new THREE.PlaneGeometry(CELL * 0.9, CELL * 0.9),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.24, side: THREE.DoubleSide })
      );
      fill.rotation.x = -Math.PI / 2;
      fill.position.y = 0.11;
      grp.add(fill);
      grp.visible = false;
      return grp;
    }

    _buildGrenadeReticle() {
      const grp = new THREE.Group();
      const slots = [];
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const isCenter = dr === 0 && dc === 0;
          const tileGrp = new THREE.Group();
          tileGrp.position.set(dc * CELL, 0.12, dr * CELL);

          const fillMat = new THREE.MeshBasicMaterial({
            color: isCenter ? 0xef4444 : 0xf97316,
            transparent: true,
            opacity: isCenter ? 0.42 : 0.3,
            side: THREE.DoubleSide
          });
          const fill = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 0.9, CELL * 0.9), fillMat);
          fill.rotation.x = -Math.PI / 2;
          tileGrp.add(fill);

          const rimMat = new THREE.LineBasicMaterial({
            color: isCenter ? 0xfef08a : 0xfbbf24,
            transparent: true,
            opacity: 0.92
          });
          const h = CELL * 0.46;
          const pts = new Float32Array([-h, 0.02, -h, h, 0.02, -h, h, 0.02, h, -h, 0.02, h, -h, 0.02, -h]);
          const rimGeo = new THREE.BufferGeometry();
          rimGeo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
          const rim = new THREE.Line(rimGeo, rimMat);
          tileGrp.add(rim);

          grp.add(tileGrp);
          slots.push({ dr, dc, group: tileGrp, fillMat, rimMat, isCenter });
        }
      }
      grp.userData.slots = slots;
      grp.visible = false;
      return grp;
    }

    setCameraMode(mode) {
      this.cameraMode = mode === "top" ? "top" : "3d";
      this._updateCameraTargets();
    }

    resetVisuals() {
      this.boardState.mode = "";
      this.boardState.flagships = {};
      this.boardState.shipMeshes.clear();
      this.boardState.shotMarkers.clear();
      while (this.boardsRoot.children.length > 0) {
        this.boardsRoot.remove(this.boardsRoot.children[0]);
      }
      while (this.fxRoot.children.length > 0) {
        this.fxRoot.remove(this.fxRoot.children[0]);
      }
      this.projectiles = [];
      this.rings = [];
      this.runners = [];
      this.callouts = [];
      const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
      [
        [this.fireMesh, this.firePool, this.firePoolSize],
        [this.smokeMesh, this.smokePool, this.smokePoolSize],
        [this.debrisMesh, this.debrisPool, this.debrisPoolSize]
      ].forEach(([mesh, pool, count]) => {
        for (let i = 0; i < count; i++) {
          pool[i].active = false;
          mesh.setMatrixAt(i, zeroMat);
        }
        mesh.instanceMatrix.needsUpdate = true;
      });
      if (this.fireLights) {
        this.fireLights.forEach((fl) => {
          fl.intensity = 0;
        });
      }
    }

    _bindEvents() {
      global.addEventListener("resize", () => this.resize());

      this.canvas.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        const hit = this._raycastCell(e.clientX, e.clientY);
        this._handlePointerDown(e.clientX, e.clientY, hit);
      });

      global.addEventListener("pointermove", (e) => {
        const hit = this._raycastCell(e.clientX, e.clientY);
        this._handlePointerMove(e.clientX, e.clientY, hit);
      });

      global.addEventListener("pointerup", (e) => {
        if (e.button !== 0) return;
        const hit = this._raycastCell(e.clientX, e.clientY);
        this._handlePointerUp(hit);
      });

      this.canvas.addEventListener("contextmenu", (e) => {
        if (this.engine.screen === "placement" && this.engine.subPhase === "placing") {
          e.preventDefault();
          const hit = this._raycastCell(e.clientX, e.clientY);
          if (hit && this.engine.teams[hit.teamIndex].grid[hit.row][hit.col].shipId) {
            this.engine.rotatePlacedShipAt(hit.row, hit.col);
          } else {
            this.engine.toggleOrientation();
          }
        }
      });
    }

    resize() {
      const stage = this.canvas.parentElement;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width || 960));
      const h = Math.max(380, Math.floor(rect.height || 520));
      this.width = w;
      this.height = h;
      this.renderer.setPixelRatio(Math.min(2, global.devicePixelRatio || 1));
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this._updateCameraTargets();
      this._syncLayoutMetrics();
    }

    _getBoardKeys() {
      if (this.engine.screen === "placement") return ["active"];
      return this.engine.getActiveTeamIndices().map((idx) => `team${idx}`);
    }

    _gridKeyForTeam(teamIndex) {
      return this.engine.screen === "placement" ? "active" : `team${teamIndex}`;
    }

    _teamMat(teamIndex) {
      return this.mats[`team${teamIndex}`] || this.mats.team1;
    }

    _updateCameraTargets() {
      const gridSize = this.engine.config.gridSize;
      const teamCount = this.engine.getTeamCount();
      const span = gridSize * CELL;
      const isTop = this.cameraMode === "top";
      const tanHalfV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
      const aspect = Math.max(0.85, this.camera.aspect);
      const tanHalfH = tanHalfV * aspect;

      if (this.engine.screen === "placement") {
        // Frame single board tightly while leaving clear margin for coord plaques + corner islets
        const halfW = span * 0.5 + (gridSize >= 16 ? 2.1 : 1.35);
        const halfD = span * 0.5 + (gridSize >= 16 ? 2.2 : 1.45);
        const lookX = gridSize >= 16 ? -0.45 : -0.32;
        if (isTop) {
          const dW = (halfW / tanHalfH) * 1.06;
          const dV = ((halfD * 0.996 + 0.35) / tanHalfV) * 1.08;
          const dist = Math.max(dW, dV);
          this.targetCamPos.set(lookX, dist * 0.996, dist * 0.085);
          this.targetCamLook.set(lookX, 0, 0.05);
        } else {
          const dW = (halfW / tanHalfH) * 1.04;
          const dV = ((halfD * 0.78 + 0.38) / tanHalfV) * 1.06;
          const dist = Math.max(dW, dV);
          this.targetCamPos.set(lookX, dist * 0.78, dist * 0.626);
          this.targetCamLook.set(lookX, 0, -0.05);
        }
      } else if (teamCount >= 3) {
        // Multi-team (3 or 4) horizontal 1xN panoramic arena (maximizes widescreen canvas & cell size)
        const gap = gridSize >= 16 ? (teamCount === 4 ? 2.4 : 2.8) : teamCount === 4 ? 1.75 : 2.0;
        const totalW = teamCount * span + (teamCount - 1) * gap;
        const halfW = totalW * 0.5 + (gridSize >= 16 ? 1.45 : 1.08);
        const halfD = span * 0.5 + (gridSize >= 16 ? 3.5 : 2.65);
        const lookX = gridSize >= 16 ? -0.32 : -0.22;
        if (isTop) {
          const dW = (halfW / tanHalfH) * 1.03;
          const dV = ((halfD * 0.996 + 0.35) / tanHalfV) * 1.08;
          const dist = Math.max(dW, dV);
          this.targetCamPos.set(lookX, dist * 0.996, dist * 0.085);
          this.targetCamLook.set(lookX, 0, 0.22);
        } else {
          const dW = (halfW / tanHalfH) * 1.02;
          const dV = ((halfD * 0.76 + 0.65) / tanHalfV) * 1.06;
          const dist = Math.max(dW, dV);
          this.targetCamPos.set(lookX, dist * 0.76, dist * 0.65);
          this.targetCamLook.set(lookX, 0, gridSize >= 16 ? 0.55 : 0.38);
        }
      } else {
        // 2-team battle mode: both boards occupy full canvas width; patrolling escort flagships sit along front sea lane
        const gap = gridSize >= 16 ? 3.2 : BOARD_GAP;
        const halfW = span + gap * 0.5 + (gridSize >= 16 ? 1.65 : 1.15);
        const halfD = span * 0.5 + (gridSize >= 16 ? 3.6 : 2.75);
        const lookX = gridSize >= 16 ? -0.32 : -0.22;
        if (isTop) {
          const dW = (halfW / tanHalfH) * 1.04;
          const dV = ((halfD * 0.996 + 0.35) / tanHalfV) * 1.08;
          const dist = Math.max(dW, dV);
          this.targetCamPos.set(lookX, dist * 0.996, dist * 0.085);
          this.targetCamLook.set(lookX, 0, 0.22);
        } else {
          const dW = (halfW / tanHalfH) * 1.02;
          const dV = ((halfD * 0.76 + 0.65) / tanHalfV) * 1.06;
          const dist = Math.max(dW, dV);
          this.targetCamPos.set(lookX, dist * 0.76, dist * 0.65);
          this.targetCamLook.set(lookX, 0, gridSize >= 16 ? 0.55 : 0.38);
        }
      }
    }

    _gridOrigin(gridKey) {
      const size = this.engine.config.gridSize;
      const span = size * CELL;
      if (this.engine.screen === "placement") {
        return { x: -span * 0.5, z: -span * 0.5, span, teamIndex: this.engine.placement.teamIndex };
      }
      const teamCount = this.engine.getTeamCount();
      if (teamCount >= 3) {
        const gap = size >= 16 ? (teamCount === 4 ? 2.4 : 2.8) : teamCount === 4 ? 1.75 : 2.0;
        const totalW = teamCount * span + (teamCount - 1) * gap;
        const startX = -totalW * 0.5;
        const parsedIdx = parseInt(String(gridKey).replace("team", ""), 10) || 1;
        const idx = Math.max(0, Math.min(teamCount - 1, parsedIdx - 1));
        return { x: startX + idx * (span + gap), z: -span * 0.5, span, teamIndex: idx + 1 };
      }
      const gap = size >= 16 ? 3.2 : BOARD_GAP;
      const leftX = -(span + gap * 0.5);
      const rightX = gap * 0.5;
      if (gridKey === "team1") return { x: leftX, z: -span * 0.5, span, teamIndex: 1 };
      return { x: rightX, z: -span * 0.5, span, teamIndex: 2 };
    }

    _cellWorldPos(teamIndex, row, col) {
      const key = this._gridKeyForTeam(teamIndex);
      const orig = this._gridOrigin(key);
      return {
        x: orig.x + (col + 0.5) * CELL,
        z: orig.z + (row + 0.5) * CELL
      };
    }

    _raycastCell(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const hitPt = new THREE.Vector3();
      if (!this.raycaster.ray.intersectPlane(this.waterPlane, hitPt)) return null;

      const size = this.engine.config.gridSize;
      const keys = this._getBoardKeys();
      for (const k of keys) {
        const o = this._gridOrigin(k);
        if (hitPt.x >= o.x && hitPt.x < o.x + o.span && hitPt.z >= o.z && hitPt.z < o.z + o.span) {
          const col = Math.floor((hitPt.x - o.x) / CELL);
          const row = Math.floor((hitPt.z - o.z) / CELL);
          if (row >= 0 && row < size && col >= 0 && col < size) {
            return { row, col, teamIndex: o.teamIndex, gridKey: k };
          }
        }
      }
      return null;
    }

    _projectWorldToCanvas(wx, wy, wz) {
      const v = new THREE.Vector3(wx, wy, wz);
      v.project(this.camera);
      return {
        x: (v.x * 0.5 + 0.5) * this.width,
        y: (-v.y * 0.5 + 0.5) * this.height
      };
    }

    _syncLayoutMetrics() {
      const size = this.engine.config.gridSize;
      const keys = this._getBoardKeys();
      const grids = {};
      keys.forEach((k) => {
        const o = this._gridOrigin(k);
        const cells = [];
        for (let r = 0; r < size; r++) {
          const rowArr = [];
          for (let c = 0; c < size; c++) {
            const p = this._projectWorldToCanvas(o.x + (c + 0.5) * CELL, 0, o.z + (r + 0.5) * CELL);
            rowArr.push({ x: Number(p.x.toFixed(1)), y: Number(p.y.toFixed(1)) });
          }
          cells.push(rowArr);
        }
        grids[k] = {
          teamIndex: o.teamIndex,
          cells
        };
      });

      this.engine.lastLayoutMetrics = {
        width: this.width,
        height: this.height,
        mode: "threejs-3d",
        coordNote: "3D projected cell centers in canvas px (origin top-left)",
        grids
      };
    }

    _handlePointerDown(clientX, clientY, hit) {
      if (this.engine.screen === "placement" && this.engine.subPhase === "placing") {
        if (!hit) return;
        const team = this.engine.teams[hit.teamIndex];
        const shipId = team.grid[hit.row][hit.col].shipId;
        if (shipId) {
          const ship = team.ships.find((s) => s.id === shipId);
          this.dragState = {
            shipId,
            startX: clientX,
            startY: clientY,
            offsetRow: hit.row - ship.row,
            offsetCol: hit.col - ship.col,
            orientation: ship.orientation,
            dragging: false,
            targetRow: ship.row,
            targetCol: ship.col
          };
          this.engine.selectShip(shipId);
        } else {
          this.dragState = {
            emptyClick: true,
            row: hit.row,
            col: hit.col
          };
        }
        return;
      }

      if (this.engine.screen === "battle" && this.engine.subPhase === "firing" && hit) {
        const shooter = this.engine.battle.shooterTeam;
        if (hit.teamIndex !== shooter && !this.engine.isTeamEliminated(hit.teamIndex)) {
          this.engine.fireAt(hit.teamIndex, hit.row, hit.col);
        }
      }
    }

    _handlePointerMove(clientX, clientY, hit) {
      if (this.engine.screen === "placement" && this.engine.subPhase === "placing") {
        if (this.dragState && !this.dragState.emptyClick) {
          const dist = Math.hypot(clientX - this.dragState.startX, clientY - this.dragState.startY);
          if (dist > 7) this.dragState.dragging = true;
          if (this.dragState.dragging && hit) {
            this.dragState.targetRow = hit.row - this.dragState.offsetRow;
            this.dragState.targetCol = hit.col - this.dragState.offsetCol;
            this.engine.placement.hoverCell = {
              row: this.dragState.targetRow,
              col: this.dragState.targetCol
            };
          }
          this.canvas.style.cursor = this.dragState.dragging ? "grabbing" : "grab";
          return;
        }
        this.engine.placement.hoverCell = hit ? { row: hit.row, col: hit.col } : null;
        if (hit && this.engine.teams[hit.teamIndex].grid[hit.row][hit.col].shipId) {
          this.canvas.style.cursor = "grab";
        } else {
          this.canvas.style.cursor = hit ? "pointer" : "default";
        }
        return;
      }

      if (this.engine.screen === "battle" && this.engine.subPhase === "firing") {
        const shooter = this.engine.battle.shooterTeam;
        const canAimBoard = hit && hit.teamIndex !== shooter && !this.engine.isTeamEliminated(hit.teamIndex);
        const targetCell = canAimBoard ? this.engine.teams[hit.teamIndex]?.grid?.[hit.row]?.[hit.col] : null;
        if (canAimBoard && targetCell) {
          const ammo = this.engine.battle.ammoType || "single";
          const canTargetHere =
            ammo !== "single"
              ? this.engine.getPatternCells(hit.teamIndex, hit.row, hit.col, ammo).length > 0
              : !targetCell.shot;
          this.engine.battle.hoverTargetCell = canTargetHere ? hit : null;
          this.canvas.style.cursor = canTargetHere ? "crosshair" : "not-allowed";
        } else {
          this.engine.battle.hoverTargetCell = null;
          this.canvas.style.cursor = "default";
        }
        return;
      }

      this.canvas.style.cursor = "default";
    }

    _handlePointerUp(hit) {
      if (!this.dragState) return;
      const ds = this.dragState;
      this.dragState = null;

      if (this.engine.screen !== "placement" || this.engine.subPhase !== "placing") return;

      if (ds.emptyClick) {
        if (hit) this.engine.placeShip(hit.row, hit.col);
        return;
      }

      if (ds.dragging) {
        this.engine.moveShip(ds.shipId, ds.targetRow, ds.targetCol, ds.orientation);
      } else if (hit) {
        this.engine.rotatePlacedShipAt(hit.row, hit.col);
      }
    }

    // ---------------- BOARD & 3D WARSHIP BUILDERS ----------------
    _rebuildBoardsIfNeeded() {
      const mode = this.engine.screen === "placement" ? "placement" : "battle";
      const gridSize = this.engine.config.gridSize;
      const teamCount = this.engine.getTeamCount();
      const teamIndex = this.engine.placement.teamIndex;
      if (
        this.boardState.mode === mode &&
        this.boardState.gridSize === gridSize &&
        this.boardState.teamCount === teamCount &&
        (mode !== "placement" || this.boardState.teamIndex === teamIndex)
      ) {
        return;
      }

      this.boardState.mode = mode;
      this.boardState.gridSize = gridSize;
      this.boardState.teamCount = teamCount;
      this.boardState.teamIndex = teamIndex;
      this.boardState.grids = {};
      this.boardState.flagships = {};
      this.boardState.buoys = [];
      this.boardState.lighthouses = [];
      this.boardState.gulls = [];
      this.boardState.shipMeshes.clear();
      this.boardState.shotMarkers.clear();

      while (this.boardsRoot.children.length > 0) {
        this.boardsRoot.remove(this.boardsRoot.children[0]);
      }

      const keys = this._getBoardKeys();
      keys.forEach((k) => {
        const orig = this._gridOrigin(k);
        const boardGroup = this._createBoardFrame(orig, gridSize);
        this.boardsRoot.add(boardGroup);
        this.boardState.grids[k] = boardGroup;
      });

      const primaryOrig = this._gridOrigin(keys[0]);
      const propScale = gridSize >= 16 ? 1.55 : 1.0;

      if (this.sunLight) {
        const camPad =
          teamCount === 4
            ? gridSize >= 16 ? 68 : 38
            : teamCount === 3
            ? gridSize >= 16 ? 54 : 32
            : gridSize >= 16 ? 40 : 24;
        this.sunLight.shadow.camera.left = -camPad;
        this.sunLight.shadow.camera.right = camPad;
        this.sunLight.shadow.camera.top = camPad * 0.85;
        this.sunLight.shadow.camera.bottom = -camPad * 0.85;
        this.sunLight.shadow.camera.far = teamCount >= 3 ? (gridSize >= 16 ? 120 : 80) : gridSize >= 16 ? 95 : 65;
        this.sunLight.shadow.camera.updateProjectionMatrix();
      }

      // Spawn 3D Escort Firing Flagships patrolling along front sea lane during Battle!
      if (mode === "battle") {
        const fsZOff = gridSize >= 16 ? 1.85 : 1.15;
        const rightCutoff = Math.ceil(teamCount / 2);
        this.engine.getActiveTeamIndices().forEach((tIdx) => {
          const orig = this._gridOrigin(`team${tIdx}`);
          const facesRight = tIdx <= rightCutoff;
          const x = orig.x + orig.span * 0.5;
          const z = orig.z + orig.span + fsZOff;
          const baseYaw = facesRight ? 0.22 : Math.PI - 0.22;

          const ship = this._build3DWarship("battleship", 3.1, tIdx, false);
          const sScale = (teamCount === 4 ? 0.68 : teamCount === 3 ? 0.78 : 0.88) * propScale;
          ship.scale.set(sScale, sScale, sScale);
          ship.position.set(x, 0.05, z);
          ship.rotation.y = baseYaw;
          this.boardsRoot.add(ship);
          this.boardState.flagships[tIdx] = {
            group: ship,
            baseX: x,
            baseZ: z,
            baseYaw,
            patrolAxis: "x",
            patrolRange: Math.max(0.85, orig.span * 0.2),
            turretAimYaw: 0,
            recoil: 0
          };
        });
      }

      this._buildSceneryProps(mode, gridSize, primaryOrig.span, propScale, teamCount);

      this._updateCameraTargets();
      this._syncLayoutMetrics();
    }

    _buildSceneryProps(mode, gridSize, span, propScale = 1.0, teamCount = 2) {
      // 1. Sea channel signal buoys in Battle mode
      if (mode === "battle") {
        const channelList = [];
        if (teamCount >= 3) {
          const gap = gridSize >= 16 ? (teamCount === 4 ? 2.4 : 2.8) : teamCount === 4 ? 1.75 : 2.0;
          for (let leftIdx = 1; leftIdx < teamCount; leftIdx++) {
            const oL = this._gridOrigin(`team${leftIdx}`);
            const cx = oL.x + span + gap * 0.36;
            channelList.push({ x: cx, z: -span * 0.26, matIdx: leftIdx });
            channelList.push({ x: cx, z: span * 0.26, matIdx: leftIdx + 1 });
          }
        } else {
          const channelX = gridSize >= 16 ? -0.52 : -0.46;
          [-span * 0.34, 0, span * 0.34].forEach((bz, idx) => {
            channelList.push({ x: channelX, z: bz, matIdx: idx === 1 ? 0 : idx === 0 ? 1 : 2 });
          });
        }

        channelList.forEach((cfg, idx) => {
          const buoy = new THREE.Group();
          const floatBase = new THREE.Mesh(
            new THREE.CylinderGeometry(0.28, 0.34, 0.14, 12),
            this.mats.steelDark
          );
          floatBase.position.y = 0.04;
          buoy.add(floatBase);

          const bodyMat = cfg.matIdx === 0 ? this.mats.yellowStripe : this._teamMat(cfg.matIdx);
          const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.26, 10), bodyMat);
          drum.position.y = 0.2;
          buoy.add(drum);

          const spire = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.36, 4), this.mats.steelLight);
          spire.position.y = 0.5;
          buoy.add(spire);

          const lantern = new THREE.Mesh(
            new THREE.SphereGeometry(0.08, 10, 10),
            cfg.matIdx === 0 ? this.mats.ember : this.mats.buoyWhite
          );
          lantern.position.y = 0.72;
          buoy.add(lantern);

          const ripple = new THREE.Mesh(
            new THREE.RingGeometry(0.32, 0.44, 20),
            new THREE.MeshBasicMaterial({
              color: 0xe0f2fe,
              transparent: true,
              opacity: 0.36,
              side: THREE.DoubleSide
            })
          );
          ripple.rotation.x = -Math.PI / 2;
          ripple.position.y = 0.02;
          buoy.add(ripple);

          const buoyScale = (teamCount === 4 ? 0.72 : 0.86) * (gridSize >= 16 ? 1.25 : 1.0);
          buoy.scale.set(buoyScale, buoyScale, buoyScale);
          buoy.position.set(cfg.x, -0.02, cfg.z);
          this.boardsRoot.add(buoy);
          this.boardState.buoys.push({ group: buoy, baseX: cfg.x, baseZ: cfg.z, phase: idx * 1.4, ripple });
        });
      }

      // 2. Stylized Coastal Outpost Islets & Lighthouses framing outer upper corners
      const o1 = this._gridOrigin(mode === "placement" ? "active" : "team1");
      const rightTeamIdx = teamCount;
      const oRight =
        mode === "placement" ? o1 : this._gridOrigin(`team${rightTeamIdx}`);
      const isOff = gridSize >= 16 ? 2.4 : 1.15;
      const islets =
        mode === "placement"
          ? [
              { teamIdx: this.engine.placement.teamIndex || 1, x: o1.x - 1.95 * propScale, z: o1.z - 0.55 * propScale, yaw: -0.42 },
              { teamIdx: this.engine.placement.teamIndex || 1, x: o1.x + span + 1.45 * propScale, z: o1.z - 0.55 * propScale, yaw: -2.72 }
            ]
          : [
              { teamIdx: 1, x: o1.x - isOff, z: o1.z - 1.65 * propScale, yaw: -0.45 },
              { teamIdx: rightTeamIdx, x: oRight.x + span + isOff, z: oRight.z - 1.65 * propScale, yaw: -2.68 }
            ];

      islets.forEach((cfg, idx) => {
        const isl = new THREE.Group();
        isl.scale.set(propScale, propScale, propScale);

        const sand = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.18, 0.24, 9), this.mats.islandSand);
        sand.position.y = 0.02;
        isl.add(sand);

        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), this.mats.islandRock);
        rock.scale.set(1.25, 0.65, 1.0);
        rock.position.set(-0.22, 0.22, 0.12);
        isl.add(rock);

        const green = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.45, 7), this.mats.islandGreen);
        green.position.set(-0.32, 0.44, -0.15);
        isl.add(green);

        // Lighthouse tower
        const lhBase = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 0.6, 10), this.mats.lighthouseWhite);
        lhBase.position.set(0.22, 0.4, -0.05);
        isl.add(lhBase);

        const bandMat = this._teamMat(cfg.teamIdx);
        const lhBand = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.26, 10), bandMat);
        lhBand.position.set(0.22, 0.82, -0.05);
        isl.add(lhBand);

        const lhCap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.2, 10), bandMat);
        lhCap.position.set(0.22, 1.18, -0.05);
        isl.add(lhCap);

        const lanternGrp = new THREE.Group();
        lanternGrp.position.set(0.22, 1.02, -0.05);
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.16, 10), this.mats.ember);
        lanternGrp.add(lamp);

        // Rotating searchlight cone beam sloping softly over the water
        const beamGeo = new THREE.ConeGeometry(0.58, 2.8, 12, 1, true);
        beamGeo.translate(0, -1.4, 0);
        beamGeo.rotateZ(Math.PI / 2);
        const beamMesh = new THREE.Mesh(beamGeo, this.mats.lighthouseBeam);
        beamMesh.position.x = 0.08;
        beamMesh.rotation.z = -0.18;
        lanternGrp.add(beamMesh);
        isl.add(lanternGrp);

        isl.traverse((o) => {
          if (o.isMesh && o !== beamMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });

        isl.position.set(cfg.x, -0.04, cfg.z);
        this.boardsRoot.add(isl);
        this.boardState.lighthouses.push({
          group: isl,
          lanternGrp,
          baseYaw: cfg.yaw,
          phase: idx * 2.1
        });
      });

      // 3. Sculpted coastal seagulls circling high along upper shoreline backdrop (outside clickable grid cells)
      const gullCount = mode === "placement" ? 2 : 3;
      for (let i = 0; i < gullCount; i++) {
        const gull = new THREE.Group();
        const body = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.22, 5), this.mats.lighthouseWhite);
        body.rotation.x = Math.PI / 2;
        gull.add(body);

        const wingGeo = new THREE.BoxGeometry(0.24, 0.02, 0.075);
        const leftPivot = new THREE.Group();
        const leftWing = new THREE.Mesh(wingGeo, this.mats.lighthouseWhite);
        leftWing.position.set(-0.12, 0, -0.02);
        leftWing.rotation.y = 0.28;
        leftPivot.add(leftWing);

        const rightPivot = new THREE.Group();
        const rightWing = new THREE.Mesh(wingGeo, this.mats.lighthouseWhite);
        rightWing.position.set(0.12, 0, -0.02);
        rightWing.rotation.y = -0.28;
        rightPivot.add(rightWing);

        gull.add(leftPivot, rightPivot);
        this.boardsRoot.add(gull);
        this.boardState.gulls.push({
          group: gull,
          leftWing: leftPivot,
          rightWing: rightPivot,
          centerZ: -span * 0.56 - 0.75,
          radiusX: (mode === "placement" ? span * 0.45 : span * 0.82) + i * 0.7,
          radiusZ: 0.75 + i * 0.28,
          altitude: 2.35 + i * 0.35,
          speed: 0.28 + i * 0.05,
          phase: i * 2.1
        });
      }
    }

    _createBoardFrame(orig, gridSize) {
      const grp = new THREE.Group();
      const span = orig.span;
      const pal = TEAM_PALETTE[orig.teamIndex] || TEAM_PALETTE[1];
      const accentHex = pal.hex;
      const accentCss = pal.css;

      // Sea sector clean deeper-blue contrast deck over light sea-blue ocean
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(span, span),
        new THREE.MeshBasicMaterial({ color: pal.floorHex, transparent: true, opacity: 0.46 })
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(orig.x + span * 0.5, -0.02, orig.z + span * 0.5);
      grp.add(floor);

      // Grid lines
      const pts = [];
      for (let i = 0; i <= gridSize; i++) {
        const off = i * CELL;
        pts.push(orig.x + off, 0.04, orig.z, orig.x + off, 0.04, orig.z + span);
        pts.push(orig.x, 0.04, orig.z + off, orig.x + span, 0.04, orig.z + off);
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const lines = new THREE.LineSegments(
        lineGeo,
        new THREE.LineBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.46 })
      );
      grp.add(lines);

      // Glowing 3D perimeter rails
      const borderMat = new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: 0.45,
        roughness: 0.35
      });
      const railH = 0.14;
      const railT = 0.14;
      const rails = [
        [span + railT * 2, railH, railT, orig.x + span * 0.5, 0.06, orig.z - railT * 0.5],
        [span + railT * 2, railH, railT, orig.x + span * 0.5, 0.06, orig.z + span + railT * 0.5],
        [railT, railH, span, orig.x - railT * 0.5, 0.06, orig.z + span * 0.5],
        [railT, railH, span, orig.x + span + railT * 0.5, 0.06, orig.z + span * 0.5]
      ];
      const railMeshes = [];
      rails.forEach(([rw, rh, rd, rx, ry, rz]) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(rw, rh, rd), borderMat);
        m.position.set(rx, ry, rz);
        grp.add(m);
        railMeshes.push(m);
      });

      // Corner naval tactical sensor pylons
      [
        [orig.x - railT * 0.5, orig.z - railT * 0.5],
        [orig.x + span + railT * 0.5, orig.z - railT * 0.5],
        [orig.x - railT * 0.5, orig.z + span + railT * 0.5],
        [orig.x + span + railT * 0.5, orig.z + span + railT * 0.5]
      ].forEach(([cx, cz]) => {
        const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.26, 8), this.mats.steelDark);
        pylon.position.set(cx, 0.14, cz);
        grp.add(pylon);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 8), borderMat);
        cap.position.set(cx, 0.3, cz);
        grp.add(cap);
      });

      // Radar sweep wedge
      const radarMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.18,
        side: THREE.DoubleSide
      });
      const radar = new THREE.Mesh(new THREE.CircleGeometry(span * 0.48, 24, 0, 0.42), radarMat);
      radar.rotation.x = -Math.PI / 2;
      radar.position.set(orig.x + span * 0.5, 0.055, orig.z + span * 0.5);
      radar.visible = false;
      grp.add(radar);

      // Coordinate plaques A-T and 1-20
      const plaqueSize = gridSize >= 16 ? CELL * 0.72 : CELL * 0.55;
      const plaqueFont = gridSize >= 16 ? 50 : 44;
      const plaqueOff = gridSize >= 16 ? CELL * 0.56 : CELL * 0.48;
      for (let i = 0; i < gridSize; i++) {
        const colTex = this._getLabelTexture(COL_LABELS[i] || String(i + 1), "rgba(8,26,52,0.85)", "#bae6fd", plaqueFont);
        const colPlane = new THREE.Mesh(
          new THREE.PlaneGeometry(plaqueSize, plaqueSize),
          new THREE.MeshBasicMaterial({ map: colTex, transparent: true, side: THREE.DoubleSide })
        );
        colPlane.rotation.x = -Math.PI / 2;
        colPlane.position.set(orig.x + (i + 0.5) * CELL, 0.06, orig.z - plaqueOff);
        grp.add(colPlane);

        const rowTex = this._getLabelTexture(String(i + 1), "rgba(8,26,52,0.85)", "#bae6fd", plaqueFont);
        const rowPlane = new THREE.Mesh(
          new THREE.PlaneGeometry(plaqueSize, plaqueSize),
          new THREE.MeshBasicMaterial({ map: rowTex, transparent: true, side: THREE.DoubleSide })
        );
        rowPlane.rotation.x = -Math.PI / 2;
        rowPlane.position.set(orig.x - plaqueOff, 0.06, orig.z + (i + 0.5) * CELL);
        grp.add(rowPlane);
      }

      // Team title plaque above board
      const teamName = this.engine.teams[orig.teamIndex]?.name || `Đội ${orig.teamIndex}`;
      const titleTex = createBannerTexture(teamName, accentCss);
      const bannerW = gridSize >= 16 ? Math.min(span * 0.56, 13.8) : Math.min(span, 6.8);
      const bannerH = bannerW * 0.14;
      const titleMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(bannerW, bannerH),
        new THREE.MeshBasicMaterial({ map: titleTex, transparent: true, side: THREE.DoubleSide })
      );
      titleMesh.rotation.x = -Math.PI / 2.6;
      titleMesh.position.set(orig.x + span * 0.5, gridSize >= 16 ? 0.72 : 0.45, orig.z - (gridSize >= 16 ? CELL * 1.48 : CELL * 1.15));
      grp.add(titleMesh);

      grp.userData = { borderMat, radar, railMeshes, orig, defaultColor: accentHex };
      return grp;
    }

    _build3DWarship(shipKey, length, teamIndex, isGhost = false) {
      const grp = new THREE.Group();
      const totalLen = length * CELL * 0.88;
      const halfL = totalLen * 0.5;
      const teamMat = isGhost ? null : this._teamMat(teamIndex);

      const matOf = (normalMat) => (isGhost ? this.mats.ghostValid : normalMat);

      if (shipKey === "submarine") {
        // Tapered pressure hull + tail stabilizers + conning tower sail
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.24, totalLen * 0.78, 12), matOf(this.mats.stealth));
        body.rotation.z = Math.PI / 2;
        body.position.y = 0.2;
        grp.add(body);

        const nose = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), matOf(this.mats.stealth));
        nose.scale.set(1.5, 0.95, 0.95);
        nose.position.set(totalLen * 0.39, 0.2, 0);
        grp.add(nose);

        const tail = new THREE.Mesh(new THREE.ConeGeometry(0.24, totalLen * 0.2, 10), matOf(this.mats.stealth));
        tail.rotation.z = Math.PI / 2;
        tail.position.set(-totalLen * 0.44, 0.2, 0);
        grp.add(tail);

        // Hydroplane fins & tail fin
        const fins = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.82), matOf(this.mats.steelMid));
        fins.position.set(-totalLen * 0.38, 0.2, 0);
        grp.add(fins);

        const sail = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.36, 0.24), matOf(this.mats.steelDark));
        sail.position.set(0.1, 0.52, 0);
        sail.userData.sunkRole = "detail";
        grp.add(sail);

        const periscope = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.28, 6), matOf(this.mats.glassCyan));
        periscope.position.set(0.25, 0.78, 0);
        periscope.userData.sunkRole = "glow";
        grp.add(periscope);

        if (!isGhost) {
          const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.5), teamMat);
          stripe.position.set(totalLen * 0.26, 0.42, 0);
          grp.add(stripe);
        }
      } else if (shipKey === "carrier") {
        // Flared hull + angled flight deck + island tower + 3 parked jets
        const hull = new THREE.Mesh(new THREE.BoxGeometry(totalLen * 0.92, 0.36, 0.78), matOf(this.mats.steelDark));
        hull.position.y = 0.16;
        grp.add(hull);

        const deck = new THREE.Mesh(new THREE.BoxGeometry(totalLen, 0.1, 0.98), matOf(this.mats.flightDeck));
        deck.position.set(0, 0.38, 0.04);
        grp.add(deck);

        // Runway centerline stripes & yellow bow catapults
        for (let i = -3; i <= 3; i++) {
          const dash = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 0.08), matOf(this.mats.steelBright));
          dash.position.set(i * 0.68, 0.44, -0.05);
          grp.add(dash);
        }
        const cat1 = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.02, 0.06), matOf(this.mats.yellowStripe));
        cat1.position.set(halfL - 0.85, 0.44, 0.16);
        grp.add(cat1);
        const cat2 = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.02, 0.06), matOf(this.mats.yellowStripe));
        cat2.position.set(halfL - 0.8, 0.44, -0.18);
        grp.add(cat2);

        // Starboard Control Island
        const island = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.48, 0.24), matOf(this.mats.steelLight));
        island.position.set(0.35, 0.66, 0.36);
        island.userData.sunkRole = "detail";
        grp.add(island);
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.14, 0.26), matOf(this.mats.glassCyan));
        bridge.position.set(0.45, 0.78, 0.36);
        bridge.userData.sunkRole = "glow";
        grp.add(bridge);

        if (!isGhost) {
          const radarMast = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.05, 0.08), this.mats.steelBright);
          radarMast.position.set(0.35, 0.95, 0.36);
          radarMast.userData.sunkRole = "detail";
          grp.add(radarMast);
          grp.userData.radarMast = radarMast;

          const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 0.86), teamMat);
          stripe.position.set(-halfL + 0.25, 0.44, 0.04);
          grp.add(stripe);

          // 3 miniature delta fighter jets on deck
          [-1.5, -0.4, 1.3].forEach((jx) => {
            const jet = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.42, 4), this.mats.steelBright);
            jet.rotation.z = -Math.PI / 2;
            jet.scale.set(0.45, 1, 1.25);
            jet.position.set(jx, 0.48, -0.22);
            jet.userData.sunkRole = "detail";
            grp.add(jet);
          });
        }
      } else {
        // Surface warship (Battleship, Cruiser, Destroyer) with seamless ExtrudeGeometry pointed hull
        const beam = shipKey === "battleship" ? 0.8 : shipKey === "cruiser" ? 0.7 : 0.6;
        const hullGeo = buildPointedHullGeometry(totalLen, beam, 0.28);
        const hull = new THREE.Mesh(hullGeo, matOf(this.mats.steelDark));
        hull.position.set(0, 0.02, 0);
        grp.add(hull);

        const deckMat = shipKey === "battleship" ? this.mats.teak : this.mats.steelMid;
        const deckGeo = buildPointedHullGeometry(totalLen * 0.9, beam * 0.78, 0.07);
        const deck = new THREE.Mesh(deckGeo, matOf(deckMat));
        deck.position.set(-totalLen * 0.01, 0.3, 0);
        grp.add(deck);

        // Superstructure & cyan bridge
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(totalLen * 0.26, 0.32, beam * 0.52), matOf(this.mats.steelLight));
        bridge.position.set(-0.06, 0.49, 0);
        bridge.userData.sunkRole = "detail";
        grp.add(bridge);
        const glass = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, beam * 0.55), matOf(this.mats.glassCyan));
        glass.position.set(totalLen * 0.05, 0.55, 0);
        glass.userData.sunkRole = "glow";
        grp.add(glass);

        if (shipKey === "battleship" || shipKey === "cruiser") {
          const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.32, 8), matOf(this.mats.stealth));
          funnel.position.set(-0.3, 0.56, 0);
          funnel.userData.sunkRole = "detail";
          grp.add(funnel);
        }

        if (!isGhost) {
          const radarMast = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 0.07), this.mats.steelBright);
          radarMast.position.set(-0.06, 0.72, 0);
          radarMast.userData.sunkRole = "detail";
          grp.add(radarMast);
          grp.userData.radarMast = radarMast;
        }

        // Articulated 3D Gun Turrets
        const turrets = [];
        const turretOffsets =
          shipKey === "battleship"
            ? [-totalLen * 0.32, totalLen * 0.22]
            : shipKey === "cruiser"
              ? [-totalLen * 0.28, totalLen * 0.21]
              : [totalLen * 0.18];

        turretOffsets.forEach((tx, idx) => {
          const tGrp = new THREE.Group();
          tGrp.position.set(tx, 0.42, 0);
          const dir = tx >= 0 ? 1 : -1;

          const base = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.28), matOf(this.mats.steelBright));
          base.userData.sunkRole = "detail";
          tGrp.add(base);

          const barrelCount = shipKey === "battleship" || (shipKey === "cruiser" && idx === 1) ? 2 : 1;
          for (let b = 0; b < barrelCount; b++) {
            const zOff = barrelCount === 2 ? (b === 0 ? -0.06 : 0.06) : 0;
            const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.4, 6), matOf(this.mats.steelBright));
            barrel.rotation.z = dir * -Math.PI / 2;
            barrel.position.set(dir * 0.26, 0.03, zOff);
            barrel.userData.sunkRole = "detail";
            tGrp.add(barrel);
          }

          grp.add(tGrp);
          turrets.push(tGrp);
        });

        if (!isGhost) {
          const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, beam * 0.78), teamMat);
          stripe.position.set(-halfL + 0.24, 0.37, 0);
          grp.add(stripe);
        }
        grp.userData.turrets = turrets;
      }

      grp.traverse((obj) => {
        if (obj.isMesh && !isGhost) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });

      return grp;
    }

    _syncShipsAndMarkers() {
      const mode = this.boardState.mode;
      const keys = this._getBoardKeys();

      // Sync Ships
      const activeIds = new Set();
      keys.forEach((k) => {
        const orig = this._gridOrigin(k);
        const team = this.engine.teams[orig.teamIndex];
        if (!team) return;

        const showIntact = mode === "placement" || this.engine.screen === "victory" || Boolean(team.eliminated);
        team.ships.forEach((ship) => {
          if (!ship.placed) return;
          if (this.dragState?.dragging && this.dragState.shipId === ship.id) return;
          if (!showIntact && !ship.sunk) return;

          const mapKey = `${team.index}-${ship.id}`;
          activeIds.add(mapKey);

          let entry = this.boardState.shipMeshes.get(mapKey);
          if (!entry || entry.sunk !== ship.sunk) {
            const prevSunkProgress = entry?.sunkProgress ?? 0;
            if (entry) this.boardsRoot.remove(entry.group);
            const grp = this._build3DWarship(ship.key, ship.length, team.index, false);
            if (ship.sunk) {
              grp.traverse((obj) => {
                if (obj.isMesh) {
                  obj.material =
                    obj.userData.sunkRole === "glow"
                      ? this.mats.ember
                      : obj.userData.sunkRole === "detail"
                        ? this.mats.steelDark
                        : this.mats.charred;
                }
              });
            }
            this.boardsRoot.add(grp);
            entry = {
              group: grp,
              ship,
              teamIndex: team.index,
              sunk: ship.sunk,
              sunkProgress: ship.sunk ? prevSunkProgress : 0
            };
            this.boardState.shipMeshes.set(mapKey, entry);
          }

          const isH = ship.orientation === "H";
          const centerCol = ship.col + (isH ? ship.length * 0.5 : 0.5);
          const centerRow = ship.row + (isH ? 0.5 : ship.length * 0.5);
          const wx = orig.x + centerCol * CELL;
          const wz = orig.z + centerRow * CELL;
          const waveY = this._getWaveHeight(wx, wz) + 0.08;

          if (ship.sunk) {
            entry.sunkProgress = Math.min(1, entry.sunkProgress + 0.025);
            const sp = entry.sunkProgress;
            const ease = 1 - Math.pow(1 - sp, 3);
            const sinkDip = ease * 0.22;
            const pitchUp = Math.sin(sp * Math.PI) * 0.22 + ease * 0.14;
            const listRoll = ease * 0.28;
            entry.group.position.set(wx, waveY - sinkDip, wz);
            entry.group.rotation.set(listRoll, isH ? 0 : -Math.PI / 2, -pitchUp);
          } else {
            const pitch = Math.sin(this.seaTime * 1.1 + ship.row) * 0.015 * this.motionFactor;
            const roll = Math.cos(this.seaTime * 0.95 + ship.col) * 0.018 * this.motionFactor;
            entry.group.position.set(wx, waveY + 0.02, wz);
            entry.group.rotation.set(roll, isH ? 0 : -Math.PI / 2, pitch);

            if (entry.group.userData.turrets) {
              entry.group.userData.turrets.forEach((t, i) => {
                t.rotation.y = Math.sin(this.seaTime * 0.5 + i * 1.7 + ship.row) * 0.1 * this.motionFactor;
              });
            }
          }
        });
      });

      // Remove stale ship meshes
      for (const [k, entry] of this.boardState.shipMeshes.entries()) {
        if (!activeIds.has(k)) {
          this.boardsRoot.remove(entry.group);
          this.boardState.shipMeshes.delete(k);
        }
      }

      // Sync Shot Markers (Miss buoys & Volumetric GLSL Fire Beacons)
      if (mode === "battle" && (this.engine.screen === "battle" || this.engine.screen === "victory")) {
        const activeFirePositions = [];
        this.engine.getActiveTeamIndices().forEach((tIdx) => {
          const team = this.engine.teams[tIdx];
          if (!team || !Array.isArray(team.grid)) return;
          const rowCount = team.grid.length;
          for (let r = 0; r < rowCount; r++) {
            const rowArr = team.grid[r];
            if (!Array.isArray(rowArr)) continue;
            for (let c = 0; c < rowArr.length; c++) {
              const cell = rowArr[c];
              if (!cell || !cell.shot) continue;
              const mKey = `${tIdx}-${r}-${c}`;
              const pos = this._cellWorldPos(tIdx, r, c);
              const waveY = this._getWaveHeight(pos.x, pos.z);

              let marker = this.boardState.shotMarkers.get(mKey);
              if (!marker) {
                marker = new THREE.Group();
                if (!cell.hit) {
                  const ring = new THREE.Mesh(
                    new THREE.RingGeometry(0.24, 0.34, 18),
                    new THREE.MeshBasicMaterial({ color: 0xe0f2fe, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
                  );
                  ring.rotation.x = -Math.PI / 2;
                  ring.position.y = 0.05;
                  marker.add(ring);

                  const buoy = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), this.mats.buoyWhite);
                  buoy.position.y = 0.14;
                  marker.add(buoy);
                } else {
                  // Scorched blast crater + glowing lava-ember core + volumetric GLSL FBM fire billboard!
                  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.44, 0.1, 14), this.mats.charred);
                  base.position.y = 0.08;
                  marker.add(base);

                  const emberGlow = new THREE.Mesh(
                    new THREE.CircleGeometry(0.32, 16),
                    new THREE.MeshBasicMaterial({
                      map: this.flameSpriteTex,
                      color: 0xff9a2e,
                      transparent: true,
                      depthWrite: false,
                      blending: THREE.AdditiveBlending
                    })
                  );
                  emberGlow.rotation.x = -Math.PI / 2;
                  emberGlow.position.y = 0.14;
                  marker.add(emberGlow);

                  const fireMain = this._createFireBillboard(0.95, r * 3.1 + c * 5.7 + tIdx);
                  fireMain.position.y = 0.1;
                  marker.add(fireMain);

                  // Crossed angled flame tongue visible even from near-top-down angle
                  const fireSub = this._createFireBillboard(0.76, r * 7.3 + c * 2.9 + 11);
                  fireSub.position.y = 0.08;
                  fireSub.rotation.set(-0.55, 0.7, 0);
                  marker.add(fireSub);

                  marker.userData.fireMain = fireMain;
                  marker.userData.fireSub = fireSub;
                  marker.userData.emberGlow = emberGlow;
                }
                this.boardsRoot.add(marker);
                this.boardState.shotMarkers.set(mKey, marker);
              }

              marker.position.set(pos.x, waveY, pos.z);
              if (marker.userData.fireMain) {
                activeFirePositions.push({ x: pos.x, y: waveY + 0.55, z: pos.z, seed: r * 2 + c });
                const fm = marker.userData.fireMain;
                fm.quaternion.copy(this.camera.quaternion);
                fm.material.uniforms.uTime.value = this.motionEnabled ? this.time : this.seaTime + 1.4;
                fm.material.uniforms.uIntensity.value = 1.35 + Math.sin(this.time * 12 + r + c) * 0.18 * this.motionFactor;

                const fs = marker.userData.fireSub;
                fs.material.uniforms.uTime.value = this.motionEnabled ? this.time + 0.4 : this.seaTime + 1.8;

                const egScale = 0.92 + Math.sin(this.time * 9 + c) * 0.12 * this.motionFactor;
                marker.userData.emberGlow.scale.setScalar(egScale);
              }
            }
          }
        });

        // Position up to 4 flickering fire PointLights over active hit fires
        if (this.fireLights) {
          const startIdx = Math.max(0, activeFirePositions.length - this.fireLights.length);
          for (let i = 0; i < this.fireLights.length; i++) {
            const fl = this.fireLights[i];
            const fp = activeFirePositions[startIdx + i];
            if (fp) {
              fl.position.set(fp.x, fp.y, fp.z);
              fl.intensity = 1.65 + Math.sin(this.time * 14 + fp.seed) * 0.4 * this.motionFactor;
            } else {
              fl.intensity = 0;
            }
          }
        }
      }
    }

    _syncPlacementGhost() {
      const isPlacing = this.engine.screen === "placement" && this.engine.subPhase === "placing";
      if (!isPlacing) {
        if (this.ghostGroup) this.ghostGroup.visible = false;
        return;
      }

      const team = this.engine.teams[this.engine.placement.teamIndex];
      let targetRow = null;
      let targetCol = null;
      let orient = this.engine.placement.orientation;
      let shipId = this.engine.placement.selectedShipId;

      if (this.dragState?.dragging) {
        shipId = this.dragState.shipId;
        targetRow = this.dragState.targetRow;
        targetCol = this.dragState.targetCol;
        orient = this.dragState.orientation;
      } else if (this.engine.placement.hoverCell) {
        targetRow = this.engine.placement.hoverCell.row;
        targetCol = this.engine.placement.hoverCell.col;
      }

      const ship = team.ships.find((s) => s.id === shipId);
      if (targetRow === null || !ship || (!this.dragState?.dragging && ship.placed)) {
        if (this.ghostGroup) this.ghostGroup.visible = false;
        return;
      }

      const check = this.engine.canPlaceShip(team.index, ship.id, targetRow, targetCol, orient);
      const gk = `${ship.key}-${ship.length}`;
      if (!this.ghostGroup || this.ghostKey !== gk) {
        if (this.ghostGroup) this.scene.remove(this.ghostGroup);
        this.ghostGroup = this._build3DWarship(ship.key, ship.length, team.index, true);
        this.scene.add(this.ghostGroup);
        this.ghostKey = gk;
      }

      const mat = check.valid ? this.mats.ghostValid : this.mats.ghostInvalid;
      this.ghostGroup.traverse((o) => {
        if (o.isMesh) o.material = mat;
      });

      const orig = this._gridOrigin("active");
      const isH = orient === "H";
      const wx = orig.x + (targetCol + (isH ? ship.length * 0.5 : 0.5)) * CELL;
      const wz = orig.z + (targetRow + (isH ? 0.5 : ship.length * 0.5)) * CELL;

      this.ghostGroup.visible = true;
      this.ghostGroup.position.set(wx, this.dragState?.dragging ? 0.34 : 0.16, wz);
      this.ghostGroup.rotation.set(0, isH ? 0 : -Math.PI / 2, 0);
    }

    _syncTargetIndicators() {
      const isBattleFiring = this.engine.screen === "battle" && this.engine.subPhase === "firing";
      const shooter = this.engine.battle.shooterTeam;

      // Highlight active targetable boards & dim eliminated ones
      Object.entries(this.boardState.grids).forEach(([key, grp]) => {
        const { borderMat, radar, orig, defaultColor } = grp.userData;
        const eliminated = this.engine.screen !== "placement" && this.engine.isTeamEliminated(orig.teamIndex);
        const isTarget = isBattleFiring && orig.teamIndex !== shooter && !eliminated;
        const isPlacement = this.engine.screen === "placement";
        if (eliminated) {
          borderMat.color.setHex(0x475569);
          borderMat.emissive.setHex(0x1e293b);
          borderMat.emissiveIntensity = 0.12;
        } else {
          borderMat.color.setHex(isTarget ? 0xfbbf24 : defaultColor);
          borderMat.emissive.setHex(isTarget ? 0xf59e0b : defaultColor);
          borderMat.emissiveIntensity = isTarget ? 0.85 : 0.4;
        }
        radar.visible = (isTarget || isPlacement) && this.motionFactor > 0.1;
        if (radar.visible) {
          radar.rotation.z = -this.seaTime * 0.75;
        }
      });

      if (isBattleFiring && this.engine.battle.hoverTargetCell) {
        const hc = this.engine.battle.hoverTargetCell;
        const p = this._cellWorldPos(hc.teamIndex, hc.row, hc.col);
        const pulse = 1 + Math.sin(this.seaTime * 5) * 0.05 * this.motionFactor;
        const baseY = this._getWaveHeight(p.x, p.z) + 0.05;
        const ammo = this.engine.battle.ammoType || "single";

        if (ammo !== "single") {
          this.targetReticle.visible = false;
          this.grenadeReticle.visible = true;
          this.grenadeReticle.position.set(p.x, baseY, p.z);
          this.grenadeReticle.scale.set(pulse, 1, pulse);

          const gridSize = this.engine.config.gridSize;
          const targetGrid = this.engine.teams[hc.teamIndex]?.grid;
          const patternOffsets = global.SHOT_PATTERNS?.[ammo] || global.SHOT_PATTERNS.grenade3x3;
          const activeSet = new Set(patternOffsets.map(([dr, dc]) => `${dr},${dc}`));

          this.grenadeReticle.userData.slots.forEach((slot) => {
            const rr = hc.row + slot.dr;
            const cc = hc.col + slot.dc;
            const inPattern = activeSet.has(`${slot.dr},${slot.dc}`);
            const inBounds = rr >= 0 && rr < gridSize && cc >= 0 && cc < gridSize;
            slot.group.visible = inPattern && inBounds;
            if (!slot.group.visible) return;
            const alreadyShot = Boolean(targetGrid?.[rr]?.[cc]?.shot);
            const activeCol = ammo === "grenade3x3" ? 0xf97316 : ammo === "cross5" ? 0x38bdf8 : 0xf59e0b;
            slot.fillMat.color.setHex(alreadyShot ? 0x64748b : slot.isCenter ? 0xef4444 : activeCol);
            slot.fillMat.opacity = alreadyShot ? 0.16 : slot.isCenter ? 0.56 : 0.42;
            slot.rimMat.color.setHex(alreadyShot ? 0x94a3b8 : slot.isCenter ? 0xfef08a : 0xfbbf24);
            slot.rimMat.opacity = alreadyShot ? 0.35 : 0.98;
          });
        } else {
          this.grenadeReticle.visible = false;
          this.targetReticle.visible = true;
          this.targetReticle.position.set(p.x, baseY, p.z);
          this.targetReticle.scale.set(pulse, 1, pulse);
        }
      } else {
        this.targetReticle.visible = false;
        this.grenadeReticle.visible = false;
      }
    }

    // ---------------- FX QUEUE & 3D EFFECTS ----------------
    consumeFxQueue() {
      while (this.engine.fxQueue.length > 0) {
        const ev = this.engine.fxQueue.shift();
        if (ev.type === "projectile") {
          this._spawnProjectile(ev);
        } else if (ev.type === "grenade_blast") {
          this._spawnGrenadeBlastFx(ev);
        } else if (ev.type === "ship_hit") {
          this._spawnShipHitFx(ev.teamIndex, ev.row, ev.col, Boolean(ev.quietCallout));
        } else if (ev.type === "ship_explode") {
          this._spawnShipExplodeFx(ev.teamIndex, ev.ship);
        } else if (ev.type === "miss_splash") {
          this._spawnMissSplashFx(ev.teamIndex, ev.row, ev.col, Boolean(ev.quietCallout));
        }
      }
    }

    _spawnRing(x, z, maxR, colorHex, maxLife = 0.65, delay = 0) {
      const geo = new THREE.RingGeometry(0.18, 0.34, 24);
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.14, z);
      this.fxRoot.add(mesh);
      this.rings.push({ mesh, maxR, life: -delay, maxLife });
    }

    _spawnProjectile(ev) {
      const target = this._cellWorldPos(ev.toTeam, ev.row, ev.col);
      const flagship = this.boardState.flagships[ev.fromTeam];
      let startX;
      let startZ;

      if (flagship) {
        // Aim flagship turret directly at target from its live patrol coordinate and trigger recoil + muzzle blast!
        const sx = flagship.group.position.x;
        const sz = flagship.group.position.z;
        const dx = target.x - sx;
        const dz = target.z - sz;
        const worldAngle = Math.atan2(-dz, dx);
        flagship.turretAimYaw = worldAngle - flagship.group.rotation.y;
        flagship.recoil = 1.0;

        startX = sx + Math.cos(worldAngle) * 0.9;
        startZ = sz - Math.sin(worldAngle) * 0.9;

        // Muzzle fireball + cannon smoke burst from flagship barrel!
        this._spawnRing(startX, startZ, 1.85, 0xfef08a, 0.36);
        this._spawnRing(startX, startZ, 1.25, 0xf97316, 0.28);
        for (let i = 0; i < 22; i++) {
          const spread = (Math.random() - 0.5) * 0.65;
          const spd = 2.4 + Math.random() * 3.8;
          this._spawnParticle({
            x: startX,
            y: 0.72,
            z: startZ,
            vx: Math.cos(worldAngle + spread) * spd,
            vy: 0.9 + Math.random() * 1.8,
            vz: -Math.sin(worldAngle + spread) * spd,
            gravity: 1.8,
            scale: 1.0 + Math.random() * 0.9,
            maxLife: 0.42 + Math.random() * 0.25,
            color: i < 10 ? 0xfde047 : i < 16 ? 0xf97316 : 0xe2e8f0
          });
        }
      } else {
        const fromOrigin = this._gridOrigin(this._gridKeyForTeam(ev.fromTeam));
        startX = fromOrigin.x + fromOrigin.span * 0.5;
        startZ = fromOrigin.z + fromOrigin.span * 0.5;
      }

      // Sculpted 3D Missile or 3x3 Heavy Cluster Grenade Pod
      const shellGrp = new THREE.Group();
      if (ev.isGrenade) {
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), this.mats.stealth);
        shellGrp.add(core);
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.1, 12), this.mats.ember);
        shellGrp.add(band);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.18, 8), this.mats.yellowStripe);
        cap.position.y = 0.26;
        shellGrp.add(cap);
        const aura = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.42, 16), this.mats.flame);
        shellGrp.add(aura);
        shellGrp.scale.set(1.25, 1.25, 1.25);
      } else {
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.55, 8), this.mats.steelBright);
        body.rotation.x = Math.PI / 2;
        shellGrp.add(body);

        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.26, 8), this.mats.ember);
        nose.rotation.x = Math.PI / 2;
        nose.position.z = 0.38;
        shellGrp.add(nose);

        const thruster = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.36, 7), this.mats.flame);
        thruster.rotation.x = -Math.PI / 2;
        thruster.position.z = -0.38;
        shellGrp.add(thruster);
      }

      shellGrp.position.set(startX, 0.75, startZ);
      this.fxRoot.add(shellGrp);

      const lockInner = ev.isGrenade ? CELL * 1.35 : 0.35;
      const lockOuter = ev.isGrenade ? CELL * 1.56 : 0.48;
      const lockMesh = new THREE.Mesh(
        new THREE.RingGeometry(lockInner, lockOuter, ev.isGrenade ? 32 : 22),
        new THREE.MeshBasicMaterial({
          color: ev.isGrenade ? 0xf97316 : 0xfde047,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide
        })
      );
      lockMesh.rotation.x = -Math.PI / 2;
      lockMesh.position.set(target.x, 0.14, target.z);
      this.fxRoot.add(lockMesh);

      this.projectiles.push({
        mesh: shellGrp,
        lockMesh,
        startX,
        startZ,
        endX: target.x,
        endZ: target.z,
        elapsed: 0,
        duration: ev.duration || 0.6,
        isGrenade: Boolean(ev.isGrenade),
        team: ev.fromTeam
      });
    }

    _spawnGrenadeBlastFx(ev) {
      const p = this._cellWorldPos(ev.teamIndex, ev.row, ev.col);
      this.shakeMag = Math.max(this.shakeMag, 0.55);
      this._spawnRing(p.x, p.z, 4.2, 0xfde047, 0.85);
      this._spawnRing(p.x, p.z, 3.1, 0xf97316, 0.68, 0.06);

      for (let i = 0; i < 36; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 1.6 + Math.random() * 4.2;
        this._spawnParticle({
          kind: "fire",
          x: p.x + (Math.random() - 0.5) * 0.5,
          y: 0.32,
          z: p.z + (Math.random() - 0.5) * 0.5,
          vx: Math.cos(ang) * spd,
          vy: 2.0 + Math.random() * 4.0,
          vz: Math.sin(ang) * spd,
          gravity: 2.5,
          drag: 0.94,
          scale: 2.0 + Math.random() * 2.0,
          grow: 1.5,
          maxLife: 0.65 + Math.random() * 0.35,
          color: i < 14 ? 0xffffff : i < 25 ? 0xfde047 : 0xf97316
        });
      }

      for (let i = 0; i < 24; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 1.2 + Math.random() * 3.0;
        this._spawnParticle({
          kind: "smoke",
          x: p.x + (Math.random() - 0.5) * 0.6,
          y: 0.4,
          z: p.z + (Math.random() - 0.5) * 0.6,
          vx: Math.cos(ang) * spd,
          vy: 1.8 + Math.random() * 2.4,
          vz: Math.sin(ang) * spd,
          gravity: -0.5,
          drag: 0.95,
          scale: 2.1 + Math.random() * 1.5,
          grow: 2.0,
          maxLife: 1.0 + Math.random() * 0.45,
          color: i % 2 === 0 ? 0x1e293b : 0x64748b
        });
      }

      for (let d = 0; d < 18; d++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 2.2 + Math.random() * 4.5;
        this._spawnParticle({
          kind: "debris",
          x: p.x,
          y: 0.3,
          z: p.z,
          vx: Math.cos(ang) * spd,
          vy: 4.0 + Math.random() * 4.5,
          vz: Math.sin(ang) * spd,
          gravity: 13.0,
          drag: 0.99,
          scale: 0.9 + Math.random() * 0.7,
          grow: 0,
          maxLife: 0.8 + Math.random() * 0.3,
          color: d % 2 === 0 ? 0x334155 : 0xfde047
        });
      }

      const label =
        ev.ammoType === "cross5"
          ? "PHÁO CHỮ THẬP!"
          : ev.ammoType === "quad2x2"
            ? "BOM CHÙM 2×2!"
            : "LỰU ĐẠN 3×3!";
      this._spawnCallout(p.x, 1.8, p.z, label, "#fde047", 1.35, true);
    }

    _spawnMissSplashFx(teamIndex, row, col, quietCallout = false) {
      const p = this._cellWorldPos(teamIndex, row, col);
      this._spawnRing(p.x, p.z, 1.35, 0xe0f2fe, 0.55);
      this._spawnRing(p.x, p.z, 1.85, 0x38bdf8, 0.72, 0.08);

      for (let i = 0; i < (quietCallout ? 10 : 24); i++) {
        this._spawnParticle({
          x: p.x + (Math.random() - 0.5) * 0.25,
          y: 0.15,
          z: p.z + (Math.random() - 0.5) * 0.25,
          vx: (Math.random() - 0.5) * 2.6,
          vy: 3.5 + Math.random() * 4.0,
          vz: (Math.random() - 0.5) * 2.6,
          gravity: 13.5,
          scale: 0.9 + Math.random() * 0.8,
          maxLife: 0.55 + Math.random() * 0.2,
          color: i % 2 === 0 ? 0xffffff : 0x7dd3fc
        });
      }

      if (!quietCallout) {
        this._spawnCallout(p.x, 1.1, p.z, "TRƯỢT!", "#bae6fd", 0.85);
      }
    }

    _spawnShipHitFx(teamIndex, row, col, quietCallout = false) {
      const p = this._cellWorldPos(teamIndex, row, col);
      this.shakeMag = Math.max(this.shakeMag, 0.22);
      this._spawnRing(p.x, p.z, 1.75, 0xfb923c, 0.58);
      this._spawnRing(p.x, p.z, 1.2, 0xfef08a, 0.42, 0.05);

      // 3D "Chạy thuyền" burning rushing warship with volumetric GLSL fire!
      const dir = teamIndex === 1 ? -1 : 1;
      const runnerGrp = this._build3DWarship("destroyer", 1.5, teamIndex, false);
      runnerGrp.scale.set(0.85, 0.85, 0.85);
      const fireMesh = this._createFireBillboard(0.9, Math.random() * 10);
      fireMesh.position.set(0, 0.28, 0);
      runnerGrp.add(fireMesh);
      runnerGrp.position.set(p.x - dir * 1.1, 0.12, p.z);
      runnerGrp.rotation.y = dir > 0 ? 0 : Math.PI;
      this.fxRoot.add(runnerGrp);

      this.runners.push({
        mesh: runnerGrp,
        fireMesh,
        dir,
        speed: 3.1,
        life: 0,
        maxLife: 1.25
      });

      // Soft volumetric fireball burst + billowing smoke plume
      for (let i = 0; i < 20; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.7 + Math.random() * 2.4;
        this._spawnParticle({
          kind: "fire",
          x: p.x + (Math.random() - 0.5) * 0.2,
          y: 0.28,
          z: p.z + (Math.random() - 0.5) * 0.2,
          vx: Math.cos(ang) * spd,
          vy: 1.4 + Math.random() * 2.6,
          vz: Math.sin(ang) * spd,
          gravity: 2.2,
          drag: 0.94,
          scale: 1.4 + Math.random() * 1.4,
          grow: 0.8,
          maxLife: 0.52 + Math.random() * 0.3,
          color: i < 10 ? 0xfff3c4 : 0xff9a3c
        });
      }
      for (let i = 0; i < 14; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.5 + Math.random() * 1.6;
        this._spawnParticle({
          kind: "smoke",
          x: p.x,
          y: 0.35,
          z: p.z,
          vx: Math.cos(ang) * spd,
          vy: 1.3 + Math.random() * 1.8,
          vz: Math.sin(ang) * spd,
          gravity: -0.6,
          drag: 0.95,
          scale: 1.6 + Math.random() * 1.2,
          grow: 1.8,
          maxLife: 0.9 + Math.random() * 0.4,
          color: i % 2 === 0 ? 0x334155 : 0x64748b
        });
      }

      if (!quietCallout) {
        this._spawnCallout(p.x, 1.3, p.z, "TRÚNG TÀU!", "#fde047", 1.05);
      }
    }

    _spawnShipExplodeFx(teamIndex, ship) {
      this.shakeMag = 0.45;
      let avgX = 0;
      let avgZ = 0;

      ship.cells.forEach((cell, idx) => {
        const p = this._cellWorldPos(teamIndex, cell.row, cell.col);
        avgX += p.x;
        avgZ += p.z;
        const delay = idx * 0.095;

        this._spawnRing(p.x, p.z, 2.5, idx % 2 === 0 ? 0xfde047 : 0xef4444, 0.85, delay);
        this._spawnRing(p.x, p.z, 1.75, 0xfb923c, 0.65, delay + 0.06);

        // Volumetric additive fireball eruption
        for (let i = 0; i < 18; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 0.6 + Math.random() * 2.8;
          this._spawnParticle({
            kind: "fire",
            x: p.x + (Math.random() - 0.5) * 0.25,
            y: 0.28,
            z: p.z + (Math.random() - 0.5) * 0.25,
            vx: Math.cos(ang) * spd,
            vy: 1.6 + Math.random() * 3.4,
            vz: Math.sin(ang) * spd,
            gravity: 2.0,
            drag: 0.93,
            scale: 1.8 + Math.random() * 1.8,
            grow: 1.4,
            delay,
            maxLife: 0.62 + Math.random() * 0.38,
            color: i < 7 ? 0xffffff : i < 13 ? 0xffb347 : 0xff5a1f
          });
        }

        // Billowing dark explosion smoke cloud
        for (let i = 0; i < 12; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 0.5 + Math.random() * 2.0;
          this._spawnParticle({
            kind: "smoke",
            x: p.x,
            y: 0.42,
            z: p.z,
            vx: Math.cos(ang) * spd,
            vy: 1.5 + Math.random() * 2.2,
            vz: Math.sin(ang) * spd,
            gravity: -0.7,
            drag: 0.94,
            scale: 2.0 + Math.random() * 1.6,
            grow: 2.2,
            delay: delay + 0.06,
            maxLife: 1.05 + Math.random() * 0.5,
            color: i % 2 === 0 ? 0x1e293b : 0x475569
          });
        }

        // Spinning steel hull shrapnel fragments
        for (let d = 0; d < 6; d++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1.8 + Math.random() * 4.4;
          this._spawnParticle({
            kind: "debris",
            x: p.x,
            y: 0.3,
            z: p.z,
            vx: Math.cos(ang) * spd,
            vy: 3.6 + Math.random() * 4.8,
            vz: Math.sin(ang) * spd,
            gravity: 13.0,
            drag: 0.99,
            scale: 0.9 + Math.random() * 0.7,
            grow: 0,
            delay,
            maxLife: 0.8 + Math.random() * 0.35,
            color: d % 2 === 0 ? 0x334155 : 0xf97316
          });
        }
      });

      if (ship.cells.length > 0) {
        avgX /= ship.cells.length;
        avgZ /= ship.cells.length;
        this._spawnCallout(avgX, 1.65, avgZ, "NỔ TÀU!", "#fde047", 1.5, true);
      }
    }

    _spawnFireworkBurst() {
      const wx = (Math.random() - 0.5) * 18;
      const wy = 4.2 + Math.random() * 3.5;
      const wz = -4 + Math.random() * 6;
      const winCol = this.engine.winner === 1 ? 0xfb7185 : 0x38bdf8;
      const cols = [winCol, 0xfde047, 0xffffff, 0xfb923c];
      const mainCol = cols[Math.floor(Math.random() * cols.length)];

      for (let i = 0; i < 22; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.random() * Math.PI;
        const spd = 2.0 + Math.random() * 3.4;
        this._spawnParticle({
          x: wx,
          y: wy,
          z: wz,
          vx: Math.sin(phi) * Math.cos(theta) * spd,
          vy: Math.cos(phi) * spd + 1.2,
          vz: Math.sin(phi) * Math.sin(theta) * spd,
          gravity: 4.5,
          scale: 1.1,
          maxLife: 0.85 + Math.random() * 0.35,
          color: i % 3 === 0 ? 0xfef08a : mainCol
        });
      }
    }

    _spawnCallout(wx, wy, wz, text, colorCss, maxLife = 1.0, big = false) {
      const cw = big ? 480 : 320;
      const c = document.createElement("canvas");
      c.width = cw;
      c.height = 96;
      const ctx = c.getContext("2d");
      ctx.font = big ? '800 46px "Be Vietnam Pro", sans-serif' : '800 36px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 10;
      ctx.strokeStyle = "rgba(4, 15, 30, 0.94)";
      ctx.strokeText(text, cw * 0.5, 48);
      ctx.fillStyle = colorCss;
      ctx.fillText(text, cw * 0.5, 48);

      const tex = new THREE.CanvasTexture(c);
      if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      else if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
      const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.position.set(wx, wy, wz);
      sprite.scale.set(big ? 4.8 : 2.7, big ? 1.05 : 0.82, 1);
      this.fxRoot.add(sprite);

      this.callouts.push({ sprite, tex, life: 0, maxLife });
    }

    update(dt) {
      this.time += dt;
      if (this.motionEnabled) {
        this.seaTime += dt;
        this.motionFactor = Math.min(1.0, this.motionFactor + dt * 3.5);
      } else {
        this.motionFactor = Math.max(0.0, this.motionFactor - dt * 3.5);
      }
      this._rebuildBoardsIfNeeded();
      this.consumeFxQueue();
      this._updateOceanWaves();
      this._syncShipsAndMarkers();
      this._syncPlacementGhost();
      this._syncTargetIndicators();

      // Smooth damped camera transition
      const lerpAlpha = 1 - Math.exp(-6.5 * dt);
      this.camPos.lerp(this.targetCamPos, lerpAlpha);
      this.camLook.lerp(this.targetCamLook, lerpAlpha);

      if (this.shakeMag > 0.005) {
        this.shakeMag = Math.max(0, this.shakeMag - dt * 1.1);
        const shakeScale = this.motionEnabled ? 1.0 : 0.25;
        this.camera.position.set(
          this.camPos.x + (Math.random() - 0.5) * this.shakeMag * shakeScale,
          this.camPos.y + (Math.random() - 0.5) * this.shakeMag * shakeScale,
          this.camPos.z + (Math.random() - 0.5) * this.shakeMag * shakeScale
        );
      } else {
        this.camera.position.copy(this.camPos);
      }
      this.camera.lookAt(this.camLook);

      if (this.engine.screen === "victory" && this.motionEnabled) {
        this.fireworkCooldown -= dt;
        if (this.fireworkCooldown <= 0) {
          this._spawnFireworkBurst();
          this.fireworkCooldown = 0.65;
        }
      }

      // Ambient smoke rising from damaged cells (only when motion enabled)
      if (this.engine.screen === "battle" && this.motionEnabled) {
        this.engine.getActiveTeamIndices().forEach((tIdx) => {
          const team = this.engine.teams[tIdx];
          if (!team || !Array.isArray(team.grid)) return;
          const smokeRate = team.grid.length >= 16 ? 0.65 : 1.8;
          for (let r = 0; r < team.grid.length; r++) {
            const rowArr = team.grid[r];
            if (!Array.isArray(rowArr)) continue;
            for (let c = 0; c < rowArr.length; c++) {
              const cell = rowArr[c];
              if (cell && cell.shot && cell.hit && Math.random() < dt * smokeRate) {
                const pos = this._cellWorldPos(tIdx, r, c);
                this._spawnParticle({
                  x: pos.x + (Math.random() - 0.5) * 0.3,
                  y: 0.45,
                  z: pos.z + (Math.random() - 0.5) * 0.3,
                  vx: 0.2 + (Math.random() - 0.5) * 0.25,
                  vy: 1.0 + Math.random() * 0.6,
                  vz: (Math.random() - 0.5) * 0.25,
                  gravity: -0.2,
                  scale: 0.7 + Math.random() * 0.45,
                  maxLife: 0.7,
                  color: Math.random() < 0.35 ? 0xf97316 : 0x94a3b8
                });
              }
            }
          }
        });
      }

      // Update Escort Firing Flagships (gentle patrol cruise, wave bob, live turret aiming, rotating radar & stern wakes)
      if (this.boardState.mode === "battle") {
        const isFiring = this.engine.screen === "battle" && this.engine.subPhase === "firing";
        const activeShooter = this.engine.battle.shooterTeam;
        const hoverCell = this.engine.battle.hoverTargetCell;

        this.engine.getActiveTeamIndices().forEach((tIdx) => {
          const fs = this.boardState.flagships[tIdx];
          if (!fs) return;
          const eliminated = this.engine.isTeamEliminated(tIdx);
          fs.group.visible = !eliminated;
          if (eliminated) return;

          const phase = this.seaTime * 0.42 + (tIdx - 1) * Math.PI * 0.55;
          const patrolOffset = Math.sin(phase) * fs.patrolRange;
          const swayOffset = Math.cos(phase * 2.0) * 0.18 * this.motionFactor;
          const patrolX = fs.baseX + (fs.patrolAxis === "z" ? swayOffset : patrolOffset);
          const patrolZ = fs.baseZ + (fs.patrolAxis === "z" ? patrolOffset : swayOffset);
          const waveY = this._getWaveHeight(patrolX, patrolZ) + 0.08;
          fs.recoil = Math.max(0, fs.recoil - dt * 3.2);

          if (isFiring && activeShooter === tIdx && hoverCell) {
            const tp = this._cellWorldPos(hoverCell.teamIndex, hoverCell.row, hoverCell.col);
            const ang = Math.atan2(-(tp.z - patrolZ), tp.x - patrolX);
            fs.turretAimYaw = ang - fs.baseYaw;
          }

          const recoilShift = Math.sin(fs.recoil * Math.PI) * 0.25;
          const isLeftTeam = tIdx <= Math.ceil(this.boardState.teamCount / 2);
          const recoilRoll = Math.sin(fs.recoil * Math.PI) * 0.16 * (isLeftTeam ? -1 : 1);
          const headingSway = Math.cos(phase) * 0.1 * this.motionFactor;
          const curYaw = fs.baseYaw + headingSway;
          fs.group.position.set(
            patrolX + (isLeftTeam ? -recoilShift : recoilShift),
            waveY + 0.03,
            patrolZ
          );
          fs.group.rotation.set(
            Math.cos(this.seaTime * 0.95 + tIdx) * 0.018 * this.motionFactor,
            curYaw,
            recoilRoll + Math.sin(this.seaTime * 1.1 + tIdx) * 0.015 * this.motionFactor
          );

          if (fs.group.userData.turrets) {
            fs.group.userData.turrets.forEach((turret) => {
              turret.rotation.y += (fs.turretAimYaw - turret.rotation.y) * Math.min(1, dt * 12);
            });
          }
          if (fs.group.userData.radarMast) {
            fs.group.userData.radarMast.rotation.y = this.seaTime * 2.6;
          }

          // Subtle cruising stern wake foam
          if (this.motionEnabled && Math.random() < dt * 7.5) {
            const sternDist = 1.45;
            this._spawnParticle({
              kind: "smoke",
              x: fs.group.position.x - Math.cos(curYaw) * sternDist + (Math.random() - 0.5) * 0.18,
              y: 0.04,
              z: fs.group.position.z + Math.sin(curYaw) * sternDist + (Math.random() - 0.5) * 0.18,
              vx: (Math.random() - 0.5) * 0.25,
              vy: 0.14,
              vz: (Math.random() - 0.5) * 0.25,
              gravity: 0.1,
              scale: 0.45,
              grow: 1.25,
              maxLife: 0.55,
              color: 0xe0f2fe
            });
          }
        });
      }

      // Spin intact warship radar masts on boards
      this.boardState.shipMeshes.forEach((entry) => {
        if (!entry.sunk && entry.group.userData.radarMast) {
          entry.group.userData.radarMast.rotation.y = this.seaTime * 2.1;
        }
      });

      // Animate channel buoys, lighthouse searchlight beams, and gliding seagulls
      this.boardState.buoys.forEach((b) => {
        const by = this._getWaveHeight(b.baseX, b.baseZ) + 0.03;
        b.group.position.set(b.baseX, by, b.baseZ);
        b.group.rotation.set(
          Math.sin(this.seaTime * 1.3 + b.phase) * 0.06 * this.motionFactor,
          this.seaTime * 0.25,
          Math.cos(this.seaTime * 1.1 + b.phase) * 0.06 * this.motionFactor
        );
        const ripS = 0.9 + ((Math.sin(this.seaTime * 2.0 + b.phase) + 1) * 0.25) * this.motionFactor;
        b.ripple.scale.set(ripS, ripS, 1);
      });

      this.boardState.lighthouses.forEach((lh) => {
        lh.lanternGrp.rotation.y = lh.baseYaw + Math.sin(this.seaTime * 0.85 + lh.phase) * 0.65;
      });

      this.boardState.gulls.forEach((g) => {
        const ang = this.seaTime * g.speed + g.phase;
        const gx = Math.cos(ang) * g.radiusX;
        const gz = g.centerZ + Math.sin(ang) * g.radiusZ;
        const gy = g.altitude + Math.sin(this.seaTime * 1.8 + g.phase) * 0.18 * this.motionFactor;
        g.group.position.set(gx, gy, gz);
        g.group.rotation.y = Math.atan2(-Math.sin(ang) * g.radiusX, Math.cos(ang) * g.radiusZ);
        const flap = 0.24 + Math.sin(this.seaTime * 6.5 + g.phase) * 0.24 * this.motionFactor;
        g.leftWing.rotation.z = flap;
        g.rightWing.rotation.z = -flap;
      });

      // Projectiles update (3D missile or tumbling heavy cluster grenade oriented along parabolic trajectory!)
      this.projectiles = this.projectiles.filter((p) => {
        p.elapsed += dt;
        const t = Math.min(1, p.elapsed / p.duration);
        const arcH = p.isGrenade ? 5.2 : 4.2;
        const arcY = Math.sin(t * Math.PI) * arcH + 0.65;
        const px = p.startX + (p.endX - p.startX) * t;
        const pz = p.startZ + (p.endZ - p.startZ) * t;
        p.mesh.position.set(px, arcY, pz);

        if (p.isGrenade) {
          p.mesh.rotation.x += dt * 7.5;
          p.mesh.rotation.z += dt * 5.2;
        } else {
          // Aim shell tangent toward next parabolic point
          const nextT = Math.min(1, t + 0.03);
          const nArcY = Math.sin(nextT * Math.PI) * arcH + 0.65;
          const npx = p.startX + (p.endX - p.startX) * nextT;
          const npz = p.startZ + (p.endZ - p.startZ) * nextT;
          p.mesh.lookAt(npx, nArcY, npz);
        }

        const lockScale = Math.max(0.45, 1.4 - t * 0.95);
        p.lockMesh.scale.set(lockScale, lockScale, 1);

        const sparks = p.isGrenade ? 3 : 2;
        for (let s = 0; s < sparks; s++) {
          this._spawnParticle({
            x: px + (Math.random() - 0.5) * 0.18,
            y: arcY + (Math.random() - 0.5) * 0.18,
            z: pz + (Math.random() - 0.5) * 0.18,
            vx: (Math.random() - 0.5) * 0.7,
            vy: (Math.random() - 0.5) * 0.5,
            vz: (Math.random() - 0.5) * 0.7,
            gravity: -0.3,
            scale: p.isGrenade ? 1.25 : s === 0 ? 0.95 : 0.7,
            maxLife: p.isGrenade ? 0.45 : 0.34,
            color: s === 0 ? 0xfde047 : 0xf97316
          });
        }

        if (p.elapsed >= p.duration) {
          this.fxRoot.remove(p.mesh);
          this.fxRoot.remove(p.lockMesh);
          p.mesh.traverse((o) => {
            if (o.isMesh) o.geometry.dispose();
          });
          p.lockMesh.geometry.dispose();
          p.lockMesh.material.dispose();
          return false;
        }
        return true;
      });

      // Rings update
      this.rings = this.rings.filter((r) => {
        r.life += dt;
        if (r.life < 0) {
          r.mesh.visible = false;
          return true;
        }
        r.mesh.visible = true;
        const p = r.life / r.maxLife;
        const s = 0.5 + p * r.maxR * 2.5;
        r.mesh.scale.set(s, s, 1);
        r.mesh.material.opacity = Math.max(0, 0.9 * (1 - p));
        if (r.life >= r.maxLife) {
          this.fxRoot.remove(r.mesh);
          r.mesh.geometry.dispose();
          r.mesh.material.dispose();
          return false;
        }
        return true;
      });

      // 3D "Chạy thuyền" runners update
      this.runners = this.runners.filter((sr) => {
        sr.life += dt;
        const p = sr.life / sr.maxLife;
        sr.mesh.position.x += sr.dir * sr.speed * dt;
        sr.mesh.position.y = this._getWaveHeight(sr.mesh.position.x, sr.mesh.position.z) + 0.08 + Math.sin(sr.life * 20) * 0.08;
        sr.mesh.rotation.z = Math.sin(sr.life * 16) * 0.14;

        if (sr.fireMesh) {
          sr.fireMesh.quaternion.copy(this.camera.quaternion);
          sr.fireMesh.material.uniforms.uTime.value = this.time;
        }

        if (Math.random() < dt * 28) {
          this._spawnParticle({
            kind: Math.random() < 0.5 ? "fire" : "smoke",
            x: sr.mesh.position.x - sr.dir * 0.55,
            y: 0.28,
            z: sr.mesh.position.z + (Math.random() - 0.5) * 0.25,
            vx: -sr.dir * (1.0 + Math.random() * 1.2),
            vy: 0.9 + Math.random() * 0.8,
            vz: (Math.random() - 0.5) * 0.8,
            gravity: 1.5,
            scale: 1.0,
            grow: 0.8,
            maxLife: 0.42,
            color: Math.random() < 0.5 ? 0xff9a3c : 0xe0f2fe
          });
        }

        if (p >= 1) {
          if (sr.fireMesh) sr.fireMesh.material.dispose();
          this.fxRoot.remove(sr.mesh);
          return false;
        }
        return true;
      });

      // Update 3 GPU InstancedMesh particle pools (Billboard Fireballs, Volumetric Smoke, & 3D Shrapnel!)
      const updatePool = (mesh, pool, count, isBillboard) => {
        let dirty = false;
        for (let i = 0; i < count; i++) {
          const pt = pool[i];
          if (!pt.active) continue;
          pt.life += dt;
          if (pt.life < 0) continue;
          if (pt.life >= pt.maxLife) {
            pt.active = false;
            this._dummy.scale.set(0, 0, 0);
            this._dummy.updateMatrix();
            mesh.setMatrixAt(i, this._dummy.matrix);
            dirty = true;
            continue;
          }
          pt.vx *= pt.drag;
          pt.vz *= pt.drag;
          pt.x += pt.vx * dt;
          pt.y += pt.vy * dt;
          pt.z += pt.vz * dt;
          pt.vy -= pt.gravity * dt;
          pt.rotX += pt.vRot * dt;
          pt.rotY += pt.vRot * dt;
          pt.rotZ += pt.vRot * dt * 0.4;

          const p = pt.life / pt.maxLife;
          const fadeOut = isBillboard ? Math.sin(Math.min(1, p) * Math.PI) * (1 - p * 0.35) : 1 - p;
          const sc = Math.max(0.01, (pt.scale + pt.grow * p) * Math.max(0.08, fadeOut));

          this._dummy.position.set(pt.x, pt.y, pt.z);
          if (isBillboard) {
            this._dummy.quaternion.copy(this.camera.quaternion);
            this._dummy.rotateZ(pt.rotZ);
          } else {
            this._dummy.rotation.set(pt.rotX, pt.rotY, pt.rotZ);
          }
          this._dummy.scale.set(sc, sc, sc);
          this._dummy.updateMatrix();
          mesh.setMatrixAt(i, this._dummy.matrix);
          mesh.setColorAt(i, pt.color);
          dirty = true;
        }
        if (dirty) {
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
      };

      updatePool(this.fireMesh, this.firePool, this.firePoolSize, true);
      updatePool(this.smokeMesh, this.smokePool, this.smokePoolSize, true);
      updatePool(this.debrisMesh, this.debrisPool, this.debrisPoolSize, false);

      // Floating callout sprites
      this.callouts = this.callouts.filter((co) => {
        co.life += dt;
        co.sprite.position.y += dt * 1.15;
        const p = co.life / co.maxLife;
        co.sprite.material.opacity = p < 0.2 ? p / 0.2 : Math.max(0, 1 - (p - 0.2) / 0.8);
        if (co.life >= co.maxLife) {
          this.fxRoot.remove(co.sprite);
          co.sprite.material.dispose();
          co.tex.dispose();
          return false;
        }
        return true;
      });
    }

    render() {
      this._syncLayoutMetrics();
      this.renderer.render(this.scene, this.camera);
    }
  }

  global.ThreeNavalArena = ThreeNavalArena;
})(window);

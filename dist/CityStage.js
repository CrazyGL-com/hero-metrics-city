import { jsx as _jsx } from "react/jsx-runtime";
import * as React from 'react';
import * as THREE from 'three';
import { useHeroAnimationFrame, useHeroAssetGate } from '@crazygl/core';
/* ── Halo plane shader ────────────────────────────────────────────────
   Soft additive radial halo behind the dashboard. depthWrite:false,
   Additive. Cheaper than real bloom.

   Coordinate spaces:
     vUv       — [0..1] plane UV (centered at 0.5,0.5)
*/
const HALO_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const HALO_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 u_color;
uniform float u_strength;
void main() {
	// Centered radius in [0..~0.707]; we normalize so r=1 is the plane edge.
	vec2 p = (vUv - 0.5) * 2.0;
	float d = length(p);
	// Pure Gaussian falloff — sigma chosen so alpha is effectively zero
	// (< 1e-3) well before d reaches the geometric edge (d=1.0). With
	// exp(-d^2 * 6.0) we hit exp(-6) ≈ 0.0025 at d=1.0, and a hard
	// smoothstep cutoff from d=0.85→1.0 guarantees ABSOLUTE zero at the
	// rectangular border — no seam can ever render there, even if the
	// dashboard's plane happens to clip through.
	float gauss = exp(-(d * d) * 6.0);
	float edgeKill = smoothstep(1.0, 0.85, d);
	float a = gauss * edgeKill * u_strength;
	gl_FragColor = vec4(u_color * a * 1.4, a * 0.7);
}
`;
/* Warm the browser HTTP cache for a screenshot URL as early as possible.
   Called during render (before the WebGL-init / city-build effects run) so
   the image download overlaps three.js context creation and the heavy
   per-instance geometry build instead of starting only once the texture
   effect fires. Idempotent and keyed by URL. */
const preloadedScreens = new Set();
function preloadScreenshot(url) {
    if (!url || preloadedScreens.has(url) || typeof Image === 'undefined')
        return;
    preloadedScreens.add(url);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
}
/* Deterministic value-noise on a 2D lattice — used to build a hilly
   skyline. Reference: standard value-noise (Perlin-style) with cubic
   smoothstep interpolation. */
function hash21(x, y) {
    let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
}
function vnoise2(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash21(xi, yi);
    const b = hash21(xi + 1, yi);
    const c = hash21(xi, yi + 1);
    const d = hash21(xi + 1, yi + 1);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function fbm2(x, y) {
    let v = 0;
    let amp = 0.55;
    let freq = 1.0;
    for (let i = 0; i < 3; i++) {
        v += amp * vnoise2(x * freq, y * freq);
        freq *= 2.03;
        amp *= 0.55;
    }
    return v;
}
/* Build a CanvasTexture for the ground — a very faint dark grid. */
function makeGroundTexture(color) {
    const W = 1024;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = W;
    const ctx = c.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, W);
    ctx.strokeStyle = 'rgba(120, 140, 180, 0.08)';
    ctx.lineWidth = 1;
    const step = 32;
    for (let x = 0; x <= W; x += step) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, W);
        ctx.stroke();
    }
    for (let y = 0; y <= W; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(W, y + 0.5);
        ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 8);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
}
export default function CityStage(props) {
    const { rootRef, size, input, seed, reducedMotion, screenshot, screenshotX, screenshotY, screenshotZ, screenshotScale, screenshotTilt, screenEmissive, towerCount, towerSpacing, towerWidth, heightVariation, centerBoost, animSpeed, animAmplitude, lowColor, highColor, topGlow, fogDensity, fogColor, groundColor, cameraPitch, cameraDistance, cameraHeight, parallaxStrength, } = props;
    // Kick off the screenshot download immediately on first render so its
    // network fetch overlaps WebGL init + the city geometry build below,
    // rather than starting only when the texture-load effect runs.
    preloadScreenshot(screenshot);
    // Hold the hero "not ready" until the dashboard screenshot texture has
    // settled. It loads via THREE.TextureLoader into a GL texture — off-DOM,
    // so the wrapper can't observe it automatically.
    const [assetReady, setAssetReady] = React.useState(false);
    useHeroAssetGate(assetReady);
    const canvasRef = React.useRef(null);
    const [sceneEpoch, setSceneEpoch] = React.useState(0);
    const stateRef = React.useRef({
        renderer: null,
        scene: null,
        camera: null,
        bodyMesh: null,
        capMesh: null,
        bodyMat: null,
        capMat: null,
        // Per-instance data
        count: 0,
        gridN: 0,
        baseHeights: null,
        phases: null,
        periods: null,
        gridX: null, // world X
        gridZ: null, // world Z
        rank: null, // 0..1 by base height
        // Dashboard
        screenMesh: null,
        screenMat: null,
        screenTex: null,
        screenAspect: 16 / 9,
        haloMesh: null,
        haloMat: null,
        // Ground
        groundMesh: null,
        groundTex: null,
        // Camera state
        camOff: { x: 0, y: 0 },
        // Helpers (allocate once)
        _m4: new THREE.Matrix4(),
        _pos: new THREE.Vector3(),
        _scl: new THREE.Vector3(),
        _quat: new THREE.Quaternion(),
        _col: new THREE.Color(),
        _low: new THREE.Color(),
        _high: new THREE.Color(),
        // keys
        screenshotKey: '',
        cityKey: '',
    });
    /* ── Init scene (one-time) ──────────────────────────────────────── */
    React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas)
            return;
        const state = stateRef.current;
        const renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: true,
            alpha: true,
            premultipliedAlpha: false,
            powerPreference: 'high-performance',
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;
        renderer.setClearColor(0x000000, 0);
        state.renderer = renderer;
        const scene = new THREE.Scene();
        scene.background = null;
        // FogExp2: true distance fade (atmospheric perspective). Density set
        // from prop later — but seed with current value so the first frame
        // already shows it.
        scene.fog = new THREE.FogExp2(new THREE.Color(fogColor).getHex(), fogDensity);
        state.scene = scene;
        const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.05, 80);
        state.camera = camera;
        // Lights — a key light from above + a cool fill so tower side faces
        // don't fully crush to black. Towers must read as architecture, not
        // silhouettes.
        const amb = new THREE.AmbientLight(0x1a2240, 0.85);
        scene.add(amb);
        const hemi = new THREE.HemisphereLight(0x4a6098, 0x07090f, 1.0);
        scene.add(hemi);
        const key = new THREE.DirectionalLight(0xffd8a8, 1.4);
        key.position.set(5, 8, 4);
        scene.add(key);
        const fill = new THREE.DirectionalLight(0x6a8cd0, 0.7);
        fill.position.set(-5, 4, -3);
        scene.add(fill);
        // Ground plane.
        const groundTex = makeGroundTexture(groundColor);
        state.groundTex = groundTex;
        const groundMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(groundColor),
            map: groundTex,
            roughness: 0.95,
            metalness: 0.0,
            emissive: new THREE.Color(groundColor).multiplyScalar(0.4),
        });
        const groundGeom = new THREE.PlaneGeometry(80, 80);
        const groundMesh = new THREE.Mesh(groundGeom, groundMat);
        groundMesh.rotation.x = -Math.PI / 2;
        groundMesh.position.y = 0;
        scene.add(groundMesh);
        state.groundMesh = groundMesh;
        // Halo plane (behind dashboard).
        const haloMat = new THREE.ShaderMaterial({
            vertexShader: HALO_VERT,
            fragmentShader: HALO_FRAG,
            uniforms: {
                u_color: { value: new THREE.Color('#ffc88a') },
                u_strength: { value: 0.85 },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            fog: false,
        });
        const haloGeom = new THREE.PlaneGeometry(6, 4);
        const haloMesh = new THREE.Mesh(haloGeom, haloMat);
        // Halo sits 1.5 world units BEHIND the dashboard so the user's
        // screenshotZ slider can never push the dashboard's plane through it.
        // Combined with the edge-cutoff in HALO_FRAG (alpha=0 well inside
        // the plane's rectangular edge), there is no rectangular seam even
        // when geometry happens to overlap.
        haloMesh.position.set(0, 2.6, -0.5);
        // renderOrder = -1 draws the halo BEFORE the dashboard. Since the
        // halo is depthWrite:false, additive, AND its fragment shader fades
        // to alpha=0 inside the plane's geometric edge, the dashboard's
        // opaque depth test wins everywhere they overlap — only the soft
        // outer bloom around the dashboard silhouette ever reaches the eye.
        haloMesh.renderOrder = -1;
        scene.add(haloMesh);
        state.haloMesh = haloMesh;
        state.haloMat = haloMat;
        // Dashboard plane (texture loaded asynchronously).
        const screenMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(0xffffff),
            emissive: new THREE.Color(0xffffff),
            emissiveIntensity: screenEmissive,
            metalness: 0.0,
            roughness: 0.45,
            transparent: false,
        });
        const screenGeom = new THREE.PlaneGeometry(5, 5 / (16 / 9));
        const screenMesh = new THREE.Mesh(screenGeom, screenMat);
        screenMesh.position.set(0, 3.2, 1.0);
        // Dashboard renders AFTER the halo (which is depthWrite:false,
        // renderOrder=-1). Its opaque pixels then occlude any residual halo
        // behind, so the only halo pixels the user sees are those that
        // EXTEND BEYOND the dashboard's silhouette — i.e. the soft outer
        // bloom we want.
        screenMesh.renderOrder = 1;
        scene.add(screenMesh);
        state.screenMesh = screenMesh;
        state.screenMat = screenMat;
        // Trigger build effect to (re)attach instanced meshes to this scene.
        // Critical under React strict mode where the init effect runs twice;
        // without this, the city ends up in the discarded first scene.
        setSceneEpoch((v) => v + 1);
        return () => {
            renderer.dispose();
            scene.traverse((obj) => {
                if (obj.geometry)
                    obj.geometry.dispose?.();
                if (obj.material) {
                    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                    for (const m of mats)
                        m.dispose?.();
                }
            });
            state.screenTex?.dispose?.();
            state.groundTex?.dispose?.();
            state.renderer = null;
            state.scene = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    /* ── Resize ──────────────────────────────────────────────────────── */
    React.useEffect(() => {
        const state = stateRef.current;
        if (!state.renderer || !state.camera)
            return;
        const w = Math.max(2, size.width);
        const h = Math.max(2, size.height);
        state.renderer.setSize(w, h, false);
        state.camera.aspect = w / h;
        state.camera.updateProjectionMatrix();
    }, [size.width, size.height]);
    /* ── Build / rebuild instanced city ──────────────────────────────── */
    React.useEffect(() => {
        const state = stateRef.current;
        if (!state.scene)
            return;
        const key = `${towerCount}|${towerSpacing}|${towerWidth}|${heightVariation}|${centerBoost}|${seed}|${sceneEpoch}`;
        if (state.cityKey === key)
            return;
        state.cityKey = key;
        // Tear down previous instanced meshes if any.
        if (state.bodyMesh) {
            state.scene.remove(state.bodyMesh);
            state.bodyMesh.geometry?.dispose?.();
            state.bodyMesh.material?.dispose?.();
            state.bodyMesh = null;
        }
        if (state.capMesh) {
            state.scene.remove(state.capMesh);
            state.capMesh.geometry?.dispose?.();
            state.capMesh.material?.dispose?.();
            state.capMesh = null;
        }
        const requested = Math.max(16, Math.min(400, Math.round(towerCount)));
        const gridN = Math.max(4, Math.round(Math.sqrt(requested)));
        const count = gridN * gridN;
        state.gridN = gridN;
        state.count = count;
        const baseHeights = new Float32Array(count);
        const phases = new Float32Array(count);
        const periods = new Float32Array(count);
        const gridX = new Float32Array(count);
        const gridZ = new Float32Array(count);
        const rank = new Float32Array(count);
        let s = (seed | 0) || 91471;
        const rng = () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return (s & 0xffffffff) / 0x100000000;
        };
        const spread = gridN * towerSpacing * 0.32;
        const centerOffset = (gridN - 1) * 0.5;
        // First pass: positions + raw base heights (without rank).
        const rawH = new Float32Array(count);
        for (let iz = 0; iz < gridN; iz++) {
            for (let ix = 0; ix < gridN; ix++) {
                const idx = iz * gridN + ix;
                const cx = (ix - centerOffset) * towerSpacing;
                const cz = (iz - centerOffset) * towerSpacing;
                const jx = (rng() - 0.5) * 0.25 * towerSpacing;
                const jz = (rng() - 0.5) * 0.25 * towerSpacing;
                const wx = cx + jx;
                const wz = cz + jz;
                gridX[idx] = wx;
                gridZ[idx] = wz;
                // Noise + center boost.
                const n = fbm2(wx * 0.18 + 17.3, wz * 0.18 - 9.1);
                const r2 = (wx * wx + wz * wz) / Math.max(0.0001, spread * spread);
                const cBoost = centerBoost * Math.exp(-r2);
                let h = 0.4 + heightVariation * (0.3 + n * 1.3) + cBoost;
                // Hard floor + ceiling so towers don't disappear/explode.
                if (h < 0.15)
                    h = 0.15;
                if (h > 6.5)
                    h = 6.5;
                rawH[idx] = h;
                phases[idx] = rng() * Math.PI * 2;
                periods[idx] = 2.5 + rng() * 4.5;
            }
        }
        // Rank pass: simple min/max normalization → 0..1.
        let mn = Infinity;
        let mx = -Infinity;
        for (let i = 0; i < count; i++) {
            if (rawH[i] < mn)
                mn = rawH[i];
            if (rawH[i] > mx)
                mx = rawH[i];
        }
        const span = Math.max(1e-3, mx - mn);
        for (let i = 0; i < count; i++) {
            baseHeights[i] = rawH[i];
            rank[i] = (rawH[i] - mn) / span;
        }
        state.baseHeights = baseHeights;
        state.phases = phases;
        state.periods = periods;
        state.gridX = gridX;
        state.gridZ = gridZ;
        state.rank = rank;
        // Body InstancedMesh — unit-Y BoxGeometry, translated so its base
        // sits at y=0 (so per-instance scale.y grows upward).
        const bodyGeom = new THREE.BoxGeometry(towerWidth, 1, towerWidth);
        bodyGeom.translate(0, 0.5, 0);
        const bodyMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(0xffffff),
            roughness: 0.5,
            metalness: 0.2,
            emissive: new THREE.Color(0x1a2440),
            emissiveIntensity: 0.4,
        });
        const bodyMesh = new THREE.InstancedMesh(bodyGeom, bodyMat, count);
        bodyMesh.frustumCulled = false;
        bodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        bodyMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
        state.scene.add(bodyMesh);
        state.bodyMesh = bodyMesh;
        state.bodyMat = bodyMat;
        // Cap InstancedMesh — thin flat box sitting on top of each tower.
        const capH = 0.05;
        const capGeom = new THREE.BoxGeometry(towerWidth * 1.04, capH, towerWidth * 1.04);
        // translate so its base is at y=0 → top of body at base = ON cap base.
        capGeom.translate(0, capH * 0.5, 0);
        // MeshBasicMaterial for caps — no lighting, so per-instance color
        // reads as a pure glow regardless of light direction. topGlow
        // drives the per-instance multiplier in the color attribute (set
        // in the color update path below).
        const capMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(0xffffff),
            toneMapped: false,
            fog: true,
        });
        const capMesh = new THREE.InstancedMesh(capGeom, capMat, count);
        capMesh.frustumCulled = false;
        capMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        capMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
        state.scene.add(capMesh);
        state.capMesh = capMesh;
        state.capMat = capMat;
        // Initialize per-instance colors (won't change unless lowColor /
        // highColor change — those have their own effect below).
        state._low.set(lowColor);
        state._high.set(highColor);
        const capMul = topGlow;
        for (let i = 0; i < count; i++) {
            const r = rank[i];
            state._col.copy(state._low).lerp(state._high, r);
            bodyMesh.instanceColor.setXYZ(i, state._col.r * 0.85, state._col.g * 0.85, state._col.b * 0.85);
            capMesh.instanceColor.setXYZ(i, state._col.r * capMul, state._col.g * capMul, state._col.b * capMul);
        }
        bodyMesh.instanceColor.needsUpdate = true;
        capMesh.instanceColor.needsUpdate = true;
        // Force a first matrix pass so the city is visible before the rAF
        // loop ticks.
        applyMatrices(0);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [towerCount, towerSpacing, towerWidth, heightVariation, centerBoost, seed, sceneEpoch]);
    /* ── Color update (cheap, no rebuild) ───────────────────────────── */
    React.useEffect(() => {
        const state = stateRef.current;
        if (!state.bodyMesh || !state.capMesh || !state.rank)
            return;
        const low = new THREE.Color(lowColor);
        const high = new THREE.Color(highColor);
        const tmp = new THREE.Color();
        const N = state.count;
        const capMul = topGlow;
        for (let i = 0; i < N; i++) {
            const r = state.rank[i];
            tmp.copy(low).lerp(high, r);
            state.bodyMesh.instanceColor.setXYZ(i, tmp.r * 0.85, tmp.g * 0.85, tmp.b * 0.85);
            state.capMesh.instanceColor.setXYZ(i, tmp.r * capMul, tmp.g * capMul, tmp.b * capMul);
        }
        state.bodyMesh.instanceColor.needsUpdate = true;
        state.capMesh.instanceColor.needsUpdate = true;
    }, [lowColor, highColor, topGlow]);
    /* ── Fog uniform ────────────────────────────────────────────────── */
    React.useEffect(() => {
        const state = stateRef.current;
        if (state.scene && state.scene.fog) {
            state.scene.fog.color.set(fogColor);
            state.scene.fog.density = fogDensity;
        }
    }, [fogColor, fogDensity]);
    /* ── Ground update ──────────────────────────────────────────────── */
    React.useEffect(() => {
        const state = stateRef.current;
        if (state.groundMesh) {
            const m = state.groundMesh.material;
            m.color.set(groundColor);
            m.emissive.set(groundColor).multiplyScalar(0.4);
        }
    }, [groundColor]);
    /* ── Halo color follows highColor (warm cluster) ────────────────── */
    React.useEffect(() => {
        const state = stateRef.current;
        if (state.haloMat) {
            state.haloMat.uniforms.u_color.value.set(highColor);
        }
    }, [highColor]);
    /* ── Load dashboard screenshot ──────────────────────────────────── */
    React.useEffect(() => {
        const state = stateRef.current;
        if (!state.scene)
            return;
        if (state.screenshotKey === screenshot)
            return;
        state.screenshotKey = screenshot;
        if (!screenshot) {
            // No dashboard image to load — nothing to wait for.
            setAssetReady(true);
            return;
        }
        const loader = new THREE.TextureLoader();
        loader.setCrossOrigin('anonymous');
        loader.load(screenshot, (tex) => {
            if (!state.scene)
                return;
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.minFilter = THREE.LinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.anisotropy = state.renderer?.capabilities?.getMaxAnisotropy?.() || 1;
            state.screenTex?.dispose?.();
            state.screenTex = tex;
            if (state.screenMesh) {
                const oldMat = state.screenMat;
                const newMat = new THREE.MeshStandardMaterial({
                    color: new THREE.Color(0xffffff),
                    map: tex,
                    emissive: new THREE.Color(0xffffff),
                    emissiveIntensity: screenEmissive,
                    emissiveMap: tex,
                    metalness: 0.0,
                    roughness: 0.45,
                });
                // Dashboards aren't part of the volumetric scene — keep them
                // sharp regardless of fog.
                newMat.fog = false;
                state.screenMesh.material = newMat;
                state.screenMat = newMat;
                oldMat?.dispose?.();
            }
            const img = tex.image;
            if (img && img.width && img.height) {
                state.screenAspect = img.width / img.height;
            }
            applyScreenLayout();
            setAssetReady(true);
        }, undefined, (err) => {
            console.error('[metrics-city] screenshot load failed:', err);
            setAssetReady(true);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [screenshot]);
    const applyScreenLayout = React.useCallback(() => {
        const state = stateRef.current;
        if (!state.screenMesh)
            return;
        const aspect = state.screenAspect || 16 / 9;
        const baseW = 2.4 * screenshotScale;
        const baseH = baseW / aspect;
        state.screenMesh.geometry.dispose();
        state.screenMesh.geometry = new THREE.PlaneGeometry(baseW, baseH);
        // Anchor the dashboard ~2.6 world units above the ground; offsets
        // shift it from there.
        state.screenMesh.position.set(screenshotX, 2.6 + screenshotY, 1.0 + screenshotZ);
        state.screenMesh.rotation.x = (screenshotTilt * Math.PI) / 180;
        // Halo follows, but ALWAYS stays 1.5 world units BEHIND the
        // dashboard's current Z. This guarantees the halo plane never
        // intersects the dashboard's plane, no matter how the user moves
        // screenshotZ. The dashboard's opaque pixels then cleanly occlude
        // any halo contribution behind them, so the only halo we ever see
        // is the bloom that extends past the dashboard's edges.
        if (state.haloMesh) {
            const dashZ = 1.0 + screenshotZ;
            // Halo sits 1.5 world units behind the dashboard's current Z.
            // Because the dashboard's renderOrder is 1 and writes depth,
            // while the halo's renderOrder is -1 and does NOT write depth,
            // any pixel where the halo would overlap the dashboard is
            // occluded by the dashboard's opaque depth test — no seam can
            // appear at the dashboard's silhouette.
            state.haloMesh.position.set(screenshotX, 2.6 + screenshotY, dashZ - 1.5);
            state.haloMesh.geometry.dispose();
            // Halo plane is 1.6× the dashboard's dimensions — large enough
            // for the gaussian falloff to extend visibly past the dashboard
            // silhouette while keeping the bloom tight and not washing out
            // the surrounding city. The fragment shader's smoothstep cutoff
            // drives alpha to ZERO before the plane's rectangular edge, so
            // even if the geometric edge clipped something there'd be no
            // pixels to render.
            state.haloMesh.geometry = new THREE.PlaneGeometry(baseW * 1.6, baseH * 1.6);
        }
    }, [screenshotScale, screenshotX, screenshotY, screenshotZ, screenshotTilt]);
    React.useEffect(() => {
        applyScreenLayout();
    }, [applyScreenLayout]);
    React.useEffect(() => {
        const state = stateRef.current;
        if (state.screenMat)
            state.screenMat.emissiveIntensity = screenEmissive;
    }, [screenEmissive]);
    /* ── Per-frame matrix update for body + cap (synced) ────────────── */
    const applyMatrices = React.useCallback((t) => {
        const state = stateRef.current;
        const body = state.bodyMesh;
        const cap = state.capMesh;
        if (!body || !cap)
            return;
        const N = state.count;
        const base = state.baseHeights;
        const phases = state.phases;
        const periods = state.periods;
        const gx = state.gridX;
        const gz = state.gridZ;
        const amp = reducedMotion ? 0 : animAmplitude;
        const m4 = state._m4;
        const pos = state._pos;
        const scl = state._scl;
        const quat = state._quat;
        quat.identity();
        for (let i = 0; i < N; i++) {
            // h = base + amp * sin(t / period + phase)
            const h = base[i] + amp * Math.sin(t / Math.max(0.1, periods[i]) + phases[i]);
            const hh = h < 0.05 ? 0.05 : h;
            // Body: position at (x, 0, z), scale Y to hh.
            pos.set(gx[i], 0, gz[i]);
            scl.set(1, hh, 1);
            m4.compose(pos, quat, scl);
            body.setMatrixAt(i, m4);
            // Cap: position at (x, hh, z), scale = 1 (cap geom is already
            // authored thin). Both meshes read from the SAME hh — guaranteed
            // to be in sync because we compute hh once per instance.
            pos.set(gx[i], hh, gz[i]);
            scl.set(1, 1, 1);
            m4.compose(pos, quat, scl);
            cap.setMatrixAt(i, m4);
        }
        body.instanceMatrix.needsUpdate = true;
        cap.instanceMatrix.needsUpdate = true;
    }, [animAmplitude, reducedMotion]);
    /* ── Animation loop ─────────────────────────────────────────────── */
    useHeroAnimationFrame(rootRef, ({ elapsed, delta }) => {
        const state = stateRef.current;
        if (!state.renderer || !state.scene || !state.camera)
            return;
        const t = reducedMotion ? 0 : elapsed * Math.max(0, animSpeed);
        // Tower matrices.
        applyMatrices(t);
        // Camera: orbit around city center, look down at city.
        const pitch = (cameraPitch * Math.PI) / 180;
        // Pointer parallax — yaw small angle, slight vertical drift.
        const px = (input?.x ?? 0.5) * 2 - 1;
        const py = (input?.y ?? 0.5) * 2 - 1;
        const targetYaw = px * 0.45 * parallaxStrength;
        const targetPitchOff = -py * 0.08 * parallaxStrength;
        const ease = reducedMotion ? 1 : 1 - Math.exp(-Math.max(0.001, delta) * 4.0);
        state.camOff.x += (targetYaw - state.camOff.x) * ease;
        state.camOff.y += (targetPitchOff - state.camOff.y) * ease;
        const yaw = state.camOff.x;
        const totalPitch = pitch + state.camOff.y;
        const dist = cameraDistance;
        const camY = Math.sin(totalPitch) * dist + cameraHeight;
        const horiz = Math.cos(totalPitch) * dist;
        const cx = Math.sin(yaw) * horiz;
        const cz = Math.cos(yaw) * horiz;
        state.camera.position.set(cx, camY, cz);
        state.camera.lookAt(0, 1.4, 0);
        state.renderer.render(state.scene, state.camera);
    });
    return (_jsx("canvas", { ref: canvasRef, className: "crazygl-metrics-city-canvas", "aria-hidden": "true" }));
}

/* ============================================================
   Ada's 3D body: loads the VRM character and animates her,
   full length on a transparent canvas so she can stand and walk
   on top of the page.
   - motion-captured idle, talking, walking and dancing clips
     (Quaternius' Universal Animation Library, CC0, retargeted
     onto her skeleton by build/retarget_ual.py), cross-faded;
     her walking speed on screen is the clip's measured stride,
     so her feet don't slide. Without the clips she falls back
     to a procedural walk and idle
   - aims an arm at any point on screen; poses and gestures
     (wave, explain, think, shrug, cheer, thumbs up, bow, nod,
     hop) blend smoothly over whatever clip is playing
   - mouth shapes (aa, ih, ou, ee, oh) driven by setMouth()
   - blinks, breathes, sways, follows the cursor with her head;
     hair and skirt swing on the model's spring bones
   Model: pixiv VRM1_Constraint_Twist_Sample (VRM 1.0 licence:
   redistribution and modification allowed, credit unnecessary),
   recoloured for Kernel Exam. three.js + three-vrm: MIT.
   ============================================================ */
import * as T from './vendor/guide/three-vrm.bundle.js';

// to use another VRM character, point <meta name="ada-model" content="..."> at it
const MODEL_META = document.querySelector('meta[name="ada-model"]');
const MODEL_URL = new URL((MODEL_META && MODEL_META.content) || 'vendor/guide/ada.vrm', document.baseURI).href;
const MOTIONS_URL = new URL('vendor/guide/motions.json', document.baseURI).href;
const VISEMES = ['aa', 'ih', 'ou', 'ee', 'oh'];
const WALK_SPEED = 1.1;          // metres per second
const THIGH_SWING = 0.42;        // radians each way while walking

// Target rotations (radians) per bone; anything not listed returns to rest.
// VRM 1.0 normalized bones: T-pose at zero; she faces the camera (+Z).
const REST = {
  leftUpperArm: [0, 0, -1.22], rightUpperArm: [0, 0, 1.22],
  leftLowerArm: [0, 0, -0.12], rightLowerArm: [0, 0, 0.12],
  leftHand: [0, 0, 0], rightHand: [0, 0, 0]
};

const POSES = {
  idle: {},
  wave: {
    rightUpperArm: [0, 0.3, 0.12], rightLowerArm: [0, 0.1, -1.55], rightHand: [0, 0, -0.1],
    head: [0, -0.06, 0.08], fingers: 'openR'
  },
  // pointing to her left = the viewer's right
  pointRight: {
    leftUpperArm: [0, -0.55, -0.12], leftLowerArm: [0, -0.15, -0.05], leftHand: [0, 0, 0],
    spine: [0, 0.12, 0], head: [0, 0.32, -0.04], fingers: 'pointL', turn: 0.28
  },
  pointLeft: {
    rightUpperArm: [0, 0.55, 0.12], rightLowerArm: [0, 0.15, 0.05], rightHand: [0, 0, 0],
    spine: [0, -0.12, 0], head: [0, -0.32, 0.04], fingers: 'pointR', turn: -0.28
  },
  pointUp: {
    rightUpperArm: [0, 0.35, -0.95], rightLowerArm: [0, 0, -0.35], head: [-0.18, -0.08, 0], fingers: 'pointR'
  },
  explain: {
    leftUpperArm: [0, -0.75, -1.05], rightUpperArm: [0, 0.75, 1.05],
    leftLowerArm: [0, -1.05, 0.15], rightLowerArm: [0, 1.05, -0.15],
    leftHand: [0, 0, 0.25], rightHand: [0, 0, -0.25], fingers: 'open'
  },
  think: {
    rightUpperArm: [0, 1.1, 0.9], rightLowerArm: [0, 0.35, -2.35], rightHand: [0, 0, 0.25],
    leftUpperArm: [0, -0.7, -1.18], leftLowerArm: [0, -1.25, 0],
    head: [0.08, -0.12, 0.14], fingers: 'curlR'
  },
  shrug: {
    leftUpperArm: [0, -0.3, -1.38], rightUpperArm: [0, 0.3, 1.38],
    leftLowerArm: [0, -0.6, 1.25], rightLowerArm: [0, 0.6, -1.25],
    leftShoulder: [0, 0, 0.2], rightShoulder: [0, 0, -0.2], head: [0, 0, 0.16], fingers: 'open'
  },
  cheer: {
    leftUpperArm: [0, -0.2, 0.55], rightUpperArm: [0, 0.2, -0.55],
    leftLowerArm: [0, 0, 0.6], rightLowerArm: [0, 0, -0.6], head: [-0.08, 0, 0], fingers: 'fists'
  },
  thumbsUp: {
    rightUpperArm: [0, 0.45, 1.2], rightLowerArm: [0, 0.5, -2.1], rightHand: [0, 0, 0.2],
    head: [0, -0.1, 0.06], fingers: 'thumbR'
  },
  bow: { spine: [0.28, 0, 0], chest: [0.1, 0, 0], head: [0.12, 0, 0] },
  aim: {}                       // filled in by aim()
};

const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'];
const JOINTS = { Thumb: ['Metacarpal', 'Proximal', 'Distal'], other: ['Proximal', 'Intermediate', 'Distal'] };
const LEGS = ['leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];

function fingerTargets(kind) {
  const t = {};
  const curl = (side, finger, amount) => {
    const sign = side === 'left' ? -1 : 1;
    const joints = finger === 'Thumb' ? JOINTS.Thumb : JOINTS.other;
    joints.forEach((j, i) => {
      const a = finger === 'Thumb' ? amount * (i === 0 ? 0.3 : 0.6) : amount * (i === 0 ? 1 : 1.1);
      t[side + finger + j] = finger === 'Thumb' ? [0, sign * a, 0] : [0, 0, sign * a];
    });
  };
  if (kind === 'pointL' || kind === 'pointR') {
    const side = kind === 'pointL' ? 'left' : 'right';
    ['Middle', 'Ring', 'Little'].forEach((f) => curl(side, f, 1.35));
    curl(side, 'Thumb', 0.9);
  } else if (kind === 'curlR') {
    ['Index', 'Middle', 'Ring', 'Little'].forEach((f) => curl('right', f, 0.9));
  } else if (kind === 'fists') {
    ['left', 'right'].forEach((s) => ['Index', 'Middle', 'Ring', 'Little'].forEach((f) => curl(s, f, 1.4)));
  } else if (kind === 'open' || kind === 'openR') {         // a relaxed open hand, fingers slightly apart
    (kind === 'open' ? ['left', 'right'] : ['right']).forEach((side) => {
      const sign = side === 'left' ? -1 : 1;
      FINGERS.forEach((f, fi) => (f === 'Thumb' ? JOINTS.Thumb : JOINTS.other).forEach((j, i) => {
        t[side + f + j] = f === 'Thumb' ? [0, sign * 0.15, 0] : [0, i === 0 ? sign * (fi - 2) * 0.06 : 0, sign * 0.08];
      }));
    });
  } else if (kind === 'thumbR') {
    ['Index', 'Middle', 'Ring', 'Little'].forEach((f) => curl('right', f, 1.45));
  }
  return t;
}

function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(20,27,52,0.42)');
  grad.addColorStop(0.55, 'rgba(20,27,52,0.16)');
  grad.addColorStop(1, 'rgba(20,27,52,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

export async function createStage(host, opts = {}) {
  const reduce = !!opts.reducedMotion;
  const onProgress = opts.onProgress || (() => {});

  let renderer;
  try {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: !!opts.snapshots, powerPreference: 'low-power' });
  } catch (e) {
    throw new Error('WebGL is not available in this browser.');
  }
  const dpr = Math.min(window.devicePixelRatio || 1, opts.maxDpr || 2);
  renderer.setPixelRatio(dpr);
  renderer.setClearAlpha(0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.domElement.className = 'ada-canvas';
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.appendChild(renderer.domElement);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(24, 1, 0.1, 50);
  // lighting tuned with the outline and rim in the model: crisp cel shading, warm skin, not washed out
  scene.add(new T.HemisphereLight(0xffffff, 0x9aa5c7, 0.75));
  const key = new T.DirectionalLight(0xffffff, 2.3); key.position.set(2.2, 3.5, 4.5); scene.add(key);
  const fill = new T.PointLight(0xfff0e0, 3.2, 12, 2); fill.position.set(-1.4, 1.6, 2.6); scene.add(fill);
  const rim = new T.DirectionalLight(0xdfe6ff, 0.9); rim.position.set(-3, 2.5, -3); scene.add(rim);

  // a soft shadow on the floor, so she stands on the page instead of floating
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.5, 40),
    new T.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;
  shadow.scale.set(0.95, 0.55, 1);        // an oval on the floor
  shadow.renderOrder = -1;
  scene.add(shadow);

  const pivot = new T.Group();      // turns and hops
  scene.add(pivot);
  const lookTarget = new T.Object3D();
  lookTarget.position.set(0, 1.35, 3);
  scene.add(lookTarget);

  // motion-captured clips load alongside the model
  const motionsJob = fetch(MOTIONS_URL).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  // ---- load ----
  const loader = new T.GLTFLoader();
  loader.register((parser) => new T.VRMLoaderPlugin(parser));
  const gltf = await new Promise((resolve, reject) => {
    loader.load(MODEL_URL, resolve, (e) => { if (e.total) onProgress(e.loaded / e.total); }, reject);
  });
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('The character file could not be read.');
  T.VRMUtils.removeUnnecessaryVertices(gltf.scene);
  T.VRMUtils.combineSkeletons(gltf.scene);
  // sharp textures at any angle
  const aniso = renderer.capabilities.getMaxAnisotropy();
  gltf.scene.traverse((n) => {
    n.frustumCulled = false;
    (Array.isArray(n.material) ? n.material : n.material ? [n.material] : []).forEach((m) => {
      Object.keys(m).forEach((key) => { const t = m[key]; if (t && t.isTexture && t.anisotropy !== aniso) { t.anisotropy = aniso; t.needsUpdate = true; } });
    });
  });
  pivot.add(vrm.scene);
  if (vrm.lookAt) vrm.lookAt.target = lookTarget;

  const hum = vrm.humanoid;
  const exp = vrm.expressionManager;
  const boneCache = {};
  const bone = (name) => (name in boneCache ? boneCache[name] : (boneCache[name] = hum.getNormalizedBoneNode(name) || null));

  // every bone any pose or the walk touches
  const posed = new Set(Object.keys(REST));
  Object.values(POSES).forEach((p) => Object.keys(p).forEach((k) => { if (k !== 'fingers' && k !== 'turn') posed.add(k); }));
  ['spine', 'chest', 'neck', 'head', 'hips', 'leftShoulder', 'rightShoulder'].concat(LEGS).forEach((b) => posed.add(b));
  ['left', 'right'].forEach((s) => FINGERS.forEach((f) => (f === 'Thumb' ? JOINTS.Thumb : JOINTS.other).forEach((j) => posed.add(s + f + j))));
  const current = {};
  posed.forEach((b) => { current[b] = [0, 0, 0]; });
  Object.entries(REST).forEach(([b, v]) => { current[b] = v.slice(); });

  // ---- measurements ----
  vrm.scene.updateMatrixWorld(true);
  vrm.update(0);
  const headPos = new T.Vector3();
  bone('head').getWorldPosition(headPos);
  const box = new T.Box3().setFromObject(vrm.scene);
  const wp = (n) => { const v = new T.Vector3(); const b = bone(n); if (b) b.getWorldPosition(v); return v; };
  const legLen = wp('leftUpperLeg').distanceTo(wp('leftLowerLeg')) + wp('leftLowerLeg').distanceTo(wp('leftFoot')) || 0.77;
  const stride = 2 * legLen * Math.sin(THIGH_SWING);          // metres per step
  const walkHz = WALK_SPEED / (2 * stride);                    // two steps per cycle

  // ---- motion capture: one clip plays under everything, cross-faded; poses blend on top ----
  let mocap = null;
  try {
    const M = await motionsJob;
    if (M && M.clips && T.AnimationMixer) mocap = buildMocap(M);
  } catch (e) { mocap = null; }

  function buildMocap(M) {
    let root = bone('hips');
    while (root.parent) root = root.parent;
    const mixer = new T.AnimationMixer(root);
    const hipsNode = bone('hips');
    const hipsRest = hipsNode.position.clone();
    const actions = {};
    Object.keys(M.clips).forEach((name) => {
      const c = M.clips[name];
      const n = c.frames, times = new Float32Array(n);
      for (let i = 0; i < n; i++) times[i] = c.duration * i / (n - 1);
      const tracks = [];
      M.bones.forEach((b) => {
        const node = bone(b);
        if (!node) return;
        const a = c.rot[b];
        tracks.push(a.length === 4
          ? new T.QuaternionKeyframeTrack(node.name + '.quaternion', [0], a)
          : new T.QuaternionKeyframeTrack(node.name + '.quaternion', times, a));
      });
      const v = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        v[i * 3] = hipsRest.x + (c.hips ? c.hips[i * 3] : 0);
        v[i * 3 + 1] = hipsRest.y + (c.hips ? c.hips[i * 3 + 1] : 0);
        v[i * 3 + 2] = hipsRest.z + (c.hips ? c.hips[i * 3 + 2] : 0);
      }
      tracks.push(new T.VectorKeyframeTrack(hipsNode.name + '.position', times, v));
      const action = mixer.clipAction(new T.AnimationClip(name, c.duration, tracks));
      if (name === 'interact') { action.setLoop(T.LoopOnce, 1); action.clampWhenFinished = true; }
      actions[name] = action;
    });
    return { mixer, actions, speed: (M.clips.walk && M.clips.walk.speed) || WALK_SPEED };
  }

  // ---- framing: her whole body, with room above for a raised arm or a hop ----
  let framing = opts.framing || 'full';
  let W = opts.width || host.clientWidth || 300, H = opts.height || host.clientHeight || 300;
  let span = 2, lo = 0;
  function frame() {
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    const spans = {
      full: [box.min.y - 0.07, box.max.y + 0.3],
      upper: [headPos.y - 0.78, headPos.y + 0.2],
      portrait: [headPos.y - 0.3, headPos.y + 0.25]
    };
    const s = spans[framing] || spans.full;
    lo = s[0]; span = s[1] - s[0];
    const cy = lo + span / 2;
    const fov = camera.fov * Math.PI / 180;
    let dist = (span / 2) / Math.tan(fov / 2);
    const armSpan = framing === 'portrait' ? 0.55 : framing === 'upper' ? 0.95 : 1.45;
    const widthNeeded = (armSpan / 2) / (Math.tan(fov / 2) * camera.aspect);   // arms out
    if (framing !== 'full') dist = Math.max(dist, widthNeeded);
    else if (dist < widthNeeded) { dist = widthNeeded; span = 2 * dist * Math.tan(fov / 2); lo = cy - span / 2; }
    camera.position.set(0, cy, dist);
    camera.lookAt(0, cy, 0);
    camera.updateProjectionMatrix();
  }
  frame();

  // ---- state ----
  let pose = 'idle', poseUntil = 0, after = 'idle', poseTurn = 0;
  let elapsed = 0, last = performance.now();
  let running = false, raf = 0;
  let blinkAt = 1.5, blinkT = -1;
  let mood = { happy: 0.25 }, moodTarget = { happy: 0.25 };
  const mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }, mouthTarget = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  let nodT = -1, shakeT = -1, hopT = -1, turn = 0, facing = null;
  let talking = 0;
  let walking = false, walkBlend = 0, phase = 0;
  const gazeTarget = { x: 0, y: 0 }, gazeNow = { x: 0, y: 0 };
  let eyesFixed = false;
  const walk = {};
  LEGS.concat(['hips', 'spine', 'chest', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm']).forEach((b) => { walk[b] = [0, 0, 0]; });
  let base = null, talkHold = 0, danceUntil = 0, interactUntil = 0;
  let poseBones = new Set();                      // bones the current pose takes over from the clip
  const ow = {}, oq = {}, oqOn = {};              // per bone: overlay weight, eased target, started
  posed.forEach((b) => { ow[b] = 0; oq[b] = new T.Quaternion(); oqOn[b] = false; });
  const tmpE = new T.Euler(), tmpQ = new T.Quaternion();

  function targetFor(name) {
    const p = POSES[name] || {};
    const t = {};
    posed.forEach((b) => { t[b] = (p[b] || REST[b] || [0, 0, 0]); });
    if (p.fingers) Object.assign(t, fingerTargets(p.fingers));
    return t;
  }
  let target = targetFor('idle');

  function setPose(name, seconds, then) {
    if (!POSES[name]) name = 'idle';
    pose = name;
    target = targetFor(name);
    poseUntil = seconds ? elapsed + seconds : 0;
    after = then || 'idle';
    poseTurn = POSES[name].turn || 0;
    if (name !== 'aim') eyesFixed = false;
    poseBones = new Set();
    const p = POSES[name];
    Object.keys(p).forEach((b) => { if (b !== 'fingers' && b !== 'turn') poseBones.add(b); });
    if (p.fingers) Object.keys(fingerTargets(p.fingers)).forEach((b) => poseBones.add(b));
  }

  // point at something dx, dy pixels away from her shoulder (screen axes: +x right, +y down)
  function aim(dx, dy, seconds) {
    const s = dx >= 0 ? 1 : -1;                  // 1: the viewer's right, with her left arm
    const side = s > 0 ? 'left' : 'right';
    const elev = Math.max(-0.75, Math.min(1.3, Math.atan2(-dy, Math.max(Math.abs(dx), 1))));
    const p = { fingers: s > 0 ? 'pointL' : 'pointR', turn: s * 0.32 };
    p[side + 'UpperArm'] = [0, -s * 0.38, s * elev];
    p[side + 'LowerArm'] = [0, -s * 0.12, s * 0.03];
    p[side + 'Hand'] = [0, 0, s * 0.08];
    p.spine = [0, s * 0.1, 0];
    p.chest = [0, s * 0.06, 0];
    p.head = [-Math.max(-0.3, Math.min(0.4, elev * 0.45)), s * 0.3, 0];
    POSES.aim = p;
    setPose('aim', seconds || 0);
    eyesFixed = true;
    lookTarget.position.set(s * 1.4, headPos.y + Math.sin(elev) * 1.2, 1.4);
  }

  function gesture(name) {
    switch (name) {
      case 'nod': nodT = 0; break;
      case 'shake': shakeT = 0; break;
      case 'hop': hopT = 0; break;
      case 'wave': setPose('wave', 2.4); setMood({ happy: 0.85 }); break;
      case 'cheer':
        if (mocap && mocap.actions.dance && !reduce) { setPose('idle', 0); danceUntil = elapsed + 2.6; setMood({ happy: 1 }); }
        else { setPose('cheer', 1.8); hopT = 0; setMood({ happy: 1 }); }
        break;
      case 'interact':
        if (mocap && mocap.actions.interact && !reduce) {
          setPose('idle', 0); interactUntil = elapsed + mocap.actions.interact.getClip().duration - 0.3; setMood({ happy: 0.85 });
        } else { setPose('wave', 2.4); setMood({ happy: 0.85 }); }
        break;
      case 'thumbsUp': setPose('thumbsUp', 2.2); setMood({ happy: 0.9 }); break;
      case 'shrug': setPose('shrug', 1.8); setMood({ happy: 0.1, sad: 0.2 }); break;
      case 'think': setPose('think', 2.6); setMood({ happy: 0, relaxed: 0.3 }); break;
      case 'bow': setPose('bow', 1.4); break;
      default: setPose(name, 0);
    }
  }

  function setMood(m) { moodTarget = Object.assign({ happy: 0, relaxed: 0, surprised: 0, sad: 0 }, m); }

  function setMouth(weights) {
    VISEMES.forEach((v) => { mouthTarget[v] = weights && weights[v] ? weights[v] : 0; });
    talking = weights ? 1 : 0;
    if (weights) talkHold = elapsed + 0.6;
  }

  // where her eyes look: x, y in -1..1 (null: at the viewer)
  function lookAt(x, y) {
    eyesFixed = x != null;
    if (x == null) { lookTarget.position.set(0, headPos.y, 3); return; }
    lookTarget.position.set(x * 1.6, headPos.y - y * 0.6, 2.2);
  }

  // follow something with her head and eyes: x, y in -1..1 of the screen around her
  function gaze(x, y) {
    gazeTarget.x = Math.max(-1, Math.min(1, x || 0));
    gazeTarget.y = Math.max(-1, Math.min(1, y || 0));
  }

  const ease = (a, b, k) => a + (b - a) * k;
  const tmp = new T.Vector3();

  function walkLayer(dt, raw) {
    walkBlend = ease(walkBlend, walking ? 1 : 0, 1 - Math.pow(0.002, dt));
    if (walkBlend < 0.002) { walkBlend = 0; Object.values(walk).forEach((v) => { v[0] = v[1] = v[2] = 0; }); return 0; }
    phase += raw * walkHz;          // real time, like the page moving her, so her feet don't slide on slow devices
    const a = phase * Math.PI * 2, s1 = Math.sin(a), c1 = Math.cos(a), w = walkBlend;
    const thighL = -THIGH_SWING * s1, thighR = THIGH_SWING * s1;                 // negative = forward
    const kneeL = 0.08 + 0.62 * Math.max(0, c1), kneeR = 0.08 + 0.62 * Math.max(0, -c1);   // bends while swinging forward
    walk.leftUpperLeg[0] = thighL * w; walk.rightUpperLeg[0] = thighR * w;
    walk.leftLowerLeg[0] = kneeL * w; walk.rightLowerLeg[0] = kneeR * w;
    walk.leftFoot[0] = (-(thighL + kneeL) * 0.8 - 0.12 * Math.max(0, c1)) * w;  // sole stays near flat
    walk.rightFoot[0] = (-(thighR + kneeR) * 0.8 - 0.12 * Math.max(0, -c1)) * w;
    walk.hips[1] = -0.12 * s1 * w; walk.hips[2] = 0.035 * c1 * w;
    walk.spine[0] = 0.05 * w; walk.spine[1] = 0.1 * s1 * w;
    walk.chest[1] = 0.08 * s1 * w;
    walk.leftUpperArm[0] = 0.34 * s1 * w; walk.rightUpperArm[0] = -0.34 * s1 * w;  // arms swing against the legs
    walk.leftLowerArm[1] = -0.32 * w; walk.rightLowerArm[1] = 0.32 * w;
    return -(1 - Math.abs(c1)) * 0.06 * w;                                        // hips dip at full stride
  }

  // which motion-captured clip plays under everything else
  function chooseBase() {
    const want = walking ? 'walk'
      : elapsed < danceUntil ? 'dance'
      : elapsed < interactUntil ? 'interact'
      : (elapsed < talkHold && !reduce) ? 'talk' : 'idle';
    if (want === base || !mocap.actions[want]) return;
    const next = mocap.actions[want];
    const fade = want === 'walk' || base === 'walk' ? 0.25 : 0.45;
    next.reset();
    next.play();
    if (base) mocap.actions[base].crossFadeTo(next, fade, false); else next.fadeIn(0.2);
    base = want;
  }

  function tick(now) {
    const raw = Math.min(0.1, (now - last) / 1000);
    const dt = Math.min(0.05, raw);                // small steps keep the hair springs calm
    last = now;
    elapsed += dt;
    if (poseUntil && elapsed > poseUntil) setPose(after, 0);

    const k = 1 - Math.pow(0.0008, dt);           // ~smooth follow
    const kf = 1 - Math.pow(0.00002, dt);         // faster for mouth
    let bob = 0;
    if (mocap) {
      walkBlend = ease(walkBlend, walking ? 1 : 0, 1 - Math.pow(0.002, dt));
      chooseBase();
      mocap.mixer.update(raw);                     // real time, like the page moving her
    } else {
      posed.forEach((b) => {
        const c = current[b], t = target[b] || [0, 0, 0];
        c[0] = ease(c[0], t[0], k); c[1] = ease(c[1], t[1], k); c[2] = ease(c[2], t[2], k);
      });
      bob = reduce ? 0 : walkLayer(dt, raw);
    }
    const still = 1 - walkBlend;

    // layers on top of the motion
    gazeNow.x = ease(gazeNow.x, pose === 'aim' ? 0 : gazeTarget.x, k);
    gazeNow.y = ease(gazeNow.y, pose === 'aim' ? 0 : gazeTarget.y, k);
    let headX = gazeNow.y * 0.22 * still, headY = gazeNow.x * 0.42 * still, headZ = -gazeNow.x * 0.05 * still;
    if (nodT >= 0) { nodT += dt; if (nodT > 1.1) nodT = -1; else headX += Math.sin(nodT * Math.PI * 2 / 0.55) * 0.13 * (1 - nodT / 1.1); }
    if (shakeT >= 0) { shakeT += dt; if (shakeT > 1.1) shakeT = -1; else headY += Math.sin(shakeT * Math.PI * 2 / 0.5) * 0.16 * (1 - shakeT / 1.1); }
    if (talking && !reduce && !mocap) { headX += Math.sin(elapsed * 7.3) * 0.018; headY += Math.sin(elapsed * 3.1) * 0.02; }
    let waveOsc = 0;
    if (pose === 'wave' && !reduce) waveOsc = Math.sin(elapsed * 9) * 0.28;
    if (!eyesFixed) lookTarget.position.set(gazeNow.x * 1.8 * still, headPos.y - gazeNow.y * 0.8 * still, 2.4);

    if (mocap) {
      // a pose takes over only the bones it names, easing in from wherever the clip had them
      posed.forEach((b) => {
        const node = bone(b);
        if (!node) return;
        const on = poseBones.has(b) && !walking;
        ow[b] = ease(ow[b], on ? 1 : 0, k);
        if (ow[b] > 0.003) {
          const t = target[b] || [0, 0, 0];
          tmpE.set(t[0], t[1], t[2] + (b === 'rightLowerArm' ? waveOsc : 0));
          tmpQ.setFromEuler(tmpE);
          if (!oqOn[b]) { oq[b].copy(node.quaternion); oqOn[b] = true; }
          oq[b].slerp(tmpQ, k);
          node.quaternion.slerp(oq[b], ow[b]);
        } else { ow[b] = 0; oqOn[b] = false; }
        if (b === 'head') { tmpE.set(headX, headY, headZ); tmpQ.setFromEuler(tmpE); node.quaternion.multiply(tmpQ); }
        else if (b === 'neck') { tmpE.set(0, gazeNow.x * 0.12 * still, 0); tmpQ.setFromEuler(tmpE); node.quaternion.multiply(tmpQ); }
      });
    } else {
      const breathe = reduce ? 0 : Math.sin(elapsed * 1.6) * 0.022;
      const sway = reduce ? 0 : Math.sin(elapsed * 0.5) * 0.03 * still;
      posed.forEach((b) => {
        const node = bone(b);
        if (!node) return;
        const c = current[b];
        let x = c[0], y = c[1], z = c[2];
        const wv = walk[b];
        if (wv) { x += wv[0]; y += wv[1]; z += wv[2]; }
        if (b === 'chest') x += breathe;
        if (b === 'spine') y += sway;
        if (b === 'hips') y -= sway * 0.6;
        if (b === 'neck') y += gazeNow.x * 0.12 * still;
        if (b === 'head') { x += headX; y += headY; z += headZ; }
        if (b === 'rightLowerArm') z += waveOsc;
        if (b === 'leftUpperArm' && pose === 'idle') z += Math.sin(elapsed * 1.2) * 0.02 * still;
        if (b === 'rightUpperArm' && pose === 'idle') z -= Math.sin(elapsed * 1.2 + 1) * 0.02 * still;
        node.rotation.set(x, y, z);
      });
    }

    // turn + hop
    turn = ease(turn, facing != null ? facing : poseTurn, 1 - Math.pow(0.0004, dt));
    let hop = 0;
    if (hopT >= 0) { hopT += dt; if (hopT > 0.5) hopT = -1; else hop = Math.sin(hopT / 0.5 * Math.PI) * 0.07; }
    pivot.rotation.y = turn;
    pivot.position.y = hop + bob;
    const sh = 1 - hop * 3.2;
    shadow.scale.set(0.95 * sh, 0.55 * sh, 1);
    shadow.material.opacity = 0.75 + 0.25 * sh;

    // face
    if (exp) {
      Object.keys(moodTarget).forEach((m) => { mood[m] = ease(mood[m] || 0, moodTarget[m], k); });
      Object.keys(mood).forEach((m) => { if (exp.getExpression(m)) exp.setValue(m, Math.max(0, Math.min(1, mood[m]))); });
      VISEMES.forEach((v) => {
        mouth[v] = ease(mouth[v], mouthTarget[v], kf);
        if (exp.getExpression(v)) exp.setValue(v, mouth[v]);
      });
      // blink, a little less while smiling hard
      blinkAt -= dt;
      if (blinkAt <= 0 && blinkT < 0) { blinkT = 0; blinkAt = 2.2 + Math.random() * 3.5; }
      let blink = 0;
      if (blinkT >= 0) { blinkT += dt; blink = blinkT < 0.07 ? blinkT / 0.07 : blinkT < 0.16 ? 1 - (blinkT - 0.07) / 0.09 : 0; if (blinkT > 0.16) blinkT = -1; }
      if (exp.getExpression('blink')) exp.setValue('blink', Math.max(0, blink - (mood.happy || 0) * 0.3));
    }

    vrm.update(dt);
    renderer.render(scene, camera);
  }

  function loop(now) {
    if (!running) return;
    tick(now);
    raf = requestAnimationFrame(loop);
  }

  // where a part of her is, in CSS pixels from the canvas's top-left corner
  function project(name) {
    if (name === 'feet') tmp.set(0, 0, 0);
    else if (name === 'mouth' || name === 'headTop' || name === 'face') {
      const h = bone('head');
      if (!h) return null;
      tmp.set(0, name === 'headTop' ? 0.24 : name === 'face' ? 0.07 : 0.035, name === 'headTop' ? 0 : 0.07);
      h.localToWorld(tmp);
    } else {
      const b = bone(name);
      if (!b) return null;
      b.getWorldPosition(tmp);
    }
    tmp.project(camera);
    return { x: (tmp.x + 1) / 2 * W, y: (1 - tmp.y) / 2 * H };
  }

  return {
    vrm,
    setPose, gesture, setMood, setMouth, lookAt, gaze, aim, project,
    setFraming(f) { framing = f; frame(); },
    resize(w, h) { if (w > 0 && h > 0 && (w !== W || h !== H)) { W = w; H = h; frame(); } },
    // turn her: radians, + towards the viewer's right; null hands it back to the pose
    turnTo(rad, instant) { facing = rad == null ? null : rad; if (instant) turn = rad || 0; },
    facing() { return turn; },
    setWalk(on) { walking = !!on && !reduce; if (walking) { gazeTarget.x = gazeTarget.y = 0; } },
    pxPerMeter() { return H / span; },
    walkSpeedPx() { return (mocap ? mocap.speed : WALK_SPEED) * H / span; },
    hasMotion: !!mocap,
    start() { if (running) return; running = true; last = performance.now(); raf = requestAnimationFrame(loop); },
    stop() { running = false; cancelAnimationFrame(raf); },
    renderOnce(seconds) {             // advance time without a frame loop (snapshots, tests)
      const steps = Math.max(1, Math.round((seconds || 0) * 60));
      for (let i = 0; i < steps; i++) { last = performance.now() - 1000 / 60; tick(performance.now()); }
    },
    snapshot(type) { return renderer.domElement.toDataURL(type || 'image/png'); },
    dispose() {
      running = false; cancelAnimationFrame(raf);
      renderer.dispose();
      renderer.domElement.remove();
    }
  };
}

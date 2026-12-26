// Aspecto realista (calidad alta): texturas CC0, materiales, cielo y el acabado de la imagen
// (oclusión ambiental, rayos de sol, neblina iluminada y tono). No depende del mapa.
import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Theme } from './route';

/** Hacia el sol: bajo y cálido, para sombras largas. */
export const SUN = new THREE.Vector3(-0.66, 0.52, 0.54).normalize();
export const SUN_COLOR = new THREE.Color(0xffc385);

/** Una textura del suelo: cuál, su tinte y cuántas veces más grande se ve (1 = 2,6 m). */
type Ground = [tex: Surface, tint: [number, number, number], scale: number];
/** El aire de cada mapa: cielo, neblina, luz y suelo. */
export interface Air {
  sky: string; fog: number; fogNear: number; fogFar: number; hemi: [number, number]; sunColor: number;
  /** Suelo de base, el que lo mancha (hojarasca, roca…) y, en algunos, un tercero (playa, laderas). */
  ground: [Ground, Ground, Ground?];
  /** Lo que se mete por la orilla de la carretera, y su tinte. */
  edge: [tex: Surface, tint: number];
}
const MOSS: Ground = ['suelo', [0.6, 0.86, 0.5], 1], LITTER: Ground = ['hojarasca', [0.72, 0.7, 0.66], 1.25];
const WOODS: Air = { sky: 'cielo', fog: 0x7d9a9c, fogNear: 10, fogFar: 360, hemi: [0xa9cbe0, 0x4d4a33], sunColor: SUN_COLOR.getHex(), ground: [MOSS, LITTER], edge: ['hojarasca', 0xffffff] };
export const AIR: Record<Theme | 'ciudad', Air> = {
  bosque: WOODS, ciudad: WOODS,
  isla: { sky: 'cielo-azul', fog: 0x93a3b8, fogNear: 40, fogFar: 640, hemi: [0xb4d2f2, 0x55613a], sunColor: 0xffd9a8,
    ground: [['suelo', [0.6, 0.86, 0.42], 1], ['roca', [1.15, 1.05, 1], 4], ['arena', [1.5, 1.22, 0.86], 2.2]], edge: ['arena', 0xffe2b0] },
  barrio: { sky: 'cielo-azul', fog: 0x97a4b4, fogNear: 30, fogFar: 380, hemi: [0xb4d2f2, 0x5a5a3c], sunColor: 0xffd4a0,
    ground: [['suelo', [0.72, 1.12, 0.46], 1], LITTER], edge: ['hojarasca', 0xffffff] },
  desierto: { sky: 'cielo-seco', fog: 0xb3aca2, fogNear: 60, fogFar: 950, hemi: [0xc4d0e2, 0x8a5636], sunColor: 0xffcf9a,
    ground: [['arena', [1.5, 0.82, 0.46], 2.6], ['pedregal', [1.2, 0.78, 0.56], 1.6], ['risco', [1.15, 0.95, 0.85], 3]], edge: ['arena', 0xe6b088] },
  selva: { sky: 'cielo', fog: 0x86a596, fogNear: 6, fogFar: 300, hemi: [0xaed2cf, 0x3f4f2c], sunColor: 0xffcb8c,
    ground: [['suelo', [0.5, 0.84, 0.42], 1], ['hojarasca', [0.6, 0.55, 0.46], 1.25]], edge: ['hojarasca', 0xd8d0b8] },
};

export type Surface = 'asfalto' | 'corteza' | 'corteza-pino' | 'corteza-palma' | 'teja' | 'teja-curva' | 'revoque' | 'tabla' | 'piedra' | 'sillar' | 'tierra' | 'hojarasca' | 'suelo' | 'ladrillo' | 'concreto' | 'banqueta' | 'arena' | 'pedregal' | 'risco' | 'roca';

/** Relieve del agua: suma de ondas que se repite sin costura. */
export function waveTexture(rnd: () => number) {
  const N = 128, wave = new Uint8Array(N * N * 4), waves = Array.from({ length: 14 }, () => [Math.round((rnd() - 0.5) * 14), Math.round((rnd() - 0.5) * 14), rnd() * 6.3, 0.4 + rnd()]);
  for (let i = 0; i < N * N; i++) {
    let dx = 0, dy = 0;
    for (const [a, c, ph, am] of waves) { const t = Math.cos(((i % N) * a + Math.floor(i / N) * c) / N * Math.PI * 2 + ph) * am; dx += t * a; dy += t * c; }
    wave.set([128 + dx * 2.2, 128 + dy * 2.2, 240, 255], i * 4);
  }
  const t = new THREE.DataTexture(wave, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
/** Mar: turquesa donde es bajo y azul en lo hondo, con espuma en la orilla. El color de vértice (r) es la profundidad en metros. */
export function seaMaterial(kit: Kit, rnd: () => number, sky: THREE.Texture, skyYaw: number) {
  const waves = waveTexture(rnd), m = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 0.16, envMap: sky, envMapIntensity: 0.9, normalMap: waves });
  m.envMapRotation.y = skyYaw;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uT = kit.time;
    sh.fragmentShader = `uniform float uT;\n${sh.fragmentShader.replace('#include <color_fragment>', `
      float dep = vColor.r, rag = texture2D(normalMap, vNormalMapUv * 1.7 + uT * 0.006).r + texture2D(normalMap, vNormalMapUv * 0.31 - uT * 0.004).g - 1.0;
      float swash = 0.35 + 0.22 * sin(uT * 0.6 + rag * 5.0), foam = smoothstep(swash + 0.3, swash - 0.1, dep + rag * 0.9) + 0.55 * smoothstep(0.12, 0.0, abs(dep - 1.1 - swash + rag * 1.2));
      foam = clamp(foam, 0.0, 1.0) * smoothstep(0.3, 0.62, texture2D(normalMap, vNormalMapUv * 6.0 + uT * 0.02).g);
      vec3 w = mix(vec3(0.09, 0.36, 0.34), vec3(0.006, 0.055, 0.1), smoothstep(0.0, 8.0, dep));
      diffuseColor = vec4(mix(w, vec3(0.85), foam), max(foam * 0.9, 0.25 + 0.72 * smoothstep(0.0, 4.0, dep)) * smoothstep(-0.05, 0.12, dep));`)
      .replace('#include <normal_fragment_maps>', `
      vec3 w1 = texture2D(normalMap, vNormalMapUv + uT * vec2(0.012, 0.018)).xyz * 2.0 - 1.0, w2 = texture2D(normalMap, vNormalMapUv * 2.7 - uT * vec2(0.03, 0.012)).xyz * 2.0 - 1.0;
      normal = normalize(tbn * vec3((w1.xy + w2.xy * 0.7) * 0.42 / (1.0 + length(vViewPosition) * 0.006), 1.0));`)}`;
  };
  kit.own.push(waves, m);
  return m;
}

export function createKit(renderer: THREE.WebGLRenderer) {
  const loader = new THREE.TextureLoader();
  const waits: Promise<void>[] = [], own: { dispose(): void }[] = [];
  const time = { value: 0 };
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  function tex(name: string, color = true) {
    let done!: () => void;
    waits.push(new Promise((r) => { done = r; }));
    const t = loader.load(`${import.meta.env.BASE_URL}tex/${name}.webp`, () => { renderer.initTexture(t); done(); }, undefined, () => { console.error('Falta la textura', name); done(); }); // a la GPU ya: subirla al aparecer en pantalla da un tirón
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    own.push(t);
    return t;
  }
  const surfaces = new Map<Surface, THREE.MeshStandardMaterial>();
  /** Superficie con color y relieve. Las UV van en metros divididos por el tamaño real de la textura. */
  function surface(name: Surface) {
    let m = surfaces.get(name);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ map: tex(name), normalMap: tex(`${name}-n`, false), vertexColors: true, roughness: name === 'asfalto' ? 0.8 : 0.88 });
      // El asfalto alterna dos muestras de la textura, para que las grietas no se repitan en fila.
      if (name === 'asfalto') m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
          vec3 ra = texture2D(map, vMapUv).rgb, rb = texture2D(map, vMapUv.yx * vec2(0.83, -0.83) + 0.37).rgb;
          diffuseColor.rgb *= mix(ra, rb, smoothstep(0.09, 0.13, texture2D(map, vMapUv * 0.043).g)) * (0.72 + 2.6 * texture2D(map, vMapUv * 0.019 + 0.6).g);`);
      };
      surfaces.set(name, m); own.push(m);
    }
    return m;
  }

  /** Mece la vegetación: `bend` es una expresión GLSL (metros en la punta) que puede usar `position`. */
  function wind(m: THREE.Material, bend: string, frag?: (s: string) => string) {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uT = time;
      sh.vertexShader = `uniform float uT;\n${sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 wo = instanceMatrix[3].xz;
          float wb = ${bend};
          transformed.x += wb * (sin(uT * 1.3 + wo.x * 0.35 + wo.y * 0.2) + 0.4 * sin(uT * 3.1 + wo.y + position.x * 2.0));
          transformed.z += wb * 0.6 * sin(uT * 1.7 + wo.y * 0.3 + position.z * 1.5);
        #endif`)}`;
      if (frag) sh.fragmentShader = frag(sh.fragmentShader);
    };
    m.customProgramCacheKey = () => bend + (frag ? 'f' : '');
    own.push(m);
    return m;
  }
  /** Hojas: recorte por transparencia, normales de copa (sin voltear por detrás) y luz que las atraviesa. */
  function foliage(name: string, bend: string) {
    const m = new THREE.MeshLambertMaterial({ map: tex(name), alphaTest: 0.42, alphaToCoverage: true, side: THREE.DoubleSide, vertexColors: true });
    const s = `vec3(${SUN.x.toFixed(4)}, ${SUN.y.toFixed(4)}, ${SUN.z.toFixed(4)})`;
    return wind(m, bend, (f) => f
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
      .replace('#include <opaque_fragment>', `
        float back = pow(max(dot(-normalize(vViewPosition), (viewMatrix * vec4(${s}, 0.0)).xyz), 0.0), 3.0);
        outgoingLight += diffuseColor.rgb * vec3(0.85, 0.75, 0.3) * back * vColor.g;
        #include <opaque_fragment>`));
  }

  const faded = new Set<THREE.Material>();
  /**
   * Una malla instanciada que aparece punteada según te acercas, no de golpe: empieza a verse a `to` metros y está entera al 75 %.
   * Las copas no se puntean: entran hoja por hoja (`userData.leaf`: vértices por hoja), que contra el cielo no se nota.
   * La de lejos (`from`) se quita después, entre el 75 % y el 55 % de `from`: siempre hay un árbol entero detrás del punteado.
   */
  function fade(g: THREE.BufferGeometry, m: THREE.Material, from: number, to: number) {
    g.setAttribute('fade', new THREE.InstancedBufferAttribute(new Float32Array([from, to, g.userData.leaf ?? 0]), 3, false, 1e6)); // un solo valor para toda la malla
    if (faded.has(m)) return;
    faded.add(m);
    const before = m.onBeforeCompile, key = m.customProgramCacheKey();
    m.onBeforeCompile = (sh, r) => {
      before.call(m, sh, r);
      sh.vertexShader = `attribute vec3 fade; varying vec2 vFade;\n${sh.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
        vFade = vec2(1.0, 0.0);
        #ifdef USE_INSTANCING
          float fd = distance(cameraPosition.xz, instanceMatrix[3].xz);
          if (fade.x > 0.0) vFade.x = smoothstep(fade.x * 0.55, fade.x * 0.75, fd);
          if (fade.y > 0.0) vFade.y = smoothstep(fade.y * 0.75, fade.y, fd);
          if (fade.z > 0.0) {
            float leaf = fract(sin(floor(float(gl_VertexID) / fade.z) * 12.9898) * 43758.5453);
            vFade = leaf >= vFade.x || leaf < vFade.y ? vec2(0.0) : vec2(1.0, 0.0);
          }
          if (vFade.x == 0.0 || vFade.y == 1.0) gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // no se ve: que no se pinte
        #endif`)}`;
      sh.fragmentShader = `varying vec2 vFade;\n${sh.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float dots = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (dots >= vFade.x || dots < vFade.y) discard;`)}`;
    };
    m.customProgramCacheKey = () => `${key} fade`;
  }

  return {
    tex, surface, foliage, wind, fade, time, own,
    ready: () => Promise.all(waits),
    dispose() { own.forEach((x) => x.dispose()); },
  };
}
export type Kit = ReturnType<typeof createKit>;

/** Trozos cuadrados del mapa que se crean al acercarse y se sueltan al alejarse: uno por fotograma, y todos al empezar. */
export function stream(scene: THREE.Scene, size: number, range: number, make: (cx: number, cz: number) => THREE.Object3D | null) {
  const live = new Map<string, THREE.Object3D | null>(), R = Math.ceil(range / size) + 1;
  const drop = (o: THREE.Object3D | null) => {
    o?.removeFromParent();
    o?.traverse((x) => { if ((x as THREE.InstancedMesh).isInstancedMesh) (x as THREE.InstancedMesh).dispose(); else (x as THREE.Mesh).geometry?.dispose(); });
  };
  return (x: number, z: number) => {
    const cx = Math.floor(x / size), cz = Math.floor(z / size), all = !live.has(`${cx},${cz}`);
    const far = (a: number, b: number) => Math.hypot(Math.max(0, Math.abs(x - (a + 0.5) * size) - size / 2), Math.max(0, Math.abs(z - (b + 0.5) * size) - size / 2));
    for (const [k, o] of live) { const [a, b] = k.split(',').map(Number); if (far(a, b) > range + size) { drop(o); live.delete(k); } }
    for (let a = cx - R; a <= cx + R; a++) for (let b = cz - R; b <= cz + R; b++) {
      const k = `${a},${b}`;
      if (live.has(k) || far(a, b) > range) continue;
      const o = make(a, b);
      if (o) scene.add(o);
      live.set(k, o);
      if (!all) return;
    }
  };
}

// ---------- Acabado: la escena se dibuja en HDR y se compone con oclusión, rayos y tono ----------
export function createFinish(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const rt = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthTexture: new THREE.DepthTexture(4, 4),
  });
  const ao = new GTAOPass(scene, camera, 4, 4, { depthTexture: rt.depthTexture! });
  ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.5, thickness: 1.2, scale: 1.25, samples: 12 });
  ao.updatePdMaterial({ radius: 6, samples: 12, rings: 2 });
  ao.output = GTAOPass.OUTPUT.Off;
  const fog = scene.fog as THREE.Fog;
  const u = {
    tC: { value: rt.texture }, tAO: { value: ao.gtaoMap }, tD: { value: rt.depthTexture },
    iP: { value: camera.projectionMatrixInverse }, iV: { value: camera.matrixWorld },
    sunDir: { value: SUN }, sunCol: { value: SUN_COLOR }, sunUv: { value: new THREE.Vector3() },
    fogR: { value: new THREE.Vector2(fog.near, fog.far) },
  };
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: u, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tC, tAO, tD; uniform mat4 iP, iV; uniform vec3 sunDir, sunCol, sunUv; uniform vec2 fogR;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tC, vUv).rgb;
        float z = texture2D(tD, vUv).r;
        vec4 v = iP * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
        vec3 p = v.xyz / v.w;
        float d = length(p), sky = step(1.0, z);
        float haze = mix(smoothstep(fogR.x, fogR.y, d), 0.5, sky);
        // La oclusión se apaga a lo lejos: ahí manda la neblina.
        c *= mix(texture2D(tAO, vUv).r, 1.0, max(sky, smoothstep(30.0, 110.0, d)));
        float toSun = max(dot(normalize((iV * vec4(p, 0.0)).xyz), sunDir), 0.0);
        c += sunCol * pow(toSun, 6.0) * haze * 0.34;
        // Rayos: cuánto cielo se ve en línea recta hacia el sol.
        if (sunUv.z > 0.0) {
          float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec2 st = (sunUv.xy - vUv) / 20.0, q = vUv + st * n;
          float s = 0.0;
          for (int i = 0; i < 20; i++) { s += step(1.0, texture2D(tD, clamp(q, 0.0, 1.0)).r); q += st; }
          c += sunCol * (s / 20.0) * pow(toSun, 3.0) * sunUv.z * 0.3;
        }
        c += (textureLod(tC, vUv, 3.0).rgb + textureLod(tC, vUv, 5.0).rgb) * 0.045; // halo suave
        c *= 0.92;
        c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, 1.12) + mix(vec3(-0.006, 0.004, 0.012), vec3(0.012, 0.004, -0.012), l); // sombras frías, luces cálidas
        c *= 1.0 - 0.35 * pow(length((vUv - 0.5) * vec2(1.05, 0.9)), 2.4);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  const s3 = new THREE.Vector3();
  return {
    resize(w: number, h: number) {
      rt.setSize(w, h);
      ao.setSize(Math.ceil(w / 2), Math.ceil(h / 2)); // a media resolución: es una sombra difusa
    },
    /** Compila todos los materiales antes de empezar (también lo que aún no se ve): sin tirón al llegar al lago. */
    prepare() { renderer.setRenderTarget(rt); renderer.compile(scene, camera); renderer.setRenderTarget(null); },
    render() {
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      ao.render(renderer, rt, rt, 0, false);
      s3.copy(camera.position).addScaledVector(SUN, 500).project(camera);
      const front = camera.getWorldDirection(u.sunUv.value).dot(SUN);
      u.sunUv.value.set(s3.x * 0.5 + 0.5, s3.y * 0.5 + 0.5, THREE.MathUtils.smoothstep(front, 0.1, 0.55));
      renderer.setRenderTarget(null);
      quad.render(renderer);
    },
    dispose() { rt.depthTexture?.dispose(); rt.dispose(); ao.dispose(); (quad.material as THREE.Material).dispose(); quad.dispose(); },
  };
}
export type Finish = ReturnType<typeof createFinish>;

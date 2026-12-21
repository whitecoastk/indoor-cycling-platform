// Vista previa del ciclista: gira despacio sobre una peana y pedalea, para elegir colores.
import * as THREE from 'three';
import { Rider, isShared, type RiderLook } from './rider';

export interface RiderPreview { setLook(look: RiderLook): void; dispose(): void }

export function createRiderPreview(canvas: HTMLCanvasElement, look: RiderLook, reducedMotion: boolean): RiderPreview {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.set(4.3, 2.3, 4.8);
  camera.lookAt(0, 0.9, 0);
  scene.add(new THREE.HemisphereLight(0xe6f0ff, 0x3a4256, 1.8));
  const key = new THREE.DirectionalLight(0xfff3d6, 2.4);
  key.position.set(3, 6, 4); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2 });
  scene.add(key);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.6, 0.16, 28), new THREE.MeshLambertMaterial({ color: 0x1b2336 }));
  base.position.y = -0.08; base.receiveShadow = true;
  scene.add(base);

  const turntable = new THREE.Group();
  scene.add(turntable);
  let rider: Rider | null = null;
  const freeRider = (r: Rider) => r.root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const ms = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    ms.forEach((x) => { if (!isShared(x)) x.dispose(); });
  });
  function setLook(l: RiderLook) {
    if (rider) { turntable.remove(rider.root); freeRider(rider); }
    rider = new Rider(l);
    rider.root.traverse((o) => { o.castShadow = true; });
    turntable.add(rider.root);
  }
  setLook(look);

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  let raf = 0, last = performance.now(), crank = 0, angle = -0.6;
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!reducedMotion) { angle += dt * 0.35; crank += dt * 7; }
    turntable.rotation.y = angle;
    rider?.pose({ crank, wheelSpin: crank * 1.6, stand: 0, celebrate: 0, sway: 0 });
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  return {
    setLook,
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      if (rider) freeRider(rider);
      base.geometry.dispose(); (base.material as THREE.Material).dispose();
      renderer.dispose();
    },
  };
}

import {
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  EquirectangularReflectionMapping,
  Group,
  type Material,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three';

/** A clear sky that fades into the colour of the fog at the horizon. */
export function createSky(horizon: string, zenith: string, between: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 512;
  const c = canvas.getContext('2d')!;
  // The picture wraps around the scene, from straight up at the top to straight down at the bottom.
  const gradient = c.createLinearGradient(0, 0, 0, 512);
  gradient.addColorStop(0, zenith);
  gradient.addColorStop(0.32, between);
  gradient.addColorStop(0.495, horizon);
  gradient.addColorStop(1, horizon);
  c.fillStyle = gradient;
  c.fillRect(0, 0, 4, 512);
  const texture = new CanvasTexture(canvas);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function pavement(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#54585c';
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 26_000; i++) {
    const v = 62 + Math.random() * 46;
    c.fillStyle = `rgba(${v},${v + 2},${v + 4},0.35)`;
    c.fillRect(Math.random() * 512, Math.random() * 512, 1.6, 1.6);
  }
  c.strokeStyle = '#44484b';
  c.lineWidth = 2;
  c.strokeRect(0, 0, 512, 512);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(80, 80);
  texture.anisotropy = 8;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** A proving ground: everything here is plain three.js geometry that `MeshWorld` can read. */
export function createTrack(): Group {
  const track = new Group();
  const add = (
    geometry: BufferGeometry,
    material: Material,
    x: number,
    y: number,
    z: number,
    surface = 'concrete',
  ): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.userData['surface'] = surface;
    mesh.castShadow = mesh.receiveShadow = true;
    track.add(mesh);
    return mesh;
  };
  const concrete = new MeshStandardMaterial({ color: '#b9b5aa', roughness: 0.9 });
  const marker = new MeshStandardMaterial({ color: '#e2622f', roughness: 0.7 });

  add(
    new PlaneGeometry(800, 800).rotateX(-Math.PI / 2),
    new MeshStandardMaterial({ map: pavement(), color: '#a4a6a8', roughness: 0.95 }),
    0,
    0,
    0,
    'asphalt',
  ).castShadow = false;
  // Loose and slippery strips, laid just above the pavement.
  add(new BoxGeometry(14, 0.04, 70), new MeshStandardMaterial({ color: '#8d7a5c', roughness: 1 }), 26, 0, 40, 'gravel');
  add(new BoxGeometry(14, 0.04, 70), new MeshStandardMaterial({ color: '#566b3a', roughness: 1 }), 42, 0, 40, 'grass');
  add(new BoxGeometry(14, 0.04, 70), new MeshStandardMaterial({ color: '#456a7e', roughness: 0.4 }), 58, 0, 40, 'ice');
  add(new BoxGeometry(14, 0.04, 70), new MeshStandardMaterial({ color: '#33383d', roughness: 0.42 }), 74, 0, 40, 'wet');
  // Crash wall, poles and a jump.
  add(new BoxGeometry(24, 3, 1.5), concrete, 0, 1.5, 90);
  for (let i = 0; i < 5; i++) add(new CylinderGeometry(0.28, 0.28, 3, 20), marker, -14 - i * 7, 1.5, 60);
  const ramp = add(new BoxGeometry(8, 0.5, 16), concrete, -30, 1.15, 20);
  ramp.rotation.x = -0.19;
  // A pavement with a kerb all around it.
  add(new BoxGeometry(5, 0.2, 44), concrete, -13, 0.01, 22);
  // Speed bumps and a washboard.
  for (let i = 0; i < 3; i++)
    add(new CylinderGeometry(0.5, 0.5, 9, 20).rotateZ(Math.PI / 2), marker, 12, -0.4, 20 + i * 9);
  for (let i = 0; i < 20; i++) add(new BoxGeometry(5, 0.07, 0.35), concrete, -50, 0, i * 1.3);
  add(new BoxGeometry(1.5, 3, 60), concrete, -64, 1.5, 40);
  return track;
}

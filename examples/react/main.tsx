/** The same as the starter, in React Three Fiber. */
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Car, MeshWorld } from 'opencarjs';
import { type RefObject, StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AudioListener, type DirectionalLight, type Group, Vector3 } from 'three';

function useKeys(): RefObject<Set<string>> {
  const keys = useRef(new Set<string>());
  useEffect(() => {
    const stop = new AbortController();
    addEventListener('keydown', (event) => keys.current.add(event.code), stop);
    addEventListener('keyup', (event) => keys.current.delete(event.code), stop);
    return () => stop.abort();
  }, []);
  return keys;
}

const SUN = new Vector3(8, 20, -6);

function Player({ level, sun }: { level: RefObject<Group | null>; sun: RefObject<DirectionalLight | null> }) {
  const camera = useThree((state) => state.camera),
    keys = useKeys(),
    [car, setCar] = useState<Car | null>(null);

  // Made in an effect, so that Strict Mode and hot reloading clean up after themselves.
  useEffect(() => {
    if (!level.current) return;
    const made = new Car({}, { world: new MeshWorld(level.current) }),
      listener = new AudioListener(),
      stop = new AbortController();
    camera.add(listener);
    // Browsers only allow sound after a click or a key press.
    addEventListener('click', () => void made.enableAudio(listener, stop), { once: true, signal: stop.signal });
    setCar(made);
    return () => {
      stop.abort();
      listener.removeFromParent();
      made.dispose();
    };
  }, [level, camera]);

  useFrame((_, dt) => {
    if (!car) return;
    const held = (...codes: string[]): number => (codes.some((code) => keys.current.has(code)) ? 1 : 0);
    car.input.throttle = held('ArrowUp', 'KeyW');
    car.input.brake = held('ArrowDown', 'KeyS');
    car.input.steer = held('ArrowRight', 'KeyD') - held('ArrowLeft', 'KeyA');
    car.input.handbrake = held('Space');
    if (keys.current.has('KeyR') || car.position.y < -10) car.reset({ position: new Vector3() });
    car.update(dt);
    // The sun goes along, or the car would drive out of its shadows.
    if (sun.current) {
      sun.current.target.position.copy(car.position);
      sun.current.target.updateMatrixWorld();
      sun.current.position.copy(car.position).add(SUN);
    }

    const behind = new Vector3(0, 2.4, -6.5).applyQuaternion(car.quaternion).add(car.position);
    camera.position.lerp(behind, 1 - Math.exp(-6 * dt));
    camera.lookAt(car.position.x, car.position.y + 1, car.position.z);
  });

  return car && <primitive object={car} />;
}

function App() {
  const level = useRef<Group>(null),
    sun = useRef<DirectionalLight>(null);
  return (
    <Canvas shadows="percentage" camera={{ fov: 60, far: 1500, position: [0, 3, -8] }}>
      <color attach="background" args={['#b9cfe0']} />
      <hemisphereLight args={['#ffffff', '#77808a', 2]} />
      <directionalLight ref={sun} position={SUN} intensity={3} castShadow />
      <group ref={level}>
        <mesh rotation-x={-Math.PI / 2} receiveShadow>
          <planeGeometry args={[1000, 1000]} />
          <meshStandardMaterial color="#5d6670" />
        </mesh>
        <mesh position={[0, 0.4, 40]} rotation-x={-0.15} receiveShadow>
          <boxGeometry args={[6, 1, 12]} />
          <meshStandardMaterial color="#d9126a" />
        </mesh>
      </group>
      <gridHelper args={[1000, 100, '#8b949d', '#8b949d']} position-y={0.01} />
      <Player level={level} sun={sun} />
    </Canvas>
  );
}

createRoot(document.querySelector('#root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

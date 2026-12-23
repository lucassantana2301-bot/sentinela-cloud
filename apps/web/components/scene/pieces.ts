import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CustomBlending,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Points,
  ShaderMaterial,
  TubeGeometry,
  Vector3,
} from 'three';
import type { IUniform, Object3D } from 'three';
import type { Random } from './random';
import { SKY } from './sky';

/** As peças da cena 3D, sem React nem página: servem ao mapa do painel e à experiência do invasor. */

export type Triple = readonly [number, number, number];

export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
export const smooth = (value: number): number => value * value * (3 - 2 * value);

const uniform = <T>(value: T): IUniform<T> => ({ value });

/** Relógio e névoa, iguais para todas as peças de uma cena. */
export interface Atmosphere {
  readonly uTime: IUniform<number>;
  readonly uFog: IUniform<Color>;
  readonly uFogDensity: IUniform<number>;
  /** 0 com o brilho ligado: as linhas somam luz. 1 sem ele: ficam opacas, senão a cor da gravidade lavaria sobre o fundo. */
  readonly uSolid: IUniform<number>;
}

export function createAtmosphere(density: number): Atmosphere {
  return { uTime: uniform(0), uFog: uniform(new Color('#0b0b1c')), uFogDensity: uniform(density), uSolid: uniform(0) };
}

const FOG = /* glsl */ `
uniform vec3 uFog; uniform float uFogDensity;
vec3 fogged(vec3 color, float depth) { return mix(color, uFog, 1. - exp(-pow(max(depth * uFogDensity, 0.), 1.6))); }`;

/** Tudo o que uma peça guardou na placa de vídeo. Sem isto, trocar de varredura várias vezes encheria a memória dela. */
export function disposeOf(root: Object3D): void {
  root.traverse((item) => {
    if (!(item instanceof Mesh || item instanceof Points)) return;
    const { geometry, material } = item as Mesh<BufferGeometry, ShaderMaterial>;
    geometry.dispose();
    material.dispose();
  });
}

export interface Block {
  readonly at: Triple;
  readonly size: Triple;
}

export interface Blocks {
  readonly mesh: Mesh;
  /** Raio da onda vermelha, a partir do centro. Negativo: ainda não chegou. */
  readonly wave: IUniform<number>;
  /** O mesmo, da onda verde que desfaz a vermelha. */
  readonly heal: IUniform<number>;
  /** De 0, embaixo do chão, a 1, no lugar. */
  readonly rise: IUniform<number>;
  readonly brightness: IUniform<number>;
}

/** Blocos de aresta clara, com luzes de janela. A cor muda com uma onda que parte do centro. */
export function createBlocks(blocks: readonly Block[], { atmosphere, random, center, lights = 0 }: { readonly atmosphere: Atmosphere; readonly random: Random; readonly center: Vector3; readonly lights?: number }): Blocks {
  const count = blocks.length;
  const at = new Float32Array(count * 3);
  const size = new Float32Array(count * 3);
  const chance = new Float32Array(count);
  for (const [i, block] of blocks.entries()) {
    at.set(block.at, i * 3);
    size.set(block.size, i * 3);
    chance[i] = random();
  }
  const geometry = instancesOf(new BoxGeometry(1, 1, 1), count);
  geometry.setAttribute('aAt', new InstancedBufferAttribute(at, 3));
  geometry.setAttribute('aSize', new InstancedBufferAttribute(size, 3));
  geometry.setAttribute('aChance', new InstancedBufferAttribute(chance, 1));

  const [wave, heal, rise, brightness] = [uniform(-1), uniform(-1), uniform(1), uniform(1)];
  const material = new ShaderMaterial({
    transparent: true,
    uniforms: { ...atmosphere, uCenter: uniform(center.clone()), uWave: wave, uHeal: heal, uRise: rise, uBrightness: brightness, uLights: uniform(lights) },
    vertexShader: /* glsl */ `
attribute vec3 aAt, aSize; attribute float aChance;
uniform vec3 uCenter; uniform float uWave, uRise;
varying vec3 vNormal, vLocal, vSize, vWorld; varying float vDepth, vChance, vRadius;
void main() {
  vNormal = normal; vLocal = position; vSize = aSize; vChance = aChance;
  vRadius = distance(aAt.xz, uCenter.xz);
  vec3 world = position * aSize;
  float crest = exp(-pow((vRadius - uWave) * .28, 2.)) * step(0., uWave);
  world.y = mix(-14., world.y + aAt.y + crest * 3., uRise);
  world.xz += aAt.xz;
  vWorld = world;
  vec4 view = viewMatrix * vec4(world, 1.);
  vDepth = -view.z;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `${FOG}${SKY}
uniform float uWave, uHeal, uLights, uTime, uBrightness;
varying vec3 vNormal, vLocal, vSize, vWorld; varying float vDepth, vChance, vRadius;
void main() {
  vec3 view = normalize(cameraPosition - vWorld);
  float light = .16 + .42 * max(vNormal.y, 0.) + .20 * max(dot(vNormal, normalize(vec3(.3, .2, .9))), 0.);
  float sun = max(dot(vNormal, normalize(vec3(SUN.x, .3, SUN.z))), 0.);
  // Escurece junto da base, onde uma peça tapa a luz da outra.
  float shade = mix(.28, 1., smoothstep(-.5, .35, vLocal.y));
  float fresnel = .05 + .95 * pow(1. - clamp(dot(vNormal, view), 0., 1.), 5.);
  vec3 margin = (.5 - abs(vLocal)) * vSize;
  float border = vNormal.x != 0. ? min(margin.y, margin.z) : vNormal.y != 0. ? min(margin.x, margin.z) : min(margin.x, margin.y);
  float pixel = fwidth(border);
  float edge = (1. - smoothstep(.035, .035 + pixel * 1.5, border)) / (1. + pixel * 9.);
  float hurt = step(0., uWave) * smoothstep(uWave + 1.5, uWave - 1.5, vRadius);
  float healed = step(0., uHeal) * smoothstep(uHeal + 1.5, uHeal - 1.5, vRadius);
  vec3 base = vec3(.030, .034, .055) * (1. + vChance * .8);
  vec3 red = vec3(.34, .006, .020) * (.30 + .75 * vChance);
  vec3 green = vec3(.03, .21, .12) * (.4 + .7 * vChance);
  vec3 color = mix(mix(base, red, hurt), green, healed) * light * 1.9 * shade;
  color += mix(vec3(.46, .19, .09), vec3(.60, .06, .04), hurt * (1. - healed)) * sun * shade * .55;
  color += (skyOf(reflect(-view, vNormal)) + vec3(.02, .024, .05)) * fresnel * 1.6;
  color += edge * mix(mix(vec3(.15, .17, .24), vec3(1., .10, .14), hurt), vec3(.12, .75, .42), healed) * (.30 + .45 * step(.5, vNormal.y));
  color += vec3(1.6, .25, .3) * exp(-pow((vRadius - uWave) * .5, 2.)) * step(0., uWave) * (1. - step(0., uHeal)) * .7;
  color += vec3(.3, 1.5, .8) * exp(-pow((vRadius - uHeal) * .4, 2.)) * step(0., uHeal) * .6;
  if (uLights > 0. && abs(vNormal.x) + abs(vNormal.z) > .5) {
    vec2 wall = vec2(abs(vNormal.x) > .5 ? vLocal.z * vSize.z : vLocal.x * vSize.x, vLocal.y * vSize.y) * vec2(5., 3.2);
    float roll = fract(sin(dot(floor(wall) + vChance * 91., vec2(12.98, 78.23))) * 43758.5);
    float on = step(.72, roll) * step(.35, fract(roll * 17. + uTime * (.12 + roll * .5)));
    float pane = smoothstep(.2, .1, length((fract(wall) - .5) * vec2(1., 1.5)));
    color += pane * on * mix(vec3(1.25, .74, .36), vec3(1.7, .16, .16), hurt * (1. - healed)) * uLights * (1. - smoothstep(18., 60., vDepth));
  }
  // O pé some dentro da nuvem.
  gl_FragColor = vec4(fogged(color, vDepth) * uBrightness, smoothstep(-3.5, -2.1, vWorld.y));
  #include <colorspace_fragment>
}`,
  });
  return { mesh: alwaysDrawn(new Mesh(geometry, material)), wave, heal, rise, brightness };
}

export interface Line {
  readonly mesh: Mesh;
  readonly curve: CatmullRomCurve3;
  readonly color: IUniform<Color>;
  /** Quanto da linha já se desenhou, de 0 a 1. */
  readonly growth: IUniform<number>;
  /** Abertura do corte, de 0 a 1. */
  readonly cut: IUniform<number>;
  /** Em que altura da linha ela se parte. */
  readonly cutAt: IUniform<number>;
  /** De 0, quem ataca passa por aqui, a 1, ninguém mais chega. */
  readonly dead: IUniform<number>;
  readonly strength: IUniform<number>;
  /** Clareia o trecho final, para mostrar onde cortar. */
  readonly hint: IUniform<number>;
}

/** Um trecho do ataque: cresce, pulsa e se parte. */
export function createLine(points: readonly Vector3[], { atmosphere, radius }: { readonly atmosphere: Atmosphere; readonly radius: number }): Line {
  const curve = new CatmullRomCurve3([...points], false, 'centripetal');
  const color = uniform(new Color('#ff0b30'));
  const [growth, cut, cutAt, dead, strength, hint] = [uniform(0), uniform(0), uniform(2), uniform(0), uniform(1), uniform(0)];
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    uniforms: { ...atmosphere, uColor: color, uGrowth: growth, uCut: cut, uCutAt: cutAt, uDead: dead, uStrength: strength, uHint: hint },
    vertexShader: /* glsl */ `
uniform float uCut, uCutAt, uTime;
varying float vAlong, vDepth, vFacing;
void main() {
  vAlong = uv.x;
  vec3 world = position + normal * max(0., -(viewMatrix * vec4(position, 1.)).z - 40.) * .0035;
  float past = uv.x - uCutAt;
  float shake = exp(-abs(past) * 34.) * uCut;
  world.x += sign(past) * shake * sin(uTime * 19. - abs(past) * 90.) * 1.1 * (1. - uCut * .75);
  world.y += shake * 1.5;
  vec4 view = viewMatrix * vec4(world, 1.);
  vDepth = -view.z;
  vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-view.xyz)));
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `
uniform float uGrowth, uCut, uCutAt, uTime, uStrength, uDead, uHint, uSolid; uniform vec3 uColor;
varying float vAlong, vDepth, vFacing;
void main() {
  if (vAlong > uGrowth) discard;
  float past = vAlong - uCutAt;
  if (abs(past) < uCut * .045) discard;
  float dead = max(uDead, step(0., past) * uCut);
  float pulse = pow(fract(vAlong * 1.6 - uTime * .42), 14.) * (1. - dead);
  float tip = exp(-(uGrowth - vAlong) * 70.) * step(uGrowth, .999);
  float ends = exp(-abs(abs(past) - uCut * .045) * 110.) * step(.01, uCut);
  // Depois do corte, o que sobra até ele perde força: a linha já não leva a lugar nenhum.
  vec3 color = mix(uColor * mix(1.35, .5, uCut), vec3(.09), dead);
  color += vec3(1., .55, .6) * (pulse * .9 * (1. - uCut * .7) + tip * 2.4) + vec3(.35, 1., .65) * ends * .9;
  color = mix(color, vec3(1.5) * (.75 + .25 * sin(uTime * 5.)), uHint * (1. - dead) * smoothstep(.55, .62, vAlong));
  gl_FragColor = vec4(color * uStrength * (.35 + .65 * vFacing) * mix(1., .35, smoothstep(60., 230., vDepth)), uSolid * uStrength);
  #include <colorspace_fragment>
}`,
  });
  return { mesh: alwaysDrawn(new Mesh(new TubeGeometry(curve, 96, radius, 8), material)), curve, color, growth, cut, cutAt, dead, strength, hint };
}

export interface Dust {
  readonly points: Points;
  readonly brightness: IUniform<number>;
}

/** Poeira parada no ar, para a câmera ter com o que se comparar. */
export function createDust(count: number, { atmosphere, random, size, place }: { readonly atmosphere: Atmosphere; readonly random: Random; readonly size: number; readonly place: (random: Random) => Triple }): Dust {
  const at = new Float32Array(count * 3);
  const chance = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    at.set(place(random), i * 3);
    chance[i] = random();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(at, 3));
  geometry.setAttribute('aChance', new BufferAttribute(chance, 1));
  const brightness = uniform(1);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { ...atmosphere, uSize: uniform(size), uBrightness: brightness },
    vertexShader: /* glsl */ `
attribute float aChance; uniform float uSize; varying float vChance, vDepth;
void main() {
  vChance = aChance;
  vec4 view = viewMatrix * vec4(position, 1.);
  vDepth = -view.z;
  gl_PointSize = clamp(uSize * (.5 + aChance) * 300. / max(vDepth, 1.), 0., 26.);
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `
uniform float uBrightness; varying float vChance, vDepth;
void main() {
  float glow = smoothstep(.5, .05, length(gl_PointCoord - .5)) * smoothstep(1.5, 7., vDepth) * exp(-vDepth * .008);
  gl_FragColor = vec4(vec3(.8, .84, .95) * (.25 + vChance * .75) * glow * uBrightness, 1.);
  #include <colorspace_fragment>
}`,
  });
  return { points: alwaysDrawn(new Points(geometry, material)), brightness };
}

export interface Atom {
  readonly at: Triple;
  readonly radius: number;
  readonly color: Color;
}

export interface Molecule {
  readonly group: Group;
  readonly center: IUniform<Vector3>;
  readonly spin: IUniform<number>;
  readonly brightness: IUniform<number>;
  /** Afasta os átomos do centro. */
  readonly spread: IUniform<number>;
}

/** Esferas com brilho de contorno e as ligações entre elas. */
export function createMolecule(atoms: readonly Atom[], bonds: readonly (readonly [number, number])[], { atmosphere, random, detail = 3 }: { readonly atmosphere: Atmosphere; readonly random: Random; readonly detail?: number }): Molecule {
  const [center, spin, brightness, spread] = [uniform(new Vector3()), uniform(0), uniform(1), uniform(0)];
  const uniforms = { ...atmosphere, uCenter: center, uSpin: spin, uBrightness: brightness, uSpread: spread };
  const chances = atoms.map(() => random());
  const PLACE = /* glsl */ `
uniform vec3 uCenter; uniform float uSpin, uSpread, uTime;
vec3 placed(vec3 at, float chance) {
  float c = cos(uSpin), s = sin(uSpin), tilt = uSpin * .37;
  at.xz = mat2(c, -s, s, c) * at.xz;
  at.yz = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * at.yz;
  at *= 1. + uSpread * (1.4 + chance * 2.6);
  return at + .16 * vec3(sin(uTime * .9 + chance * 40.), cos(uTime * .8 + chance * 31.), sin(uTime * .7 + chance * 23.)) + uCenter;
}`;

  const at = new Float32Array(atoms.length * 4);
  const color = new Float32Array(atoms.length * 3);
  for (const [i, atom] of atoms.entries()) {
    at.set([...atom.at, atom.radius], i * 4);
    atom.color.toArray(color, i * 3);
  }
  const spheres = instancesOf(new IcosahedronGeometry(1, detail), atoms.length);
  spheres.setAttribute('aAt', new InstancedBufferAttribute(at, 4));
  spheres.setAttribute('aChance', new InstancedBufferAttribute(new Float32Array(chances), 1));
  spheres.setAttribute('aColor', new InstancedBufferAttribute(color, 3));
  const sphereMaterial = new ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
attribute vec4 aAt; attribute float aChance; attribute vec3 aColor;
varying vec3 vNormal, vView, vColor, vSide, vEye; varying float vDepth;${PLACE}
void main() {
  vec3 world = placed(aAt.xyz, aChance) + position * aAt.w;
  vec4 view = viewMatrix * vec4(world, 1.);
  vSide = normal; vEye = normalize(cameraPosition - world);
  vNormal = normalize(mat3(viewMatrix) * normal); vView = normalize(-view.xyz); vColor = aColor; vDepth = -view.z;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `${FOG}${SKY}
uniform float uBrightness; varying vec3 vNormal, vView, vColor, vSide, vEye; varying float vDepth;
void main() {
  vec3 n = normalize(vNormal), v = normalize(vView), l = normalize(vec3(-.5, .8, .55));
  float rim = clamp(1. - dot(n, v), 0., 1.);
  float shine = pow(max(dot(reflect(-l, n), v), 0.), 42.);
  vec3 side = normalize(vSide), bounce = reflect(-normalize(vEye), side);
  vec3 color = vColor * (.035 + .20 * max(dot(n, l), 0.)) + vColor * vec3(1., .46, .22) * pow(max(dot(side, normalize(vec3(SUN.x, .25, SUN.z))), 0.), 1.5) * .75;
  // O céu refletido: embaixo a nuvem, em cima a noite, e a faixa do sol no meio.
  vec3 mirror = bounce.y > 0. ? skyOf(bounce) : mix(vec3(.10, .055, .06), vec3(.012, .013, .03), smoothstep(0., .8, -bounce.y));
  color += mix(vec3(1.), vColor, .55) * mirror * (.55 + 2.2 * pow(rim, 3.)) + vColor * vec3(.35, .42, .75) * pow(rim, 3.) * .55 + shine * .8;
  gl_FragColor = vec4(fogged(color, vDepth * .62) * uBrightness, 1.);
  #include <colorspace_fragment>
}`,
  });

  const [from, to] = [new Float32Array(bonds.length * 4), new Float32Array(bonds.length * 4)];
  for (const [i, [a, b]] of bonds.entries()) {
    from.set([...(atoms[a]?.at ?? [0, 0, 0]), chances[a] ?? 0], i * 4);
    to.set([...(atoms[b]?.at ?? [0, 0, 0]), chances[b] ?? 0], i * 4);
  }
  const rods = instancesOf(new CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0), bonds.length);
  rods.setAttribute('aFrom', new InstancedBufferAttribute(from, 4));
  rods.setAttribute('aTo', new InstancedBufferAttribute(to, 4));
  const rodMaterial = new ShaderMaterial({
    uniforms,
    transparent: true,
    vertexShader: /* glsl */ `
attribute vec4 aFrom, aTo; varying float vDepth, vAlong, vChance;${PLACE}
void main() {
  vec3 a = placed(aFrom.xyz, aFrom.w), y = placed(aTo.xyz, aTo.w) - a;
  float size = length(y); y /= size;
  vec3 x = normalize(cross(y, abs(y.y) > .9 ? vec3(1, 0, 0) : vec3(0, 1, 0))), z = cross(x, y);
  vec4 view = viewMatrix * vec4(a + y * position.y * size + (x * position.x + z * position.z) * .055, 1.);
  vDepth = -view.z; vAlong = position.y; vChance = aFrom.w;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `${FOG}
uniform float uBrightness, uTime, uSpread; varying float vDepth, vAlong, vChance;
void main() {
  vec3 color = vec3(.2, .21, .25) + vec3(1.4, 1.33, 1.33) * pow(fract(vAlong - uTime * .5 + vChance * 9.), 18.);
  gl_FragColor = vec4(fogged(color, vDepth * .62) * uBrightness, clamp(1. - uSpread * 1.1, 0., 1.));
  #include <colorspace_fragment>
}`,
  });
  const group = new Group();
  group.add(alwaysDrawn(new Mesh(rods, rodMaterial)), alwaysDrawn(new Mesh(spheres, sphereMaterial)));
  return { group, center, spin, brightness, spread };
}

/** Ângulo áureo: espalha pontos por uma esfera sem formar fileiras. */
const GOLDEN = 2.399963;

/** Átomos espalhados numa esfera, cada um ligado aos vizinhos mais próximos. É a internet. */
export function cloudOfAtoms(count: number, radius: number, { random, plain, accent }: { readonly random: Random; readonly plain: Color; readonly accent: Color }): { readonly atoms: Atom[]; readonly bonds: [number, number][] } {
  const atoms = Array.from({ length: count }, (_, i): Atom => {
    const y = 1 - (i / (count - 1)) * 2;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const reach = radius * (0.52 + 0.5 * Math.sqrt(random()));
    const roll = random();
    return {
      at: [Math.cos(i * GOLDEN) * ring * reach, y * reach * 0.92, Math.sin(i * GOLDEN) * ring * reach],
      radius: roll > 0.93 ? 1.35 : roll > 0.7 ? 0.72 : 0.36,
      color: roll > 0.965 ? accent : plain,
    };
  });
  // Cada ligação uma vez: a volta entre os mesmos dois desenharia por cima.
  const bonds = new Map<string, [number, number]>();
  for (const [i, atom] of atoms.entries()) {
    const near = atoms.map((other, j) => ({ j, far: distance(atom.at, other.at) })).sort((a, b) => a.far - b.far);
    for (const { j, far } of near.slice(1, 4)) {
      const pair: [number, number] = [Math.min(i, j), Math.max(i, j)];
      if (far < radius * 0.62) bonds.set(pair.join(), pair);
    }
  }
  return { atoms, bonds: [...bonds.values()] };
}

/** Um núcleo e o que gira em volta: uma identidade e o que ela alcança. */
export function atomWithRing(core: Color, ring: Color): { readonly atoms: Atom[]; readonly bonds: [number, number][] } {
  const COUNT = 8;
  const around = Array.from({ length: COUNT }, (_, i): Atom => {
    const y = 1 - (i / (COUNT - 1)) * 2;
    const reach = Math.sqrt(Math.max(0, 1 - y * y));
    return { at: [Math.cos(i * 2.4) * reach * 2.9, y * 2.6, Math.sin(i * 2.4) * reach * 2.9], radius: 0.43 + ((i + 1) % 3) * 0.13, color: ring };
  });
  return { atoms: [{ at: [0, 0, 0], radius: 1.15, color: core }, ...around], bonds: around.map((_, i): [number, number] => [0, i + 1]) };
}

const distance = (a: Triple, b: Triple): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function instancesOf(shape: BufferGeometry, count: number): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.index = shape.index;
  for (const name of ['position', 'normal', 'uv']) {
    const attribute = shape.attributes[name];
    if (attribute !== undefined) geometry.setAttribute(name, attribute);
  }
  geometry.instanceCount = count;
  return geometry;
}

/** O lugar das instâncias só existe no shader: a caixa que o three calcula estaria errada, e a peça sumiria no meio da tela. */
function alwaysDrawn<T extends Object3D>(item: T): T {
  item.frustumCulled = false;
  return item;
}

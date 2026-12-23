import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  Data3DTexture,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RedFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from 'three';
import type { IUniform, PerspectiveCamera, WebGLRenderer } from 'three';
import { randomFrom } from './random';
import type { Atmosphere } from './pieces';

/** O céu de fim de tarde e o mar de nuvens onde a cena se apoia. Tudo é conta: nenhuma imagem para baixar. */

/** De onde vem o que resta de sol: baixo, à direita, atrás da cena. */
export const SKY = /* glsl */ `
const vec3 SUN = vec3(.62, .06, -.78);
vec3 skyOf(vec3 dir) {
  float up = max(dir.y, 0.);
  float side = pow(max(dot(normalize(dir.xz + 1e-5), normalize(SUN.xz)), 0.), 12.);
  vec3 color = mix(vec3(.010, .013, .038), vec3(.003, .004, .014), smoothstep(0., .55, up));
  color += vec3(.012, .012, .034) * exp(-up * 5.);
  return color + vec3(.80, .27, .070) * side * exp(-up * 15.) * .42;
}`;

const NOISE = /* glsl */ `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}`;

export function createSky(): Mesh {
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
varying vec3 vDir;
void main() { vDir = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); }`,
    fragmentShader: /* glsl */ `${SKY}${NOISE}
varying vec3 vDir;
void main() {
  vec3 dir = normalize(vDir);
  vec3 color = skyOf(dir);
  // Faixas finas de nuvem alta, acesas por baixo perto do sol.
  vec2 band = vec2(atan(dir.x, -dir.z) * 2.2, dir.y * 34.);
  float veil = .6 * smoothstep(.45, 1., noise(band) * .6 + noise(band * vec2(2.3, 1.7) + 7.) * .4) * smoothstep(.0, .05, dir.y) * smoothstep(.42, .1, dir.y);
  color += veil * (vec3(.012, .013, .03) + skyOf(vec3(dir.x, 0., dir.z)) * .22);
  vec2 cell = vec2(atan(dir.x, dir.z) * 90., dir.y * 120.);
  float star = step(.988, hash(floor(cell))) * smoothstep(.3, .0, length(fract(cell) - .5)) * smoothstep(.12, .5, dir.y);
  gl_FragColor = vec4(color + star * vec3(.5, .55, .7), 1.);
  #include <colorspace_fragment>
}`,
  });
  const mesh = new Mesh(new SphereGeometry(10, 32, 24), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

export interface CloudSea {
  readonly mesh: Mesh;
  /** Onde está o que o invasor alcança, e quanto disso ainda está em risco. */
  readonly threatAt: IUniform<Vector3>;
  readonly threat: IUniform<number>;
}

/** Lado do cubo de ruído. Ele se repete sem emenda, e a placa de vídeo o suaviza de graça. */
const CUBE = 48;

/** Bolhas de vários tamanhos num cubo: 1 no miolo de cada uma, 0 entre elas. É a matéria da nuvem. */
export function billows(): Uint8Array<ArrayBuffer> {
  const random = randomFrom(23);
  const layers = [4, 8, 16].map((cells) => ({ cells, spots: Float32Array.from({ length: cells ** 3 * 3 }, () => random()) }));
  const cube = new Uint8Array(CUBE ** 3);
  for (let i = 0; i < cube.length; i += 1) {
    const at = [i % CUBE, Math.floor(i / CUBE) % CUBE, Math.floor(i / CUBE ** 2)] as const;
    const [large = 0, middle = 0, small = 0] = layers.map(({ cells, spots }) => 1 - Math.min(1, nearest(at, cells, spots)));
    cube[i] = Math.round(255 * (large * 0.58 + middle * 0.28 + small * 0.14));
  }
  return cube;
}

/** Distância até o ponto sorteado mais perto, em casas. As bordas do cubo se emendam. */
function nearest([x, y, z]: readonly [number, number, number], cells: number, spots: Float32Array): number {
  const scale = cells / CUBE;
  const [cx, cy, cz] = [Math.floor(x * scale), Math.floor(y * scale), Math.floor(z * scale)];
  let best = 9;
  for (let k = -1; k <= 1; k += 1)
    for (let j = -1; j <= 1; j += 1)
      for (let i = -1; i <= 1; i += 1) {
        const spot = (((cz + k + cells) % cells) * cells * cells + ((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells)) * 3;
        const dx = cx + i + (spots[spot] ?? 0) - x * scale;
        const dy = cy + j + (spots[spot + 1] ?? 0) - y * scale;
        const dz = cz + k + (spots[spot + 2] ?? 0) - z * scale;
        best = Math.min(best, dx * dx + dy * dy + dz * dz);
      }
  return Math.sqrt(best);
}

export interface Clouds {
  /** Põe as nuvens já calculadas atrás das peças. */
  readonly mesh: Mesh;
  /** Onde está o que o invasor alcança, e quanto disso ainda está em risco. */
  readonly threatAt: IUniform<Vector3>;
  readonly threat: IUniform<number>;
  /** Calcula as nuvens deste instante, antes de desenhar a cena. `width` é quantos pontos de largura cabem no fôlego do aparelho. */
  readonly render: (renderer: WebGLRenderer, camera: PerspectiveCamera, width: number) => void;
  readonly dispose: () => void;
}

/**
 * Um mar de nuvens com volume: cada ponto da tela percorre a camada e soma a luz que encontra. Pesa, então é
 * calculado numa imagem pequena e ampliado; nuvem é macia, e a diferença não aparece.
 */
export function createClouds({ atmosphere, top, isLight }: { readonly atmosphere: Atmosphere; readonly top: number; readonly isLight: boolean }): Clouds {
  const matter = new Data3DTexture(billows(), CUBE, CUBE, CUBE);
  matter.format = RedFormat;
  matter.minFilter = matter.magFilter = LinearFilter;
  matter.wrapS = matter.wrapT = matter.wrapR = RepeatWrapping;
  matter.unpackAlignment = 1;
  matter.needsUpdate = true;

  const [threatAt, threat] = [{ value: new Vector3() }, { value: 0 }];
  const [unproject, eye, screen] = [new Matrix4(), new Vector3(), new Vector2()];
  const small = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false });
  const marcher = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    defines: { STEPS: isLight ? 28 : 50, TOP: top.toFixed(2), DEEP: '9.0' },
    uniforms: { ...atmosphere, uMatter: { value: matter }, uUnproject: { value: unproject }, uEye: { value: eye }, uThreatAt: threatAt, uThreat: threat },
    vertexShader: /* glsl */ `
uniform mat4 uUnproject; varying vec3 vRay;
uniform vec3 uEye;
void main() { vec4 far = uUnproject * vec4(position.xy, 1., 1.); vRay = far.xyz / far.w - uEye; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: /* glsl */ `precision highp sampler3D;${SKY}
uniform sampler3D uMatter; uniform vec3 uEye, uThreatAt; uniform float uTime, uThreat; varying vec3 vRay;
float thick(vec3 at, bool fine) {
  float level = (at.y - (TOP - DEEP)) / DEEP;
  vec3 p = at + vec3(uTime * .16, 0., uTime * .05);
  float bank = texture(uMatter, p * vec3(.0085, .010, .0085)).r;
  float body = texture(uMatter, p * vec3(.026, .030, .026) + .37).r;
  float form = bank * .62 + body * .52 - .36 - .52 * smoothstep(.30, 1., level);
  if (fine) form -= (1. - texture(uMatter, p * .083 + .11).r) * .24 + (1. - texture(uMatter, p * .21).r) * .11 - .10;
  return clamp(form * 5., 0., 1.) * smoothstep(1., .93, level);
}
void main() {
  vec3 dir = normalize(vRay);
  if (dir.y > -.002) { gl_FragColor = vec4(0.); return; }
  float near = max((TOP - uEye.y) / dir.y, 0.), far = min((TOP - DEEP - uEye.y) / dir.y, near + 90.);
  float jitter = fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))));
  vec3 sun = normalize(vec3(SUN.x, .30, SUN.z)), light = vec3(0.);
  float clear = 1., stride = (far - near) / float(STEPS), along = near + stride * jitter;
  float glare = .15 + 1.25 * pow(max(dot(dir, sun), 0.), 5.);
  for (int i = 0; i < STEPS; i++) {
    vec3 at = uEye + dir * along;
    float body = thick(at, true);
    if (body > .01) {
      float ahead = thick(at + sun * 1.1, true) * 1.1 + thick(at + sun * 3.2, false) * 2.4;
      float open = smoothstep(TOP - DEEP, TOP, at.y);
      float lit = exp(-ahead * 1.25) * (1. - exp(-body * 3.2 - .25));
      vec3 color = mix(vec3(.004, .005, .014), vec3(.040, .050, .108), open * open);
      color += vec3(1.15, .43, .17) * lit * glare * (.25 + .75 * open);
      vec2 away = (at.xz - uThreatAt.xz) * vec2(.8, 1.);
      color += vec3(1.15, .030, .042) * uThreat * (.84 + .16 * sin(uTime * 1.1)) * exp(-dot(away, away) / 260.) * (1. - open) * (1.2 - .7 * body);
      color = mix(color, skyOf(vec3(dir.x, 0., dir.z)), 1. - exp(-pow(max(along - 45., 0.) * .0135, 1.6)));
      float taken = 1. - exp(-body * stride * 1.15);
      light += clear * taken * color;
      clear *= 1. - taken;
      if (clear < .02) break;
    }
    along += stride;
  }
  // O que passa por baixo de tudo é noite, e ao longe tudo vira céu.
  float hazy = 1. - exp(-pow(max(near - 60., 0.) * .010, 1.8));
  vec3 below = mix(vec3(.003, .003, .010), skyOf(vec3(dir.x, 0., dir.z)), hazy);
  vec2 hole = uEye.xz + dir.xz * near - uThreatAt.xz;
  below += vec3(.42, .010, .016) * uThreat * exp(-dot(hole, hole) / 300.);
  gl_FragColor = vec4(light + clear * below, smoothstep(.002, .012, -dir.y));
}`,
  });
  const stage = new Scene();
  stage.add(wholeScreen(marcher));

  const mesh = wholeScreen(
    new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      // Opaco para o three, que o desenha antes das peças; a mistura com o céu vem do blending.
      transparent: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      uniforms: { uSmall: { value: small.texture } },
      vertexShader: /* glsl */ `varying vec2 vAt; void main() { vAt = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`,
      // Média de nove pontos: some com o granulado do sorteio de cada raio.
      fragmentShader: /* glsl */ `
uniform sampler2D uSmall; varying vec2 vAt;
void main() {
  vec2 texel = 1. / vec2(textureSize(uSmall, 0)); vec4 sum = vec4(0.);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) sum += texture2D(uSmall, vAt + vec2(x, y) * texel * .8) * (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.);
  vec4 color = sum / 16.;
  gl_FragColor = vec4(color.rgb * color.a, color.a);
  #include <colorspace_fragment>
}`,
    }),
  );
  mesh.renderOrder = -5;

  return {
    mesh,
    threatAt,
    threat,
    render(renderer, camera, widest) {
      renderer.getDrawingBufferSize(screen);
      const shrink = Math.min(1, widest / Math.max(screen.x, 1));
      const [width, height] = [Math.max(1, Math.round(screen.x * shrink)), Math.max(1, Math.round(screen.y * shrink))];
      if (small.width !== width || small.height !== height) small.setSize(width, height);
      unproject.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      eye.setFromMatrixPosition(camera.matrixWorld);
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(small);
      renderer.render(stage, camera);
      renderer.setRenderTarget(before);
    },
    dispose() {
      matter.dispose();
      small.dispose();
      marcher.dispose();
      mesh.geometry.dispose();
    },
  };
}

/** Um triângulo que cobre a tela toda. */
function wholeScreen(material: ShaderMaterial): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

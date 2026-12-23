import { Color, Group, HalfFloatType, MathUtils, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { Severity } from '@sentinela/core/browser';
import { createFrameBudget } from '../../lib/frame-budget';
import type { Bounds, Shift } from '../../lib/label-layout';
import { separateLabels } from '../../lib/label-layout';
import type { SceneEdge, SceneGraph, SceneNode, SceneState } from '../../lib/scene-graph';
import type { Atmosphere, Block, Blocks, Line, Molecule } from './pieces';
import { atomWithRing, clamp01, cloudOfAtoms, createAtmosphere, createBlocks, createDust, createLine, createMolecule, disposeOf, smooth } from './pieces';
import type { Random } from './random';
import { randomFrom } from './random';
import { createClouds, createSky } from './sky';

export interface SceneOptions {
  /** Onde o canvas entra. Também é ele que a pessoa arrasta para girar a cena. */
  readonly host: HTMLElement;
  /** O nome de cada ponto é um botão da página, para teclado e leitor de tela. A cena só o põe no lugar. */
  readonly labelOf: (nodeId: string) => HTMLElement | undefined;
  /** Quanto os textos ocupam de cada lado. A cena se centra no que sobra. */
  readonly insets: () => Bounds;
  readonly colors: Readonly<Record<Severity, string>>;
  /** Quem pediu menos movimento vê a mesma cena, parada. */
  readonly isCalm: boolean;
  /** Celular começa sem o brilho, que pesa mais do que aparece numa tela pequena. */
  readonly isSmall: boolean;
  /** A placa de vídeo desistiu: a página troca para o mapa em 2D. */
  readonly onFail: () => void;
}

export interface AttackScene {
  /** Troca a varredura. `hasCalmTarget` desenha o projeto sem nenhuma linha até ele. */
  readonly show: (graph: SceneGraph, hasCalmTarget: boolean) => void;
  readonly update: (state: SceneState) => void;
  readonly dispose: () => void;
}

interface PlacedNode {
  readonly node: SceneNode;
  readonly at: Vector3;
  readonly group: Group;
  readonly blocks?: Blocks;
  readonly molecule?: Molecule;
  /** Vai de 1, quem ataca chega, a 0. */
  alive: number;
}

interface PlacedEdge {
  readonly edge: SceneEdge;
  readonly line: Line;
  readonly column: number;
}

interface World {
  readonly root: Group;
  readonly nodes: readonly PlacedNode[];
  readonly edges: readonly PlacedEdge[];
  readonly bornAt: number;
}

/** A mesma largura em que o CSS põe os textos ao lado da cena, e não embaixo. */
const WIDE = '(min-width: 64rem)';
const FOG_DENSITY = 0.0042;
const COLUMN_DELAY = 0.42;
/** As nuvens passam logo abaixo das peças, que ficam apoiadas nelas. */
const CLOUD_TOP = 0.6;
/** Pontos de largura da imagem das nuvens. Quando o aparelho cansa, é a primeira coisa a encolher. */
const CLOUD_WIDTH = { full: 760, plain: 560, light: 360, still: 900 } as const;
/** Altura do nome acima de cada peça. */
const LABEL_HEIGHT: Readonly<Partial<Record<SceneNode['kind'], number>>> = { project: 3.4, internet: 6.2 };
const NOTHING: SceneState = { edges: new Map(), reached: new Set() };

export async function startAttackScene(options: SceneOptions): Promise<AttackScene> {
  const { host, isCalm } = options;
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  host.append(canvas);

  const scene = new Scene();
  const camera = new PerspectiveCamera(36, 1, 0.3, 400);
  const atmosphere = createAtmosphere(FOG_DENSITY);
  const clouds = createClouds({ atmosphere, top: CLOUD_TOP, isLight: options.isSmall });
  scene.add(createSky(), clouds.mesh, airDust(atmosphere));
  const budget = createFrameBudget(options.isSmall ? 'plain' : 'full');
  const composer = budget.quality() === 'full' ? await glow(renderer, scene, camera) : undefined;

  let world: World = { root: new Group(), nodes: [], edges: [], bornAt: 0 };
  let graph: SceneGraph | undefined;
  let hasCalmTarget = false;
  let state = NOTHING;
  let size = { width: 1, height: 1, isWide: true };
  let labelSizes = new Map<string, { width: number; height: number }>();
  let labelShift: readonly Shift[] = [];

  const turn = { x: 0, y: 0, goalX: 0, goalY: 0 };
  let grab: { readonly x: number; readonly y: number; readonly fromX: number; readonly fromY: number } | undefined;

  let isOnScreen = true;
  let frame = 0;
  let last = 0;
  let isDirty = true;
  const isStill = () => isCalm || budget.quality() === 'still';
  const canDraw = () => isOnScreen && !document.hidden;

  function build() {
    scene.remove(world.root);
    disposeOf(world.root);
    if (graph === undefined) return;
    const random = randomFrom(7);
    const root = new Group();
    const shown = hasCalmTarget ? [...graph.nodes, calmTarget(graph)] : graph.nodes;
    const nodes = shown.map((node): PlacedNode => {
      const at = size.isWide ? new Vector3(node.along, 0.6, node.across) : new Vector3(node.across * 0.72, 0.6, -node.along * 1.05);
      const piece = pieceOf(node, at, { atmosphere, random, isWide: size.isWide });
      root.add(piece.group);
      return { node, at, alive: state.reached.has(node.id) ? 1 : 0, ...piece };
    });
    const byId = new Map(nodes.map((item) => [item.node.id, item]));
    const edges = graph.edges.flatMap((edge): PlacedEdge[] => {
      const [from, to] = [byId.get(edge.from), byId.get(edge.to)];
      if (from === undefined || to === undefined) return [];
      const line = createLine(archOf(from.at, to.at), { atmosphere, radius: 0.085 });
      line.cutAt.value = 0.5;
      root.add(line.mesh);
      return [{ edge, line, column: from.node.column }];
    });
    scene.add(root);
    world = { root, nodes, edges, bornAt: performance.now() };
    labelShift = [];
    measureLabels();
    wake();
  }

  function measureLabels() {
    labelSizes = new Map(
      world.nodes.flatMap(({ node }) => {
        const label = options.labelOf(node.id);
        return label === undefined ? [] : [[node.id, { width: label.offsetWidth, height: label.offsetHeight }]];
      }),
    );
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    if (width === 0 || height === 0) return;
    const wasWide = size.isWide;
    size = { width, height, isWide: window.matchMedia(WIDE).matches };
    const ratio = Math.min(window.devicePixelRatio, { full: 1.75, plain: 1.5, light: 1, still: 1.5 }[budget.quality()]);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    composer?.setPixelRatio(ratio);
    composer?.setSize(width, height);
    camera.aspect = width / height;
    if (size.isWide === wasWide) measureLabels();
    else build();
    wake();
  }

  function wake() {
    isDirty = true;
    if (frame === 0 && canDraw()) {
      last = performance.now();
      frame = requestAnimationFrame(draw);
    }
  }

  function draw(now: number) {
    frame = 0;
    if (!canDraw()) return;
    const elapsed = now - last;
    last = now;
    if (!isStill() && budget.add(elapsed)) resize();
    if (!isStill() || isDirty) {
      isDirty = false;
      pose(now, isStill() ? 1 : Math.min(0.05, elapsed / 1000));
      const glowing = composer !== undefined && budget.quality() === 'full' ? composer : undefined;
      atmosphere.uSolid.value = glowing === undefined ? 1 : 0;
      clouds.render(renderer, camera, CLOUD_WIDTH[budget.quality()] * (options.isSmall ? 0.5 : 1));
      if (glowing !== undefined) glowing.render();
      else renderer.render(scene, camera);
    }
    if (!isStill()) frame = requestAnimationFrame(draw);
  }

  /** Põe tudo no lugar deste instante. Parada, a cena já nasce no fim de cada movimento. */
  function pose(now: number, seconds: number) {
    const still = isStill();
    const time = still ? 3 : now / 1000;
    const ease = still ? 1 : 1 - Math.exp(-seconds * 6);
    const age = still ? 9 : (now - world.bornAt) / 1000;
    atmosphere.uTime.value = time;
    turn.x += (turn.goalX - turn.x) * ease;
    turn.y += (turn.goalY - turn.y) * ease;
    aim(still ? 0 : Math.sin(time * 0.13) * 0.07);

    for (const { edge, line, column } of world.edges) {
      const { status, severity, isDimmed } = state.edges.get(edge.id) ?? { status: 'open', severity: 'alta', isDimmed: false };
      line.color.value.set(options.colors[severity]);
      line.growth.value = smooth(clamp01((age - 0.25 - column * COLUMN_DELAY) / 0.6));
      approach(line.cut, status === 'cut' ? 1 : 0, ease * 0.9);
      approach(line.dead, status === 'dead' ? 1 : 0, ease);
      approach(line.strength, isDimmed ? 0.22 : 1, ease);
    }
    const target = world.nodes.find(({ node }) => node.kind === 'project');
    if (target !== undefined) clouds.threatAt.value.copy(target.at);
    clouds.threat.value = target === undefined ? 0 : target.alive * smooth(clamp01((age - 0.35 - target.node.column * COLUMN_DELAY) / 1.2));

    for (const item of world.nodes) {
      const { node, blocks, molecule } = item;
      const isReached = state.reached.has(node.id);
      item.alive = MathUtils.lerp(item.alive, isReached ? 1 : 0, still ? 1 : ease * 0.6);
      const arrival = clamp01((age - 0.35 - node.column * COLUMN_DELAY) / 0.5);
      if (molecule !== undefined) {
        molecule.spin.value = still ? 0.4 : time * (node.kind === 'internet' ? 0.16 : 0.42);
        molecule.brightness.value = (0.32 + 0.68 * item.alive) * smooth(clamp01(age * 2 - node.column * 0.3));
      }
      if (blocks !== undefined && node.kind !== 'firewall' && node.id !== CALM_TARGET) {
        const reach = node.kind === 'project' ? 12 : 7;
        blocks.wave.value = arrival > 0 ? arrival * reach : -1;
        blocks.heal.value = item.alive < 0.985 ? (1 - item.alive) * reach * 1.1 : -1;
      }
    }
    placeLabels(age, ease);
  }

  function aim(sway: number) {
    const { width, height, isWide } = size;
    const around = turn.x + (isWide ? -0.34 : 0) + sway;
    const tilt = (isWide ? 0.15 : 0.74) + turn.y;
    const far = isWide ? 65 * Math.max(1, 1.78 / camera.aspect) : 78 * Math.max(1, 0.86 / camera.aspect);
    const target = new Vector3(isWide ? 1 : 0, 0, isWide ? 1.4 : 0);
    camera.position.set(target.x + Math.sin(around) * Math.cos(tilt) * far, Math.sin(tilt) * far, target.z + Math.cos(around) * Math.cos(tilt) * far);
    camera.lookAt(target);
    const free = options.insets();
    const shiftX = width / 2 - (free.left + free.right) / 2;
    const shiftY = isWide ? height * 0.1 : height / 2 - (free.top + free.bottom) / 2;
    camera.setViewOffset(width, height, shiftX, shiftY, width, height);
    camera.updateMatrixWorld();
  }

  function placeLabels(age: number, ease: number) {
    // No celular o alvo fica no alto: posto primeiro, ele não troca de lugar com quem vem antes dele no caminho.
    const inOrder = size.isWide ? world.nodes : world.nodes.toReversed();
    const labelled = inOrder.flatMap(({ node, at }) => {
      const label = options.labelOf(node.id);
      const box = labelSizes.get(node.id);
      if (label === undefined || box === undefined) return [];
      const point = at.clone().setY(at.y + (LABEL_HEIGHT[node.kind] ?? 4.3) * Math.max(0.7, node.scale)).project(camera);
      return [{ node, label, box: { ...box, x: (point.x * 0.5 + 0.5) * size.width, y: (0.5 - point.y * 0.5) * size.height - box.height / 2 } }];
    });
    const goals = separateLabels(labelled.map(({ box }) => box), labelShift, options.insets());
    labelShift = goals.map((goal, i) => {
      const known = labelShift[i] ?? goal;
      return { x: MathUtils.lerp(known.x, goal.x, ease), y: MathUtils.lerp(known.y, goal.y, ease) };
    });
    for (const [i, { node, label, box }] of labelled.entries()) {
      const shift = labelShift[i] ?? { x: 0, y: 0 };
      label.style.transform = `translate(${(box.x + shift.x - box.width / 2).toFixed(1)}px, ${(box.y + shift.y).toFixed(1)}px)`;
      label.style.opacity = String(clamp01((age - 0.35 - node.column * COLUMN_DELAY) / 0.5));
    }
  }

  // Na horizontal gira; na vertical, no toque, quem anda é a página (touch-action: pan-y).
  function onDown(event: PointerEvent) {
    grab = { x: event.clientX, y: event.clientY, fromX: turn.goalX, fromY: turn.goalY };
    canvas.setPointerCapture(event.pointerId);
  }
  function onMove(event: PointerEvent) {
    if (grab === undefined) return;
    turn.goalX = grab.fromX + (event.clientX - grab.x) / 260;
    if (event.pointerType !== 'touch') turn.goalY = MathUtils.clamp(grab.fromY + (event.clientY - grab.y) / 400, -0.35, 0.5);
    wake();
  }
  const onUp = () => (grab = undefined);
  const onLost = (event: Event) => {
    event.preventDefault();
    options.onFail();
  };
  const listeners = new AbortController();
  const { signal } = listeners;
  canvas.addEventListener('pointerdown', onDown, { signal });
  canvas.addEventListener('pointermove', onMove, { signal });
  canvas.addEventListener('pointerup', onUp, { signal });
  canvas.addEventListener('pointercancel', onUp, { signal });
  canvas.addEventListener('webglcontextlost', onLost, { signal });
  document.addEventListener('visibilitychange', wake, { signal });
  const sizes = new ResizeObserver(resize);
  sizes.observe(host);
  const visibility = new IntersectionObserver(([entry]) => {
    isOnScreen = entry?.isIntersecting ?? true;
    wake();
  });
  visibility.observe(host);
  // Com a letra certa os nomes mudam de largura.
  void document.fonts.ready.then(() => {
    if (signal.aborted) return;
    measureLabels();
    wake();
  });

  return {
    show(next, calm) {
      graph = next;
      hasCalmTarget = calm;
      state = NOTHING;
      build();
    },
    update(next) {
      const isFirst = state === NOTHING;
      state = next;
      // Uma varredura que chega não sai de "alcançado" para "interrompido": já nasce como é.
      if (isFirst) for (const item of world.nodes) item.alive = next.reached.has(item.node.id) ? 1 : 0;
      wake();
    },
    dispose() {
      listeners.abort();
      sizes.disconnect();
      visibility.disconnect();
      cancelAnimationFrame(frame);
      isOnScreen = false;
      disposeOf(scene);
      clouds.dispose();
      for (const pass of composer?.passes ?? []) pass.dispose();
      composer?.dispose();
      renderer.dispose();
      // O navegador só deixa alguns contextos abertos por página, e não devolve sozinho os que ficaram para trás.
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

function approach(uniform: { value: number }, goal: number, ease: number) {
  uniform.value = Math.abs(goal - uniform.value) < 0.004 ? goal : uniform.value + (goal - uniform.value) * ease;
}

const CALM_TARGET = 'alvo-sem-caminho';

/** O projeto existe, e nenhuma linha chega nele. */
function calmTarget({ nodes }: SceneGraph): SceneNode {
  const along = nodes.length === 0 ? 12 : 21;
  return { id: CALM_TARGET, kind: 'project', label: '', detail: '', column: 4, along, across: 0, scale: 1, pathCount: 0 };
}

/** A linha sobe no meio, para não atravessar o que está entre os dois pontos. */
function archOf(from: Vector3, to: Vector3): Vector3[] {
  const top = from.clone().lerp(to, 0.5);
  top.y += 1.7 + from.distanceTo(to) * 0.05;
  return [from, from.clone().lerp(top, 0.55), top, to.clone().lerp(top, 0.55), to];
}

/** Pó no ar, para a câmera ter com o que se comparar. */
function airDust(atmosphere: Atmosphere) {
  return createDust(260, { atmosphere, random: randomFrom(11), size: 0.06, place: (roll) => [(roll() - 0.5) * 90, roll() * 18 - 3, (roll() - 0.5) * 60] }).points;
}

interface PieceContext {
  readonly atmosphere: Atmosphere;
  readonly random: Random;
  readonly isWide: boolean;
}

/** A forma diz o que é cada ponto: um muro com vão, uma torre, uma pilha de caixas, um disco, uma cidade. */
function pieceOf({ kind, scale }: SceneNode, at: Vector3, context: PieceContext): { readonly group: Group; readonly blocks?: Blocks; readonly molecule?: Molecule } {
  const { atmosphere, random, isWide } = context;
  if (kind === 'internet' || kind === 'identity') {
    const { atoms, bonds } =
      kind === 'internet'
        ? cloudOfAtoms(90, 5, { random, plain: new Color('#dfe3ee'), accent: new Color('#ff3b57') })
        : atomWithRing(new Color('#ffbe3d'), new Color('#e9e9ee'));
    const sized = atoms.map((atom) => ({ ...atom, radius: atom.radius * scale, at: [atom.at[0] * scale, atom.at[1] * scale, atom.at[2] * scale] as const }));
    const molecule = createMolecule(sized, bonds, { atmosphere, random });
    molecule.center.value.copy(at);
    return { group: molecule.group, molecule };
  }
  const { list, lights } = shapeOf(kind, { random, isWide });
  const blocks = createBlocks(
    list.map(({ at: [x, y, z], size: [w, h, d] }) => ({ at: [at.x + x * scale, at.y + y * scale, at.z + z * scale], size: [w * scale, h * scale, d * scale] })),
    { atmosphere, random, center: at, lights },
  );
  const group = new Group();
  group.add(blocks.mesh);
  return { group, blocks };
}

function shapeOf(kind: SceneNode['kind'], { random, isWide }: Omit<PieceContext, 'atmosphere'>): { readonly list: Block[]; readonly lights: number } {
  const grid = (count: number) => Array.from({ length: count }, (_, i) => i - (count - 1) / 2);
  switch (kind) {
    case 'firewall':
      // O vão no meio é a porta aberta: é por ele que a linha passa.
      return {
        lights: 0,
        list: grid(7).flatMap((y) =>
          grid(7).flatMap((side): Block[] => {
            if (Math.abs(y) <= 1.2 && Math.abs(side) <= 1.2) return [];
            const depth = random() * 0.3;
            return [isWide ? { at: [depth, y, side], size: [1.1, 0.95, 0.95] } : { at: [side, y, depth], size: [0.95, 0.95, 1.1] }];
          }),
        ),
      };
    case 'bucket':
      return { lights: 0, list: grid(3).flatMap((x) => grid(3).flatMap((y) => grid(3).map((z): Block => ({ at: [x * 1.15, y * 1.15, z * 1.15], size: [1.02, 1.02, 1.02] })))) };
    case 'database':
      return { lights: 0.9, list: grid(4).map((y): Block => ({ at: [0, y * 1.05, 0], size: [3.4, 0.86, 3.4] })) };
    case 'project':
      return {
        lights: 0.7,
        list: grid(19).flatMap((x) =>
          grid(19).flatMap((z): Block[] => {
            const far = Math.hypot(x, z);
            if (far > 9.3) return [];
            const height = 0.5 + random() ** 3 * 3.6 * (1.2 - far / 11) + (far < 1.5 ? 3 : 0);
            // Desce além do chão: o pé fica escondido na nuvem.
            return [{ at: [x * 0.92, (height - 2.4) / 2 - 3.6, z * 0.92], size: [0.8, height + 2.4, 0.8] }];
          }),
        ),
      };
    default:
      // Um rack: gavetas com luz, separadas por frestas, sobre uma base.
      return { lights: 1.3, list: [{ at: [0, -3.5, 0], size: [3, 0.35, 3] }, ...grid(7).map((y): Block => ({ at: [0, y * 0.86 - 0.35, 0], size: [2.3, 0.74, 2.3] }))] };
  }
}

/** O brilho em volta das linhas. Só carrega em quem vai usar. */
async function glow(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
    import('three/addons/postprocessing/EffectComposer.js'),
    import('three/addons/postprocessing/RenderPass.js'),
    import('three/addons/postprocessing/UnrealBloomPass.js'),
    import('three/addons/postprocessing/OutputPass.js'),
  ]);
  const composer = new EffectComposer(renderer, new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4 }));
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.5, 0.7, 0.62));
  composer.addPass(new OutputPass());
  return composer;
}

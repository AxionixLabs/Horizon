import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import { useProjectOrbit, type OrbitAngle } from "./useProjectOrbit.js";
import { ALL_PROJECTS_ID } from "./project-scope.js";
import "./project-constellation.css";

interface Props { board: WorkflowBoard; selectedId: string; selectProject: (id: string) => void }
interface Point { x: number; y: number; z: number }
interface OrbitFrame {
  width: number;
  height: number;
  rings: SVGPathElement[];
  nodes: { point: Point; element: HTMLButtonElement; link: SVGLineElement; satellites: SVGCircleElement[] }[];
}
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const RADIUS = 78;
const STARS = [
  [26, 42, 1.1, .52], [48, 116, .8, .38], [74, 28, .7, .56], [88, 166, 1, .34],
  [112, 62, .7, .44], [126, 190, .8, .36], [146, 30, .9, .46], [178, 182, .7, .38],
  [196, 44, .8, .5], [214, 152, 1, .34], [238, 76, .7, .48], [258, 176, .9, .4],
  [278, 46, .8, .42], [294, 132, .7, .36], [304, 92, 1, .48], [42, 178, .6, .32],
] as const;

function spiralPath(phase: number) {
  return Array.from({ length: 32 }, (_, index) => {
    const progress = index / 31;
    const angle = progress * Math.PI * 2.4 + phase;
    const radius = 12 + progress * 126;
    const x = 160 + Math.cos(angle) * radius;
    const y = 108 + Math.sin(angle) * radius * .42;
    return `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}

const GALAXY_ARMS = [spiralPath(0), spiralPath(Math.PI)];

function projector(angle: OrbitAngle) {
  const cy = Math.cos(angle.yaw), sy = Math.sin(angle.yaw), cp = Math.cos(angle.pitch), sp = Math.sin(angle.pitch);
  return (point: Point) => {
    const x = point.x * cy + point.z * sy, z = point.z * cy - point.x * sy;
    const y = point.y * cp - z * sp, depth = point.y * sp + z * cp;
    const scale = 350 / (350 - depth);
    return { x: 160 + x * scale, y: 108 + y * scale, depth, scale };
  };
}

function pathFor(points: Point[], project: ReturnType<typeof projector>) {
  return points.map((point, index) => { const p = project(point); return `${index ? "L" : "M"}${p.x.toFixed(2)},${p.y.toFixed(2)}`; }).join(" ");
}
function nodeTransform(position: ReturnType<ReturnType<typeof projector>>, width: number, height: number) {
  return `translate3d(${position.x / 320 * width - 16}px, ${position.y / 216 * height - 16}px, 0) scale(${position.scale})`;
}

const RINGS: Point[][] = [0, 1, 2].map(axis => Array.from({ length: 65 }, (_, index) => {
  const a = index / 64 * Math.PI * 2, x = Math.cos(a) * RADIUS, y = Math.sin(a) * RADIUS;
  return axis === 0 ? { x, y, z: 0 } : axis === 1 ? { x, y: 0, z: y } : { x: 0, y: x, z: y };
}));

export function ProjectConstellation({ board, selectedId, selectProject }: Props) {
  const root = useRef<HTMLElement>(null);
  const frame = useRef<OrbitFrame | null>(null);
  const [hoveredId, setHoveredId] = useState("");
  const draw = useCallback((angle: OrbitAngle) => {
    const view = frame.current;
    if (!view) return;
    const project = projector(angle);
    view.rings.forEach((ring, index) => ring.setAttribute("d", pathFor(RINGS[index]!, project)));
    for (const node of view.nodes) {
      const position = project(node.point);
      node.element.style.transform = nodeTransform(position, view.width, view.height);
      node.element.style.zIndex = String(Math.round(position.depth + 100));
      node.link.setAttribute("x2", String(position.x));
      node.link.setAttribute("y2", String(position.y));
      node.satellites.forEach((satellite, index, satellites) => {
        const theta = index / Math.min(satellites.length, 12) * Math.PI * 2 + angle.yaw;
        const radius = (20 + Math.floor(index / 12) * 6) * position.scale;
        satellite.setAttribute("cx", String(position.x + Math.cos(theta) * radius));
        satellite.setAttribute("cy", String(position.y + Math.sin(theta) * radius * .6));
      });
    }
  }, []);
  const orbit = useProjectOrbit(root, board.projects.length > 0, draw);
  const nodes = useMemo(() => {
    const grouped = new Map<string, typeof board.candidates>();
    for (const task of board.candidates) {
      const tasks = grouped.get(task.projectId) ?? [];
      tasks.push(task);
      grouped.set(task.projectId, tasks);
    }
    return board.projects.map((project, index) => {
      const y = 1 - (index + .5) / board.projects.length * 2;
      const radius = Math.sqrt(1 - y * y) * RADIUS;
      const tasks = grouped.get(project.id) ?? [];
      return {
        project, tasks,
        point: { x: Math.cos(index * GOLDEN_ANGLE) * radius, y: y * RADIUS, z: Math.sin(index * GOLDEN_ANGLE) * radius },
        blocked: tasks.filter(task => task.progressStatus === "blocked").length,
        paused: tasks.filter(task => task.progressStatus === "paused").length,
      };
    });
  }, [board.projects, board.candidates]);
  useLayoutEffect(() => {
    const scene = root.current?.querySelector<HTMLDivElement>(".constellation-scene");
    if (!scene) return;
    const elements = [...scene.querySelectorAll<HTMLButtonElement>(".constellation-node")];
    const groups = [...scene.querySelectorAll<SVGGElement>(".constellation-project-orbit")];
    const view: OrbitFrame = { width: scene.clientWidth, height: scene.clientHeight,
      rings: [...scene.querySelectorAll<SVGPathElement>(".constellation-meridian")],
      nodes: nodes.map((node, index) => ({ point: node.point, element: elements[index]!, link: groups[index]!.querySelector<SVGLineElement>("line")!, satellites: [...groups[index]!.querySelectorAll<SVGCircleElement>("circle")] })),
    };
    frame.current = view;
    const resize = () => { view.width = scene.clientWidth; view.height = scene.clientHeight; draw(orbit.getAngle()); };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(scene);
    return () => { observer.disconnect(); frame.current = null; };
  }, [nodes, draw]);
  const selectedAll = selectedId === ALL_PROJECTS_ID && board.projects.length > 0;
  const focused = nodes.find(node => node.project.id === hoveredId) ?? (selectedAll ? undefined : nodes.find(node => node.project.id === selectedId));
  const inspectorTasks = focused?.tasks ?? (selectedAll ? board.candidates : []);
  const inspectorBlocked = inspectorTasks.filter(task => task.progressStatus === "blocked").length;
  const inspectorPaused = inspectorTasks.filter(task => task.progressStatus === "paused").length;
  const inspectorActive = inspectorTasks.filter(task => !(task.currentProgress === "release-flow" && task.releaseState === "launched")).length;
  const project = projector(orbit.angle);
  const plot = nodes.map(node => ({ ...node, position: project(node.point) }));
  const center = project({ x: 0, y: 0, z: 0 });

  return <section className="project-constellation" ref={root} aria-label="项目星图" onPointerLeave={() => setHoveredId("")}>
    <div className="constellation-heading">
      <span>项目星图 <small>{nodes.length} 个项目</small></span>
      <div className="constellation-controls">
        <button type="button" onClick={orbit.toggle} disabled={!nodes.length} aria-label={orbit.playing ? "暂停星图旋转" : "开启星图旋转"} title={orbit.playing ? "暂停旋转" : "自动旋转"}>
          <svg viewBox="0 0 18 18" aria-hidden="true">{orbit.playing ? <path d="M6 4v10M12 4v10" /> : <path d="m6 4 7 5-7 5Z" />}</svg>
        </button>
        <button type="button" onClick={orbit.reset} disabled={!nodes.length} aria-label="重置星图视角" title="重置视角"><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 7a6 6 0 1 1 0 5M4 3v4h4" /></svg></button>
      </div>
    </div>
    <div className="constellation-body">
      <div className={`constellation-scene${orbit.dragging ? " is-dragging" : ""}`} tabIndex={nodes.length ? 0 : undefined} role="group" aria-label="旋转项目星图，拖动或使用方向键调整视角，Home 键复位"
        onPointerLeave={() => orbit.setHovering(false)}
        onFocusCapture={event => orbit.setFocused(event.target.matches(":focus-visible"))}
        onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) orbit.setFocused(false); }} {...orbit.events}>
        <svg className="constellation-orbits" viewBox="0 0 320 216" aria-hidden="true">
          <g className="constellation-galaxy">
            {STARS.map(([x, y, radius, opacity], index) => <circle key={index} className="constellation-star" cx={x} cy={y} r={radius} style={{ opacity }} />)}
            {GALAXY_ARMS.map((path, index) => <path key={index} className="constellation-galaxy-arm" d={path} />)}
          </g>
          <ellipse className="constellation-equator" cx="160" cy="108" rx="118" ry="44" />
          {RINGS.map((points, index) => <path key={index} className="constellation-meridian" d={pathFor(points, project)} />)}
          <path className="constellation-crosshair" d="M155 108h10M160 103v10" />
          {plot.map(node => <g key={node.project.id} className={`constellation-project-orbit${node.project.id === focused?.project.id ? " is-focused" : ""}`}>
            <line className="constellation-link" x1="160" y1="108" x2={node.position.x} y2={node.position.y} />
            {node.tasks.slice(0, 24).map((task, index, tasks) => {
              const theta = index / Math.min(tasks.length, 12) * Math.PI * 2 + orbit.angle.yaw;
              const radius = (20 + Math.floor(index / 12) * 6) * node.position.scale;
              return <circle key={task.id} className={`constellation-satellite${task.progressStatus === "blocked" ? " is-blocked" : task.progressStatus === "paused" ? " is-paused" : ""}`} cx={node.position.x + Math.cos(theta) * radius} cy={node.position.y + Math.sin(theta) * radius * .6} r="1.8" />;
            })}
          </g>)}
        </svg>
        {board.projects.length > 0 && <button type="button" className={`constellation-all-node${selectedAll ? " is-selected" : ""}`} style={{ transform: nodeTransform(center, frame.current?.width ?? 320, frame.current?.height ?? 216), zIndex: 110 }} aria-label={`全部任务，${board.candidates.length} 项任务`} aria-pressed={selectedAll} onClick={() => { selectProject(ALL_PROJECTS_ID); setHoveredId(""); }}>
          <span className="constellation-sun" aria-hidden="true"><span /></span>
        </button>}
        {plot.map(({ project, tasks, blocked, paused, position }) => <button type="button" key={project.id} className={`constellation-node${focused?.project.id === project.id ? " is-focused" : ""}${tasks.length ? " has-tasks" : ""}${blocked ? " is-blocked" : ""}${paused ? " is-paused" : ""}`}
          style={{ transform: nodeTransform(position, frame.current?.width ?? 320, frame.current?.height ?? 216), zIndex: Math.round(position.depth + 100) }}
          aria-label={`${project.name}，${tasks.length} 项任务${blocked ? `，${blocked} 项阻塞` : ""}${paused ? `，${paused} 项已暂停` : ""}，查看项目`} aria-pressed={selectedId === project.id} data-constellation-project={project.id}
          onPointerEnter={event => { setHoveredId(project.id); if (event.pointerType !== "touch") orbit.setHovering(true); }} onPointerLeave={() => { setHoveredId(""); orbit.setHovering(false); }} onFocus={() => setHoveredId(project.id)} onBlur={() => setHoveredId("")} onClick={() => { selectProject(project.id); setHoveredId(""); }}>
          <ProjectLogo project={project} />
          {tasks.length > 24 && <span className="constellation-overflow">+{tasks.length - 24}</span>}
        </button>)}
        {!nodes.length && <span className="constellation-empty">等待第一个项目</span>}
      </div>
      <div className="constellation-inspector">
        <span className="constellation-caption">{hoveredId ? "正在探索" : selectedAll ? "全部项目" : focused ? "当前项目" : "尚未配置"}</span>
        <strong className="constellation-name" title={focused?.project.name ?? (selectedAll ? "全部任务" : undefined)}>{focused?.project.name ?? (selectedAll ? "全部任务" : "你的工作星图")}</strong>
        {focused || selectedAll ? <>
          <div className="constellation-task-count"><strong>{inspectorTasks.length}</strong><span>项任务</span></div>
          <span className={`constellation-status${inspectorBlocked ? " is-blocked" : inspectorPaused ? " is-paused" : ""}`}>{inspectorBlocked ? `${inspectorBlocked} 项阻塞 · 需要关注` : inspectorPaused ? `${inspectorPaused} 项已暂停 · 等待恢复` : inspectorActive ? `${inspectorActive} 项测试中` : inspectorTasks.length ? "任务均已上线" : "等待新任务加入"}</span>
          <button type="button" className="constellation-open" onClick={() => {
            selectProject(focused?.project.id ?? ALL_PROJECTS_ID);
            document.getElementById("project-workspace-title")?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
          }}>{focused ? "查看项目" : "查看全部任务"} <span aria-hidden="true">↗</span></button>
        </> : <p className="constellation-no-projects">配置项目后<br />在这里建立任务连接</p>}
      </div>
    </div>
  </section>;
}

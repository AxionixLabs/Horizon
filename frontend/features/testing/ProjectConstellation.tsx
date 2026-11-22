import { useMemo, useRef, useState, type CSSProperties } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import { useProjectOrbit, type OrbitAngle } from "./useProjectOrbit.js";
import "./project-constellation.css";

interface Props { board: WorkflowBoard; selectedId: string; selectProject: (id: string) => void }
interface Point { x: number; y: number; z: number }
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const RADIUS = 78;

function projectPoint(point: Point, angle: OrbitAngle) {
  const x = point.x * Math.cos(angle.yaw) + point.z * Math.sin(angle.yaw);
  const z = point.z * Math.cos(angle.yaw) - point.x * Math.sin(angle.yaw);
  const y = point.y * Math.cos(angle.pitch) - z * Math.sin(angle.pitch);
  const depth = point.y * Math.sin(angle.pitch) + z * Math.cos(angle.pitch);
  const scale = 350 / (350 - depth);
  return { x: 160 + x * scale, y: 108 + y * scale, depth, scale };
}

const RINGS: Point[][] = [0, 1, 2].map(axis => Array.from({ length: 65 }, (_, index) => {
  const a = index / 64 * Math.PI * 2, x = Math.cos(a) * RADIUS, y = Math.sin(a) * RADIUS;
  return axis === 0 ? { x, y, z: 0 } : axis === 1 ? { x, y: 0, z: y } : { x: 0, y: x, z: y };
}));

export function ProjectConstellation({ board, selectedId, selectProject }: Props) {
  const root = useRef<HTMLElement>(null);
  const [hoveredId, setHoveredId] = useState("");
  const orbit = useProjectOrbit(root, board.projects.length > 0);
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
      };
    });
  }, [board.projects, board.candidates]);
  const focused = nodes.find(node => node.project.id === hoveredId) ?? nodes.find(node => node.project.id === selectedId) ?? nodes[0];
  const active = focused?.tasks.filter(task => task.currentProgress !== "launched").length ?? 0;
  const plot = nodes.map(node => ({ ...node, position: projectPoint(node.point, orbit.angle) }));
  const ringPath = (points: Point[]) => points.map((point, index) => {
    const p = projectPoint(point, orbit.angle);
    return `${index ? "L" : "M"}${p.x.toFixed(2)},${p.y.toFixed(2)}`;
  }).join(" ");

  return <section className="project-constellation" ref={root} aria-label="项目星图" onPointerLeave={() => setHoveredId("")}>
    <div className="constellation-heading">
      <span>项目星图 <small>{nodes.length} 个项目</small></span>
      <div className="constellation-controls">
        <button type="button" onClick={orbit.toggle} disabled={!nodes.length} aria-label={orbit.playing ? "暂停星图旋转" : "开启星图旋转"} title={orbit.playing ? "暂停旋转" : orbit.reducedMotion ? "系统已减少动态效果，点击仍可开启旋转" : "自动旋转"}>
          <svg viewBox="0 0 18 18" aria-hidden="true">{orbit.playing ? <path d="M6 4v10M12 4v10" /> : <path d="m6 4 7 5-7 5Z" />}</svg>
        </button>
        <button type="button" onClick={orbit.reset} disabled={!nodes.length} aria-label="重置星图视角" title="重置视角"><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 7a6 6 0 1 1 0 5M4 3v4h4" /></svg></button>
      </div>
    </div>
    <div className="constellation-body">
      <div className={`constellation-scene${orbit.dragging ? " is-dragging" : ""}`} tabIndex={nodes.length ? 0 : undefined} role="group" aria-label="旋转项目星图，拖动或使用方向键调整视角，Home 键复位"
        onPointerEnter={event => { if (event.pointerType !== "touch") orbit.setHovering(true); }} onPointerLeave={() => orbit.setHovering(false)}
        onFocusCapture={event => orbit.setFocused(event.target.matches(":focus-visible"))}
        onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) orbit.setFocused(false); }} {...orbit.events}>
        <svg className="constellation-orbits" viewBox="0 0 320 216" aria-hidden="true">
          <ellipse className="constellation-equator" cx="160" cy="108" rx="118" ry="44" />
          {RINGS.map((points, index) => <path key={index} className="constellation-meridian" d={ringPath(points)} />)}
          <path className="constellation-crosshair" d="M155 108h10M160 103v10" />
          {plot.map(node => <g key={node.project.id} className={node.project.id === focused?.project.id ? "is-focused" : ""}>
            <line className="constellation-link" x1="160" y1="108" x2={node.position.x} y2={node.position.y} />
            {node.tasks.slice(0, 24).map((task, index, tasks) => {
              const theta = index / Math.min(tasks.length, 12) * Math.PI * 2 + orbit.angle.yaw;
              const radius = (20 + Math.floor(index / 12) * 6) * node.position.scale;
              return <circle key={task.id} className={`constellation-satellite${task.progressStatus === "blocked" ? " is-blocked" : ""}`} cx={node.position.x + Math.cos(theta) * radius} cy={node.position.y + Math.sin(theta) * radius * .6} r="1.8" />;
            })}
          </g>)}
        </svg>
        {plot.map(({ project, tasks, blocked, position }) => <button type="button" key={project.id} className={`constellation-node${focused?.project.id === project.id ? " is-focused" : ""}${tasks.length ? " has-tasks" : ""}${blocked ? " is-blocked" : ""}`}
          style={{ left: `${position.x / 320 * 100}%`, top: `${position.y / 216 * 100}%`, "--node-scale": position.scale, zIndex: Math.round(position.depth + 100) } as CSSProperties}
          aria-label={`${project.name}，${tasks.length} 项任务${blocked ? `，${blocked} 项阻塞` : ""}，查看项目`} aria-pressed={selectedId === project.id} data-constellation-project={project.id}
          onPointerEnter={() => setHoveredId(project.id)} onPointerLeave={() => setHoveredId("")} onFocus={() => setHoveredId(project.id)} onBlur={() => setHoveredId("")} onClick={() => { selectProject(project.id); setHoveredId(""); }}>
          <ProjectLogo project={project} />
          {tasks.length > 24 && <span className="constellation-overflow">+{tasks.length - 24}</span>}
        </button>)}
        {!nodes.length && <span className="constellation-empty">等待第一个项目</span>}
      </div>
      <div className="constellation-inspector">
        <span className="constellation-caption">{hoveredId ? "正在探索" : focused ? "当前项目" : "尚未配置"}</span>
        <strong className="constellation-name" title={focused?.project.name}>{focused?.project.name ?? "你的工作星图"}</strong>
        {focused ? <>
          <div className="constellation-task-count"><strong>{focused.tasks.length}</strong><span>项任务</span></div>
          <span className={`constellation-status${focused.blocked ? " is-blocked" : ""}`}>{focused.blocked ? `${focused.blocked} 项阻塞 · 需要关注` : active ? `${active} 项进行中` : focused.tasks.length ? "任务均已上线" : "等待新任务加入"}</span>
          <button type="button" className="constellation-open" onClick={() => {
            selectProject(focused.project.id);
            document.getElementById("project-workspace-title")?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
          }}>查看项目 <span aria-hidden="true">↗</span></button>
        </> : <p className="constellation-no-projects">配置项目后<br />在这里建立任务连接</p>}
      </div>
    </div>
    <div className="constellation-footer"><span><i />项目节点 · 任务卫星</span><span>{nodes.length ? "拖动旋转 · 点击探索" : "随项目与任务更新"}</span></div>
  </section>;
}

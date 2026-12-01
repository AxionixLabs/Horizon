import { useAuth } from "../../app/auth.js";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { requestJson } from "../../shared/api.js";
import { movedIds } from "./board-model.js";
import type { BoardStore } from "./board-store.js";

type Scope = { kind: "projects" } | { kind: "tasks" };
type Drag = { id: string; scope: Scope };
const sameScope = (left: Scope, right: Scope) => left.kind === right.kind;

/** Task ordering follows the visible list and persists relative anchors across pages. */
export function useBoardOrder(store: BoardStore, notify: (message: string, error?: boolean) => void) {
  const { permissions } = useAuth();
  const allowed = (scope: Scope) => permissions.includes(scope.kind === "projects" ? "project:manage" : "task:reorder") && (scope.kind === "projects" || store.getSnapshot().query.sort === "manual" && store.getSnapshot().query.view !== "archived");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const drag = useRef<Drag | undefined>(undefined);
  const [dragging, setDragging] = useState("");
  const [over, setOver] = useState("");
  const suppressClick = useRef(false);
  const clickReset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const releaseDrag = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => { releaseDrag.current?.(); clearTimeout(clickReset.current); }, []);
  const idsFor = (scope: Scope) => {
    const board = store.getSnapshot().board;
    return scope.kind === "projects" ? board?.projects.map(item => item.id) ?? [] : board?.candidates.map(item => item.id) ?? [];
  };
  const reset = () => {
    drag.current = undefined; setDragging(""); setOver(""); releaseDrag.current?.(); releaseDrag.current = undefined;
    clearTimeout(clickReset.current);
    clickReset.current = setTimeout(() => { suppressClick.current = false; }, 0);
  };
  const move = async (scope: Scope, source: string, target: string, placement?: "first" | "last") => {
    if (!allowed(scope) || busy.current) return;
    const ids = placement ? idsFor(scope) : movedIds(idsFor(scope), source, target);
    if (!ids) return;
    busy.current = true;
    const release = store.holdUpdates();
    setSaving(true);
    const label = scope.kind === "projects" ? "项目集" : "任务";
    try {
      const current = idsFor(scope);
      await requestJson(`/api/v1/management/${scope.kind}/${scope.kind === "tasks" ? "move" : "order"}`, { method: "PATCH", body: JSON.stringify(scope.kind === "tasks" ? { projectId: store.getSnapshot().query.projectId, id: source, anchorId: target, placement: placement ?? (current.indexOf(source) < current.indexOf(target) ? "after" : "before") } : { ids }) });
      try { await store.refresh({ background: true }); notify(`${label}顺序已保存。`); }
      catch { notify(`${label}顺序已保存，列表暂未刷新，请点击刷新确认。`, true); }
    } catch (error) {
      let message = error instanceof Error ? error.message : "排序未完成，请刷新后重试。";
      try { await store.refresh({ background: true }); } catch { message += "；列表暂未刷新，请检查连接。"; }
      notify(message, true);
    } finally { busy.current = false; setSaving(false); release(); }
  };
  const bind = (scope: Scope, id: string) => ({
    draggable: allowed(scope) && !saving,
    "aria-grabbed": dragging === id,
    onDragStart(event: DragEvent<HTMLElement>) {
      if (!allowed(scope) || busy.current) { event.preventDefault(); return; }
      drag.current = { scope, id };
      releaseDrag.current?.(); releaseDrag.current = store.holdUpdates();
      clearTimeout(clickReset.current);
      suppressClick.current = true;
      setDragging(id);
      event.dataTransfer.setData("text/plain", id);
      event.dataTransfer.effectAllowed = "move";
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      const source = drag.current;
      if (!source || !sameScope(source.scope, scope) || source.id === id || busy.current) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setOver(id);
    },
    onDrop(event: DragEvent<HTMLElement>) {
      const source = drag.current;
      if (!source || !sameScope(source.scope, scope)) return;
      event.preventDefault();
      reset();
      void move(scope, source.id, id);
    },
    onDragEnd() { reset(); },
    onClickCapture(event: MouseEvent<HTMLElement>) { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); } },
  });
  const keyboard = (scope: Scope, id: string, event: KeyboardEvent) => {
    if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const ids = idsFor(scope), index = ids.indexOf(id);
    const target = ids[index + (event.key === "ArrowUp" ? -1 : 1)];
    if (index >= 0 && target) void move(scope, id, target);
  };
  return { saving, allowed, bind, keyboard, move, className: (id: string) => `${dragging === id ? " dragging" : ""}${over === id ? " drop-target" : ""}` };
}

export type BoardOrder = ReturnType<typeof useBoardOrder>;

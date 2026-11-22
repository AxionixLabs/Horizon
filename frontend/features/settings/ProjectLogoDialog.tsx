import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { PROJECT_LOGO_CONFIG } from "../../../src/release-testing/project-logos.js";
import { Dialog } from "../../shared/Dialog.js";
import { FileInput } from "../../shared/FileInput.js";
import { CloseButton } from "./PlatformDialog.js";
import { initialCrop, moveCrop, type Crop } from "./platform-model.js";

export function ProjectLogoDialog({ project, busy, onClose, onSave, notify }: { project: DeliveryProject; busy: boolean; onClose: () => void; onSave: (logoDataUrl: string | null) => Promise<boolean>; notify: (message: string, error?: boolean) => void }) {
  const original = project.logoDataUrl || PROJECT_LOGO_CONFIG.generic;
  const [source, setSource] = useState(original), [crop, setCrop] = useState(initialCrop), [changed, setChanged] = useState(false);
  const [loaded, setLoaded] = useState(false), [reading, setReading] = useState(false), [ratio, setRatio] = useState(1);
  const file = useRef<HTMLInputElement>(null), image = useRef<HTMLImageElement>(null), area = useRef<HTMLDivElement>(null);
  const reader = useRef<FileReader | null>(null), encoding = useRef(false);
  const [savingImage, setSavingImage] = useState(false);
  const gesture = useRef<{ id: number; x: number; y: number; width: number; height: number; crop: Crop; corner: string } | null>(null);
  const blocked = busy || reading || savingImage;
  useEffect(() => () => { reader.current?.abort(); }, []);
  const close = () => { if (!blocked) onClose(); };
  const reset = (next: string, edited: boolean) => { if (next !== source) setLoaded(false); setSource(next); setCrop(initialCrop()); setChanged(edited); };
  const read = (value?: File) => {
    if (!value || blocked) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(value.type) || value.size > 512 * 1024) { notify("请选择不超过 512 KB 的 PNG、JPEG 或 WebP 图片", true); return; }
    const next = new FileReader(); reader.current = next; setReading(true);
    next.onload = () => { reset(String(next.result), true); setReading(false); };
    next.onerror = () => { notify("图片读取失败，请重新选择", true); setReading(false); };
    next.readAsDataURL(value);
  };
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (blocked || !loaded || source === PROJECT_LOGO_CONFIG.generic) return;
    event.preventDefault();
    const bounds = area.current!.getBoundingClientRect();
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height, crop, corner: (event.target as HTMLElement).dataset.corner ?? "" };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const save = async () => {
    if (blocked || encoding.current || !loaded) return;
    encoding.current = true; setSavingImage(true);
    try {
      let result: string | null = source === PROJECT_LOGO_CONFIG.generic ? null : source;
      if (changed && result) {
        const img = image.current!, canvas = document.createElement("canvas");
        const width = img.naturalWidth * crop.width, height = img.naturalHeight * crop.height;
        const scale = Math.min(1, 640 / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("当前浏览器无法处理图片，请更换浏览器");
        context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(img, img.naturalWidth * crop.x, img.naturalHeight * crop.y, width, height, 0, 0, canvas.width, canvas.height);
        result = canvas.toDataURL("image/jpeg", .88);
        if (result.length > 690000) result = canvas.toDataURL("image/jpeg", .6);
        if (result.length > 690000) throw new Error("图片过大，请选择更小的裁剪范围");
      }
      if (await onSave(result)) onClose();
    } catch (error) { notify(error instanceof Error ? error.message : "图片保存失败", true); }
    finally { encoding.current = false; setSavingImage(false); }
  };
  return createPortal(<Dialog id="target-logo-editor-modal" titleId="target-logo-title" className="target-logo-editor-dialog" backdropClassName="target-add-backdrop target-logo-editor-backdrop" onClose={close}>
    <header className="target-logo-editor-head"><div><p className="eyebrow">{project.name}</p><h2 id="target-logo-title">项目图标</h2></div><CloseButton onClick={close} disabled={blocked} /></header>
    <div className="target-logo-editor-body">
      <FileInput inputRef={file} className="target-add-logo-input" id="target-add-logo" accept="image/png,image/jpeg,image/webp" ariaLabel="选择图片" tabIndex={-1} disabled={blocked} resetAfterChange onFiles={files => read(files[0])} />
      <div className="target-add-logo-canvas"><div ref={area} className="logo-image-area" style={{ width: `${Math.min(1, ratio) * 100}%`, height: `${Math.min(1, 1 / ratio) * 100}%` }}>
        <img ref={image} id="target-add-logo-crop-image" src={source} alt="项目图标预览" draggable={false} onLoad={event => { setLoaded(true); setRatio(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight); }} onError={() => { setLoaded(false); notify("图片内容无法识别，请重新选择", true); }} />
        {loaded && source !== PROJECT_LOGO_CONFIG.generic && <div id="target-add-logo-crop" className="target-add-logo-crop" role="slider" tabIndex={blocked ? -1 : 0} aria-label="裁剪范围，方向键移动，按 Shift 调整大小" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(crop.width * 100)} style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.width * 100}%`, height: `${crop.height * 100}%` }} onPointerDown={start} onPointerMove={event => {
          const drag = gesture.current;
          if (!drag || drag.id !== event.pointerId) return;
          setCrop(moveCrop(drag.crop, (event.clientX - drag.x) / drag.width, (event.clientY - drag.y) / drag.height, drag.corner)); setChanged(true);
        }} onPointerUp={() => { gesture.current = null; }} onPointerCancel={() => { gesture.current = null; }} onKeyDown={event => {
          if (blocked || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault(); setCrop(moveCrop(crop, event.key === "ArrowLeft" ? -.02 : event.key === "ArrowRight" ? .02 : 0, event.key === "ArrowUp" ? -.02 : event.key === "ArrowDown" ? .02 : 0, event.shiftKey ? "se" : "")); setChanged(true);
        }}>{["nw", "ne", "sw", "se"].map(corner => <span key={corner} className="target-add-logo-handle" data-corner={corner} />)}</div>}
      </div></div>
      <p className="logo-help">PNG、JPEG、WebP · 不超过 512 KB</p>
      <div className="target-logo-editor-actions"><div className="target-add-logo-actions">
        <button id="target-add-logo-pick" type="button" className="target-add-logo-tool" aria-label="选择图片" disabled={blocked} onClick={() => file.current?.click()}>＋</button>
        <button id="target-add-logo-clear" type="button" className="target-add-logo-tool danger" aria-label="移除图标" disabled={blocked || source === PROJECT_LOGO_CONFIG.generic} onClick={() => reset(PROJECT_LOGO_CONFIG.generic, true)}>×</button>
        <button id="target-add-logo-restore" type="button" className="target-add-logo-tool restore" aria-label="还原图标" disabled={blocked || !changed} onClick={() => reset(original, false)}>↶</button>
      </div><button type="button" className="btn" disabled={blocked} onClick={close}>取消</button><button type="button" className="btn primary" disabled={blocked || !loaded} onClick={() => void save()}>{blocked ? "处理中…" : "保存"}</button></div>
    </div>
  </Dialog>, document.body);
}

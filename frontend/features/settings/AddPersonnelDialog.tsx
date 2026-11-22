import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PersonnelRole, TestPersonnel } from "../../../src/release-testing/types.js";
import { requestJson } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { Select } from "../../shared/Select.js";
import { CloseButton } from "./PlatformDialog.js";
import { parseContactCandidates, type ContactCandidate } from "./personnel-model.js";

const roles = [{ value: "tester", label: "测试人员" }, { value: "developer", label: "开发人员" }];

export function AddPersonnelDialog({ personnel, onClose, onSaved }: {
  personnel: TestPersonnel[]; onClose: () => void; onSaved: (person: TestPersonnel) => void;
}) {
  const [name, setName] = useState(""), [role, setRole] = useState<PersonnelRole>("tester");
  const [matches, setMatches] = useState<ContactCandidate[]>(), [selected, setSelected] = useState("");
  const [busy, setBusy] = useState<"" | "query" | "save">(""), [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null), locked = useRef(false), request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const existing = (userId: string) => personnel.some(person => person.role === role && person.userId === userId);
  const candidate = matches?.find(person => person.userId === selected && !existing(person.userId));
  const resetMatches = () => { setMatches(undefined); setSelected(""); setError(""); };
  const close = () => { if (!locked.current) onClose(); };

  const query = async () => {
    if (locked.current) return;
    if (!name.trim()) { setError("请输入姓名后查询"); input.current?.focus(); return; }
    locked.current = true; setBusy("query"); resetMatches();
    const controller = new AbortController(); request.current = controller;
    try {
      const result = await requestJson<unknown>(`/api/v1/management/personnel/lookup?name=${encodeURIComponent(name.trim())}`, { signal: controller.signal });
      if (!Array.isArray(result)) throw new Error("联系人数据格式不完整，请重新查询");
      const people = parseContactCandidates(result);
      setMatches(people);
      setSelected(people.length === 1 && !existing(people[0]!.userId) ? people[0]!.userId : "");
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "查询失败，请重试");
    } finally { locked.current = false; setBusy(""); }
  };

  const save = async () => {
    if (locked.current || !candidate) return;
    locked.current = true; setBusy("save"); setError("");
    const controller = new AbortController(); request.current = controller;
    try {
      const person = await requestJson<TestPersonnel>("/api/v1/management/personnel", {
        method: "POST", signal: controller.signal,
        body: JSON.stringify({ ...candidate, name: candidate.name || name.trim(), role }),
      });
      onSaved(person);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "新增失败，请重试");
    } finally { locked.current = false; setBusy(""); }
  };

  return createPortal(<Dialog id="personnel-add-modal" titleId="personnel-add-title" descriptionId="personnel-add-description" className="target-add-dialog personnel-add-dialog" backdropClassName="target-add-backdrop personnel-add-backdrop" initialFocus={input} onClose={close}>
    <header className="target-add-head"><div><h2 id="personnel-add-title">新增人员</h2><p id="personnel-add-description">查询钉钉联系人，确认身份后添加</p></div><CloseButton onClick={close} disabled={Boolean(busy)} /></header>
    <form id="personnel-form" className="personnel-add-form" aria-busy={Boolean(busy)} onSubmit={event => { event.preventDefault(); if (matches) void save(); else void query(); }}>
      <div className="personnel-add-content">
      <div className="personnel-add-fields">
        <Select id="personnel-role" label="人员类型" options={roles} value={role} disabled={Boolean(busy)} onChange={value => { setRole(value as PersonnelRole); resetMatches(); }} />
        <div className="personnel-name-field"><label htmlFor="personnel-name">姓名</label><div className="personnel-query-row"><input id="personnel-name" ref={input} placeholder="输入姓名查询" autoComplete="off" maxLength={100} disabled={Boolean(busy)} value={name} onChange={event => { setName(event.target.value); resetMatches(); }} /><button id="personnel-query" className="btn" type="button" disabled={Boolean(busy) || !name.trim()} onClick={() => void query()}>{busy === "query" ? "查询中…" : "查询"}</button></div></div>
      </div>
      {matches !== undefined && <fieldset className="personnel-match-picker" id="personnel-match-picker">
        <legend>查询结果 <span>{matches.length} 位联系人</span></legend>
        {matches.length ? <div className="personnel-match-list">{matches.map(person => {
          const added = existing(person.userId);
          return <label className="personnel-match-option" key={person.userId} data-selected={selected === person.userId} data-added={added}>
            <input type="radio" name="contact" value={person.userId} checked={selected === person.userId} disabled={Boolean(busy) || added} onChange={() => setSelected(person.userId)} />
            <span className="personnel-match-copy"><span className="personnel-match-name"><strong>{person.name || name.trim()}</strong>{added && <span>已添加</span>}</span><span>{[person.department, person.position].filter(Boolean).join(" · ") || "暂无部门、职位信息"}</span><small>userId：{person.userId}{person.jobNumber ? ` · 工号：${person.jobNumber}` : ""}</small></span>
          </label>;
        })}</div> : <p className="personnel-query-empty">未找到该姓名对应的钉钉联系人，请核对姓名后重试</p>}
      </fieldset>}
      {error && <p className="personnel-form-error" role="alert">{error}</p>}
      </div>
      <footer className="personnel-add-actions"><button id="personnel-add-cancel" type="button" className="btn" disabled={Boolean(busy)} onClick={close}>取消</button><button id="personnel-match-confirm" type="submit" className="btn primary" disabled={Boolean(busy) || !candidate}>{busy === "save" ? "新增中…" : "确认新增"}</button></footer>
    </form>
  </Dialog>, document.body);
}

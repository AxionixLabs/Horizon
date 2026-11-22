import { useLayoutEffect, useRef, useState } from "react";
import type { PersonnelRole, TestPersonnel, WorkflowBoard } from "../../../src/release-testing/types.js";
import type { BoardStore } from "../testing/board-store.js";
import { requestJson } from "../../shared/api.js";
import { Select } from "../../shared/Select.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { SettingsSection } from "./SettingsSection.js";
import { contactCandidates, contactDescription, type ContactCandidate } from "./personnel-model.js";
import "./personnel-settings.css";

const roles = [{ value: "tester", label: "测试人员" }, { value: "developer", label: "开发人员" }];
interface MatchRequest { name: string; role: PersonnelRole; candidates: ContactCandidate[] }

export function PersonnelSettings({ board, store, active }: { board: WorkflowBoard; store: BoardStore; active: boolean }) {
  const { notify, confirm } = useFeedback();
  const [name, setName] = useState(""), [role, setRole] = useState<PersonnelRole>("tester");
  const [matches, setMatches] = useState<MatchRequest>(), [selected, setSelected] = useState("");
  const [busy, setBusy] = useState<"" | "query" | "save" | "delete" | "confirm">("");
  const locked = useRef(false), nameInput = useRef<HTMLInputElement>(null), picker = useRef<HTMLDivElement>(null);
  const candidate = matches?.candidates.find(item => item.userId === selected);
  const clearMatches = () => { setMatches(undefined); setSelected(""); };
  useLayoutEffect(() => {
    if (matches && active) picker.current?.querySelector<HTMLButtonElement>(".custom-select-trigger")?.focus({ preventScroll: true });
  }, [matches, active]);

  const refreshAfterSave = async (message: string) => {
    try { await store.refresh(); notify(message); }
    catch { notify(`${message}，但列表刷新失败，请点击刷新确认最新数据。`, true); }
  };
  const save = async (chosen?: string) => {
    if (locked.current) return;
    const input = chosen && matches ? { name: matches.name, role: matches.role, userId: chosen } : { name: name.trim(), role };
    if (!input.name) { notify("请输入姓名", true); nameInput.current?.focus(); return; }
    if (chosen && !matches?.candidates.some(item => item.userId === chosen)) return;
    locked.current = true; setBusy(chosen ? "save" : "query");
    try {
      let person: TestPersonnel;
      try { person = await requestJson<TestPersonnel>("/api/v1/management/personnel", { method: "POST", body: JSON.stringify(input) }); }
      catch (error) {
        const candidates = contactCandidates(error);
        if (candidates.length > 1) { setMatches({ name: input.name, role: input.role, candidates }); setSelected(""); }
        else notify(error instanceof Error ? error.message : "人员保存失败，请重试", true);
        return;
      }
      // Apply the confirmed write before refreshing, so a failed or late read
      // cannot offer a deleted person or encourage resubmitting a saved person.
      store.updateBoard(current => ({ ...current, personnel: [...(current.personnel ?? []).filter(item => item.id !== person.id), person] }));
      clearMatches(); setName(""); setRole("tester");
      await refreshAfterSave(chosen ? "已选定并新增人员" : "已匹配钉钉联系人并新增人员");
    } finally { locked.current = false; setBusy(""); }
  };
  const remove = async (person: TestPersonnel) => {
    if (locked.current) return;
    locked.current = true; setBusy("confirm");
    try {
      if (!await confirm("删除人员？", `确定删除“${person.name}”的人员配置？`, "确认删除")) return;
      setBusy("delete");
      try { await requestJson(`/api/v1/management/personnel/${encodeURIComponent(person.id)}`, { method: "DELETE" }); }
      catch (error) { notify(error instanceof Error ? error.message : "删除失败，请重试", true); return; }
      store.updateBoard(current => ({ ...current, personnel: (current.personnel ?? []).filter(item => item.id !== person.id) }));
      await refreshAfterSave("人员配置已删除");
    } finally { locked.current = false; setBusy(""); }
  };

  return <SettingsSection id="personnel" className="personnel-panel personnel-settings" title="人员配置" description="维护测试人员与开发人员">{open => <>
    <form className="form" id="personnel-form" aria-busy={Boolean(busy)} onSubmit={event => { event.preventDefault(); if (matches) { if (candidate) void save(candidate.userId); } else void save(); }}>
      <p className="settings-personnel-help">输入姓名查询钉钉联系人；重名时会列出部门、职位等信息供确认。</p>
      <label>姓名<input id="personnel-name" ref={nameInput} placeholder="例如：张三" autoComplete="off" required maxLength={100} disabled={Boolean(busy)} value={name} onChange={event => { setName(event.target.value); clearMatches(); }} /></label>
      <Select id="personnel-role" label="人员类型" options={roles} value={role} disabled={Boolean(busy) || !open || !active} onChange={value => { setRole(value as PersonnelRole); clearMatches(); }} />
      <div className="form-foot"><button className="btn primary" type="submit" disabled={Boolean(busy) || Boolean(matches)}>{busy === "query" ? "查询中…" : "查询并新增"}</button></div>
      {matches && <div ref={picker} className="personnel-match-picker" id="personnel-match-picker">
        <div className="personnel-match-heading"><strong>找到多个联系人</strong><span>选择正确的身份后再保存</span></div>
        <Select id="personnel-match" label="联系人" options={matches.candidates.map(item => ({ value: item.userId, label: item.name || matches.name, description: contactDescription(item) }))} placeholder="请选择联系人" value={selected} disabled={Boolean(busy) || !open || !active} onChange={setSelected} />
        <div className="personnel-match-preview" id="personnel-match-preview" aria-live="polite">{candidate && contactDescription(candidate).split(" · ").map(text => <span key={text} className="personnel-match-tag">{text}</span>)}</div>
        <div className="personnel-match-actions"><button className="btn" type="button" id="personnel-match-cancel" disabled={Boolean(busy)} onClick={() => { clearMatches(); nameInput.current?.focus({ preventScroll: true }); }}>取消</button><button className="btn primary" type="button" id="personnel-match-confirm" disabled={Boolean(busy) || !candidate} onClick={() => { if (candidate) void save(candidate.userId); }}>{busy === "save" ? "保存中…" : "使用此联系人"}</button></div>
      </div>}
    </form>
    <div className="personnel-list-column"><div className="personnel-list-heading"><strong>已配置人员</strong><span>仅展示已匹配联系人</span></div><div className="personnel-list" id="personnel-list">
      {(board.personnel ?? []).map(person => <div className="personnel-row" key={person.id}><div className="personnel-main"><strong>{person.name}</strong><small>{roles.find(item => item.value === person.role)?.label ?? person.role} · {person.enabled ? "DingTalk userid 已匹配" : "已停用"}</small></div><button className="target-group-project-action danger" type="button" data-personnel-delete={person.id} disabled={Boolean(busy)} aria-label={`删除人员 ${person.name}`} onClick={() => void remove(person)}>删除</button></div>)}
      {!board.personnel?.length && <div className="personnel-empty">尚未配置人员</div>}
    </div></div>
  </>}</SettingsSection>;
}

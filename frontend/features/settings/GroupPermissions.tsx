/** Only independently enforced grants belong here; role/ownership rules remain unchanged. */
export const extraGroupPermissions = [
  { value: "plants:read", label: "访问植间来信", description: "允许进入植间来信页面，不增加任务管理权限。" },
  { value: "overtime:read", label: "访问加班清单", description: "普通人员查看、填写和修改本人记录；管理员可查看全部记录，但只能填写和修改本人记录。" },
  { value: "task:reorder", label: "调整任务排序", description: "允许拖动调整任务卡片的顺序，不包含项目排序或任务内容修改。" },
  { value: "audit:read", label: "查询事件记录", description: "允许通过审计接口查询平台接收的事件记录，不包含修改或删除。" },
] as const;

export function GroupPermissions({ id, value, options, disabled, onChange }: {
  id: string; value: readonly string[]; options: readonly string[]; disabled: boolean; onChange: (value: string[]) => void;
}) {
  const available = extraGroupPermissions.filter(permission => options.includes(permission.value));
  const pages = new Set<string>(["plants:read", "overtime:read"]);
  const other = available.filter(permission => !pages.has(permission.value));
  const otherCount = other.filter(permission => value.includes(permission.value)).length;
  const choice = (permission: typeof extraGroupPermissions[number]) => <label className="group-permission-choice" key={permission.value}>
    <input type="checkbox" checked={value.includes(permission.value)} disabled={disabled}
      aria-labelledby={`${id}-${permission.value}-label`} aria-describedby={`${id}-${permission.value}-help`}
      onChange={event => onChange(event.target.checked ? [...value, permission.value] : value.filter(key => key !== permission.value))} />
    <span><strong id={`${id}-${permission.value}-label`}>{permission.label}</strong><small id={`${id}-${permission.value}-help`}>{permission.description}</small></span>
  </label>;
  return <fieldset className="group-permissions" disabled={disabled}>
    <legend>额外权限</legend>
    {available.filter(permission => pages.has(permission.value)).map(choice)}
    {other.length > 0 && <details className="group-other-permissions"><summary>其他额外权限<span>{otherCount ? `已选 ${otherCount} 项` : "未选择"}</span></summary><div>{other.map(choice)}</div></details>}
    <p className="group-permission-help">取消勾选只撤销本组的这项授权，不影响角色或其他分组已有的权限。任务操作仍按角色和任务主责规则执行。</p>
  </fieldset>;
}

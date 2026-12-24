/** Only independently enforced grants belong here; role/ownership rules remain unchanged. */
export const extraGroupPermissions = [
  { value: "plants:read", label: "访问植间来信", description: "进入植间来信，不增加任务管理权限" },
  { value: "plants:care", label: "植物养护", description: "登记养护记录与调整计划，须同时授予植物访问权限" },
  { value: "plants:manage", label: "植物配置", description: "添加、配置与归档植物，须同时授予植物访问权限" },
  { value: "overtime:read", label: "访问加班清单", description: "查看、填写和修改本人记录；管理员可查看全部记录" },
  { value: "task:reorder", label: "调整任务排序", description: "拖动任务卡排序，不含项目排序或内容修改" },
  { value: "audit:read", label: "查询事件记录", description: "通过审计接口查询事件，不可修改或删除" },
  { value: "assets:return", label: "资产归还", description: "登记已借出资产归还，不包含资产资料修改" },
  { value: "assets:manage", label: "资产资料管理", description: "新增、编辑、删除资产，管理接口白名单和通知模板" },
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
    <div className="group-page-permissions">{available.filter(permission => pages.has(permission.value)).map(choice)}</div>
    {other.length > 0 && <details className="group-other-permissions"><summary>其他额外权限<span>{otherCount ? `已选 ${otherCount} 项` : "未选择"}</span></summary><div>{other.map(choice)}</div></details>}
  </fieldset>;
}

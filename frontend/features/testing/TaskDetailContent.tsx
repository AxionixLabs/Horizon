import type { CompatibilitySystem, PlatformSubmission, PlatformTesting, SoftwareTarget } from "../../../src/release-testing/types.js";
import { DetailCompatibility } from "./TaskDetailCompatibility.js";
import { DetailInput, DetailTextField } from "./TaskDetailLayout.js";

export function RequirementFields({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (value: string) => void }) {
  return <div className="detail-page-fields">
    <DetailTextField id="requirement-summary" label="需求说明（任务共用）" value={value}
      placeholder="可粘贴需求链接，也可填写文字说明" disabled={disabled} onChange={onChange} />
  </div>;
}

export function SubmissionFields({ value, disabled, onChange }: {
  value: PlatformSubmission;
  disabled: boolean;
  onChange: (change: Partial<PlatformSubmission>) => void;
}) {
  return <div className="detail-page-fields">
    <div className="detail-build-grid">
      <DetailInput id="submission-version" label="版本号" value={value.version ?? ""} placeholder="例如 2.6.0"
        disabled={disabled} onChange={version => onChange({ version })} />
      <DetailInput id="submission-build" label="Build 号" value={value.build ?? ""} placeholder="例如 260102"
        disabled={disabled} onChange={build => onChange({ build })} />
    </div>
    <DetailInput id="submission-download-url" label="蒲公英下载链接" type="url" value={value.downloadUrl ?? ""}
      placeholder="https://www.pgyer.com/..." disabled={disabled} onChange={downloadUrl => onChange({ downloadUrl })}
      action={<a className="detail-input-action" href={value.downloadUrl || undefined} target="_blank" rel="noreferrer"
        aria-label="打开蒲公英下载链接" aria-disabled={!value.downloadUrl} tabIndex={value.downloadUrl ? 0 : -1}>打开</a>} />
    <div className="detail-copy-grid">
      <DetailTextField id="submission-focus" label="测试重点" value={value.testFocus ?? ""}
        placeholder="希望重点验证什么" disabled={disabled} onChange={testFocus => onChange({ testFocus })} />
    </div>
  </div>;
}

export function TestingFields({ value, disabled, systems, target, onChange, onToggleVersion }: {
  value: PlatformTesting;
  disabled: boolean;
  systems: CompatibilitySystem[];
  target?: SoftwareTarget;
  onChange: (change: Partial<PlatformTesting>) => void;
  onToggleVersion: (versionId: string) => void;
}) {
  return <div className="detail-page-fields">
    <div className="detail-build-grid">
      <DetailInput id="testing-planned-completion" label="预计完成时间" type="date" value={value.plannedCompletionDate ?? ""}
        disabled={disabled} onChange={plannedCompletionDate => onChange({ plannedCompletionDate })} />
      <DetailInput id="testing-actual-completion" label="实际完成时间" type="date" value={value.actualCompletionDate ?? ""}
        disabled={disabled} onChange={actualCompletionDate => onChange({ actualCompletionDate })} />
    </div>
    <DetailCompatibility systems={systems} target={target} selectedIds={new Set(value.compatibilityVersionIds ?? [])}
      disabled={disabled} onToggle={onToggleVersion} />
    <div className="detail-copy-grid">
      <DetailTextField id="testing-content" label="测试内容" value={value.content ?? ""}
        placeholder="记录本轮覆盖的功能、环境、结论和问题" disabled={disabled} onChange={content => onChange({ content })} />
    </div>
  </div>;
}

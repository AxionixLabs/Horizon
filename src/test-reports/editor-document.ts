/** Fixed shell: fields scroll independently of the save controls. */
export function renderReportEditor(): string {
  return `<dialog class="rd-editor-dialog" aria-labelledby="report-editor-title"><form data-content-form>
<header><div><p>正文修正 · 保存后仍待签发</p><h2 id="report-editor-title">编辑报告</h2></div><button type="button" class="rd-control rd-icon-only" data-content-close aria-label="关闭正文编辑">×</button></header>
<div class="rd-editor-body">
<label class="rd-review-field">报告标题<input name="reportTitle" maxlength="300" required></label>
<label class="rd-review-field">测试结论<textarea name="conclusion" maxlength="10000" rows="4" required></textarea></label>
<label class="rd-review-field">风险及预警<span class="rd-field-help">每行一项；可删除不适用的说明</span><textarea name="risks" rows="4"></textarea></label>
<section class="rd-editor-section"><div class="rd-editor-section-heading"><h3>本次版本内容</h3><button type="button" class="rd-control" data-content-add-version>新增内容</button></div><div data-content-versions></div></section>
<label class="rd-review-field">通用回归范围<textarea name="regressionScopeText" maxlength="50000" rows="5"></textarea></label>
<section class="rd-editor-section"><div class="rd-editor-section-heading"><h3>遗留缺陷</h3><span data-content-bug-count></span></div><p class="rd-field-help">删除仅对本报告生效，不修改禅道。误删的缺陷可以恢复。</p><div data-content-bugs></div></section>
</div><footer><p data-content-error role="status" aria-live="polite"></p><div><button type="button" class="rd-control" data-content-close>取消</button><button type="submit" class="rd-control rd-primary">保存修正</button></div></footer>
</form></dialog>`;
}

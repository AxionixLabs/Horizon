import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemoryNotificationTemplateRepository } from "../../src/phone-loans/template-repository.js";
import {
  DEFAULT_OVERDUE_FREQUENCY, defaultNotificationTemplate, escapeMarkdown, normalizeNotificationTemplate,
  normalizeOverdueFrequency, renderNotificationText,
} from "../../src/phone-loans/templates.js";
import { PhoneLoanTemplateService } from "../../src/phone-loans/template-service.js";

test("ships the two V2.2 default templates and a closed default frequency", () => {
  const loan = defaultNotificationTemplate("loan");
  assert.equal(loan.title, "设备借出 · {{品牌}} {{型号}}");
  assert.equal(loan.body,
    "已于 {{登记日期}} 登记借出 {{品牌}} {{型号}}，使用人：{{使用人}}，预计归还日期：{{预计归还日期}}。");
  for (const variable of ["品牌", "型号", "使用人", "登记日期", "预计归还日期"]) {
    assert.match(loan.body, new RegExp(`\\{\\{${variable}\\}\\}`));
  }
  const overdue = defaultNotificationTemplate("overdue");
  assert.equal(overdue.title, "超期提醒 · {{提醒日期}}");
  assert.match(overdue.body, /提醒日期/);
  assert.match(overdue.body, /超期设备清单/);
  assert.deepEqual(DEFAULT_OVERDUE_FREQUENCY, { mode: "off", n: 3 });
});

test("rejects missing or unsupported variables, over-long titles and invalid frequencies", () => {
  const loan = defaultNotificationTemplate("loan");
  assert.throws(() => normalizeNotificationTemplate("loan", { title: loan.title, body: "缺少变量" }), /正文缺少变量/);
  assert.throws(() => normalizeNotificationTemplate("loan",
    { title: "标题", body: "{{品牌}} {{型号}} {{登记日期}} {{预计归还日期}} {{超期设备清单}}" }), /正文不支持变量/);
  assert.throws(() => normalizeNotificationTemplate("loan",
    { title: "{{超期设备清单}}", body: loan.body }), /设备清单变量只能用在正文/);
  assert.throws(() => normalizeNotificationTemplate("loan", { title: "长".repeat(61), body: loan.body }), /60/);
  assert.doesNotThrow(() => normalizeNotificationTemplate("loan", { title: "长".repeat(60), body: loan.body }));
  assert.doesNotThrow(() => normalizeNotificationTemplate("loan",
    { title: "{{使用人}} 借出提醒", body: "{{品牌}} {{型号}} {{登记日期}} {{预计归还日期}}" }));
  assert.equal(normalizeNotificationTemplate("loan",
    { title: "{{使用人}} 借出提醒",
      body: "{{品牌}} {{型号}} {{登记日期}} {{预计归还日期}} 使用人：{{使用人}}" }).title, "{{使用人}} 借出提醒");
  assert.throws(() => normalizeNotificationTemplate("loan",
    { title: loan.title, body: "{{品牌}} {{型号}} {{登记日期}} 使用人：{{使用人}}" }), /正文缺少变量/);
  const overdue = defaultNotificationTemplate("overdue");
  assert.throws(() => normalizeNotificationTemplate("overdue", { title: overdue.title, body: "缺少清单" }), /正文缺少变量/);

  assert.deepEqual(normalizeOverdueFrequency(undefined), { mode: "off", n: 3 });
  assert.deepEqual(normalizeOverdueFrequency({ mode: "every_n", n: 2 }), { mode: "every_n", n: 2 });
  assert.throws(() => normalizeOverdueFrequency({ mode: "weekly" }), /频率无效/);
  assert.throws(() => normalizeOverdueFrequency({ mode: "every_n", n: 0 }), /1 到 30/);
  assert.throws(() => normalizeOverdueFrequency({ mode: "every_n", n: 31 }), /1 到 30/);
});

test("template saves are last-write-wins and return the whole page", async () => {
  const service = new PhoneLoanTemplateService(new InMemoryNotificationTemplateRepository(),
    () => new Date("2026-12-02T03:00:00.000Z"));
  const initial = await service.page();
  assert.deepEqual(initial.templates.map(template => template.key), ["loan", "overdue"]);
  assert.equal(initial.templates[0]?.updatedAt, undefined);

  const loan = initial.templates[0]!;
  const first = await service.save("loan", { title: "资产借出", body: loan.body }, "admin");
  assert.equal(first.templates[0]?.title, "资产借出");
  assert.equal(first.templates[0]?.updatedAt, "2026-12-02T03:00:00.000Z");
  const second = await service.save("loan", { title: "资产借出（新）", body: loan.body }, "operator");
  assert.equal(second.templates[0]?.title, "资产借出（新）");

  const overdue = second.templates[1]!;
  const withFrequency = await service.save("overdue",
    { title: overdue.title, body: overdue.body, frequency: { mode: "once", n: 3 } }, "admin");
  assert.deepEqual(withFrequency.frequency, { mode: "once", n: 3 });
  await assert.rejects(service.save("overdue",
    { title: overdue.title, body: overdue.body, frequency: { mode: "off", n: 0 } }, "admin"), /1 到 30/);
});

test("renders single variables, keeps the list variable for the renderer and escapes inserted values", () => {
  const rendered = renderNotificationText("{{品牌}}/{{型号}}/{{使用人}}/{{预计归还日期}}", {
    品牌: "Apple", 型号: "iPhone", 使用人: "张三", 预计归还日期: undefined as unknown as string,
  });
  assert.equal(rendered, "Apple/iPhone/张三/—");
  assert.equal(escapeMarkdown("[a]*b*_c_"), "\\[a\\]\\*b\\*\\_c\\_");
});

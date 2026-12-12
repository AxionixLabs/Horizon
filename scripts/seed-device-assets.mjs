#!/usr/bin/env node
/**
 * 生成本地调试用的设备资产数据。
 *
 *   $env:ADMIN_PASS="Admin@123456"; npm run seed:devices
 *
 * 可选环境变量：BASE_URL、CLIENT_ACCOUNT、ADMIN_USER、ADMIN_PASS。
 * 未提供 ADMIN_PASS 时只建资产、不登记借用。
 */
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8000";
const ACCOUNT = process.env.CLIENT_ACCOUNT ?? "zhangsan";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = process.env.ADMIN_PASS;

const DEVICES = [
  { serial: "a50a63e5", brand: "Xiaomi", model: "25019PNF3C", imei: "356938035643809", osVersion: "17", internalUse: "自动化测试" },
  { serial: "F2LX1234ABCD", brand: "Apple", model: "iPhone 15 Pro", imei: "353912345678901", osVersion: "17" },
  { serial: "HW2024MATE60", brand: "Huawei", model: "Mate 60", osVersion: "12" },
  { serial: "a50a63e6", brand: "Xiaomi", model: "25019PNF3C", osVersion: "17" },
  { serial: "R5CX1234ABC", brand: "Samsung", model: "SM-S9280", imei: "351234567890123", osVersion: "14" },
  { serial: "OPPO12345678", brand: "OPPO", model: "Find X7", osVersion: "14" },
];

/** model + 借用人 + 到期日；到期日早于今天即为超期。 */
const LOANS = [
  { model: "iPhone 15 Pro", borrowType: "external", userId: "lisi", dueDate: "2026-12-05" },
  { model: "Mate 60", borrowType: "internal", userId: "zhangsan" },
  { model: "25019PNF3C", borrowType: "external", userId: "wangwu", dueDate: "2026-12-20", skipFirst: true },
];

async function report(device) {
  const response = await fetch(`${BASE}/device-assets/report`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-client-account": ACCOUNT },
    body: JSON.stringify(device),
  });
  return { status: response.status, body: response.status === 201 ? await response.json() : undefined };
}

async function login() {
  if (!ADMIN_PASS) return undefined;
  const response = await fetch(`${BASE}/api/v1/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
  });
  if (!response.ok) return undefined;
  return response.headers.get("set-cookie")?.split(";")[0];
}

async function borrow(cookie, id, body) {
  const response = await fetch(`${BASE}/api/v1/management/phone-loans/${id}/borrow`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  return response.status;
}

const created = [];
for (const device of DEVICES) {
  const result = await report(device);
  if (result.status !== 201) {
    console.error(`✗ ${device.model}: HTTP ${result.status}`);
    continue;
  }
  created.push(result.body);
}

const cookie = await login();
if (cookie) {
  for (const loan of LOANS) {
    const candidates = created.filter(item => item.model === loan.model);
    const asset = loan.skipFirst ? candidates[1] ?? candidates[0] : candidates[0];
    if (!asset) continue;
    const status = await borrow(cookie, asset.id, {
      version: asset.version, borrowType: loan.borrowType,
      userId: loan.userId, ...(loan.dueDate ? { dueDate: loan.dueDate } : {}),
    });
    asset.borrowStatus = status === 200 ? `${loan.borrowType} · ${loan.userId}` : `借用失败 ${status}`;
  }
}

console.log(`\n${created.length} 条资产（${BASE}）\n`);
for (const asset of created) {
  console.log([
    asset.systemAssetId,
    asset.brand,
    asset.model,
    asset.imei ?? "-",
    asset.borrowStatus ?? "空闲",
  ].join("\t"));
}

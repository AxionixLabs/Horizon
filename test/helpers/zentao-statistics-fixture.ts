import type { ZentaoStatisticsConfig } from "../../src/zentao-statistics/config.js";

export const statisticsConfig: ZentaoStatisticsConfig = {
  enabled: true, webhookUrl: "https://connector.dingtalk.com/webhook/flow/test-flow",
  connection: { baseUrl: "http://zentao.test/zentao/", token: "private-token" },
  groups: [{ name: "App", products: ["20", "38"] }, { name: "Web", products: ["12"] }],
};
export const statisticsNow = () => new Date("2026-10-24T17:00:00+08:00"); // Saturday: statistics run on weekends too.
export function statisticsRequest(options: { failProduct?: number; post?: (body: string) => Promise<Response> } = {}) {
  const submitted: string[] = [];
  let reads = 0;
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "connector.dingtalk.com") {
      submitted.push(String(init?.body));
      return options.post ? options.post(String(init?.body)) : Response.json({ errcode: 0 });
    }
    reads++;
    if (url.pathname.endsWith("/products")) return Response.json({ status: "success", products:
      [{ id: 20, name: "Studio Tablet" }, { id: 38, name: "NEEWER Flash" }, { id: 12, name: "ERPQ7" }] });
    const product = Number(url.pathname.match(/products\/(\d+)\/bugs/)?.[1]);
    if (!product || product === options.failProduct) throw new Error("private upstream error");
    const statuses = ["active", "resolved", "resolved", "resolved", "closed", "active"];
    const resolutions = ["", "fixed", "postponed", "duplicate", "fixed", ""];
    return Response.json({ status: "success", bugs: statuses.map((status, index) => ({
      id: product * 100 + index, product, title: "Bug without a project", project: 0, status,
      resolution: resolutions[index], openedDate: "2026-10-23 10:00:00", deleted: index === 5 ? "1" : "0",
    })) });
  };
  return { request, submitted, get reads() { return reads; } };
}

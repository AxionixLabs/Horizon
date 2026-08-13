import { randomUUID } from "node:crypto";
import type { Notification, Webhook } from "./domain.js";
import { InputError } from "./notification.js";

type Json = Record<string, unknown>;

function object(value: unknown): Json {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}

function valueAt(source: Json, ...path: string[]): unknown {
  let current: unknown = source;
  for (const key of path) current = object(current)[key];
  return current;
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function escapeInline(value: string): string {
  return value.replace(/([\\`*_{}\[\]()#+.!|>~-])/g, "\\$1");
}

export function normalizeCommitMarkdown(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/^##\s+(.+)$/gm, "#### $1")
    .replace(/^[ \t]+[-*]\s+/gm, "- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function formatGitPush(webhook: Webhook, payload: unknown): Notification {
  const body = object(payload);
  const commits = Array.isArray(body.commits) ? body.commits.map(object) : [];
  const repository = text(valueAt(body, "repository", "name"), text(valueAt(body, "project", "name"), "未知仓库"));
  const branch = text(body.ref, "未知分支").replace(/^refs\/(?:heads|tags)\//, "");
  const operator = text(body.user_name,
    text(body.user_username,
      text(valueAt(body, "head_commit", "author", "name"),
        text(valueAt(body, "pusher", "name"), text(valueAt(body, "sender", "login"), "未知用户")))));
  const commitBlocks = commits.slice(0, 10).map((commit, index) => {
    const lines = text(commit.message, "无提交说明").replace(/\r\n/g, "\n").trim().split("\n");
    const title = lines.shift()?.trim() || "无提交说明";
    const description = lines.join("\n").trim();
    const hash = text(commit.id, text(commit.sha)).slice(0, 8) || "未知";
    const block: string[] = [];
    if (commits.length > 1) block.push(`#### ${index + 1}. \`${hash}\``);
    block.push(`**${title}**`);
    if (description) block.push("", normalizeCommitMarkdown(description));
    return block.join("\n");
  }).join("\n\n---\n\n");
  const firstHash = commits.length ? text(commits[0]?.id, text(commits[0]?.sha)).slice(0, 8) || "未知" : "未知";
  const metadata = [
    `> **提交人：** ${escapeInline(operator)}  `,
    commits.length === 1 ? `> **Commit：** \`${firstHash}\`` : `> **提交数量：** ${commits.length}`,
  ].join("\n");
  const title = `${repository} · ${branch}`;
  const markdown = [
    `#### ${escapeInline(title)}`, "", metadata, "", "##### 提交信息", "",
    commitBlocks || "无提交信息",
    commits.length > 10 ? `\n\n> 另有 ${commits.length - 10} 条提交未展示` : "",
  ].filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n");
  const after = text(body.after, text(valueAt(body, "head_commit", "id"), firstHash));
  if (webhook.eventAllowlist.length > 0 && !webhook.eventAllowlist.includes("push")) {
    throw new InputError("event 'push' is not allowed");
  }
  const now = new Date().toISOString();
  return {
    id: randomUUID(), webhookId: webhook.id, event: "push", title, body: markdown, severity: "info",
    data: { repository, branch, operator, commitCount: commits.length },
    dedupKey: `${webhook.id}:push:${after}`, occurredAt: now, receivedAt: now,
  };
}

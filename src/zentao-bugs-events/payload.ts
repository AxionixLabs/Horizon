import { ZENTAO_BUG_TYPES, ZENTAO_OS, type SubmissionOs, type ZentaoBugCreateInput, type ZentaoBugCreateRequest,
  type ZentaoBugType } from "./types.js";

export function parseSubmissionOs(value: unknown, invalid: () => Error): SubmissionOs | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || /[\r\n\0]/.test(value)) throw invalid();
  const os = value.trim().toLowerCase();
  if (!os) return undefined;
  if (!Object.hasOwn(ZENTAO_OS, os)) throw invalid();
  return os as SubmissionOs;
}

export class InvalidZentaoBugInput extends Error {
  constructor(readonly field: string) {
    super(`Invalid ZenTao BUG field: ${field}`);
  }
}

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InvalidZentaoBugInput("body");
  return input as Record<string, unknown>;
}

function integer(value: unknown, field: string, minimum: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum) throw new InvalidZentaoBugInput(field);
  return Number(value);
}

function optionalInteger(value: unknown, field: string): number | undefined {
  return value === undefined ? undefined : integer(value, field, 0);
}

function boundedText(value: unknown, field: string, maximum: number, required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || /[\u0000]/.test(value)) throw new InvalidZentaoBugInput(field);
  const normalized = value.trim();
  if ((required && !normalized) || Array.from(normalized).length > maximum) throw new InvalidZentaoBugInput(field);
  return normalized || undefined;
}

function openedBuild(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new InvalidZentaoBugInput("openedBuild");
  const builds = value.map(item => {
    const normalized = typeof item === "number" && Number.isSafeInteger(item) ? String(item)
      : typeof item === "string" ? item.trim() : "";
    if (normalized !== "trunk" && (!/^\d+$/.test(normalized) || Number(normalized) < 1)) {
      throw new InvalidZentaoBugInput("openedBuild");
    }
    return normalized;
  });
  return [...new Set(builds)];
}

export function parseZentaoBugCreateInput(input: unknown): ZentaoBugCreateRequest {
  const value = object(input);
  const allowed = new Set(["token", "productID", "title", "openedBuild", "project", "execution", "severity", "pri",
    "type", "os", "steps", "story", "assignedTo"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new InvalidZentaoBugInput("body");
  const token = boundedText(value.token, "token", 8_192, true)!;
  if (/\r|\n/.test(token)) throw new InvalidZentaoBugInput("token");
  const severity = value.severity === undefined ? 3 : integer(value.severity, "severity", 1);
  const pri = value.pri === undefined ? 3 : integer(value.pri, "pri", 1);
  if (severity > 4) throw new InvalidZentaoBugInput("severity");
  if (pri > 4) throw new InvalidZentaoBugInput("pri");
  let type: ZentaoBugType | undefined;
  if (value.type !== undefined) {
    if (typeof value.type !== "string" || !ZENTAO_BUG_TYPES.includes(value.type as ZentaoBugType)) {
      throw new InvalidZentaoBugInput("type");
    }
    type = value.type as ZentaoBugType;
  }
  const project = optionalInteger(value.project, "project");
  const execution = optionalInteger(value.execution, "execution");
  const os = parseSubmissionOs(value.os, () => new InvalidZentaoBugInput("os"));
  const steps = boundedText(value.steps, "steps", 100_000);
  const story = optionalInteger(value.story, "story");
  const assignedTo = boundedText(value.assignedTo, "assignedTo", 100);
  const bug: ZentaoBugCreateInput = {
    productID: integer(value.productID, "productID", 1),
    title: boundedText(value.title, "title", 255, true)!,
    openedBuild: openedBuild(value.openedBuild),
    ...(project === undefined ? {} : { project }),
    ...(execution === undefined ? {} : { execution }),
    severity,
    pri,
    ...(type ? { type } : {}),
    ...(os ? { os: ZENTAO_OS[os] } : {}),
    ...(steps === undefined ? {} : { steps }),
    ...(story === undefined ? {} : { story }),
    ...(assignedTo === undefined ? {} : { assignedTo }),
  };
  return { token, bug };
}

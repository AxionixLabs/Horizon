import type { ApiPrincipal } from "../core/http-routes.js";
import type { AiTextRequest, AiTextResult } from "../ai/types.js";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type Identity = Pick<ApiPrincipal, "kind" | "id">;
export interface WorkScope { subjectIds: string[]; projectIds: string[]; from: string; until: string; }
export interface WorkFact {
  id: string;
  source: string;
  sourceId: string;
  revision: string;
  occurredAt: string;
  recordedAt: string;
  subjectIds: string[];
  actorId?: string;
  projectId?: string;
  data: JsonObject;
}
export interface FactSnapshot { scope: WorkScope; facts: WorkFact[]; capturedAt: string; hash: string; }
export interface ProposedAction {
  tool: string;
  version: string;
  targetId: string;
  expectedRevision: string;
  arguments: JsonObject;
}
export interface WorkArtifact { content: JsonObject; evidenceIds: string[]; actions: ProposedAction[]; hash: string; }
export interface WorkContext { principal: ApiPrincipal; scope: WorkScope; signal: AbortSignal; }
export interface WorkflowDefinition {
  id: string;
  version: string;
  mode: "draft" | "proposal";
  permissions: readonly string[];
  instructions: string;
  parseInput(value: unknown): JsonObject;
  collect(input: JsonObject, context: WorkContext): Promise<WorkFact[]>;
  parseContent(value: unknown): JsonObject;
  /** Must validate every resource in the snapshot before any business action. */
  isCurrent(snapshot: FactSnapshot, context: WorkContext): Promise<boolean>;
  allowedActions: readonly string[];
}
export interface ActionContext extends WorkContext { idempotencyKey: string; }
export interface ActionDefinition {
  id: string;
  version: string;
  description: string;
  inputSchema: JsonObject;
  permissions: readonly string[];
  parseArguments(value: unknown): JsonObject;
  /** Authorization and resource version check; execute must repeat atomically with its mutation. */
  inspect(action: ProposedAction, context: WorkContext): Promise<boolean>;
  execute(action: ProposedAction, context: ActionContext): Promise<JsonObject>;
  /** Only read a durable receipt. Missing/uncertain receipts never trigger an automatic replay. */
  reconcile?(action: ProposedAction, context: ActionContext): Promise<JsonObject | undefined>;
}
export type WorkOperation = "submit" | "read" | "generate" | "approve" | "execute" | "cancel";
export interface AccessRequest { workflowId: string; scope: WorkScope; owner: Identity; action?: ProposedAction; }
/** Resolve current identity, resource scope and policy; never trust permissions from model/input. */
export type WorkAuthorizer = (identity: Identity, operation: WorkOperation, request: AccessRequest) => Promise<ApiPrincipal>;
export type WorkModel = (request: AiTextRequest, signal: AbortSignal) => Promise<AiTextResult>;
export type RunState = "queued" | "collecting" | "generating" | "awaiting-approval" | "approved" | "executing" | "succeeded" | "failed" | "cancelled" | "needs-review";
export interface ActionReceipt { index: number; key: string; state: "pending" | "succeeded" | "unknown"; result?: JsonObject; }
export interface WorkRun {
  id: string;
  revision: number;
  owner: Identity;
  keyHash: string;
  requestHash: string;
  workflowId: string;
  workflowVersion: string;
  definitionHash: string;
  permissions: string[];
  mode: WorkflowDefinition["mode"];
  scope: WorkScope;
  input: JsonObject;
  status: RunState;
  createdAt: string;
  updatedAt: string;
  snapshot?: FactSnapshot;
  artifact?: WorkArtifact;
  approval?: { by: Identity; artifactHash: string; at: string };
  lease?: { token: string; until: string };
  receipts: ActionReceipt[];
  error?: string;
  executionMayHaveOccurred?: boolean;
  generation?: { model: string; apiStyle: string; usage?: { inputTokens: number; outputTokens: number; totalTokens: number } };
}
export class WorkflowError extends Error {
  constructor(readonly code: string, readonly status = 400) { super(code); }
}

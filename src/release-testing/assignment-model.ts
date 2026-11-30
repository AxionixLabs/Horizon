import type { NotificationTaskStatus } from "../notifications/types.js";
import type { ProjectBusiness } from "./project-business.js";

export interface AssignmentContent {
  candidateId: string;
  business: ProjectBusiness;
  project: string;
  title: string;
  taskType: string;
  priority: string;
  platforms: string[];
  pausedPlatforms?: Array<{ platform: string; reasons: string[] }>;
  ownerId: string;
  ownerName: string;
  userId: string;
  previousOwner?: string;
  sender: string;
  actorId?: string;
  taskUrl: string;
}
/** Saved atomically with the assignment; the producer only publishes this frozen content. */
export interface AssignmentNotice {
  id: string;
  createdAt: string;
  state: "pending" | "recorded" | "muted" | "disabled";
  content: AssignmentContent;
}
export interface AssignmentReceipt {
  id: string;
  status: NotificationTaskStatus | "muted" | "disabled";
  createdAt: string;
  updatedAt: string;
  owner: string;
  sender: string;
  destination: string;
  current: boolean;
  canRetry: boolean;
}
export interface AssignmentStatus {
  current?: AssignmentReceipt;
  history: AssignmentReceipt[];
}

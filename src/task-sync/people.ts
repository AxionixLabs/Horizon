import { DingTalkTableMcp, McpQueryError, object } from "./mcp.js";

export interface TaskPerson { userId?: string; corpId?: string; name?: string }
const asText = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;

export function peopleFrom(value: unknown): TaskPerson[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new McpQueryError("Unsupported DingTalk people field format");
  return value.map(entry => {
    const person = object(entry);
    const name = asText(person.userName) ?? asText(person.name);
    const userId = asText(person.userId);
    if (!name && !userId) throw new McpQueryError("DingTalk person has neither name nor user ID");
    return { userId, corpId: asText(person.corpId), name };
  });
}

export class PeopleResolver {
  private readonly cache = new Map<string, { name?: string; expiresAt: number }>();

  async resolve(person: TaskPerson, client: DingTalkTableMcp): Promise<TaskPerson> {
    if (person.name || !person.userId) return person;
    const key = `${person.corpId ?? ""}:${person.userId}`;
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return { ...person, name: cached.name };
    let cursor: string | undefined;
    const cursors = new Set<string>();
    const names = new Set<string>();
    do {
      const data = await client.searchPeople(person.userId, cursor);
      if (!Array.isArray(data.candidates)) throw new McpQueryError("DingTalk people search returned no candidate list");
      for (const candidate of data.candidates) {
        const entity = object(candidate);
        const identity = object(entity.person);
        // A name/keyword match alone must never assign another employee to a task.
        if (identity.userId === person.userId && (!person.corpId || identity.corpId === person.corpId)) {
          const name = asText(entity.name);
          if (name) names.add(name);
        }
      }
      cursor = asText(data.nextCursor);
      if (data.hasMore && !cursor) throw new McpQueryError("DingTalk people search is incomplete");
      if (cursor && (cursor.startsWith("error-v1:") || cursors.has(cursor) || cursors.size >= 20)) {
        throw new McpQueryError("Invalid DingTalk people search cursor");
      }
      if (cursor) cursors.add(cursor);
    } while (cursor);
    const name = names.size === 1 ? [...names][0] : undefined;
    this.cache.set(key, { name, expiresAt: Date.now() + (name ? 24 * 60 * 60_000 : 5 * 60_000) });
    return { ...person, name };
  }
}

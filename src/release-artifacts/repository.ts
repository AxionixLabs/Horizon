import type { SqlExecutor } from "../storage/database.js";
import type { ReleaseArtifact, ReleaseArtifactRepository, ReleaseChannel, ReleaseProject } from "./types.js";

export class InMemoryReleaseArtifactRepository implements ReleaseArtifactRepository {
  private readonly values = new Map<string, ReleaseArtifact>();

  async list(project?: ReleaseProject, channel?: ReleaseChannel): Promise<ReleaseArtifact[]> {
    return [...this.values.values()]
      .filter(value => (!project || value.project === project) && (!channel || value.channel === channel))
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      .map(value => structuredClone(value));
  }

  async find(id: string): Promise<ReleaseArtifact | undefined> {
    const value = this.values.get(id);
    return value ? structuredClone(value) : undefined;
  }

  async findByChecksum(project: ReleaseProject, channel: ReleaseChannel, sha256: string): Promise<ReleaseArtifact | undefined> {
    const value = [...this.values.values()].find(item => item.project === project && item.channel === channel && item.sha256 === sha256);
    return value ? structuredClone(value) : undefined;
  }

  async save(value: ReleaseArtifact): Promise<void> { this.values.set(value.id, structuredClone(value)); }
  async delete(id: string): Promise<void> { this.values.delete(id); }
}

interface ArtifactRow { data: ReleaseArtifact }

export class PostgresReleaseArtifactRepository implements ReleaseArtifactRepository {
  constructor(private readonly database: SqlExecutor) {}

  async list(project?: ReleaseProject, channel?: ReleaseChannel): Promise<ReleaseArtifact[]> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    if (project) { values.push(project); conditions.push(`data->>'project' = $${values.length}`); }
    if (channel) { values.push(channel); conditions.push(`data->>'channel' = $${values.length}`); }
    const result = await this.database.query<ArtifactRow>(`SELECT data FROM release_artifacts${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""} ORDER BY uploaded_at DESC`, values);
    return result.rows.map(row => row.data);
  }

  async find(id: string): Promise<ReleaseArtifact | undefined> {
    const result = await this.database.query<ArtifactRow>("SELECT data FROM release_artifacts WHERE id = $1", [id]);
    return result.rows[0]?.data;
  }

  async findByChecksum(project: ReleaseProject, channel: ReleaseChannel, sha256: string): Promise<ReleaseArtifact | undefined> {
    const result = await this.database.query<ArtifactRow>("SELECT data FROM release_artifacts WHERE project = $1 AND channel = $2 AND sha256 = $3", [project, channel, sha256]);
    return result.rows[0]?.data;
  }

  async save(value: ReleaseArtifact): Promise<void> {
    await this.database.query(`INSERT INTO release_artifacts (id, project, channel, sha256, uploaded_at, data)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, sha256 = EXCLUDED.sha256, uploaded_at = EXCLUDED.uploaded_at`,
    [value.id, value.project, value.channel, value.sha256, value.uploadedAt, JSON.stringify(value)]);
  }

  async delete(id: string): Promise<void> { await this.database.query("DELETE FROM release_artifacts WHERE id = $1", [id]); }
}

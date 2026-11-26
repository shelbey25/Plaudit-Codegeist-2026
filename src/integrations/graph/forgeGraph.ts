import api from '@forge/api';
import type { GraphTransport } from './teamworkGraph';

/** Teamwork Graph through Forge, as the person using the app. The API is in Preview. */
export class ForgeGraphTransport implements GraphTransport {
  async query(query: string, variables: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
    const response = await api.asUser().requestTeamworkGraph(query, variables);
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { status: response.status, body };
  }
}

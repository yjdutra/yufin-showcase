import type { Channel } from '@yufin/contracts';

/**
 * Quem está agindo. O canal é **derivado da credencial** (sessão web, Bearer do MCP, script),
 * nunca de header do cliente (ADR 0008).
 */
export interface Caller {
  channel: Channel;
  actor: string;
}

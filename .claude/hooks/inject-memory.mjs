#!/usr/bin/env node
// SubagentStart / SessionStart: injeta a memória do agente (somente leitura) e o protocolo comum.
// Subagente: .claude/agent-memory/<agent_type>/MEMORY.md
// Sessão principal: .claude/agent-memory/orquestrador/MEMORY.md
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_LINES = 200;

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const event = input.hook_event_name;
const agent = event === 'SessionStart' ? 'orquestrador' : input.agent_type;

if (!agent || !/^[a-z0-9-]+$/.test(agent)) process.exit(0);

const memoryFile = join(root, '.claude', 'agent-memory', agent, 'MEMORY.md');
if (!existsSync(memoryFile)) process.exit(0); // agente fora da squad (Explore, Plan...)

const read = (file) => {
  const lines = readFileSync(file, 'utf8').split('\n');
  return lines.length > MAX_LINES
    ? lines.slice(0, MAX_LINES).join('\n') + `\n\n[memória truncada em ${MAX_LINES} linhas — curador deve consolidar]`
    : lines.join('\n');
};

const parts = [
  `## Memória do agente "${agent}" (somente leitura — mantida pelo curador)\n\n${read(memoryFile)}`,
];

const protocol = join(root, '.claude', 'squad', 'protocolo-agente.md');
if (event === 'SubagentStart' && agent !== 'curador' && existsSync(protocol)) {
  parts.push(read(protocol));
}

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: { hookEventName: event, additionalContext: parts.join('\n\n---\n\n') },
  }),
);

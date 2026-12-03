#!/usr/bin/env node
// PreToolUse: só o agente "curador" pode escrever em .claude/agent-memory/.
// Leitura é livre. Vale para Write/Edit/MultiEdit/NotebookEdit e para comandos Bash que modifiquem arquivos lá.
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
if (input.agent_type === 'curador') process.exit(0);

const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const memoryDir = resolve(root, '.claude', 'agent-memory') + sep;
const tool = input.tool_name;
const args = input.tool_input || {};

let blocked = false;

if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
  const target = args.file_path || args.notebook_path;
  if (target) blocked = resolve(root, target).startsWith(memoryDir);
} else if (tool === 'Bash') {
  const cmd = String(args.command || '');
  const touchesMemory = cmd.includes('agent-memory');
  const writes = /(>|\btee\b|\bsed\s+-i|\bmv\b|\bcp\b|\brm\b|\btouch\b|\bmkdir\b|\bln\b|\btruncate\b|\bperl\s+-[a-z]*i|\bgit\s+(checkout|restore|reset|stash|clean)\b)/.test(cmd);
  blocked = touchesMemory && writes;
}

if (blocked) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason:
          'Somente o agente "curador" escreve em .claude/agent-memory/. Registre sua sugestão como "Candidatos à memória" no journal da etapa (.claude/squad/journal/).',
      },
    }),
  );
}

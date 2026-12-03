import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createYufinMcp, type YufinMcpDeps } from '../../src/server.ts';

/**
 * Servidor YuFin (o mesmo `createYufinMcp` da produção) ligado a um client MCP oficial em
 * memória, sem HTTP. Use para testar tools: `listTools`, schemas e `callTool`.
 */
export async function connectInMemory(
  deps: Omit<YufinMcpDeps, 'version'> & { version?: string },
): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = createYufinMcp({ version: '0.0.0-test', ...deps });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'yufin-test', version: '0.0.0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
  // O Client só valida structuredContent contra o outputSchema das tools que já listou.
  await client.listTools();
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

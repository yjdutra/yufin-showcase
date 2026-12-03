import { z } from 'zod';

/** Dinheiro em centavos inteiros (BRL). Nunca float. */
export const CentsSchema = z.int();

/** Data civil `YYYY-MM-DD` (fuso America/Sao_Paulo), sem hora. */
export const CivilDateSchema = z.iso.date();

/** Identificadores são UUID v7. */
export const IdSchema = z.uuidv7();

/** Canal de origem de uma operação. Derivado da credencial, nunca de header do cliente. */
export const ChannelSchema = z.enum(['web', 'mcp', 'cli', 'system']);
export type Channel = z.infer<typeof ChannelSchema>;

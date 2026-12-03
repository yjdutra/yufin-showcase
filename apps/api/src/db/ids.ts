import { v7 } from 'uuid';

/** Novo identificador UUIDv7 (ordenável por tempo; ADR 0007). Nunca `uuidv7()` do PG 18. */
export function newId(): string {
  return v7();
}

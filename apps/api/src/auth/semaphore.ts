/**
 * Limita trabalhos caros simultâneos (argon2 usa 64 MiB e ~180 ms de CPU por verificação). Até
 * `concurrency` rodam; até `queueLimit` esperam em fila; o excedente é recusado na hora
 * (`SemaphoreFullError`, que o login traduz em 429).
 */
export class SemaphoreFullError extends Error {
  override readonly name = 'SemaphoreFullError';
}

export class Semaphore {
  private running = 0;
  private readonly queue: Array<() => void> = [];

  private readonly concurrency: number;
  private readonly queueLimit: number;

  constructor(concurrency: number, queueLimit: number) {
    this.concurrency = concurrency;
    this.queueLimit = queueLimit;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.concurrency) {
      if (this.queue.length >= this.queueLimit) throw new SemaphoreFullError('fila cheia');
      await new Promise<void>((resolve) => this.queue.push(resolve));
    } else {
      this.running++;
    }
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      // Passa a vaga direto para o próximo da fila (o contador não muda).
      if (next) next();
      else this.running--;
    }
  }
}

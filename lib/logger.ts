const LOG_PREFIX = '[PwnTab]';

export const logger = {
  info(message: string, detail?: string): void {
    if (detail !== undefined) {
      console.info(`${LOG_PREFIX} ${message}: ${detail}`);
      return;
    }
    console.info(`${LOG_PREFIX} ${message}`);
  },

  warn(message: string, detail?: string): void {
    if (detail !== undefined) {
      console.warn(`${LOG_PREFIX} ${message}: ${detail}`);
      return;
    }
    console.warn(`${LOG_PREFIX} ${message}`);
  },

  error(message: string, error?: unknown): void {
    if (error !== undefined) {
      console.error(`${LOG_PREFIX} ${message}`, error);
      return;
    }
    console.error(`${LOG_PREFIX} ${message}`);
  },
} as const;

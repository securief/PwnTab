export type PwnTabErrorCode =
  | 'STORAGE_READ_FAILED'
  | 'STORAGE_WRITE_FAILED'
  | 'CONFIG_VALIDATION_FAILED'
  | 'CONFIG_MIGRATION_FAILED'
  | 'PROXY_VALIDATION_FAILED'
  | 'PROXY_OPERATION_FAILED'
  | 'CONTAINERS_UNAVAILABLE'
  | 'CONTAINER_NOT_FOUND'
  | 'CONTAINER_VALIDATION_FAILED'
  | 'CONTAINER_OPERATION_FAILED'
  | 'TAB_OPERATION_FAILED'
  | 'POSTMESSAGE_VALIDATION_FAILED'
  | 'POSTMESSAGE_OPERATION_FAILED'
  | 'MESSAGE_UNAUTHORIZED'
  | 'MESSAGE_VALIDATION_FAILED'
  | 'SCRIPTING_UNAVAILABLE'
  | 'SCRIPTING_TARGET_RESTRICTED'
  | 'SCRIPTING_EXECUTION_FAILED'
  | 'RUNTIME_ERROR';

export class PwnTabError extends Error {
  readonly code: PwnTabErrorCode;

  constructor(code: PwnTabErrorCode, message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'PwnTabError';
    this.code = code;
  }
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

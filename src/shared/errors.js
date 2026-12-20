// Stable application error contract. Callers branch on `code`, never on class names.

export class AppError extends Error {
  constructor(code, message, options) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    if (options && options.cause) this.cause = options.cause;
  }
}

export class ConfigError extends AppError {
  constructor(message, cause) {
    super('ConfigError', message, { cause });
    this.name = 'ConfigError';
  }
}

export class ValidationError extends AppError {
  constructor(message, cause) {
    super('ValidationError', message, { cause });
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends AppError {
  constructor(message, cause) {
    super('NotFoundError', message, { cause });
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends AppError {
  constructor(message, cause) {
    super('ConflictError', message, { cause });
    this.name = 'ConflictError';
  }
}

export class PermissionError extends AppError {
  constructor(message, cause) {
    super('PermissionError', message, { cause });
    this.name = 'PermissionError';
  }
}

export class ExternalServiceError extends AppError {
  constructor(message, cause) {
    super('ExternalServiceError', message, { cause });
    this.name = 'ExternalServiceError';
  }
}

export function isAppError(value) {
  return value instanceof AppError;
}

// Minimal leveled logger: no dependencies, timestamped, respects LOG_LEVEL.

const LEVEL_WEIGHT = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(name, options = {}) {
  const requested = String(options.level || 'info').toLowerCase();
  const threshold = LEVEL_WEIGHT[requested] ?? LEVEL_WEIGHT.info;

  function emit(level, message) {
    if (LEVEL_WEIGHT[level] < threshold) return;
    const stamp = new Date().toISOString();
    // eslint-disable-next-line no-console
    const stream = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    // eslint-disable-next-line no-console
    stream(`${stamp} [${name}] ${level.toUpperCase()}: ${message}`);
  }

  return {
    debug(message) { emit('debug', message); },
    info(message) { emit('info', message); },
    warn(message) { emit('warn', message); },
    error(message) { emit('error', message); },
  };
}

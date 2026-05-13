type Level = 'debug' | 'info' | 'warn' | 'error';

const order: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const min: Level = (process.env.LOG_LEVEL as Level) || 'info';

function emit(level: Level, msg: string, meta?: unknown) {
  if (order[level] < order[min]) return;
  const t = new Date().toISOString();
  const line = meta === undefined ? `${t} ${level} ${msg}` : `${t} ${level} ${msg} ${JSON.stringify(meta)}`;
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
}

export const log = {
  debug: (msg: string, meta?: unknown) => emit('debug', msg, meta),
  info: (msg: string, meta?: unknown) => emit('info', msg, meta),
  warn: (msg: string, meta?: unknown) => emit('warn', msg, meta),
  error: (msg: string, meta?: unknown) => emit('error', msg, meta),
};

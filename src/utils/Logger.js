import fs from 'fs';
import winston from 'winston';
import path from 'path';

// The size past which the daemon rotates the log, and how many rotated files it keeps (backdrop.log.1 to .3)
const ROTATE_BYTES = 5 * 1024 * 1024;
const ROTATE_KEEP = 3;

export class Logger {
  constructor(logPath = null) {
    this.logPath = logPath || path.join(process.cwd(), 'backdrop.log');
    this.logger = this.createLogger();
  }

  // Off by default so CLI commands print their own messages; the foreground daemon turns it on
  enableConsole(level = 'info') {
    this.logger.add(new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      ),
      level
    }));
  }

  createLogger() {
    return winston.createLogger({
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.errors({ stack: true }),
        winston.format.json()
      ),
      transports: [this.fileTransport()]
    });
  }

  // One append-only file for every process (daemon, CLI, web, worker). winston's own size rotation is not used: each
  // process rotated on its own count, so the live lines went on in backdrop1.log while every hint named backdrop.log.
  // The daemon rotates it instead (rotate).
  fileTransport() {
    return new winston.transports.File({ filename: this.logPath });
  }

  // Past maxBytes, the log moves to <log>.1 (older ones to .2 and .3, the oldest dropped) and a new one begins; winston's
  // numbered files of before (backdrop1.log ...) go too. The daemon calls it on start and with its daily purge, the
  // one writer that lives long; a process holding the old file writes on into <log>.1 until it ends. Returns whether
  // it rotated.
  rotate({ maxBytes = ROTATE_BYTES, keep = ROTATE_KEEP } = {}) {
    let size;
    try {
      size = fs.statSync(this.logPath).size;
    } catch {
      return false;
    }
    if (size <= maxBytes) return false;
    const file = this.logger.transports.find(transport => transport instanceof winston.transports.File);
    if (file) this.logger.remove(file);
    try {
      fs.rmSync(`${this.logPath}.${keep}`, { force: true });
      for (let index = keep - 1; index >= 1; index--) {
        if (fs.existsSync(`${this.logPath}.${index}`)) fs.renameSync(`${this.logPath}.${index}`, `${this.logPath}.${index + 1}`);
      }
      fs.renameSync(this.logPath, `${this.logPath}.1`);
      const { dir, name, ext } = path.parse(this.logPath);
      for (const entry of fs.readdirSync(dir)) {
        const numbered = entry.startsWith(name) && entry.endsWith(ext) && /^\d+$/.test(entry.slice(name.length, entry.length - ext.length));
        if (numbered) fs.rmSync(path.join(dir, entry), { force: true });
      }
    } finally {
      this.logger.add(this.fileTransport());
    }
    return true;
  }

  info(message, meta = {}) {
    this.logger.info(message, meta);
  }

  error(message, meta = {}) {
    this.logger.error(message, meta);
  }

  warn(message, meta = {}) {
    this.logger.warn(message, meta);
  }

  debug(message, meta = {}) {
    this.logger.debug(message, meta);
  }
}
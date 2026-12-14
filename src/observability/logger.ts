/** Closed set of log fields: request ids, outcomes and rule ids only. Never patient data. */
export type LogFields = {
  requestId: string;
  status?: number;
  outcome?: "matched" | "review" | "created" | "invalid" | "error";
  rule?: string;
  candidateCount?: number;
};

export interface Logger {
  info(event: string, fields: LogFields): void;
}

/** One JSON line per event to stdout. */
export const consoleLogger: Logger = {
  info(event, fields) {
    process.stdout.write(`${JSON.stringify({ event, ...fields })}\n`);
  },
};

export const nullLogger: Logger = { info() {} };

import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp, type AppDeps } from "../src/app.js";
import { LegacyMatcher } from "../src/matching/legacyMatcher.js";
import { InMemoryPatientRepository } from "../src/patients/repository.js";

export const DATA_FILE = fileURLToPath(new URL("../data/synthetic-patients.json", import.meta.url));

/** Start the app on a random port; returns its base URL and a close function. */
export async function startApp(deps: Partial<AppDeps> = {}) {
  const app = createApp({ patients: deps.patients ?? InMemoryPatientRepository.fromFile(DATA_FILE), matcher: deps.matcher ?? new LegacyMatcher() });
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

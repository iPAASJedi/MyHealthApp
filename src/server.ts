import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { EnhancedMatcher } from "./matching/enhancedMatcher.js";
import { LegacyMatcher } from "./matching/legacyMatcher.js";
import { consoleLogger } from "./observability/logger.js";
import { InMemoryPatientRepository } from "./patients/repository.js";

const dataFile = fileURLToPath(new URL("../data/synthetic-patients.json", import.meta.url));
// MATCHER=legacy restores the old matcher; anything else uses the enhanced matcher.
const matcher = process.env.MATCHER === "legacy" ? new LegacyMatcher() : new EnhancedMatcher();
const app = createApp({ patients: InMemoryPatientRepository.fromFile(dataFile), matcher, logger: consoleLogger });
const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`MyHealthApp listening on http://localhost:${port}`));

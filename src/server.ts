import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { LegacyMatcher } from "./matching/legacyMatcher.js";
import { InMemoryPatientRepository } from "./patients/repository.js";

const dataFile = fileURLToPath(new URL("../data/synthetic-patients.json", import.meta.url));
const app = createApp({ patients: InMemoryPatientRepository.fromFile(dataFile), matcher: new LegacyMatcher() });
const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`MyHealthApp listening on http://localhost:${port}`));

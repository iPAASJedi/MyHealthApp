import express, { type Request, type Response } from "express";
import { RegistrationRequest } from "./domain/patient.js";
import type { Matcher } from "./matching/matcher.js";
import type { PatientRepository } from "./patients/repository.js";

export interface AppDeps {
  patients: PatientRepository;
  matcher: Matcher;
}

/** Patient intake API. Routes return patient data only by id; errors never echo patient details. */
export function createApp({ patients, matcher }: AppDeps) {
  const app = express();
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "myhealthapp" });
  });

  app.get("/patients/:id", (req: Request<{ id: string }>, res: Response) => {
    const p = patients.get(req.params.id);
    if (!p) return void res.status(404).json({ error: "not_found" });
    res.json(p);
  });

  /** Registration: return the existing record when the matcher finds one, otherwise create a new one. */
  app.post("/patients", (req: Request, res: Response) => {
    const parsed = RegistrationRequest.safeParse(req.body);
    if (!parsed.success) {
      return void res.status(422).json({ error: "validation", fields: parsed.error.issues.map((i) => i.path.join(".")) });
    }
    const match = matcher.findMatch(parsed.data, patients.all());
    if (match) return void res.status(200).json({ outcome: "matched", rule: match.rule, patient: match.patient });
    const created = patients.add({ ...parsed.data, formerFamilyNames: [] });
    res.status(201).json({ outcome: "created", patient: created });
  });

  return app;
}

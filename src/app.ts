import express, { type NextFunction, type Request, type Response } from "express";
import { RegistrationRequest } from "./domain/patient.js";
import { requestId } from "./http/requestId.js";
import { toDecisionMatcher, type DecisionMatcher, type Matcher } from "./matching/matcher.js";
import { nullLogger, type Logger } from "./observability/logger.js";
import type { PatientRepository } from "./patients/repository.js";

export interface AppDeps {
  patients: PatientRepository;
  matcher: Matcher | DecisionMatcher;
  logger?: Logger;
}

/** Patient intake API. Routes return patient data only by id; errors never echo patient details. */
export function createApp({ patients, matcher, logger = nullLogger }: AppDeps) {
  const decider = toDecisionMatcher(matcher);
  const app = express();
  app.use(requestId());
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "myhealthapp" });
  });

  app.get("/patients/:id", (req: Request<{ id: string }>, res: Response) => {
    const p = patients.get(req.params.id);
    if (!p) return void res.status(404).json({ error: "not_found" });
    res.json(p);
  });

  /** Registration: matched returns the existing record (200), review returns candidate ids (202), otherwise a new record is created (201). */
  app.post("/patients", (req: Request, res: Response) => {
    const rid = res.locals.requestId as string;
    const parsed = RegistrationRequest.safeParse(req.body);
    if (!parsed.success) {
      logger.info("registration.decided", { requestId: rid, status: 422, outcome: "invalid" });
      return void res.status(422).json({ error: "validation", fields: parsed.error.issues.map((i) => i.path.join(".")) });
    }
    const decision = decider.decide(parsed.data, patients.all());
    switch (decision.outcome) {
      case "matched":
        logger.info("registration.decided", { requestId: rid, status: 200, outcome: "matched", rule: decision.rule });
        return void res.status(200).json({ outcome: "matched", rule: decision.rule, patient: decision.patient });
      case "review":
        logger.info("registration.decided", {
          requestId: rid,
          status: 202,
          outcome: "review",
          rule: decision.rule,
          candidateCount: decision.candidateIds.length,
        });
        return void res.status(202).json({ outcome: "review", rule: decision.rule, candidateIds: decision.candidateIds });
      case "no_match": {
        const created = patients.add({ ...parsed.data, formerFamilyNames: [] });
        logger.info("registration.decided", { requestId: rid, status: 201, outcome: "created", rule: decision.rule });
        return void res.status(201).json({ outcome: "created", rule: decision.rule, patient: created });
      }
      default:
        // Fail closed: an unknown outcome never merges or creates.
        throw new Error("unknown match outcome");
    }
  });

  // Error handler: generic bodies only; the error itself is never logged or echoed (it may hold patient data).
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number } | null)?.status;
    const badRequest = status === 400 || (err as { type?: string } | null)?.type === "entity.parse.failed";
    const code = badRequest ? 400 : 500;
    logger.info("request.failed", { requestId: res.locals.requestId as string, status: code, outcome: "error" });
    res.status(code).json({ error: badRequest ? "bad_request" : "internal" });
  });

  return app;
}

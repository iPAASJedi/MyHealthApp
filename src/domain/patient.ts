import { z } from "zod";

/** A patient record. All data in this repository is synthetic (ids use the SYN- prefix). */
export interface Patient {
  id: string;
  givenName: string;
  familyName: string;
  /** ISO date, YYYY-MM-DD. */
  birthDate: string;
  sex: "female" | "male" | "other" | "unknown";
  postalCode: string;
  phone?: string;
  formerFamilyNames: string[];
}

/** What the intake portal sends when someone registers. */
export const RegistrationRequest = z.object({
  givenName: z.string().trim().min(1).max(100),
  familyName: z.string().trim().min(1).max(100),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "birthDate must be YYYY-MM-DD"),
  sex: z.enum(["female", "male", "other", "unknown"]).default("unknown"),
  postalCode: z.string().trim().min(3).max(10),
  phone: z.string().trim().max(20).optional(),
});
export type RegistrationRequest = z.infer<typeof RegistrationRequest>;

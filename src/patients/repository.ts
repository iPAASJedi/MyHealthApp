import { readFileSync } from "node:fs";
import type { Patient } from "../domain/patient.js";

export interface PatientRepository {
  all(): Patient[];
  get(id: string): Patient | undefined;
  add(p: Omit<Patient, "id">): Patient;
}

/** In-memory store seeded from the synthetic data file. Good enough for the example app. */
export class InMemoryPatientRepository implements PatientRepository {
  private readonly patients = new Map<string, Patient>();
  private next = 1;

  constructor(seed: Patient[] = []) {
    for (const p of seed) this.patients.set(p.id, p);
    this.next = seed.length + 1;
  }

  static fromFile(path: string): InMemoryPatientRepository {
    const data = JSON.parse(readFileSync(path, "utf8")) as { patients: Patient[] };
    return new InMemoryPatientRepository(data.patients);
  }

  all(): Patient[] {
    return [...this.patients.values()];
  }

  get(id: string): Patient | undefined {
    return this.patients.get(id);
  }

  add(p: Omit<Patient, "id">): Patient {
    let id: string;
    do id = `SYN-${String(this.next++).padStart(6, "0")}`;
    while (this.patients.has(id));
    const created = { ...p, id };
    this.patients.set(id, created);
    return created;
  }
}

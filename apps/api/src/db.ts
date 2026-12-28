import mongoose from "mongoose";
import { ImportJob, t } from "./models/index.ts";

export async function connect(uri: string) {
  await mongoose.connect(uri, { maxPoolSize: 20, serverSelectionTimeoutMS: 8000 });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  // A commit is one transaction: if the process died mid-way nothing was written, so the job can be retried.
  await ImportJob.updateMany({ status: "committing", updatedAt: t({ $lt: new Date(Date.now() - 10 * 60_000) }) }, { status: "validated" });
}

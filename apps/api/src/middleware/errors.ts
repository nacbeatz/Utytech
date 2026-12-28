import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import mongoose from "mongoose";
import multer from "multer";
import { logger } from "../services/logger.ts";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export const notFound = (what = "Record") => new HttpError(404, "not_found", `${what} not found`);
export const unknownRoute: RequestHandler = () => { throw notFound("Route"); };

/** One error shape everywhere: { error: { code, message, details? } }. Internal messages are logged, never returned. */
export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const send = (status: number, code: string, message: string, details?: unknown) => void res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
  if (err instanceof HttpError) return send(err.status, err.code, err.message, err.details);
  if (err instanceof ZodError) return send(400, "invalid_input", "Check the highlighted fields", err.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  if (err instanceof multer.MulterError) return err.code === "LIMIT_FILE_SIZE" ? send(413, "file_too_large", "The file is larger than 25 MB") : send(400, "invalid_upload", "The upload was not accepted");
  if (err instanceof mongoose.Error.CastError) return send(400, "invalid_input", "Invalid value");
  if (err?.code === 11000) return send(409, "duplicate", "A record with this identifier already exists");
  if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) return send(err.status, "bad_request", "The request could not be read");
  logger.error({ err: { name: err?.name, message: err?.message, stack: err?.stack }, path: req.path, method: req.method }, "unhandled error");
  send(500, "internal_error", "Something went wrong on the server");
};

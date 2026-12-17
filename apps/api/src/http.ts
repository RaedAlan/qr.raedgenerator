import type { Response } from "express";
import type { ApiError } from "@smart-qr/shared";

export function fail(res: Response, status: number, code: string, message: string) {
  res.status(status).json({ error: { code, message } } satisfies ApiError);
}

export function invalid(res: Response) {
  fail(res, 400, "INVALID_REQUEST", "Check the request fields and try again.");
}

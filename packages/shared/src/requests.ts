import { z } from "zod";

const email = z.string().trim().max(254).email().toLowerCase();
const password = z.string().min(12).max(256);
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const credentials = z.strictObject({ email, password });
export const emailRequest = z.strictObject({ email });
export const verification = z.strictObject({ token });
export const resetConfirmation = z.strictObject({ token, password });
export const resourceId = z.uuid();
export const profile = z.strictObject({ displayName: z.string().trim().min(1).max(80).regex(/^[^\x00-\x1f]+$/) });
export const changePassword = z.strictObject({ currentPassword: password, newPassword: password });
export const deleteAccount = z.strictObject({ currentPassword: password, confirmation: z.literal("DELETE") });
export const reasons = ["Phishing", "Malware", "Spam", "Other abuse"] as const;
export const abuseReport = z.strictObject({ publicUrl: z.string().trim().max(2048), reason: z.enum(reasons) });
export const review = z.strictObject({
  action: z.enum(["QUARANTINE", "DISABLE", "RESTORE", "DISMISS"]),
  updatedAt: z.iso.datetime(),
});
export const pagination = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listQuery = pagination.extend({
  q: z.string().trim().max(120).optional(),
  status: z.enum(["ACTIVE", "DISABLED", "QUARANTINED", "BLOCKED"]).optional(),
});

const hex = z.string().regex(/^#[\da-f]{6}$/i);
export const qrDesign = z.strictObject({ foreground: hex, background: hex });
export type Design = z.infer<typeof qrDesign>;
export const defaultDesign: Design = { foreground: "#101D36", background: "#FFFFFF" };

export type ApiError = { error: { code: string; message: string } };

export function linkRequests(redirectOrigin: string) {
  const redirectHost = new URL(redirectOrigin).hostname.replace(/\.+$/, "");
  const destinationUrl = z.string().max(2048).transform((value, ctx) => {
    if (/^https?:\/\/[^/\\?#\s]/i.test(value) && !/[\x00-\x20\x7f\\]|%0[ad]/i.test(value)) {
      try {
        const url = new URL(value);
        if (!url.username && !url.password && url.hostname.replace(/\.+$/, "") !== redirectHost &&
            url.href.length <= 2048) return url.href;
      } catch {
        // Invalid authority or URL syntax.
      }
    }
    ctx.addIssue({ code: "custom", message: "Invalid destination URL" });
    return z.NEVER;
  });
  const name = z.string().trim().min(1).max(120);
  const create = z.strictObject({ name, destinationUrl });
  const update = create.partial().extend({ status: z.literal("DISABLED").optional() })
    .refine(value => Object.keys(value).length > 0);
  const createQr = create.extend({ designConfig: qrDesign.default(defaultDesign) });
  const updateQr = createQr.partial().extend({
    designConfig: qrDesign.optional(), status: z.literal("DISABLED").optional(),
  }).refine(value => Object.keys(value).length > 0);
  return { create, update, createQr, updateQr, destinationUrl };
}

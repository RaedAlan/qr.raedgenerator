import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { TokenPurpose } from "@smart-qr/database";

type Message = { to: string; subject: string; text: string };
export type Mailer = (message: Message) => Promise<void>;

export function accountMessage(to: string, purpose: TokenPurpose, origin: string, token: string): Message {
  const verify = purpose === "VERIFY";
  const subject = verify ? "Verify your email" : "Reset your password";
  const url = new URL(verify ? "/verify" : "/password-reset", origin);
  url.hash = new URLSearchParams({ token }).toString();
  return { to, subject, text: [
    subject, url.href, "This single-use link expires in " + (verify ? "24 hours." : "30 minutes."),
    "If you did not request this email, you can ignore it.",
  ].join("\n\n") };
}

export function resend(apiKey: string, from: string, send = fetch): Mailer {
  return async message => {
    const result = await send("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ from, ...message }),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    if (!result.ok) throw new Error("Mail provider rejected request");
  };
}

export function localMailbox(directory: string): Mailer {
  return async message => {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, randomUUID() + ".json"), JSON.stringify(message), {
      flag: "wx", mode: 0o600,
    });
  };
}

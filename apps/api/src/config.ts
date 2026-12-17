import { localMailbox, resend, type Mailer } from "./modules/auth/mail.js";

export type Config = {
  appOrigin: string; redirectOrigin: string; mail: Mailer;
  resourceLimit?: number; trustProxy?: boolean;
  containerProxy?: boolean;
};

export const defaultLimit = 10;

function origin(value: string) {
  const url = new URL(value);
  if (url.origin !== value || (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))) {
    throw new Error("Expected a canonical HTTPS origin or HTTP loopback origin");
  }
  return url.origin;
}

export function configuration(env: NodeJS.ProcessEnv): Config {
  const production = env.NODE_ENV === "production";
  const appOrigin = origin(env.APP_ORIGIN ?? "http://127.0.0.1:5173");
  const redirectOrigin = origin(env.REDIRECT_ORIGIN ?? "http://localhost:3000");
  if (new URL(appOrigin).hostname === new URL(redirectOrigin).hostname) {
    throw new Error("Use separate application and redirect hosts");
  }
  if (production && (!appOrigin.startsWith("https:") || !redirectOrigin.startsWith("https:"))) {
    throw new Error("Configure APP_ORIGIN and REDIRECT_ORIGIN with HTTPS");
  }
  const { RESEND_API_KEY: key, MAIL_FROM: from } = env;
  const resourceLimit = Number(env.RESOURCE_LIMIT ?? defaultLimit);
  if (!Number.isSafeInteger(resourceLimit) || resourceLimit < 1) throw new Error("Invalid RESOURCE_LIMIT");
  const settings = { appOrigin, redirectOrigin, resourceLimit, trustProxy: env.TRUST_LOOPBACK_PROXY === "true" };
  if (key && from) {
    if (production) {
      const db = new URL(env.DATABASE_URL ?? "");
      const pool = Number(db.searchParams.get("connection_limit"));
      if (db.protocol !== "postgresql:" || !db.password || !Number.isInteger(pool) || pool < 1 || pool > 10)
        throw new Error("Expected PostgreSQL credentials and connection_limit between 1 and 10");
      if (!/^re_[\w-]{16,}$/.test(key) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from))
        throw new Error("Invalid mail configuration");
    }
    return { ...settings, containerProxy: production && env.CONTAINER_PROXY === "true", mail: resend(key, from) };
  }
  if (production || key || from) throw new Error("Configure RESEND_API_KEY and MAIL_FROM together");
  const inbox = env.NODE_ENV === "test" ? env.TEST_INBOX : undefined;
  return { ...settings, mail: localMailbox(inbox ?? ".mail") };
}

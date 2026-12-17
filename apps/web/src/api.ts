import { useEffect, useState } from "react";

export class ApiFailure extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export async function api<T = void>(path: string, method = "GET", data?: object, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch("/api/v1/" + path, {
    method, body: JSON.stringify(data),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: method === "GET" ? {} : { "Content-Type": "application/json", "X-SmartQR": "1" },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiFailure(body?.error?.code, body?.error?.message ?? "Request failed. Please try again.");
  }
  return response.status === 204 || response.status === 202 ? undefined as T : response.json();
}

export function message(error: unknown) {
  return error instanceof ApiFailure ? error.message : "Couldn’t connect. Check your connection and try again.";
}

export type User = { email: string; verifiedAt: string | null; role: "USER" | "OPERATOR"; displayName: string | null };

export function useQuery<T>(path: string) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  const key = revision + ":" + path;
  useEffect(() => {
    const controller = new AbortController();
    api<T>(path, "GET", undefined, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiFailure && error.code === "UNAUTHENTICATED") {
        location.replace("/login");
        return;
      }
      setResult({ key, error: message(error) });
    });
    return () => controller.abort();
  }, [path, key]);
  return { ...(result?.key === key && result), retry: () => setRevision(n => n + 1) };
}

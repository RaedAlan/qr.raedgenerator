export * from "./requests.js";

export const healthPath = "/api/v1/health";
export const readinessPath = "/api/v1/ready";

export type ServiceStatus = "ready" | "database-unavailable" | "unreachable";

export async function getServiceStatus(response: Response): Promise<ServiceStatus> {
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== "object" || !("status" in body)) return "unreachable";
  if (response.status === 200 && body.status === "ready") return "ready";
  if (response.status === 503 && body.status === "database-unavailable") {
    return "database-unavailable";
  }
  return "unreachable";
}

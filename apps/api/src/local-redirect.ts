import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import express, { type ErrorRequestHandler } from "express";
import { securityHeaders } from "./app.js";
import { redirectRoutes } from "./modules/links/redirect.js";
import { VisitBuffer } from "./modules/analytics/visits.js";

const privateNetworks = new BlockList();
privateNetworks.addSubnet("10.0.0.0", 8);
privateNetworks.addSubnet("172.16.0.0", 12);
privateNetworks.addSubnet("192.168.0.0", 16);

export function localNetwork(address: string, interfaces = networkInterfaces()) {
  const network = Object.values(interfaces).flat().find(item =>
    item?.family === "IPv4" && !item.internal && item.address === address);
  if (!network?.cidr || !isIPv4(address) || !privateNetworks.check(address)) {
    throw new Error("Select an assigned private IPv4 address on your trusted LAN.");
  }
  const prefix = Number(network.cidr.split("/")[1]);
  const minimum = address.startsWith("10.") ? 8 : address.startsWith("172.") ? 12 : 16;
  if (!Number.isInteger(prefix) || prefix < minimum || prefix > 30) {
    throw new Error("Expected a private IPv4 subnet with room for a second device.");
  }
  const subnet = new BlockList();
  subnet.addSubnet(address, prefix);
  const port = 3001;
  const host = address + ":" + port;
  return {
    address, port, host, origin: "http://" + host,
    accepts: (ip?: string) => !!ip && isIPv4(ip) && subnet.check(ip),
  };
}

// Only the manual test launcher mounts this app. It has no dashboard or API fallback.
export function localRedirectApp(network: ReturnType<typeof localNetwork>, visits = new VisitBuffer()) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.use(securityHeaders);
  app.use((req, res, next) => {
    if (!network.accepts(req.socket.remoteAddress) || req.get("host") !== network.host) {
      return res.sendStatus(403);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return res.sendStatus(405);
    next();
  });
  app.get("/", (_req, res) => {
    res.type("text").send("Smart QR local test connected. Scan your dynamic QR code.");
  });
  app.use(redirectRoutes(network.origin, visits));
  const malformed: ErrorRequestHandler = (_error, _req, res, _next) => res.sendStatus(400);
  app.use(malformed);
  return app;
}

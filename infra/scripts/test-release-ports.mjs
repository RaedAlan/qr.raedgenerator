import test from "node:test";
import assert from "node:assert/strict";
import { checkInputs, checkPorts } from "./release-ports.mjs";

const file = "/private/release.env";
const name = "smartqr-prod";
const shell = { COMPOSE_PROJECT_NAME: name, COMPOSE_FILE: "compose.production.yaml", COMPOSE_ENV_FILES: file };
const closed = { HTTPS_PORT: "9443", INDEXABLE: "false" };
const open = { ...closed, PUBLIC_IPV4: "192.0.2.1", INDEXABLE: "true" };
const local = { host_ip: "127.0.0.1", published: "9443", target: 8443, protocol: "tcp" };
const external = { ...local, host_ip: open.PUBLIC_IPV4, published: "443" };
const model = (...ports) => ({ name, services: { web: { ports } } });

test("private and public releases select only their intended Compose files", () => {
  checkInputs(closed, shell, file);
  const dual = { ...shell, COMPOSE_FILE: shell.COMPOSE_FILE + ":compose.public.yaml" };
  checkInputs(open, dual, file);
  assert.throws(() => checkInputs(closed, dual, file));
  assert.throws(() => checkInputs(open, shell, file));
  assert.throws(() => checkInputs({ ...closed, INDEXABLE: "true" }, shell, file));
  for (const key of ["HTTPS_PORT", "PUBLIC_IPV4", "PUBLIC_HTTPS_PORT", "APP_TLS_DIR",
    "INDEXABLE", "COMPOSE_ENV_FILES", "COMPOSE_PROJECT_NAME"]) {
    assert.throws(() => checkInputs(closed, { ...shell, [key]: "override" }, file));
  }
});

test("require exact bindings and reject extra services exposing ports", () => {
  checkPorts(closed, model(local));
  checkPorts(open, model(external, local));
  assert.throws(() => checkPorts(closed, model(local, external)));
  assert.throws(() => checkPorts(open, model(external)));
  assert.throws(() => checkPorts(open, model(local, external, external)));
  for (const delta of [{ host_ip: "0.0.0.0" }, { host_ip: "::" }, { host_ip: undefined },
    { protocol: "udp" }, { published: "444" }, { target: 3000 }]) {
    assert.throws(() => checkPorts(open, model(local, { ...external, ...delta })));
  }
  for (const api of [{ ports: [external] }, { network_mode: "host" }]) {
    const unsafe = model(local);
    unsafe.services.api = api;
    assert.throws(() => checkPorts(closed, unsafe));
  }
});

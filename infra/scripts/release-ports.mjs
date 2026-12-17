import assert from "node:assert/strict";

export function checkInputs(env, shell, file) {
  const publicRelease = Boolean(env.PUBLIC_IPV4);
  const files = "compose.production.yaml" + (publicRelease ? ":compose.public.yaml" : "");
  assert.ok(shell.COMPOSE_FILE === files && shell.COMPOSE_ENV_FILES === file &&
    shell.COMPOSE_PROJECT_NAME === "smartqr-prod", "Unexpected production Compose inputs");
  for (const key of new Set([...Object.keys(env), "PUBLIC_IPV4", "PUBLIC_HTTPS_PORT", "APP_TLS_DIR"])) {
    assert.ok(shell[key] === undefined || shell[key] === env[key], "Inherited release override refused");
  }
  assert.ok(publicRelease === (env.INDEXABLE === "true"), "Indexing and publication must agree");
}

export function checkPorts(env, model) {
  assert.ok(model.name === "smartqr-prod" && model.services?.web, "Unexpected Compose project");
  const expected = new Set(["127.0.0.1:" + env.HTTPS_PORT]);
  if (env.PUBLIC_IPV4) expected.add(env.PUBLIC_IPV4 + ":443");
  for (const [service, config] of Object.entries(model.services)) {
    assert.ok(!config.network_mode, "Unexpected network mode");
    for (const port of config.ports ?? []) {
      assert.ok(service === "web" && port.target === 8443 && port.protocol === "tcp" &&
        expected.delete(port.host_ip + ":" + port.published), "Unexpected published port");
    }
  }
  assert.ok(expected.size === 0, "Missing HTTPS binding");
}

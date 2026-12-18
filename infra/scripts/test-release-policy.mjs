import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(".github/workflows/ci.yml", "utf8").replaceAll("\r", "");
const [before, publication, deployment] = workflow.split(/^  (?:publish|deploy):\n/m);
assert.ok(before && publication && deployment);
assert.match(publication, /^    needs: \[check, candidate\]$/m);
assert.match(deployment, /^    needs: publish$/m);
assert.match(deployment, /^    environment: production$/m);
assert.doesNotMatch(before + publication, /secrets\./);
for (const job of [publication, deployment]) {
  assert.match(job, /^    runs-on: ubuntu-latest$/m);
  assert.doesNotMatch(job, /continue-on-error|always\(|failure\(/);
}

// Interpret only the equality conjunctions used here. Never execute YAML as code.
function allowed(job, context) {
  const conditions = [...job.matchAll(/^    if: (.+)$/gm)];
  assert.equal(conditions.length, 1);
  return conditions[0][1].split(" && ").every(term => {
    const match = /^([\w.]+) == '([^']+)'$/.exec(term);
    assert.ok(match, term);
    return context[match[1]] === match[2];
  });
}
const trusted = {
  "github.event_name": "push",
  "github.ref": "refs/heads/main",
  "github.repository": "RaedAlan/qr.raedgenerator",
  "vars.RELEASE_ENABLED": "true",
};
function evaluate(changes, check = true, candidate = true) {
  const context = { ...trusted, ...changes };
  const publish = check && candidate && allowed(publication, context);
  return [publish, publish && allowed(deployment, context)];
}
assert.deepEqual(evaluate({}), [true, true]);
for (const change of [
  { "github.event_name": "pull_request" },
  { "github.event_name": "pull_request_target" },
  { "github.ref": "refs/heads/feature" },
  { "github.ref": "refs/tags/main" },
  { "github.repository": "fork/qr.raedgenerator" },
  { "vars.RELEASE_ENABLED": "" },
]) assert.deepEqual(evaluate(change), [false, false]);
assert.deepEqual(evaluate({}, false), [false, false]);
assert.deepEqual(evaluate({}, true, false), [false, false]);
console.log("Release event, dependency and environment checks passed");

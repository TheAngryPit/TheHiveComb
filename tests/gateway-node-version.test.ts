import { strict as assert } from "node:assert";
import { test } from "node:test";
import { supportedGatewayNode } from "../src/gateway/cli.js";

test("gateway requires the patched Node 26 release", () => {
  for (const version of ["24.24.0", "26.14.0", "26.15.0", "27.0.0", "26.15.1-rc.1", "invalid"]) assert.equal(supportedGatewayNode(version), false, version);
  for (const version of ["26.15.1", "26.15.2", "26.16.0"]) assert.equal(supportedGatewayNode(version), true, version);
});

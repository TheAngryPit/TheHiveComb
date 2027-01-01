import assert from "node:assert/strict";
import {createFixture, tool, view} from "./fixture.mjs";

using fixture = createFixture();
fixture.add("shipping", "Shipping parcels", "Box instructions.");
fixture.add("accounting", "Accounting invoices", "Receipt instructions.");
const app = await fixture.instance("blood");
await app.start();
try {
  const request = (alternate, extra = {}) => app.request(tool("search", {query:"shipping", limit:1},
    {_meta:{"thehivecomb/alternateQuery":alternate, ...extra}}));
  const read = async (...args) => (await request(...args)).json.result.structuredContent;
  const full = await read("accounting");
  assert.equal(full.candidates[0].name, "shipping");
  assert.equal(full.alternate_candidates[0].name, "accounting");
  for (const q of [undefined, "", "shipping", "z".repeat(257)]) assert.equal((await read(q)).alternate_candidates, undefined);
  const restricted = await read("accounting", {[view]:{only:["shipping"]}});
  assert.equal(restricted.total_skills, 1);
  assert.deepEqual(restricted.alternate_candidates, []);
  await app.scope(["shipping"]);
  assert.deepEqual((await read("accounting")).alternate_candidates, []);
  await app.scope([]);
  assert.equal((await read("accounting")).total_skills, 0);
  await app.revoke("openclaw");
  assert.equal((await request("accounting")).code, 401);
  console.log("Alternate search verified for scoped visibility, revocation and single-query fallback.");
} finally { await app.stop(); }

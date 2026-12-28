import assert from "node:assert/strict";
import {modern} from "./fixture.mjs";

export async function compareFrontmatter(fixture, names, {required = names, rejectCycles = [], uniqueKeys = {}} = {}) {
  assert.equal(new Set(names).size, names.length, "each fixture needs a unique name");
  for (const name of [...required, ...rejectCycles, ...Object.keys(uniqueKeys)]) assert(names.includes(name), name);

  const reference = new Map();
  let accepted = 0, rejected = 0;
  for (const kind of ["node", "blood"]) {
    const app = await fixture.instance(kind);
    await app.start();
    try {
      for (const name of names) {
        const response = await app.request(modern("skills/get", {uri: "skill://" + name + "/SKILL.md"}), {
          inspectText(text) {
            if (!Object.hasOwn(uniqueKeys, name)) return;
            const key = JSON.stringify(uniqueKeys[name]) + ":";
            assert.equal(text.split(key).length - 1, 1, kind + " rendered key count for " + name);
          }
        });
        const body = response.json;
        assert(body?.result?.skill?.frontmatter || body?.error, "missing outcome for " + name);
        if (kind === "node") {
          if (required.includes(name) || rejectCycles.includes(name))
            assert(body.result?.skill?.frontmatter, "reference rejected " + name);
          reference.set(name, response);
          continue;
        }
        if (rejectCycles.includes(name)) {
          assert.equal(response.code, 200);
          assert.equal(body.error?.code, -32602);
          assert.equal(body.error.message, "Unknown skill");
          assert(!body.result);
          continue;
        }
        assert.deepEqual(response, reference.get(name), name);
        if (body.error) rejected++;
        else accepted++;
      }
    } finally {
      await app.stop();
    }
  }
  assert.equal(accepted + rejected + rejectCycles.length, names.length);
  console.log("Exact", accepted + rejected, "accepted", accepted, "rejected", rejected, "cycle guards", rejectCycles.length);
  return {accepted, rejected};
}

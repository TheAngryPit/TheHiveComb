export const inventoryFixtureFlags = [
  "--json",
  "--source-manifest", "theangryskills-local=tests/fixtures/source-catalogs/theangryskills-local.json",
  "--native-security-evidence", "tests/fixtures/native-security/npx-security.json",
  "--codex-root", "tests/fixtures/basic/codex",
  "--agents-root", "tests/fixtures/basic/shared",
  "--claude-root", "tests/fixtures/basic/claude",
  "--project-root", "tests/fixtures/basic/project",
  "--plugin-root", "tests/fixtures/basic/plugin-cache",
  "--custom-root", "sandbox=tests/fixtures/basic/custom",
];

export const nativeSecurityEvidence = "tests/fixtures/native-security/npx-security.json";
export const fakeNpx = "tests/fixtures/fake-npx-skills.js";
export const codexFixtureRoot = "tests/fixtures/basic/codex";

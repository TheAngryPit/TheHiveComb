export const featureNames = [
  "gateway-vault-mcp",
  "hint-usage",
  "harness-scope",
  "init",
  "install-hosts",
  "usage",
  "inventory",
  "proof",
  "handoff",
  "pins-crash-safety",
];

export const loadFeature = async (name) => (await import(`./${name}.mjs`)).default;

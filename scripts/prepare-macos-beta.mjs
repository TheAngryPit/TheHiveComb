if (process.platform !== "darwin") throw new Error("A supported macOS host is required");
await import("./prepare-beta.mjs");

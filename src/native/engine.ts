import { readFileSync } from "node:fs";

type Core = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  reserve(length: number): number;
  evaluate(): number;
  output(): number;
};

function check(exports: WebAssembly.Exports): asserts exports is Core {
  if (!(exports.memory instanceof WebAssembly.Memory) || typeof exports.reserve !== "function" ||
      typeof exports.evaluate !== "function" || typeof exports.output !== "function") throw new Error("invalid_comb_engine");
}

let compiled: WebAssembly.Module | undefined;

function instantiate() {
  compiled ??= new WebAssembly.Module(readFileSync(new URL("./comb_engine.wasm", import.meta.url)));
  const exports = new WebAssembly.Instance(compiled).exports;
  check(exports);
  return exports;
}

type Operation = "rosetta" | "decision" | "shortlist" | "rejection" | "index" | "search" | "cache";

export function createEngine() {
  let core: Core | undefined;
  return function call<T>(operation: Operation, input: unknown): T {
    const data = Buffer.from(JSON.stringify([operation, input]));
    const runtime = core ??= instantiate();
    try {
      const start = runtime.reserve(data.length);
      new Uint8Array(runtime.memory.buffer, start, data.length).set(data);
      const length = runtime.evaluate();
      const offset = runtime.output();
      return JSON.parse(Buffer.from(runtime.memory.buffer, offset, length).toString("utf8"));
    } catch (error) {
      core = undefined;
      throw error;
    }
  };
}

export const engine = createEngine();

import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

const MAX_OUTPUT_BYTES = 500;
const MAX_OUTPUT_SKILLS = 4;
const MAX_INDEX_CANDIDATES = 512;

function normalized(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase();
}

function terms(value) {
  return new Set(normalized(value).match(/[\p{L}\p{N}]+/gu) ?? []);
}

function byteLength(value) {
  return Buffer.byteLength(value, 'utf8');
}

function clipUtf8(value, maxBytes) {
  let out = '';
  for (const point of String(value ?? '')) {
    if (byteLength(out + point) > maxBytes) break;
    out += point;
  }
  return out;
}

function encode(status, entries) {
  const skills = entries.slice(0, MAX_OUTPUT_SKILLS).map(({ name, description }) => ({
    name,
    description: clipUtf8(description, 72),
  }));
  let output = JSON.stringify({ status, skills });
  if (byteLength(output) > MAX_OUTPUT_BYTES) {
    for (const skill of skills) skill.description = '';
    output = JSON.stringify({ status, skills });
  }
  if (byteLength(output) <= MAX_OUTPUT_BYTES) return { status, output };
  const fallbackStatus = status === 'found' ? 'unavailable' : status;
  output = JSON.stringify({ status: fallbackStatus, skills: [] });
  return { status: fallbackStatus, output };
}

export class WorkingSet {
  #byName = new Map();
  #byTerm = new Map();

  constructor(entries, authorizedNames) {
    if (!(authorizedNames instanceof Set)) throw new TypeError('authorizedNames must be a Set');
    for (const entry of entries) {
      const key = normalized(entry.name);
      if (!key || !authorizedNames.has(entry.name) || this.#byName.has(key)) continue;
      const item = { name: entry.name, description: String(entry.description ?? '') };
      this.#byName.set(key, item);
      for (const term of terms(`${item.name} ${item.description}`)) {
        let posting = this.#byTerm.get(term);
        if (!posting) this.#byTerm.set(term, posting = new Map());
        posting.set(key, item);
      }
    }
  }

  get size() {
    return this.#byName.size;
  }

  lookupExact(name) {
    return this.#byName.get(normalized(String(name).trim().replace(/^\$/, ''))) ?? null;
  }

  revoke(name) {
    const key = normalized(String(name).trim().replace(/^\$/, ''));
    const item = this.#byName.get(key);
    if (!item) return false;
    this.#byName.delete(key);
    for (const term of terms(`${item.name} ${item.description}`)) {
      const posting = this.#byTerm.get(term);
      posting?.delete(key);
      if (posting?.size === 0) this.#byTerm.delete(term);
    }
    return true;
  }

  discover(request) {
    const text = String(request ?? '').trim();
    if (!text) return { status: 'idle', output: '' };
    if (text.startsWith('$')) {
      const exact = this.lookupExact(text.slice(1).trim());
      return exact ? encode('found', [exact]) : { status: 'no_match', output: '' };
    }
    const exactName = text;
    if (/^[\p{L}\p{N}._-]+$/u.test(exactName)) {
      const exact = this.lookupExact(exactName);
      if (exact) return encode('found', [exact]);
    }
    const queryTerms = [...terms(text)];
    if (!queryTerms.length) return { status: 'no_match', output: '' };
    const postings = queryTerms.map(term => this.#byTerm.get(term)).filter(Boolean);
    if (postings.length !== queryTerms.length) return { status: 'no_match', output: '' };
    const pivot = postings.reduce((smallest, posting) => posting.size < smallest.size ? posting : smallest);
    if (pivot.size > MAX_INDEX_CANDIDATES) {
      return encode('ambiguous', []);
    }
    const matches = [];
    for (const [key, item] of pivot) {
      if (postings.every(posting => posting.has(key))) matches.push(item);
    }
    return select(matches);
  }
}

function syntheticLibrary(size) {
  return Array.from({ length: size }, (_, index) => {
    const id = String(index).padStart(6, '0');
    return {
      name: `skill-${id}`,
      description: `team-${index % 31} workflow-${index % 17} domain-${index % 8} recovery-${index % 4} canary-${id}`,
    };
  });
}

function scan(entries, request) {
  const text = String(request).trim();
  if (text.startsWith('$')) {
    const exact = entries.find(entry => entry.name.toLowerCase() === text.slice(1).trim().toLowerCase());
    return exact ? encode('found', [exact]) : { status: 'no_match', output: '' };
  }
  const exactName = text.toLowerCase();
  const exact = entries.find(entry => entry.name.toLowerCase() === exactName);
  if (exact) return encode('found', [exact]);
  const queryTerms = [...terms(text)];
  if (!queryTerms.length) return { status: 'no_match', output: '' };
  return select(entries.filter(item => {
    const itemTerms = terms(`${item.name} ${item.description}`);
    return queryTerms.every(term => itemTerms.has(term));
  }));
}

function select(matches) {
  if (!matches.length) return { status: 'no_match', output: '' };
  if (matches.length === 1) return encode('found', matches);
  if (matches.length > MAX_OUTPUT_SKILLS) return encode('ambiguous', []);
  return encode('ambiguous', matches.sort((a, b) => a.name.localeCompare(b.name)));
}

function p95(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return Number(sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(3));
}

function measure(fn, samples = 50, batchSize = 8) {
  for (let i = 0; i < 10; i++) fn(i % 8);
  const durations = [];
  for (let sample = 0; sample < samples; sample++) {
    const start = performance.now();
    for (let i = 0; i < batchSize; i++) fn((sample * batchSize + i) % 8);
    durations.push((performance.now() - start) * 1000 / batchSize);
  }
  return p95(durations);
}

export function benchmark({ samples = 50, batchSize = 8 } = {}) {
  const rows = [];
  for (const size of [100, 1_000, 10_000, 100_000]) {
    const entries = syntheticLibrary(size);
    const allowed = new Set(entries.map(entry => entry.name));
    const startBuild = performance.now();
    const workingSet = new WorkingSet(entries, allowed);
    const buildMs = Number((performance.now() - startBuild).toFixed(2));
    const exactQueries = Array.from({ length: 8 }, (_, i) => entries[(i * 997) % size].name);
    const searchQueries = Array.from({ length: 8 }, (_, i) => `canary-${entries[(i * 997) % size].name.slice(-6)}`);
    let maxOutputBytes = 0;
    const exactP95Us = measure(i => {
      const result = workingSet.discover(`$${exactQueries[i]}`);
      maxOutputBytes = Math.max(maxOutputBytes, byteLength(result.output));
    }, samples, batchSize);
    const linearExactP95Us = measure(i => scan(entries, `$${exactQueries[i]}`), samples, batchSize);
    const indexedSearchP95Us = measure(i => {
      const result = workingSet.discover(searchQueries[i]);
      maxOutputBytes = Math.max(maxOutputBytes, byteLength(result.output));
    }, samples, batchSize);
    const linearSearchP95Us = measure(i => scan(entries, searchQueries[i]), samples, batchSize);
    rows.push({
      size,
      authorized: workingSet.size,
      buildMs,
      samples,
      batchSize,
      exactMapP95Us: exactP95Us,
      exactLinearP95Us: linearExactP95Us,
      invertedP95Us: indexedSearchP95Us,
      searchLinearP95Us: linearSearchP95Us,
      maxOutputBytes,
      idleOutputBytes: byteLength(workingSet.discover('').output),
    });
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify({ mode: 'offline-synthetic', rows: benchmark() }, null, 2));
}

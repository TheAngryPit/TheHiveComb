import { createHash } from 'node:crypto';

const hash = text => createHash('sha256').update(text).digest('hex');
const normalize = text => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const validText = value => typeof value === 'string' && value.trim().length > 0;

export class RevisionLab {
  #skills = new Map();
  #proposals = new Map();

  constructor(skills = []) {
    for (const skill of skills) {
      if (!validText(skill.owner) || !validText(skill.name) || !validText(skill.body)) throw new Error('invalid_skill');
      if (this.#skills.has(skill.name)) throw new Error('duplicate_skill');
      this.#skills.set(skill.name, { owner: skill.owner, versions: [{ body: skill.body, hash: hash(skill.body) }], current: 0 });
    }
  }

  propose({ name, owner, body, expectedHash = null, heldout = [] }) {
    if (!validText(owner) || !validText(name) || !validText(body) || !Array.isArray(heldout) || heldout.length < 2) throw new Error('invalid_proposal');
    const current = this.#skills.get(name);
    if (current && current.owner !== owner) throw new Error('owner_mismatch');
    const before = current?.versions[current.current] ?? null;
    if ((before?.hash ?? null) !== expectedHash) throw new Error('stale_revision');
    const normalized = normalize(body);
    if (!normalized) throw new Error('invalid_proposal');
    for (const [otherName, skill] of this.#skills) {
      const active = skill.current >= 0 ? skill.versions[skill.current] : null;
      if (otherName !== name && active && normalize(active.body) === normalized) throw new Error('duplicate_skill');
    }
    for (const proposal of this.#proposals.values()) {
      if (proposal.state === 'pending' && proposal.name !== name && normalize(proposal.body) === normalized) throw new Error('duplicate_skill');
    }
    if (heldout.some(test => typeof test?.before !== 'boolean' || typeof test.after !== 'boolean')) throw new Error('invalid_validation');
    if (heldout.some(test => test.before === true && test.after !== true)) throw new Error('heldout_regression');
    if (!heldout.some(test => test.before === false && test.after === true)) throw new Error('no_heldout_improvement');
    const id = hash(`${name}\0${owner}\0${body}\0${expectedHash ?? ''}`).slice(0, 20);
    this.#proposals.set(id, { id, name, owner, body, expectedHash, heldout: structuredClone(heldout), state: 'pending' });
    return { id, state: 'pending', requiresApproval: true };
  }

  approve(id, { owner, expectedHash }) {
    const proposal = this.#proposals.get(id);
    if (!proposal || proposal.state !== 'pending') throw new Error('proposal_unavailable');
    if (owner !== proposal.owner) throw new Error('owner_mismatch');
    const current = this.#skills.get(proposal.name);
    const active = current?.current >= 0 ? current.versions[current.current] : null;
    if ((active?.hash ?? null) !== expectedHash || expectedHash !== proposal.expectedHash) throw new Error('stale_revision');
    const normalized = normalize(proposal.body);
    for (const [otherName, skill] of this.#skills) {
      const other = skill.current >= 0 ? skill.versions[skill.current] : null;
      if (otherName !== proposal.name && other && normalize(other.body) === normalized) throw new Error('duplicate_skill');
    }
    const versions = current?.versions ?? [];
    versions.push({ parent: current?.current ?? -1, body: proposal.body, hash: hash(proposal.body) });
    const index = versions.length - 1;
    this.#skills.set(proposal.name, { owner, versions, current: index });
    proposal.state = 'approved';
    return { name: proposal.name, hash: versions[index].hash, version: index + 1 };
  }

  rollback(name, { owner, expectedHash }) {
    const skill = this.#skills.get(name);
    if (!skill || skill.owner !== owner) throw new Error('owner_mismatch');
    const active = skill.current >= 0 ? skill.versions[skill.current] : null;
    if (!active || active.hash !== expectedHash) throw new Error('stale_revision');
    skill.current = active.parent ?? -1;
    const restored = skill.current >= 0 ? skill.versions[skill.current] : null;
    return { name, hash: restored?.hash ?? null, version: skill.current + 1, active: Boolean(restored) };
  }

  read(name) {
    const skill = this.#skills.get(name);
    if (!skill || skill.current < 0) return null;
    const version = skill.versions[skill.current];
    return { name, owner: skill.owner, body: version.body, hash: version.hash, version: skill.current + 1, historyLength: skill.versions.length };
  }
}

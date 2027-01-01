import { roamCatalog } from "./onboard-roam.js";

export type ImportedCatalog = {
  agent: string;
  skills: { name: string; status: 'listed' | 'blocked' | 'manual' }[];
};

const maximumEvidenceBytes = 2 * 1024 * 1024;
const maximumRows = 10_000;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function name(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error('native_catalog_invalid_name');
  }
  return value;
}

export async function hostCatalog(host: string, evidence?: string): Promise<ImportedCatalog> {
  if (!['pi', 'pi-roam', 'hermes', 'claude'].includes(host)) throw new Error(`native_catalog_unsupported:${host}`);
  if (evidence === undefined) throw new Error(`native_catalog_evidence_required:${host}`);
  if (Buffer.byteLength(evidence, 'utf8') > maximumEvidenceBytes) throw new Error('native_catalog_evidence_too_large');
  let value: unknown;
  try { value = JSON.parse(evidence); } catch { throw new Error('native_catalog_invalid_json'); }
  if (host === 'pi-roam') return roamCatalog(value);
  if (host === 'claude') {
    if (!record(value) || value.type !== 'control_response' || !record(value.response) ||
      value.response.subtype !== 'success' || !record(value.response.response)) throw new Error('native_catalog_invalid_claude');
    const commands = value.response.response.commands;
    if (!Array.isArray(commands) || commands.length > maximumRows) throw new Error('native_catalog_invalid_claude');
    const skills: ImportedCatalog['skills'] = [];
    for (const command of commands) {
      if (!record(command)) throw new Error('native_catalog_invalid_claude');
      if (command.builtin === true) continue;
      skills.push({ name: name(command.name), status: 'listed' });
    }
    return { agent: 'claude (imported commands, session unverified)', skills };
  }
  if (!record(value) || value.success !== true) throw new Error('native_catalog_unsuccessful_or_invalid');

  let names: string[];
  if (host === 'hermes') {
    if (!Array.isArray(value.skills) || value.skills.length > maximumRows || value.count !== value.skills.length) {
      throw new Error('native_catalog_invalid_hermes');
    }
    names = value.skills.map(row => {
      if (!record(row)) throw new Error('native_catalog_invalid_hermes');
      return name(row.name);
    });
  } else {
    if (value.type !== 'response' || value.command !== 'get_commands' || !record(value.data) ||
        !Array.isArray(value.data.commands) || value.data.commands.length > maximumRows) {
      throw new Error('native_catalog_invalid_pi');
    }
    names = [];
    for (const row of value.data.commands) {
      if (!record(row) || typeof row.source !== 'string') throw new Error('native_catalog_invalid_pi');
      if (row.source !== 'skill') continue;
      const command = name(row.name);
      if (!command.startsWith('skill:') || command.length === 6) throw new Error('native_catalog_invalid_pi_skill');
      names.push(name(command.slice(6)));
    }
  }
  return { agent: `${host} (imported evidence, session unverified)`, skills: names.map(item => ({ name: item, status: 'listed' })) };
}

type RoamCatalog = {
  agent: string;
  skills: { name: string; status: 'listed' | 'blocked' | 'manual' }[];
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value);
}

export function roamCatalog(value: unknown): RoamCatalog {
  if (!record(value) || !record(value.looked) || value.looked.kind !== 'found' || !record(value.switches) ||
      typeof value.switches.user !== 'boolean' || typeof value.switches.project !== 'boolean' ||
      !Array.isArray(value.looked.skills) || value.looked.skills.length > 10_000 ||
      !Array.isArray(value.looked.skipped) || value.looked.skipped.length > 10_000) {
    throw new Error('native_catalog_invalid_roam');
  }
  for (const skipped of value.looked.skipped) {
    if (!record(skipped) || !nonempty(skipped.path) || (skipped.source !== 'user' && skipped.source !== 'project')) {
      throw new Error('native_catalog_invalid_roam');
    }
  }
  const switches = { user: value.switches.user, project: value.switches.project };
  const selected = new Set<string>();
  const skills: RoamCatalog['skills'] = [];
  for (const item of value.looked.skills) {
    if (!record(item) || !nonempty(item.name) || !nonempty(item.path) || typeof item.description !== 'string' ||
        typeof item.disableModelInvocation !== 'boolean' || (item.source !== 'user' && item.source !== 'project')) {
      throw new Error('native_catalog_invalid_roam');
    }
    const available = switches[item.source] && !selected.has(item.name);
    if (available) selected.add(item.name);
    skills.push({ name: item.name, status: !available ? 'blocked' : item.disableModelInvocation ? 'manual' : 'listed' });
  }
  return { agent: 'pi-roam (imported evidence, session unverified)', skills };
}

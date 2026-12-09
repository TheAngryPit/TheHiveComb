export async function fakeExecutorMain(): Promise<void> {
  const fs = process.getBuiltinModule('node:fs');
  const path = process.getBuiltinModule('node:path');
  const argv = process.argv.slice(2);
  if (process.env.FAKE_EXECUTOR_LOG) fs.appendFileSync(process.env.FAKE_EXECUTOR_LOG, JSON.stringify({ argv, home: process.env.HOME ?? null }) + '\n');
  const out = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
  const fail = (code: string, message: string): never => {
    process.stderr.write(`Error: ${message}\nCode: ${code}\n`);
    out({ error: { code, message } });
    return process.exit(1);
  };
  const [command, ...rest] = argv;
  const flag = (name: string): string | undefined => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : undefined; };
  if (command === '--version') { process.stdout.write('2.0.0-beta.82\n'); return; }
  if (process.env.FAKE_EXECUTOR_SIGNED_OUT === '1') fail('NotSignedIn', 'No Executor host is named or signed in to. Run executor login to sign in to hosted Executor, or pass --host.');
  const app = { id: 'app_stand_in', name: 'Stand-in skills app', slug: process.env.FAKE_EXECUTOR_APP ?? 'theangryskills-vault' };

  if (command === 'whoami') {
    out({ host: 'https://api.executor.sh', mcp: 'https://mcp.executor.sh/mcp', organization: { id: 'org_stand_in', slug: 'stand-in', name: 'Stand-in' }, access: { kind: 'all' }, mode: 'automatic' });
    return;
  }

  if (command === 'skills' && flag('--app') === undefined) {
    const root = process.env.FAKE_EXECUTOR_SKILLS ?? '';
    const own = fs.existsSync(root) ? fs.readdirSync(root).filter((entry) => fs.existsSync(path.join(root, entry, 'SKILL.md'))) : [];
    const builtIn = { id: 'app_executor', name: 'Executor', slug: 'executor' };
    const others = (process.env.FAKE_EXECUTOR_OTHER_APPS ?? '').split(',').filter(Boolean).flatMap((entry) => {
      const [slug, count] = entry.split(':');
      return Array.from({ length: Number(count) }, (_, at) => ({ name: `${slug}-skill-${at + 1}`, app: { id: `app_${slug}`, name: slug, slug } }));
    });
    out({ skills: [
      ...own.map((name) => ({ name, app })),
      ...['executor', 'app-authoring', 'tools'].map((name) => ({ name, app: builtIn })),
      ...others,
    ] });
    return;
  }

  if (command === 'skills') {
    if (flag('--app') !== app.slug) fail('AppNotFound', `No app with the slug ${flag('--app') ?? '(none)'} is visible to this sign-in.`);
    const root = process.env.FAKE_EXECUTOR_SKILLS ?? '';
    const omitted = new Set((process.env.FAKE_EXECUTOR_OMIT ?? '').split(',').filter(Boolean));
    const files = new Map<string, string>();
    for (const entry of fs.existsSync(root) ? fs.readdirSync(root).sort() : []) {
      const file = path.join(root, entry, 'SKILL.md');
      if (fs.existsSync(file) && !omitted.has(entry)) files.set(entry, fs.readFileSync(file, 'utf8'));
    }
    for (const extra of (process.env.FAKE_EXECUTOR_EXTRA ?? '').split(',').filter(Boolean)) files.set(extra, `---\nname: ${extra}\ndescription: "An extra skill"\n---\n\n# ${extra}\n\n1. Do the extra thing.\n`);
    const descriptionOf = (text: string) => /^description:\s*(.+)$/m.exec(text)?.[1]?.trim().replace(/^"|"$/g, '') ?? '';
    const version = 'dpl_stand_in';
    const name = flag('--name');
    if (name === undefined) {
      out({ skills: [...files.entries()].map(([skill, text]) => ({ name: skill, description: descriptionOf(text), app, version, revision: 'a'.repeat(64) })) });
      return;
    }
    const text = files.get(name);
    if (text === undefined) fail('SkillNotFound', `The app ${app.slug} has no skill ${name}.`);
    out({ name, description: descriptionOf(text ?? ''), revision: 'a'.repeat(64), app, version, deployment: version, file: 'SKILL.md', content: text, files: [] });
    return;
  }

  if (command === 'mcp') return;

  process.stderr.write(`fake executor: not part of what the bench calls: ${argv.join(' ')}\n`);
  process.exit(2);
}

export const fakeExecutorSource = (nodePath: string) =>
  `#!${nodePath}\nimport(${JSON.stringify(import.meta.url)}).then((stand) => stand.fakeExecutorMain());\n`;

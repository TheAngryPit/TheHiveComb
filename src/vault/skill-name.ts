export const maxSkillNameChars = 200;

export function shortcutName(text: string): string | undefined {
  const name = /^[$/]([a-z0-9][a-z0-9._-]*)$/i.exec(text)?.[1];
  return name && name.length <= maxSkillNameChars ? name : undefined;
}

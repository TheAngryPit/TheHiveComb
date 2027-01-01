const words = text => text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];

export function train(skills, groups) {
  const aliases = groups.map(group => group.map(value => words(value).join(' ')).filter(Boolean));
  const features = text => {
    const tokens = words(text);
    const phrase = ` ${tokens.join(' ')} `;
    const result = new Set(tokens.map(token => `w:${token}`));
    aliases.forEach((group, i) => {
      if (group.some(alias => phrase.includes(` ${alias} `))) result.add(`g:${i}`);
    });
    return result;
  };
  const documents = skills.map(([id, description]) => ({ id, terms: features(`${id} ${description}`) }));
  const frequency = new Map();
  for (const { terms } of documents) {
    for (const term of terms) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  }
  const weight = term => Math.log(1 + (documents.length + 1) / ((frequency.get(term) ?? 0) + 1));
  const vectors = documents.map(({ id, terms }) => {
    const entries = [...terms].map(term => [term, weight(term)]);
    return { id, entries, norm: Math.hypot(...entries.map(([, value]) => value)) };
  });
  const bytes = Buffer.byteLength(JSON.stringify({ aliases, vectors }));
  return {
    bytes,
    rank(query) {
      const terms = features(query);
      return vectors.map(({ id, entries, norm }, index) => ({
        id, index,
        score: norm ? entries.reduce((sum, [term, value]) => sum + (terms.has(term) ? value * value : 0), 0) / norm : 0,
      })).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).map(({ id }) => id);
    },
  };
}

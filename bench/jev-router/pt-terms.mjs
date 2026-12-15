// Lookup hints only. Never rewrite a submitted request.
const glossary = new Map(Object.entries({
  consulta:'query', consultas:'queries', lenta:'slow', demora:'slow', plano:'plan',
  desempenho:'performance', dados:'data', base:'database', tabela:'table',
  teste:'test', testes:'tests', falha:'failure', intermitente:'flaky', erros:'errors',
  chave:'key', segredo:'secret', credenciais:'credentials', rodar:'rotate',
  notas:'notes', lançamento:'release', versão:'version', atualização:'upgrade',
  limpar:'clean', limpa:'clean', duplicados:'duplicates', datas:'dates',
  incidente:'incident', cronologia:'timeline', tradução:'translation', interface:'ui',
  migração:'migration', migrar:'migrate', segurança:'security', vulnerabilidade:'vulnerability',
  dependência:'dependency', alertas:'alerts', ruído:'noise', alerta:'alert',
  revisão:'review', código:'code', alterações:'changes', ficheiro:'file',
  documentação:'documentation', guia:'guide', implementação:'implementation',
  servidor:'server', rotação:'rotation', equipa:'team', planeia:'plan',
  automatizar:'automate', automatiza:'automate', processo:'process', manual:'manual',
  produção:'production', relatório:'report', serviço:'service', projeto:'project',
  fuso:'timezone', hora:'time', horário:'timezone', diferença:'difference'
}));

export function lookupTerms(text) {
  const hints = new Set((text.toLowerCase().match(/\p{L}+/gu)??[]).map(t=>glossary.get(t)).filter(Boolean));
  return hints.size ? [text,...hints].join(' ') : text;
}

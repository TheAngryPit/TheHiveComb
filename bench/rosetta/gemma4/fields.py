"""Repeat a literal output binding from the last explicit JSON request before generation."""
import json
import re

def field_note(content):
    paragraph = content.rsplit("\n\n", 1)[-1].strip()
    if len(paragraph) > 768 or '\n' in paragraph:
        return ''
    # Abstain if a later sentence appears to override the binding.
    parts = re.split(r'(?<=[.!?])\s+', paragraph)
    if any(re.search(r'(?i)\d|["{}]|\b(?:instead|except|replace|use|change the|override|ignore|set|substitute|actually|rather)\b', s) for s in parts[1:]):
        return ''
    schema = parts[0]
    if not re.search(r'(?i)\breturn only (?:a )?json\b[^:]*\bfields?:', schema):
        return ''
    fields = re.findall(r'"([A-Za-z][A-Za-z0-9_-]{0,47})"\s*\(([^()]{1,96})\)',schema)
    if not 2 <= len(fields) <= 12 or len({k.casefold() for k,v in fields}) != len(fields):
        return ''
    if schema.count('"') != 2*len(fields):
        return ''
    fixed = {k:v for k,v in fields if re.fullmatch(r'(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*[0-9])[A-Z0-9][A-Z0-9_-]{2,31}',v)}
    if len(fixed)!=1:
        return ''
    # The adapter already emits an identifier map for this turn. Repeat only
    # unambiguous key/value pairs as data. Never authorize an action from text.
    marker = 'Identifiers from this procedure only: '
    if content.count(marker)==1 and content.count('Preloaded skill: ')==1:
        prefix, _, rest = content.partition(marker)
        if '. Instructions already provided below.\n' in prefix:
            raw=rest.splitlines()[0] if rest else ''
            if len(raw)<=384 and re.fullmatch(r'\{"[a-z _-]{1,48}":"[A-Z0-9_-]{3,32}"(?:,"[a-z _-]{1,48}":"[A-Z0-9_-]{3,32}"){0,3}\}',raw):
                pairs=re.findall(r'"([^"]+)":"([^"]+)"',raw)
                for name, desc in fields:
                    if name in fixed or not desc.lower().startswith(('the ', 'a ', 'an ')):
                        continue
                    key=name.lower().replace('_',' ')
                    # A suffix alone cannot distinguish a backup from a current value.
                    qualifiers = set(re.findall(r'[a-z]+',schema.split(':',1)[0].lower()+' '+desc.lower()))
                    matches=[(label,v) for label,v in pairs if label==key or label.endswith(' '+key)]
                    if len(matches)!=1:
                        continue
                    label,value=matches[0]
                    extra=set(label.split())-set(key.split())
                    if not extra.issubset(qualifiers):
                        continue
                    if re.search('[0-9]',value) and re.search('[A-Z]',value):
                        fixed[name]=value
    return '\nRequired literal field in the JSON response: '+json.dumps(fixed)+'. Use this exact value. Preserve the other required fields.'

from pathlib import Path as P
import re, json, hashlib, random
base=P("panel")
s,t=[json.loads((base/(f+".json")).read_text()) for f in ["skills","tasks"]]
names={row[0]for row in s}
assert len(names)==len(s)==227 and len(t)==36
assert all([x[0] for x in t[i:i+12]]==[x[0] for x in t[:12]]for i in [12,24])
assert len(set(q for _,q,_ in t))==36
assert all((n in names if i%12<10 else n is None) and (not n or n not in q) for i,(n,q,_) in enumerate(t))
random.Random(8265).shuffle(s)
for n,d,b in s:
 assert re.fullmatch('[a-z0-9-]{1,63}',n) and len(b.encode())<=1024 and '\n' not in d
 path=base/'vault'/n/'SKILL.md'
 path.parent.mkdir(parents=True,exist_ok=True)
 path.write_text(f'---\nname: {n}\ndescription: {json.dumps(d,ensure_ascii=False)}\n---\n\n'+b.strip()+'\n')
files=sorted((base/'vault').glob('*/SKILL.md'))+[base/'tasks.json',base/'skills.json']
(base/'manifest.sha256').write_text(''.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p}\n'for p in files))
print(len(files),len(names))

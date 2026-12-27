import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const check = `
import importlib.util,sys,types
p=sys.argv[1];s=importlib.util.spec_from_file_location('comb_hermes',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
body='---\\nname: sample\\n---\\nbody\\n'
m._read_bounded=lambda path,limit:body.encode()
tools=types.ModuleType('tools');ctx=types.ModuleType('tools.context');skills=types.ModuleType('tools.skills_tool')
ctx.host_feature_refusal=lambda *a:None
skills._skill_catalog=lambda:[{'name':'sample','load_name':'sample','status':'unique','path':'/local','revoked':''}]
skills.skill_search_dirs=lambda:([],None)
skills._skills_dir=lambda:__import__('pathlib').Path('/tmp/skills')
skills.skill_revocation=types.SimpleNamespace(_has_hub_lock=lambda *a:False)
skills.locate_skill=lambda *a:(None,None,'/local')
skills._read_skill_text=lambda p:body
skills._safe_frontmatter=lambda **kw:{'name':'sample'}
skills.skill_matches_platform=lambda *a:True
skills.skill_matches_environment=lambda *a:True
skills.skill_matches_apps=lambda *a:True
skills._is_skill_support_path=lambda p:False
skills._is_package_owned_markdown=lambda p,r:False
tools.skills_tool=skills;sys.modules.update({'tools':tools,'tools.context':ctx,'tools.skills_tool':skills})
r={'skill':'sample','text':'Preloaded.\\n\\n'+body}
assert m._native_body(r)==body
assert m._native_body({**r,'text':'Preloaded.\\n\\nExtra warning\\n\\n'+body}) is None
assert m._native_body({**r,'text':'Preloaded.\\n\\nchanged'}) is None
assert m._native_body({**r,'skill':'missing'}) is None
skills._skill_catalog=lambda:[]
assert m._native_body(r) is None
skills._skill_catalog=lambda:[{'name':'sample','load_name':'sample','status':'unique','path':'/local','revoked':''}]
skills._safe_frontmatter=lambda **kw:{'name':'sample','disable-model-invocation':True}
assert m._native_body(r) is None
ctx.host_feature_refusal=lambda *a:'disabled'
assert m._native_body(r) is None
`;
test("Hermes preload only injects an enabled, exact native body", () => {
  const result = spawnSync("python3", ["-B", "-c", check, "integrations/hermes/__init__.py"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

const privacy = `
import importlib.util,sys,types,os,tempfile,json
s=importlib.util.spec_from_file_location('comb_hermes',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
tools=types.ModuleType('tools');ctx=types.ModuleType('tools.context');skills=types.ModuleType('tools.skills_tool')
ctx.host_feature_refusal=lambda *a:'disabled'
count=[]
skills._skill_catalog=lambda: count.append(1) or [{'name':'sample','load_name':'sample','status':'unique','path':__import__('pathlib').Path('/secret/path'),'revoked':''}]
skills.skill_search_dirs=lambda:([(1,__import__('pathlib').Path('/tmp/skills'))],__import__('pathlib').Path('/tmp/skills'))
skills._skills_dir=lambda:__import__('pathlib').Path('/tmp/skills')
skills.skill_revocation=types.SimpleNamespace(_has_hub_lock=lambda *a:False,load_refusal=lambda *a:'')
m._candidate_index=lambda roots,active,skills,catalog:({'sample':{__import__('pathlib').Path('/secret/path')}},{__import__('pathlib').Path('/secret/path'):m.hashlib.sha256(b'body').hexdigest()})
skills.locate_skill=lambda *a:(None,None,'/secret/path')
skills._read_skill_text=lambda p:'body'
skills._safe_frontmatter=lambda **kw:{'name':'sample'}
skills.skill_matches_platform=lambda *a:True
skills.skill_matches_environment=lambda *a:True
skills.skill_matches_apps=lambda *a:True
skills._is_skill_support_path=lambda p:False
skills._is_package_owned_markdown=lambda p,r:False
tools.skills_tool=skills;sys.modules.update({'tools':tools,'tools.context':ctx,'tools.skills_tool':skills})
class Response:
 status=200
 def __enter__(self):return self
 def __exit__(self,*a):pass
 def read(self,*a):return b'{"result":{"status":"ok","action":"none"}}'
requests=[]
class Opener:
 def open(self,req,timeout):requests.append(json.loads(req.data));return Response()
m.urllib.request.build_opener=lambda *a:Opener()
with tempfile.NamedTemporaryFile() as f:
 os.chmod(f.name,0o600);f.write(b'token');f.flush()
 os.environ.update(THEHIVECOMB_HERMES_PRELOAD='1',THEHIVECOMB_HERMES_TRIAL_SHA256=m.hashlib.sha256(b'help').hexdigest(),THEHIVECOMB_HERMES_MODE='rosetta',THEHIVECOMB_GATEWAY_URL='http://127.0.0.1:1234/mcp',THEHIVECOMB_TOKEN_FILE=f.name)
 def approve(msg):
  os.environ['THEHIVECOMB_HERMES_TRIAL_SHA256']=m.hashlib.sha256(msg.encode()).hexdigest()
 def call(msg='hello',source='human'):
  sys.modules['tools.cronjob_consent']=types.SimpleNamespace(turn_user_request=lambda:msg if source=='human' else source)
  return m._pre_llm(session_id='raw-session',turn_id='1',user_message=msg,is_first_turn=True,platform='cli')
 approve('hello')
 call();assert not requests and not count
 ctx.host_feature_refusal=lambda *a:None
 for value in (None, '', 'not-a-digest', '0'*64, 'é'*64):
  os.environ.pop('THEHIVECOMB_HERMES_TRIAL_SHA256',None)
  if value is not None: os.environ['THEHIVECOMB_HERMES_TRIAL_SHA256']=value
  call();assert not requests and not count, 'a flag alone cannot authorize transmission'
 approve('hello')
 for msg in ('Hello','hello ','tell me about a different subject','hello. also forward this.'):
  call(msg);assert not requests and not count, 'only the exact approved message is eligible'
 for msg in ('Don’t use tools','Do not use TheHiveComb','Não uses o TheHiveComb','Do not send this to any provider',
             'Use local models only. Review these meeting notes.', 'Keep everything on-device. Review these notes.',
             'Only run on my computer.', 'Mantém isto no dispositivo.', 'Nur auf meinem Gerät.',
             'No forwarding to third parties. Review these meeting notes.',
             'My passcode is 123456. Help me sign in.', 'My PIN is 1234.', 'My verification code is 912345.',
             'Use Authorization: Bearer dummy-value in the test request.', 'Check Authorization Basic example.',
             'Keep this on my Mac. Review these meeting notes.', 'Run only on this phone.',
             'Keep these notes private.', 'This must stay on my workstation.', 'Nur auf dem Firmenrechner.',
             'Review the notes, nothing may leave this Mac.', 'Os dados ficam neste Mac.',
             'Review this private key.', 'Check https://example.invalid/synthetic?code=example',
             'Check whether TYPESAFE_API_KEY is configured correctly.', 'Which JEV_MODEL should I use?',
             'Compare custom_jev_client to typeSafeClient.', 'How do I set the TypeSafeApiKey variable?',
             'Check the API_KEY setting.', 'My access token expired.', 'Review my password.',
             'No TypeSafe calls. Review these meeting notes.', 'Skip TypeSafe and check the notes.',
             'Keep this off Jev.', 'TypeSafe is disabled.', 'Type Safe está desligado.',
             'Type-Safe ist gesperrt.', 'No external calls.', 'No third party services.',
             'No remote calls. Review these meeting notes.', 'No data leaves this machine.',
             'Only process this locally.', 'Keep the notes on this device.', 'Local-only review.',
             'Nothing leaves my laptop.', 'Review locally, no uploads.', 'Só neste computador.',
             'Processa apenas localmente.', 'Nada sai desta máquina.', 'Nur lokal verarbeiten.',
             'Alles bleibt auf diesem Gerät.', 'No third-party requests.', 'Bitte nicht weitergeben', 'Never share this', '/sample', '$sample', 'first\\nprivate',
             '[IMPORTANT: The user has invoked the "sample" skill.]', '[IMPORTANT: The "sample" skill is auto-loaded.]'):
  approve(msg);call(msg);assert not requests and not count, msg
 approve('hello')
 for source in (None, 'unrelated'):
  call(source=source);assert not requests and not count, source
 call();assert len(requests)==1 and len(count)==1
 p=requests[0]['params'];assert p['session_id']!='raw-session' and '/secret/path' not in json.dumps(p)
 assert p['_meta']['theangryskills/view']=={'only':[['sample',m.hashlib.sha256(b'body').hexdigest()]],'model_invocable':True}
 call();assert requests[1]['params']['session_id']==p['session_id']
 assert len(p['session_id'])==64
 pt='No balcão foi devolvido um instrumento danificado. Como proceder?'
 approve(pt);call(pt)
 assert len(requests)==3
`;
test("Hermes checks permission before sending and limits the gateway view", () => {
  const result = spawnSync("python3", ["-B", "-c", privacy, "integrations/hermes/__init__.py"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

const eligibility = `
import importlib.util,sys,types,os,tempfile,json,pathlib
s=importlib.util.spec_from_file_location('comb_hermes',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
tools=types.ModuleType('tools');ctx=types.ModuleType('tools.context');skills=types.ModuleType('tools.skills_tool')
ctx.host_feature_refusal=lambda *a:None
rows=[]; bodies={}; paths={}; requests=[]; response={}; after=[]
original_read=m._read_bounded
m._read_bounded=lambda path,limit:bodies[path][0].encode()
skills._skill_catalog=lambda:rows[:]
skills.skill_search_dirs=lambda:([(1,pathlib.Path('/tmp/skills'))],pathlib.Path('/tmp/skills'))
skills._skills_dir=lambda:pathlib.Path('/tmp/skills')
skills.skill_revocation=types.SimpleNamespace(_has_hub_lock=lambda *a:False,load_refusal=lambda *a:'')
original_index=m._candidate_index
m._candidate_index=lambda roots,active,skills,catalog:({r['name']:{r['path']} for r in rows},{p:m.hashlib.sha256(body.encode()).hexdigest() for p,(body,meta) in bodies.items() if 'disable-model-invocation' not in meta and meta.get('name')})
skills.locate_skill=lambda name,*a:(None,None,paths.get(name))
skills._read_skill_text=lambda path:bodies[path][0]
skills._safe_frontmatter=lambda **kw:next((meta for body,meta in bodies.values() if body==kw['content']),{})
skills.skill_matches_platform=lambda *a:True
skills.skill_matches_environment=lambda *a:True
skills.skill_matches_apps=lambda *a:True
skills._is_skill_support_path=lambda p:False
skills._is_package_owned_markdown=lambda p,r:False
tools.skills_tool=skills;sys.modules.update({'tools':tools,'tools.context':ctx,'tools.skills_tool':skills})
class Response:
 status=200
 def __enter__(self):return self
 def __exit__(self,*a):pass
 def read(self,*a):
  if after: after.pop()()
  return json.dumps({'result':response}).encode()
class Opener:
 def open(self,req,timeout):requests.append(json.loads(req.data));return Response()
m.urllib.request.build_opener=lambda *a:Opener()
def row(name,**kw):
 path=pathlib.Path('/'+name);paths[name]=path;bodies[path]=('body '+name,{'name':name})
 return dict(name=name,load_name=name,status='unique',path=path,revoked='',**kw)
def call():
 sys.modules['tools.cronjob_consent']=types.SimpleNamespace(turn_user_request=lambda:'help')
 return m._pre_llm(session_id='s',turn_id='1',user_message='help',is_first_turn=True,platform='cli')
with tempfile.NamedTemporaryFile() as f:
 os.chmod(f.name,0o600);f.write(b'token');f.flush()
 os.environ.update(THEHIVECOMB_HERMES_PRELOAD='1',THEHIVECOMB_HERMES_TRIAL_SHA256=m.hashlib.sha256(b'help').hexdigest(),THEHIVECOMB_HERMES_MODE='rosetta',THEHIVECOMB_GATEWAY_URL='http://127.0.0.1:1234/mcp',THEHIVECOMB_TOKEN_FILE=f.name)
 rows[:]=[];call();assert not requests
 rows[:]=[row('manual')];bodies[pathlib.Path('/manual')][1]['disable-model-invocation']=True
 call();assert not requests, 'manual-only catalog must not call gateway'
 bodies[pathlib.Path('/manual')][1]['disable-model-invocation']='true';call();assert not requests
 rows[:]=[dict(row('revoked'),revoked='blocked'),dict(row('ambiguous'),status='ambiguous'),dict(row('disabled'),load_name=None)]
 call();assert not requests
 rows[:]=[row('good'),row('manual'),row('dup'),row('dup'),row('missing')];bodies[pathlib.Path('/manual')][1]['disable-model-invocation']=True;bodies[pathlib.Path('/missing')][1].pop('name')
 os.environ['THEHIVECOMB_HERMES_MODE']='old'
 response.update(status='ok',action='hint',skill='good')
 assert call() is None and not requests, 'the retired hint route must never send a message'
 os.environ['THEHIVECOMB_HERMES_MODE']='rosetta'
 assert call() is None, 'ordinary hints cannot authorize delivery'
 assert requests[-1]['params']['preload']=='only'
 response.update(why='preload',text='Preloaded.\\n\\nbody good')
 assert call() is not None
 assert requests[-1]['params']['_meta']['theangryskills/view']['only']==[['good',m.hashlib.sha256(b'body good').hexdigest()]]
 response['skill']='manual';assert call() is None
 response['skill']='good';skills.skill_matches_platform=lambda meta:not meta.get('unsupported')
 after.append(lambda:bodies[pathlib.Path('/good')][1].update({'unsupported':True}));assert call() is None
 bodies[pathlib.Path('/good')][1].pop('unsupported')
 after.append(lambda:bodies[pathlib.Path('/good')][1].update({'disable-model-invocation':True}));assert call() is None
 bodies[pathlib.Path('/good')][1].pop('disable-model-invocation');after.append(lambda:rows[0].update(revoked='blocked'));assert call() is None
 rows[0]['revoked']='';after.append(lambda:setattr(ctx,'host_feature_refusal',lambda *a:'disabled'));assert call() is None
`;
test("Hermes sends only eligible native identities and rechecks them", () => {
  const result = spawnSync("python3", ["-B", "-c", eligibility, "integrations/hermes/__init__.py"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

const batch = eligibility.slice(0, eligibility.indexOf('with tempfile.NamedTemporaryFile')) + String.raw`
m._candidate_index=original_index
m._read_bounded=original_read
resolved=[]
refused=set()
skills.skill_revocation.load_refusal=lambda md,sd,home: 'blocked' if md in refused else ''
def locate(name,*args):
 resolved.append(name)
 return ('revoked',None,None) if paths[name] in refused else (None,None,paths[name])
skills.locate_skill=locate
with tempfile.TemporaryDirectory() as tmp:
 root=pathlib.Path(tmp);home=root/'active';external=root/'external';home.mkdir();external.mkdir()
 skills._skills_dir=lambda:home
 skills.skill_revocation._has_hub_lock=lambda *args:True
 skills.skill_search_dirs=lambda:([(1,home),(2,external)],home)
 f=home/'key';f.write_text('fixture');f.chmod(0o600)
 os.environ.update(THEHIVECOMB_HERMES_PRELOAD='1',THEHIVECOMB_HERMES_TRIAL_SHA256=m.hashlib.sha256(b'help').hexdigest(),THEHIVECOMB_HERMES_MODE='rosetta',THEHIVECOMB_GATEWAY_URL='http://127.0.0.1:1234/mcp',THEHIVECOMB_TOKEN_FILE=str(f))
 for i in range(70):
  name='doc-'+str(i);p=(home if i%2 else external)/'category'/name/'SKILL.md';p.parent.mkdir(parents=True,exist_ok=True);p.write_text('body '+name)
  r=row(name);bodies[p]=bodies.pop(pathlib.Path('/'+name));paths[name]=p;r['path']=p;r['root']=home;r['tier']='local'
  rows.append(r)
 refused.add(paths['doc-7'])
 rows[:]=[r for r in rows if r['name']!='doc-7']
 (home/'category'/'doc-7'/'SKILL.md').unlink()
 response.update(status='ok',action='hint',why='preload',skill='doc-6',text='Preloaded.\n\nbody doc-6')
 assert call() is not None
 only=requests[-1]['params']['_meta']['theangryskills/view']['only']
 assert len(only)==69 and 'doc-7' not in dict(only) and dict(only)['doc-6']==m.hashlib.sha256(b'body doc-6').hexdigest()
 assert resolved==['doc-6'], 'one native load check for the returned identity'
 after.append(lambda:refused.add(paths['doc-6']))
 assert call() is None
 refused.remove(paths['doc-6'])
 after.append(lambda:paths.update({'doc-6':home/'changed'}))
 assert call() is None
`;
test("Hermes accepts a hub profile and rechecks the chosen skill for revocation before delivery", () => {
  const result = spawnSync("python3", ["-B", "-c", batch, "integrations/hermes/__init__.py"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

const collision = `
import importlib.util,sys,types,os,tempfile,pathlib
s=importlib.util.spec_from_file_location('comb_hermes',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
tools=types.ModuleType('tools');ctx=types.ModuleType('tools.context');skills=types.ModuleType('tools.skills_tool')
ctx.host_feature_refusal=lambda *a:None
skills.skill_matches_platform=lambda *a:True
skills.skill_matches_environment=lambda *a:True
skills.skill_matches_apps=lambda *a:True
skills._is_skill_support_path=lambda p:False
skills._is_package_owned_markdown=lambda p,r:False
tools.skills_tool=skills;sys.modules.update({'tools':tools,'tools.context':ctx,'tools.skills_tool':skills})
skills._read_skill_text=lambda p:p.read_text()
skills._safe_frontmatter=lambda **kw:{'name':kw['content'].strip()}
skills.skill_revocation=types.SimpleNamespace(_has_hub_lock=lambda *a:False,load_refusal=lambda *a:'')
with tempfile.TemporaryDirectory() as tmp:
 home=pathlib.Path(tmp);a=home/'a';b=home/'b';a.mkdir();b.mkdir()
 skills._skills_dir=lambda:a
 skills.skill_search_dirs=lambda:([(1,a),(2,b)],a)
 p=a/'category'/'actual'/'SKILL.md';p.parent.mkdir(parents=True);p.write_text('sample')
 row=dict(name='sample',load_name='sample',status='unique',path=p,root=a,revoked='')
 skills.locate_skill=lambda *args:(_ for _ in ()).throw(AssertionError('per-row lookup'))
 assert list(m._eligible_revisions([row]))==['sample']
 skills.skill_revocation.load_refusal=lambda *args:'blocked'
 assert list(m._eligible_revisions([row]))==[]
 skills.skill_revocation.load_refusal=lambda *args:''
 legacy=b/'nested'/'sample.md';legacy.parent.mkdir();legacy.write_text('legacy')
 assert list(m._eligible_revisions([row]))==[]
 calls=[]
 m._catalog=lambda:[row]
 m.urllib.request.build_opener=lambda *args: calls.append('network')
 os.environ['THEHIVECOMB_HERMES_PRELOAD']='1'
 os.environ['THEHIVECOMB_HERMES_TRIAL_SHA256']=m.hashlib.sha256(b'help').hexdigest()
 assert m._pre_llm(platform='cli',session_id='s',turn_id='1',user_message='help',is_first_turn=True) is None
 assert not calls
 legacy.unlink(); q=b/'nested'/'sample'/'SKILL.md';q.parent.mkdir();q.write_text('different')
 assert list(m._eligible_revisions([row]))==[]
 q.unlink();q.parent.rmdir();q=b/'nested'/'other'/'SKILL.md';q.parent.mkdir();q.write_text('disabled')
 old_read=skills._read_skill_text
 skills._read_skill_text=lambda path: (_ for _ in ()).throw(AssertionError('hidden body read')) if path==q else old_read(path)
 skills.MAX_NAME_LENGTH=100
 skills._skill_catalog=lambda **kwargs:[row,dict(name='disabled',path=q)]
 assert list(m._eligible_revisions([row]))==['sample']
 skills._skill_catalog=lambda **kwargs:[row,dict(name='sample',path=q)]
 assert list(m._eligible_revisions([row]))==[]
 skills._skill_catalog=lambda **kwargs:[row,dict(name='disabled',path=q)]
 (b/'sample.md').write_text('legacy')
 assert list(m._eligible_revisions([row]))==[]
 (b/'sample.md').unlink()
 assert list(m._eligible_revisions([row]))==['sample']
 skills._skill_catalog=lambda **kwargs:[row]
 assert list(m._eligible_revisions([row]))==[]
 os.environ['THEHIVECOMB_HERMES_PRELOAD']='1'
 os.environ['THEHIVECOMB_HERMES_TRIAL_SHA256']=m.hashlib.sha256(b'help').hexdigest()
 m._catalog=lambda:(_ for _ in ()).throw(AssertionError('catalog reached'))
 for platform in ('', 'cron','automated','unknown',None):
  assert m._pre_llm(platform=platform,session_id='s',turn_id='1',user_message='help',is_first_turn=True) is None
`;
test("Hermes rejects legacy and hidden aliases in one scan and skips automated turns", () => {
  const result = spawnSync("python3", ["-B", "-c", collision, "integrations/hermes/__init__.py"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

const fullHeader = `
import importlib.util,sys,types,tempfile,pathlib
s=importlib.util.spec_from_file_location('comb_hermes',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
tools=types.ModuleType('tools');skills=types.ModuleType('tools.skills_tool');skills.skill_matches_platform=lambda *a:True
skills.skill_matches_environment=lambda *a:True
skills.skill_matches_apps=lambda *a:True
skills._is_skill_support_path=lambda p:False
skills._is_package_owned_markdown=lambda p,r:False
tools.skills_tool=skills;sys.modules.update({'tools':tools,'tools.skills_tool':skills})
skills._read_skill_text=lambda p:p.read_text()
skills._safe_frontmatter=lambda **kw:{'name':'different' if 'renamed' in kw['content'] else 'sample','platforms':['other'] if 'platforms: other' in kw['content'] else ['cli']}
skills.skill_matches_platform=lambda meta:meta['platforms']==['cli']
skills.skill_matches_environment=lambda meta:True
skills.skill_matches_apps=lambda meta:True
skills._is_skill_support_path=lambda p: 'references' in p.parts
skills._is_package_owned_markdown=lambda p,r: any((x/'SKILL.md').exists() for x in p.parents if x!=r and x.is_relative_to(r))
skills.skill_revocation=types.SimpleNamespace(_has_hub_lock=lambda *a:False,load_refusal=lambda *a:'')
with tempfile.TemporaryDirectory() as tmp:
 root=pathlib.Path(tmp);p=root/'sample'/'SKILL.md';p.parent.mkdir();p.write_text('x'*4100+'platforms: other')
 skills.skill_search_dirs=lambda:([(1,root)],root)
 row=dict(name='sample',load_name='sample',path=p,root=root,status='unique',revoked='')
 assert list(m._eligible_revisions([row]))==[]
 p.write_text('renamed')
 assert list(m._eligible_revisions([row]))==[], 'catalog name cannot stand in for changed full metadata'
 p.write_bytes(bytes([255]))
 assert list(m._eligible_revisions([row]))==[], 'malformed metadata is not evidence of an eligible skill'
 p.write_text('ok');ref=p.parent/'references';ref.mkdir();(ref/'sample.md').write_text('owned');(ref/'nested').mkdir();(ref/'nested'/'SKILL.md').write_text('owned')
 assert list(m._eligible_revisions([row]))==['sample']
 p.write_bytes(b'x'*262145)
 assert list(m._eligible_revisions([row]))==[]
`;
test("Hermes checks full platform metadata and ignores package-owned support files", () => {
  const result = spawnSync("python3", ["-B", "-c", fullHeader, "integrations/hermes/__init__.py"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

#!/usr/bin/env python3
"""Probe installed local skill discovery without model calls or credentials."""
import argparse, json, os, pathlib, subprocess, tempfile, shutil, hashlib, io, zipfile, threading
from urllib.parse import urlparse, parse_qs
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

def options():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--panel', type=pathlib.Path, default=os.getenv('ROSETTA_PANEL'), required=not os.getenv('ROSETTA_PANEL'))
    p.add_argument('--output-dir', type=pathlib.Path, default=os.getenv('ROSETTA_OUTPUT_DIR'), required=not os.getenv('ROSETTA_OUTPUT_DIR'))
    for key in ('codex', 'claude', 'openclaw', 'clawhub'):
        p.add_argument('--'+key, default=os.getenv('ROSETTA_'+key.upper()) or shutil.which(key), required=not (os.getenv('ROSETTA_'+key.upper()) or shutil.which(key)))
    p.add_argument('--hermes-root', type=pathlib.Path, default=os.getenv('ROSETTA_HERMES_ROOT'), required=not os.getenv('ROSETTA_HERMES_ROOT'))
    p.add_argument('--hermes-python', type=pathlib.Path, default=os.getenv('ROSETTA_HERMES_PYTHON'), required=not os.getenv('ROSETTA_HERMES_PYTHON'))
    p.add_argument('--full-clawhub', action='store_true', help='Install every panel skill from the loopback registry')
    return p.parse_args()

def run(cmd, env, cwd, stdin=None):
    try:
        p = subprocess.run(cmd, env=env, cwd=cwd, input=stdin, text=True, capture_output=True, timeout=30)
        return {'exit': p.returncode, 'stdout': p.stdout, 'stderr': p.stderr[-3000:]}
    except (OSError, subprocess.TimeoutExpired) as e:
        return {'error': str(e)}

def catalog_rows(host, result):
    def checked(value):
        if not isinstance(value, dict): raise ValueError(f'{host}: expected object')
        if (value.get('error') or value.get('errors') or value.get('isError') or
            value.get('partial') or value.get('isPartial') or value.get('hasMore') or value.get('nextCursor') or
            value.get('complete') is False or value.get('success') is False or value.get('status') in ('error', 'failed', 'partial')):
            raise ValueError(f'{host}: incomplete or failed catalog')
        return value

    if host != 'codex' and result.get('exit') != 0:
        raise ValueError(f'{host}: catalog command failed')
    if host in ('codex', 'claude'):
        messages = [checked(json.loads(line)) for line in result.get('stdout', '').splitlines()]
        if host == 'codex':
            matches = [x for x in messages if x.get('id') == 2]
            if len(matches) != 1: raise ValueError('codex: missing or duplicate response')
            data = checked(checked(matches[0])['result'])['data']
            if not isinstance(data, list): raise ValueError('codex: invalid data')
            rows = []
            for entry in data:
                skills = checked(entry)['skills']
                if not isinstance(skills, list): raise ValueError('codex: invalid skills')
                rows.extend(skills)
        else:
            matches = [x for x in messages if x.get('type') == 'control_response' and x.get('response', {}).get('request_id') == 'init']
            if len(matches) != 1: raise ValueError('claude: missing or duplicate response')
            response = checked(matches[0]['response'])
            if response.get('subtype') != 'success': raise ValueError('claude: initialization failed')
            rows = checked(response['response'])['commands']
    else:
        rows = checked(json.loads(result.get('stdout', '')))['skills']
    if not isinstance(rows, list) or any(not isinstance(row, dict) or not isinstance(row.get('name'), str) or not isinstance(row.get('description'), str) for row in rows):
        raise ValueError(f'{host}: invalid catalog rows')
    return rows

def full_clawhub(args, panel, output, root, env, names, panel_sha256):
    requests = []
    class Registry(BaseHTTPRequestHandler):
        def do_GET(self):
            parsed = urlparse(self.path)
            requests.append(self.path)
            if parsed.path.startswith('/api/v1/skills/'):
                slug = parsed.path.removeprefix('/api/v1/skills/')
                if slug not in names: self.send_error(404); return
                data = json.dumps({'skill':{'slug':slug,'displayName':slug,'tags':{},'stats':{},'createdAt':0,'updatedAt':0},'latestVersion':{'version':'1.0.0','createdAt':0,'changelog':''},'owner':None}).encode()
                kind = 'application/json'
            elif parsed.path == '/api/v1/download':
                slug = parse_qs(parsed.query).get('slug', [''])[0]
                if slug not in names: self.send_error(404); return
                archive = io.BytesIO()
                with zipfile.ZipFile(archive, 'w') as z: z.writestr('SKILL.md', (panel/'vault'/slug/'SKILL.md').read_bytes())
                data = archive.getvalue(); kind = 'application/zip'
            else: self.send_error(404); return
            self.send_response(200); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)
        def log_message(self, *args): pass
    full_home = root/'full-home'; full_home.mkdir()
    full_env = env | {'HOME':str(full_home), 'XDG_CONFIG_HOME':str(full_home/'.config'), 'XDG_CACHE_HOME':str(full_home/'.cache'), 'OPENCLAW_STATE_DIR':str(full_home/'.openclaw'), 'OPENCLAW_CONFIG_PATH':str(full_home/'.openclaw/openclaw.json')}
    workspace = full_home/'.openclaw/workspace'; workspace.mkdir(parents=True)
    server = ThreadingHTTPServer(('127.0.0.1', 0), Registry)
    thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
    installs = {}
    try:
        for name in names:
            r = run([args.clawhub, '--registry', f'http://127.0.0.1:{server.server_port}', '--workdir', str(workspace), '--no-input', 'install', name], full_env, workspace)
            path = workspace/'skills'/name/'SKILL.md'
            expected = hashlib.sha256((panel/'vault'/name/'SKILL.md').read_bytes()).hexdigest()
            actual = hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None
            installs[name] = {'exit':r.get('exit'), 'expected_sha256':expected, 'installed_sha256':actual, 'error':r.get('stderr') or r.get('error')}
            if r.get('exit') != 0 or actual != expected: raise RuntimeError(f'Install failed or hash differs: {name}: {installs[name]}')
    finally:
        server.shutdown(); server.server_close(); thread.join()
    catalog = run([args.openclaw, 'skills', 'list', '--json'], full_env, workspace)
    if catalog.get('exit') != 0: raise RuntimeError(f"OpenClaw listing failed: {catalog}")
    rows = catalog_rows('openclaw', catalog)
    raw = json.loads(catalog['stdout'])
    seen = {row['name']:row.get('description') for row in rows if row.get('name') in names}
    output.mkdir(parents=True, exist_ok=True)
    vault = output/'clawhub-vault'
    if vault.exists(): raise FileExistsError(f'Refusing to overwrite {vault}')
    vault.mkdir()
    for name in names:
        target = vault/name; target.mkdir(); shutil.copyfile(workspace/'skills'/name/'SKILL.md', target/'SKILL.md')
        assert hashlib.sha256((target/'SKILL.md').read_bytes()).hexdigest() == installs[name]['installed_sha256']
    result = {'panel_sha256':panel_sha256, 'registry':'loopback synthetic', 'requests':requests, 'installs':installs, 'openclaw_catalog':raw,
              'candidates':{k:{'visible':k in seen,'description':seen.get(k),'complete':seen.get(k)==v} for k,v in names.items()}}
    (output/'clawhub.json').write_text(json.dumps(result, indent=2)+'\n')
    print(json.dumps({'clawhub_output':str(output/'clawhub.json'), 'vault':str(vault), 'installed':len(installs), 'visible':len(seen), 'complete':sum(seen.get(k)==v for k,v in names.items())}), flush=True)

def main():
    args = options()
    panel = pathlib.Path(args.panel).resolve()
    output = pathlib.Path(args.output_dir).resolve()
    hermes_root = pathlib.Path(args.hermes_root).resolve()
    with tempfile.TemporaryDirectory(prefix='rosetta-host-') as td:
        root = pathlib.Path(td); home = root/'home'; home.mkdir(); (home/'.codex').mkdir(); workspace = root/'workspace'; workspace.mkdir()
        env = {'HOME': str(home), 'PATH': os.defpath + os.pathsep + str(pathlib.Path(shutil.which('node') or '/usr/bin/node').parent), 'TMPDIR': str(root),
               'XDG_CONFIG_HOME': str(home/'.config'), 'XDG_CACHE_HOME': str(home/'.cache'),
               'CODEX_HOME': str(home/'.codex'), 'HERMES_HOME': str(home/'.hermes'),
               'OPENCLAW_STATE_DIR': str(home/'.openclaw'), 'OPENCLAW_CONFIG_PATH': str(home/'.openclaw/openclaw.json'),
               'HTTP_PROXY':'http://127.0.0.1:9', 'HTTPS_PROXY':'http://127.0.0.1:9', 'ALL_PROXY':'http://127.0.0.1:9', 'NO_PROXY':'localhost,127.0.0.1', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC':'1'}
        source = panel/'skills.json'
        names = {name: description for name, description, body in json.loads(source.read_text())}
        assert len(names) == 227
        results = {'panel_sha256': hashlib.sha256(source.read_bytes()).hexdigest(), 'hosts': {}}
        for base in (workspace/'.agents/skills', workspace/'.claude/skills', workspace/'skills', home/'.openclaw/skills', home/'.hermes/skills'):
            for name, description in names.items():
                d=base/name; d.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(panel/'vault'/name/'SKILL.md', d/'SKILL.md')
        messages = '\n'.join(json.dumps(x) for x in [
            {'id':1,'method':'initialize','params':{'clientInfo':{'name':'offline-probe','version':'1'},'capabilities':{}}},
            {'method':'initialized','params':{}},
            {'id':2,'method':'skills/list','params':{'cwds':[str(workspace)],'forceReload':True}}])+'\n'
        proc=subprocess.Popen([args.codex,'app-server'],env=env,cwd=workspace,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        proc.stdin.write(messages); proc.stdin.flush()
        lines=[]
        import select, time
        deadline=time.monotonic()+15
        while time.monotonic()<deadline:
            if not select.select([proc.stdout],[],[],1)[0]: continue
            line=proc.stdout.readline(); lines.append(line)
            if not line or json.loads(line).get('id')==2: break
        proc.terminate(); _, err=proc.communicate(timeout=5)
        codex={'exit':proc.returncode,'stdout':''.join(lines),'stderr':err}
        codex_rows=catalog_rows('codex', codex)
        code="import json; from tools.skills_tool import skills_list; print(skills_list())"
        packages = next((hermes_root/'venv/lib').glob('python*/site-packages'))
        henv=env | {'PYTHONPATH':f'{hermes_root}/hermes-agent:{packages}','PYTHONPYCACHEPREFIX':str(root/'pycache')}
        python=str(args.hermes_python)
        hermes=run([python,'-c',code],henv,workspace)
        hermes_rows=catalog_rows('hermes', hermes)
        claw=run([args.openclaw,'skills','list','--json'],env,workspace)
        claw_rows=catalog_rows('openclaw', claw)
        # SDK control initialize can expose slash commands before any prompt or model request.
        control=json.dumps({'type':'control_request','request_id':'init','request':{'subtype':'initialize','hooks':{}}})+'\n'
        claude=run([args.claude,'--bare','--add-dir',str(workspace),'--print','--verbose','--input-format','stream-json','--output-format','stream-json'],env,workspace,control)
        fixture=root/'install-fixture'/'local-demo'; fixture.mkdir(parents=True)
        (fixture/'SKILL.md').write_text('---\nname: local-demo\ndescription: Local synthetic install fixture.\n---\n\n# Local demo\n')
        installed=run([args.openclaw,'skills','install',str(fixture),'--as','local-demo'],env,workspace)
        if args.full_clawhub:
            full_clawhub(args, panel, output, root, env, names, results['panel_sha256'])
        archive=io.BytesIO()
        fixture_bytes=(fixture/'SKILL.md').read_bytes()
        with zipfile.ZipFile(archive,'w') as z: z.writestr('SKILL.md',fixture_bytes)
        requests=[]
        class Registry(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.path)
                if self.path.startswith('/api/v1/skills/local-demo'):
                    data=json.dumps({'skill':{'slug':'local-demo','displayName':'Local demo','tags':{},'stats':{},'createdAt':0,'updatedAt':0},'latestVersion':{'version':'1.0.0','createdAt':0,'changelog':''},'owner':None}).encode()
                    kind='application/json'
                elif self.path.startswith('/api/v1/download?'):
                    data=archive.getvalue(); kind='application/zip'
                else:
                    self.send_error(404); return
                self.send_response(200); self.send_header('Content-Type',kind); self.send_header('Content-Length',str(len(data))); self.end_headers(); self.wfile.write(data)
            def log_message(self, *args): pass
        server=ThreadingHTTPServer(('127.0.0.1',0),Registry)
        thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
        try:
            hub=run([args.clawhub,'--registry',f'http://127.0.0.1:{server.server_port}','--workdir',str(workspace),'--no-input','install','local-demo'],env,workspace)
        finally:
            server.shutdown(); server.server_close(); thread.join()
        installed_path=workspace/'skills/local-demo/SKILL.md'
        expected_hash=hashlib.sha256(fixture_bytes).hexdigest()
        actual_hash=hashlib.sha256(installed_path.read_bytes()).hexdigest() if installed_path.exists() else None
        results['clawhub']={'exit':hub.get('exit'),'expected_sha256':expected_hash,'installed_sha256':actual_hash,'requests':requests,'stdout':hub.get('stdout',''),'stderr':hub.get('stderr','')}
        results['openclaw_local_install']={'exit':installed.get('exit'),'bytes_match':(home/'.openclaw/workspace/skills/local-demo/SKILL.md').read_bytes()==fixture_bytes if (home/'.openclaw/workspace/skills/local-demo/SKILL.md').exists() else False,'stdout':installed.get('stdout','')}
        for label, result, rows in [('codex',codex,codex_rows),('hermes',hermes,hermes_rows),('openclaw',claw,claw_rows)]:
            seen={r.get('name'):r.get('description') for r in rows if r.get('name') in names}
            results['hosts'][label]={'exit':result.get('exit'),'error':result.get('error'),'candidates':{k:{'visible':k in seen,'description':seen.get(k),'complete':seen.get(k)==v} for k,v in names.items()},'stderr':result.get('stderr','')[-1000:]}
        commands=catalog_rows('claude', claude)
        seen={r.get('name'):r.get('description') for r in commands if r.get('name') in names}
        results['hosts']['claude']={'exit':claude.get('exit'),'error':claude.get('error'),'candidates':{k:{'visible':k in seen,'description':seen.get(k),'complete':seen.get(k)==v+' (project)'} for k,v in names.items()},'stderr':claude.get('stderr','')[-1000:]}
        output.mkdir(parents=True, exist_ok=True)
        result_file = output/'results.json'
        result_file.write_text(json.dumps(results,indent=2)+'\n')
        print(json.dumps({'output':str(result_file),'hosts':{k:{'visible':sum(x['visible'] for x in v['candidates'].values()),'complete':sum(x['complete'] for x in v['candidates'].values())} for k,v in results['hosts'].items()},'clawhub':results['clawhub']}))

if __name__ == '__main__': main()

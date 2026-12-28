import http.client, json, os, selectors, shutil, sqlite3, subprocess, sys, tempfile
from pathlib import Path

old, new = [Path(x).resolve()/'bin/thehivecomb' for x in sys.argv[1:]]
assert old != new
counts = []
with tempfile.TemporaryDirectory(prefix='bloody-switch-') as tmp:
    root = Path(tmp).resolve()
    env = dict(PATH=os.environ['PATH'], HOME=str(root), TMPDIR=str(root))
    gateway, vault = root/'gateway', root/'vault'
    (vault/'alpha').mkdir(parents=True)
    common = ['--gateway-dir', gateway, '--json']
    def cli(binary, action, *flags):
        return json.loads(subprocess.check_output([binary,'v2','gateway',action,*common,*flags], env=env,cwd=root,timeout=15))
    def enroll(binary, host):
        return cli(binary,'enroll','--mode','owner-vault','--host',host,'--vault-root',vault)
    denied = enroll(old, 'codex')
    tokens = {host: enroll(old, host)['token'] for host in ('hermes','codex','openclaw','claude')}
    cli(old,'revoke','--harness-id',denied['harness_id'])
    port = 0
    def load(key):
        c = http.client.HTTPConnection('127.0.0.1',port,timeout=4)
        try:
            payload = dict(jsonrpc='2.0', id=1, method='tools/call', params=dict(name='load',arguments=dict(name='alpha')))
            c.request('POST','/mcp',json.dumps(payload),{'authorization':'Bearer '+key,'content-type':'application/json','connection':'close'})
            response = c.getresponse()
            return response.status, json.loads(response.read())
        finally:
            c.close()
    for i,(binary,flags) in enumerate([(old,[]),(new,[]),(new,['--engine','node']),(old,[])],1):
        body = f'---\nname: alpha\ndescription: Sample briefing\n---\nRevision {i}\n'
        (vault/'alpha/SKILL.md').write_text(body)
        p = subprocess.Popen([binary,'v2','gateway','serve',*common,'--port',str(port),*flags],env=env,cwd=root,stdout=subprocess.PIPE)
        try:
            with selectors.DefaultSelector() as sel:
                sel.register(p.stdout,selectors.EVENT_READ)
                assert sel.select(15)
                info = json.loads(p.stdout.readline())
            assert info['status']=='listening',info
            assert not port or info['port']==port
            port = info['port']
            assert load(denied['token'])[0]==401
            command = subprocess.check_output(['ps','-ww','-o','command=','-p',str(p.pid)],text=True)
            native = '/bin/comb-gateway ' in command or '/libexec/comb-gateway ' in command
            assert native == (i == 2), (i, 'unexpected engine')
            for host, token in tokens.items():
                status, data = load(token)
                assert status==200 and data['result']['structuredContent']['body']==body, (i,host,status)
            if native:
                another = enroll(new,'openclaw')
                cli(new,'revoke','--harness-id',another['harness_id'])
                assert load(another['token'])[0]==401
                denied=another
        finally:
            p.terminate()
            try:
                p.wait(timeout=8)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()
                raise
            p.stdout.close()
        assert p.returncode==0, p.returncode
        snapshot = root/f'check-{i}'
        snapshot.mkdir()
        for name in ('usage.sqlite','usage.sqlite-wal','usage.sqlite-journal'):
            if (gateway/name).exists():
                shutil.copyfile(gateway/name, snapshot/name)
        db = sqlite3.connect((snapshot/'usage.sqlite').as_uri()+'?mode=rw',uri=True)
        db.execute('pragma query_only=ON')
        try:
            assert db.execute('pragma integrity_check').fetchone()==('ok',)
            counts.append(db.execute("select count(*) from skill_use where op='load'").fetchone()[0])
        finally:
            db.close()
    assert counts==[4,8,12,16],counts
assert not root.exists()
print(json.dumps(dict(hosts=list(tokens),counts=counts, revoked=True, integrity='ok',cleaned=True)))

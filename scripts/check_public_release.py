"""Check the public file set without printing candidate secret values."""
from pathlib import Path
import ast
import hashlib
import json
import re
import sys
from urllib.parse import unquote

ROOT=Path(__file__).resolve().parents[1]
RULES={
    'machine_identity': re.compile(r'(?<![A-Za-z0-9_])[A-Z]:[/\\]|/(?:Users|home)/[A-Za-z0-9_.-]+/', re.I),
    'private_key': re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
    'api_token': re.compile(r'(?:sk-proj-|ghp_|github_pat_)[A-Za-z0-9_-]{20,}'),
    'url_access_token': re.compile(r'[?&](?:xsec_token|access_token|auth_token)=[A-Za-z0-9_+=/-]{16,}'),
    'credential_literal': re.compile(r'''(?i)(?:sessdata|access_key_secret|access_key_id|api_key|password|xhs_cookie)["']?\s*[:=]\s*["']([^"'\n]+)["']'''),
}
# Exact reviewed dummy literals and an environment-key mapping, never a broad test exclusion.
REVIEWED={
 ('skills/bilibili-douyin-notes/scripts/upload_images.py','credential_literal','access_key_id'),
 ('skills/bilibili-douyin-notes/scripts/upload_images.py','credential_literal','access_key_secret'),
 ('skills/bilibili-douyin-notes/tests/test_login_and_degrade.py','credential_literal','old'),
 ('skills/bilibili-douyin-notes/tests/test_upload_images.py','credential_literal','AKID_TEST'),
 ('skills/bilibili-douyin-notes/tests/test_upload_images.py','credential_literal','SECRET_TEST'),
}
findings=[]; reviewed=[]; links=[]; files=[]; syntax_errors=[]
assert not RULES['machine_identity'].search('https://example.test/a')
assert RULES['machine_identity'].search('Z:' + '/' + 'Users/example/file')
assert RULES['machine_identity'].search('/' + 'home/example/file')
for p in sorted(ROOT.rglob('*')):
 if not p.is_file() or '.git' in p.relative_to(ROOT).parts: continue
 rel=p.relative_to(ROOT).as_posix()
 if any(x in p.relative_to(ROOT).parts for x in {'__pycache__','.pytest_cache','.venv'}):
  findings.append({'path':rel,'rule':'generated_directory'}); continue
 files.append({'path':rel,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'bytes':p.stat().st_size})
 if p.name in {'config.json','abogus.py','auth.json'} or p.suffix.lower() in {'.mp4','.mp3','.wav','.m4a','.png','.jpg','.sqlite3','.db','.log','.zip','.pem','.key'} or p.name.startswith('.env'):
  findings.append({'path':rel,'rule':'private_or_unreviewed_artifact'})
 try: text=p.read_text('utf-8-sig')
 except UnicodeDecodeError:
  findings.append({'path':rel,'rule':'unreviewed_binary'}); continue
 if p.suffix=='.py':
  try: ast.parse(text,filename=rel)
  except SyntaxError as e: syntax_errors.append({'path':rel,'line':e.lineno})
 for n,line in enumerate(text.splitlines(),1):
  for rule,pat in RULES.items():
   for match in pat.finditer(line):
    value=match.group(1) if rule=='credential_literal' else ''
    row={'path':rel,'line':n,'rule':rule}
    if (rel,rule,value) in REVIEWED: reviewed.append(row)
    else: findings.append(row)
 # Navigation links: runtime note templates and fenced samples are deliberately not source dependencies.
 if p.suffix=='.md' and p.name!='note-template.md':
  clean=re.sub(r'```.*?```','',text,flags=re.S)
  clean=re.sub(r'`[^`\n]*`','',clean)
  for target in re.findall(r'\[[^\]]*\]\(([^)]+)\)',clean):
   if re.match(r'^(?:https?://|#|mailto:)',target) or any(c in target for c in '<>{}'):
    continue
   target=unquote(target.split('#')[0])
   if not target: continue
   resolved=(p.parent/target).resolve()
   if not resolved.is_relative_to(ROOT) or not resolved.exists():
    links.append({'path':rel,'target':target})
for name in ['machining-process-engineering','bilibili-douyin-notes','execution-optimization']:
 p=ROOT/'skills'/name/'SKILL.md'
 content=p.read_text('utf-8')
 if not content.startswith('---\n') or f'name: {name}\n' not in content or '\ndescription:' not in content:
  findings.append({'path':p.relative_to(ROOT).as_posix(),'rule':'skill_metadata'})
 if not (p.parent/'LICENSE').is_file():
  findings.append({'path':p.parent.relative_to(ROOT).as_posix(),'rule':'missing_license'})
report={'status':'pass' if not findings and not syntax_errors and not links else 'fail',
        'files_checked':len(files),'python_files':sum(f['path'].endswith('.py') for f in files),
        'findings':findings,'reviewed_dummy_matches':reviewed,'broken_navigation_links':links,
        'syntax_errors':syntax_errors,'files':files}
if len(sys.argv)>1:
 Path(sys.argv[1]).write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n','utf-8')
summary={k:v for k,v in report.items() if k not in {'files','reviewed_dummy_matches'}}
summary['reviewed_dummy_match_count']=len(reviewed)
summary['finding_count']=len(findings)
summary['findings']=findings[:8]
summary['broken_navigation_links']=links[:8]
print(json.dumps(summary,ensure_ascii=False,indent=2))
raise SystemExit(0 if report['status']=='pass' else 1)

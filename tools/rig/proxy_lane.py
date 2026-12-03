"""Actual Caddy TLS / native Jellyfin HTTPS / trusted-peer integration lane."""
from __future__ import annotations
import hashlib
import http.client
import json
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import time
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET
from recovery import has_injection

ROOT=Path(os.environ.get('VELVETFIN_WORKSPACE_ROOT',str(Path(__file__).resolve().parents[2])))

def create_certificate(folder:Path)->Path:
 folder.mkdir(parents=True,exist_ok=True)
 openssl=shutil.which('openssl') or r'C:\Program Files\Git\usr\bin\openssl.exe'
 commands=[[openssl,'req','-x509','-newkey','rsa:2048','-nodes','-days','2','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-keyout',str(folder/'key.pem'),'-out',str(folder/'cert.pem')],[openssl,'pkcs12','-export','-out',str(folder/'server.pfx'),'-inkey',str(folder/'key.pem'),'-in',str(folder/'cert.pem'),'-passout','pass:rig-local']]
 for command in commands:
  result=subprocess.run(command,capture_output=True,text=True)
  if result.returncode:raise RuntimeError('local test certificate generation failed: '+result.stderr[-500:])
 return folder/'server.pfx'

def request(url:str,headers:dict|None=None,source='127.0.0.1')->dict:
 u=urlsplit(url);options={'timeout':15,'source_address':(source,0)}
 if u.scheme=='https':options['context']=ssl._create_unverified_context()
 connection=(http.client.HTTPSConnection if u.scheme=='https' else http.client.HTTPConnection)(u.hostname,u.port,**options)
 try:
  connection.request('GET',u.path or '/',headers=headers or {});response=connection.getresponse();body=response.read()
  return {'url':url,'source':source,'requestHeaders':headers or {},'status':response.status,'headers':dict(response.getheaders()),'bodySha256':hashlib.sha256(body).hexdigest(),'injected':has_injection(body) or response.getheader('ETag','').startswith('"mq-'),'bytes':len(body)}
 finally:connection.close()

def execute(base:str,port:int,data:Path,certificate:Path,restart,register_pid)->dict:
 caddy=ROOT/'.test-results/caddy/caddy.exe'
 if not caddy.is_file():raise RuntimeError('official Caddy binary is missing')
 from rig import choose_port
 tls_port=choose_port(port+15);no_header_port=choose_port(tls_port+1)
 prefix=urlsplit(base).path.rstrip('/');folder=certificate.parent
 config=data/'Caddyfile'
 cert=(folder/'cert.pem').as_posix();key=(folder/'key.pem').as_posix()
 config.write_text('{\n admin off\n auto_https off\n}\n'+f'https://127.0.0.1:{tls_port} {{\n tls "{cert}" "{key}"\n reverse_proxy http://127.0.0.1:{port} {{\n  header_up X-Forwarded-Proto https\n  header_up X-Forwarded-For {{http.request.header.X-Rig-Client}}\n }}\n}}\n'+f'https://127.0.0.1:{no_header_port} {{\n tls "{cert}" "{key}"\n reverse_proxy http://127.0.0.1:{port} {{\n  header_up -X-Forwarded-Proto\n }}\n}}\n',encoding='utf-8',newline='\n')
 log=open(data/'caddy.log','w',encoding='utf-8');env={**os.environ,'HTTP_PROXY':'http://127.0.0.1:9','HTTPS_PROXY':'http://127.0.0.1:9','ALL_PROXY':'http://127.0.0.1:9'}
 proc=subprocess.Popen([str(caddy),'run','--config',str(config),'--adapter','caddyfile'],cwd=data,env=env,stdout=log,stderr=subprocess.STDOUT,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));register_pid(proc)
 records=[];failures=[];checks=[]
 def observe(name,url,expected,headers=None,source='127.0.0.1',behaviours=()):
  try:
   row={'name':name,**request(url,headers,source),'expectedInjection':expected,'behaviours':list(behaviours)};records.append(row)
   if row['injected']!=expected:failures.append(name+': injection '+str(row['injected'])+' != '+str(expected))
   if expected and row['status']!=200:failures.append(name+': expected HTTP200, got '+str(row['status']))
  except Exception as error:records.append({'name':name,'error':str(error)});failures.append(name+': '+str(error))
 try:
  deadline=time.monotonic()+15
  while time.monotonic()<deadline:
   try:request(f'https://127.0.0.1:{tls_port}'+prefix+'/health');break
   except OSError:time.sleep(.2)
  else:raise RuntimeError('Caddy TLS proxy did not start')
  for require_https in [False,True]:
   for remote_access in [True,False]:
    path=data/'config/network.xml';tree=ET.parse(path);root=tree.getroot()
    for name,value in [('RequireHttps',str(require_https).lower()),('EnableRemoteAccess',str(remote_access).lower())]:
     node=root.find(name)
     if node is None:node=ET.SubElement(root,name)
     node.text=value
    subnets=root.find('LocalNetworkSubnets')
    if subnets is None:subnets=ET.SubElement(root,'LocalNetworkSubnets')
    subnets.clear()
    for subnet in ['192.168.0.0/16','!192.168.1.20/32']:ET.SubElement(subnets,'string').text=subnet
    tree.write(path,encoding='utf-8',xml_declaration=True);restart()
    persisted=ET.parse(path).getroot()
    actual={name:persisted.findtext(name) for name in ['RequireHttps','EnableRemoteAccess']}
    expected={'RequireHttps':str(require_https).lower(),'EnableRemoteAccess':str(remote_access).lower()}
    checks.append({'kind':'state','name':'persisted real network policy '+str(expected),'passed':actual==expected,'actual':actual,'expected':expected})
    group=f'requireHttps={require_https};remoteAccess={remote_access};base={prefix}'
    observe(group+';plain',base+'/web/index.html',not require_https)
    # proves: VF-0016 -- native TLS and a real TLS proxy with/without its header.
    observe(group+';native-https',f'https://127.0.0.1:{port+1}'+prefix+'/web/index.html',True,behaviours=['VF-0016'])
    observe(group+';caddy-forwarded',f'https://127.0.0.1:{tls_port}'+prefix+'/web/index.html',True,{'X-Rig-Client':'192.168.1.21'},behaviours=['VF-0016'])
    observe(group+';caddy-no-forwarded',f'https://127.0.0.1:{no_header_port}'+prefix+'/web/index.html',not require_https,behaviours=['VF-0016'])
    # proves: VF-0312 -- the actual TCP peer is an untrusted second loopback IP.
    observe(group+';unknown-loopback-peer-xfp',base+'/web/index.html',not require_https,{'X-Forwarded-Proto':'https'},'127.0.1.1',behaviours=['VF-0312'])
    observe(group+';unknown-loopback-peer-asset',base+'/web/velvetfin/home.css',not require_https,{'X-Forwarded-Proto':'https'},'127.0.1.1')
    # proves: VF-0017 -- a trusted proxy's real remote client follows host policy.
    observe(group+';known-peer-remote-xff',base+'/web/index.html',remote_access,{'X-Forwarded-Proto':'https','X-Forwarded-For':'198.18.0.1'},behaviours=['VF-0017'])
    observe(group+';known-peer-remote-asset',base+'/web/velvetfin/home.css',remote_access,{'X-Forwarded-Proto':'https','X-Forwarded-For':'198.18.0.1'},behaviours=['VF-0017'])
    # proves: VF-0412 -- actual Caddy forwards an excluded and allowed LAN peer.
    for client,allowed in [('192.168.1.20',remote_access),('192.168.1.21',True)]:
     for asset in ['index.html','velvetfin/boot.js']:
      observe(group+';caddy-lan-'+client+';'+asset,f'https://127.0.0.1:{tls_port}'+prefix+'/web/'+asset,allowed,{'X-Rig-Client':client})
      records[-1]['behaviours']=['VF-0412']
  for row in records:
   actual={'injected':row.get('injected'),'status':row.get('status') if row.get('expectedInjection') else 'native-response'};expected={'injected':row.get('expectedInjection'),'status':200 if row.get('expectedInjection') else 'native-response'}
   checks.append({'kind':'requests','name':row['name'],'passed':actual==expected,'actual':actual,'expected':expected,'behaviours':row.get('behaviours',[])})
  log_text=(data/'stdout.log').read_text(encoding='utf-8',errors='replace')
  loaded=any('Loaded plugin: Velvetfin ' in line and 'TestProvider' not in line for line in log_text.splitlines())
  checks.append({'kind':'server-log','name':'real Jellyfin loaded the installed Velvetfin assembly','passed':loaded,'actual':loaded,'expected':True})
  if any(not check['passed'] for check in checks):failures.append('A measured backend request/state/log check failed')
  receipt={'schema_version':2,'passed':not failures,'proxy':'Caddy','caddySha256':hashlib.sha256(caddy.read_bytes()).hexdigest(),'baseUrl':prefix,'records':records,'checks':checks,'failures':failures,'behaviours':sorted({item for row in records for item in row.get('behaviours',[])}) if not failures else []}
  (data/'proxy-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8',newline='\n');return receipt
 finally:
  proc.terminate()
  try:proc.wait(timeout=8)
  except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=5)
  log.close()

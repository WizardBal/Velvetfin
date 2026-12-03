"""Regression: simultaneous disposable servers must reserve disjoint port pairs."""
from pathlib import Path
import json
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[2]

def main():
    source="import sys,time;sys.path.insert(0,'tools/rig');from rig import reserve_ports;p,h=reserve_ports(8400,100);print(p,flush=True);time.sleep(30)"
    children=[]
    try:
        children=[subprocess.Popen([sys.executable,'-u','-c',source],cwd=ROOT,stdout=subprocess.PIPE,text=True) for _ in range(8)]
        ports=[int(child.stdout.readline()) for child in children]
        assert len({number for port in ports for number in [port,port+1]})==16,ports
        print(json.dumps({'passed':True,'parallelProcesses':8,'disjointPortPairs':ports}))
    finally:
        for child in children:
            child.terminate();child.wait(timeout=5)

if __name__=='__main__':main()

# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["scikit-learn==1.7.2", "numpy"]
# ///
"""Trains 12 models on the output of average.ts. Env: N trees, D depth, T cutoff. -v lists mistakes."""
from pathlib import Path
import json,re,sys,collections,numpy as np
from sklearn.ensemble import GradientBoostingClassifier as G
import os
N=int(os.environ.get("N",36)); D=int(os.environ.get("D",3)); LR=float(os.environ.get("LR",.15)); T=float(os.environ.get("T",.3)); L=int(os.environ.get("L",15))
d=json.load(open(Path(__file__).parent.parent/"out/average.json")); ms=[]
for t in d['train']:
    a=np.array(t,float); a=a[a[:,-1]%5!=0]
    ms.append(G(n_estimators=N,max_depth=D,learning_rate=LR,min_samples_leaf=L,random_state=0).fit(a[:,:-2],a[:,-2]))
def sc(vals,rows,flag):
    c={r['hit'] for r,f in zip(rows,flag) if f and r['hit']>=0}
    dig={i for i,v in enumerate(vals) if re.search(r'\d',v.split(' ',1)[1])}
    return len(c&dig),len(c-dig),len({r['id'].rsplit(' ',1)[1] for r,f in zip(rows,flag) if f and r['hit']<0})
for n,s in d['sets'].items():
    v,rows=s['values'],s['rows']; X=np.array([r['x'] for r in rows],float)
    P=[m.predict_proba(X)[:,1]>=T for m in ms]; m=np.array([sc(v,rows,p) for p in P]).mean(0)
    nd=sum(bool(re.search(r'\d',x.split(' ',1)[1])) for x in v)
    reach=len({r['hit'] for r in rows if r['hit']>=0})
    print(f"{n:11} reach {reach}/{len(v)} | model digits {m[0]:.1f}/{nd} words {m[1]:.1f}/{len(v)-nd} harmless {m[2]:.1f} | rules %d + %d, harmless %d"%sc(v,rows,[r['base'] for r in rows]))
    if '-v' in sys.argv and 'check' not in n:
        f=np.mean(P,0); print('  FALSE',[(r['id'],round(float(q),1)) for r,q in {r['id']:(r,q) for r,q in zip(rows,f)}.values() if r['hit']<0 and q>=.5][:60])
        best=collections.defaultdict(float)
        for r,q in zip(rows,f):
            if r['hit']>=0: best[r['hit']]=max(best[r['hit']],q)
        print('  MISSED',[(v[i],round(float(best[i]),1) if i in best else 'unseen') for i in range(len(v)) if best.get(i,0)<.5])

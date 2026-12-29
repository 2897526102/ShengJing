"""Isolated CPU inference on 25 Hz mouth crops, with no audio or transcript input."""
from pathlib import Path
import json
import os
import sys

def predict(frames):
    import numpy as np
    import onnxruntime as ort
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=min(5,max((os.cpu_count() or 4)//2,1))
    opts.inter_op_num_threads=1
    opts.log_severity_level=3
    model=ort.InferenceSession("cmlr_encoder_ctc.onnx",sess_options=opts,providers=["CPUExecutionProvider"])
    x=(frames.astype(np.float32)/255.0-.421)/.165
    # The two predictions use the same silent frames and a left/right flip.
    # They are correlated, so agreement is never reported as a probability.
    outputs=[]
    for f in (x,x[:,:,::-1]):
        y=model.run(None,{"input":np.ascontiguousarray(f[None,None])})[0][0]
        outputs.append(y)
    return outputs

def align_cost(scores,text,index,trace=False):
    """Best valid CTC path, with blank positions between repeated characters."""
    import numpy as np
    chars=[index.get(c,1) for c in text]
    seq=[0]
    for c in chars:
        seq.extend((c,0))
    steps=np.full(len(seq),-1e7,dtype=np.float64)
    steps[0]=0
    can_jump=np.asarray(chars[1:])!=np.asarray(chars[:-1])
    history=[]
    for row in scores[:,seq]:
        if trace:
            history.append(steps)
        nxt=steps.copy()
        nxt[1:]=np.maximum(steps[1:],steps[:-1])
        nxt[3::2]=np.where(can_jump,np.maximum(nxt[3::2],steps[1:-2:2]),nxt[3::2])
        steps=nxt+row
    tempo=len(text)*25/len(scores)
    if trace:
        cur=len(seq)-1 if steps[-1]>steps[-2] else len(seq)-2
        if steps[cur]<-1e6:
            return []
        slots=[[] for _ in text]
        for i in range(len(history)-1,-1,-1):
            if cur%2:
                slots[cur//2].append(i)
            prev=[cur]
            if cur>0:
                prev.append(cur-1)
            if cur>=3 and cur%2 and seq[cur]!=seq[cur-2]:
                prev.append(cur-2)
            cur=max(prev,key=lambda j:history[i][j])
        return [{"char":c,"at":int(max(box,key=lambda j:scores[j,idx]))}
                for c,box,idx in zip(text,slots,chars) if box]
    return -float(max(steps[-2:]))/len(chars)+max(0,tempo-8.5,1.8-tempo)*.3

def collapse(arr,vocab):
    import numpy as np
    ids=arr.argmax(axis=-1)
    tokens=[]
    prev=-1
    for i,c in enumerate(ids):
        if c>1 and c<len(vocab)-1 and not vocab[c].startswith("<"):
            value=float(np.exp(arr[i,c]))
            if c!=prev:
                tokens.append([vocab[c],i,value,int(c)])
            elif tokens and value>tokens[-1][2]:
                tokens[-1][1:3]=[i,value]
        prev=c
    return tokens

def describe(results,vocab):
    import numpy as np
    joined=np.logaddexp(*results)-np.log(2.)
    avg=collapse(joined,vocab)
    branches=[collapse(o,vocab) for o in results]
    raw="".join(t[0] for t in avg)
    units=[]
    intervals=[]
    for c,i,weight,idx in avg:
        def matching(branch):
            vals=[p for name,t,p,j in branch if j==idx and abs(t-i)<=2]
            return max(vals,default=0.)
        lo=min(matching(b) for b in branches)
        if weight>=.32 and lo>=.19:
            units.append(c)
            intervals.append(f"{c}（第 {i+1} 帧）")
        elif not units or units[-1]!="…":
            units.append("…")
    text="".join(units)
    candidates=[]
    if len(intervals)>=1:
        candidates=[{"text":text,"basis":"正向与镜像输入出现相同候选字。"+"、".join(intervals[:10]),
                     "uncertain":"省略号表示无法辨认。重复出现也可能是同音、同口型或模型偏差。"}]
    return {"provider":"cmlr","candidates":candidates,
        "observation":f"普通话视觉模型比对了 {len(joined)} 帧，保留 {len(intervals)} 个较稳定的候选字。没有使用原声或字幕。",
        "raw":raw,"limits":"仅限个人研究，识别可能完全错误。方言、视角、运动模糊和遮挡都会影响结果。"}

def run():
    import numpy as np
    params=json.loads(sys.stdin.buffer.readline())
    n=params["n"]
    data=sys.stdin.buffer.read(n*88*88)
    frames=np.frombuffer(data,np.uint8).reshape(n,88,88)
    vocab=json.loads(Path("vocab.json").read_text("utf-8"))
    index={ch:i for i,ch in enumerate(vocab)}
    results=predict(frames)
    phrases=params["phrases"]
    if not phrases:
        return describe(results,vocab)
    costs=np.asarray([[align_cost(out,line,index) for line in phrases] for out in results])
    means=costs.mean(0)
    rank=np.argsort(means)
    weak=(not (np.argmin(costs,axis=1)==rank[0]).all() or
          means[rank[0]]>6.65 or means[rank[1]]-means[rank[0]]<.22 or
          any(any(c not in index for c in phrase) for phrase in phrases))
    combined=np.logaddexp(*results)-np.log(2.)
    return {"rank":[{"index":int(i),
                    "markers":align_cost(combined,phrases[i],index,True)} for i in rank],
            "count":n,"unclear":bool(weak),"provider":"cmlr"}

if __name__=="__main__":
    print(json.dumps(run(),ensure_ascii=True),flush=True)

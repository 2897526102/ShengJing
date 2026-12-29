"""Isolated offline worker. Only accepts paths provided by the local parent process."""
from __future__ import annotations
import array
import json
import os
import re
import sys
import wave
from pathlib import Path

RATE = 16000


def regions(wav, vad):
    """Stream speech boundaries, preserving pauses and source offsets."""
    total = wav.getnframes()
    step = 512
    pos = 0
    while pos < total:
        raw = wav.readframes(step)
        if not raw:
            break
        signal = array.array("f", (x/32768 for x in array.array("h",raw)))
        vad.accept_waveform(signal)
        pos += len(signal)
        if pos >= total:
            vad.flush()
        while not vad.empty():
            segment = vad.front
            a = segment.start / RATE
            b = a+len(segment.samples)/RATE
            yield max(0,a),min(total/RATE,b)
            vad.pop()


def group(spans, duration, limit=26):
    """Keep nearby phrases together so the ASR has lexical context."""
    block = None
    for a,b in spans:
        if b<=a:
            continue
        if block and (a-block[1]>1.1 or (b-block[0]>limit and a-block[1]>.08) or b-block[0]>limit+2):
            yield max(0,block[0]-.13),min(duration,block[1]+min(.17,(a-block[1])/2))
            block = None
        if not block:
            block=[a,b]
        else:
            block[1]=b
    if block:
        yield max(0,block[0]-.13),min(duration,block[1]+.17)


def decode_tokens(res, left, right):
    tokens, times = list(res.tokens), list(res.timestamps)
    lang = re.sub("[^a-z]","",str(res.lang))
    if not tokens or len(times)!=len(tokens):
        text=res.text.strip()
        return [dict(start=round(left,3),end=round(right,3),text=text,language=lang)] if text else []
    chunks = []
    start = 0
    for i,token in enumerate(tokens):
        last=i==len(tokens)-1
        gap=(times[i+1]-times[i]) if not last else 0
        delta=times[i]-times[start]
        text="".join(tokens[start:i+1]).replace("▁"," ").strip()
        punct=token in "。！？!?；;" or (token=="." and (last or gap>.18))
        soft=token in "，,、:：" and delta>1.8
        boundary=last or punct or soft or gap>.68 or (delta>6.7 and (lang!="en" or tokens[i+1].startswith("▁")))
        if not boundary:
            continue
        a=left+max(0,times[start]-.055)
        b=min(right,left+times[i]+.21)
        if not last:
            b=min(b,left+times[i+1]-.055)
        if last:
            b=right
        if text and re.search(r"\w",text,re.UNICODE) and a<right:
            chunks.append(dict(start=round(max(left,a),3),end=round(min(right,max(a+.08,b)),3),text=text,language=lang))
        elif chunks:
            chunks[-1]["text"]+=text
        start=i+1
    return chunks


def recognize(path, language):
    import sherpa_onnx as sh
    config=sh.VadModelConfig()
    config.silero_vad.model="silero_vad.onnx"
    config.silero_vad.min_silence_duration=.36
    config.silero_vad.max_speech_duration=23
    config.silero_vad.min_speech_duration=.16
    config.silero_vad.threshold=.38
    vad=sh.VoiceActivityDetector(config,buffer_size_in_seconds=65)
    recognizer = None
    with wave.open(str(path)) as speech, wave.open(str(path)) as vad_audio:
        duration=speech.getnframes()/RATE
        for a,b in group(regions(vad_audio, vad), duration):
            if recognizer is None:
                recognizer=sh.OfflineRecognizer.from_sense_voice(model="model.int8.onnx",tokens="tokens.txt",
                           language=language,use_itn=True,num_threads=max(1,min(5,(os.cpu_count() or 4)//2)))
            speech.setpos(min(speech.getnframes(),int(a*RATE)))
            audio=speech.readframes(int((b-a)*RATE))
            if len(audio)<3000:
                continue
            signal=array.array("f",(x/32768 for x in array.array("h",audio)))
            stream=recognizer.create_stream()
            stream.accept_waveform(RATE,signal)
            recognizer.decode_stream(stream)
            result=decode_tokens(stream.result,a,b)
            print(json.dumps(dict(end=b,rows=result),ensure_ascii=True), file=sys.stderr,flush=True)


if __name__=="__main__":
    os.chdir(Path(__file__).resolve().parents[1]/"assets")
    recognize(Path(sys.argv[1]),sys.argv[2])

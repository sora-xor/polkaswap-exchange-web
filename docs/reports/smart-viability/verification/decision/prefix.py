import sys,hashlib
b=open('docs/reports/smart-control/protocol.md','rb').read()
want={'f546d9f7':None,'c754d6ba':None,'6d504bc8':None,'345cb9b4':None,'bee83d7d':None}
marks=[b'## Amendments\n',b'### Amendment 1',b'### Amendment 2',b'### Amendment 3',b'### Amendment 4']
cuts={}
for m in marks:
    i=b.index(m)
    for k in range(i-3,i+1): cuts[(m.decode().strip(),k-i)]=b[:k]
cuts[('whole',0)]=b
for key,part in cuts.items():
    for extra in (b'',b'\n'):
        h=hashlib.sha256(part+extra).hexdigest()
        if h[:8] in want: print(h,key,len(part),part.count(b'\n'),'+nl' if extra else '')

"""Independent floating-point version of the decision study's exit and entry programs.
Written from the README and protocol, not translated: own quadrature (cell probabilities of the normal
law instead of sampled densities), own grid, own pool arithmetic."""
import math
FEE=0.100020612589707326
SALE=1-0.6000000000000000/100-1.8e-19
def N(z): return .5*math.erfc(-z/math.sqrt(2))
def chain(sd24,hl,u,hours,anchor=0.,detail=3,reach=None):
    if hl is None:
        pull=0.; noise=sd24/math.sqrt(24*u); R=(reach or 5)*sd24*math.sqrt(hours/24)
    else:
        keep=2**(-1/hl); S=sd24/math.sqrt(2*(1-keep**24)); pull=(1-keep)/u
        noise=S*math.sqrt(pull*(2-pull)); R=(reach or 5)*S
    step=noise/detail
    lo=math.ceil((max(0,anchor)+R)/step); hi=math.ceil((R-min(0,anchor))/step)
    g=[anchor+(i-lo)*step for i in range(lo+hi+1)]
    n=len(g); rows=[]
    drift=noise*noise/2 if hl is None else 0.
    for i,x in enumerate(g):
        m=x+drift-pull*x
        a=max(0,math.floor((m-6*noise-g[0])/step)); b=min(n-1,math.ceil((m+6*noise-g[0])/step))
        w=[]
        for j in range(a,b+1):
            left=-1e9 if j==a else (g[j]-step/2-m)/noise; right=1e9 if j==b else (g[j]+step/2-m)/noise
            w.append(u*(N(right)-N(left)))
        a0,b0=min(a,i),max(b,i)
        w=[0.]*(a-a0)+w+[0.]*(b0-b); w[i-a0]+=1-u
        rows.append((a0,w))
    return g,rows
def ev(row,v):
    a,w=row; return sum(p*q for p,q in zip(w,v[a:a+len(w)]))
def book(x,t,gap):  # XOR price in DAI times e^gap on the same constant product curve
    r=math.exp(gap/2); return x/r,t*r
def buy(b,q,h=.995):
    i=q*.994; return i*b[1]/(b[0]+i)*h
def sell(b,d,h=.995,f=2):
    u,v=b[0]/f,b[1]/f; return d*u/(v+d)*SALE*h
def fits(b,d,f=2): return 19*d<=b[1]/f
def exit_program(rows,rec,ok,hours,final,expo,fee=FEE,rule=None,layers=1):
    """value[h] by grid point, best rule (rule=None) or a given rule(h,i,k) with failures k"""
    n=len(rows); V=[[final[:] for _ in range(layers)]]; G=[None]
    for h in range(1,hours+1):
        nxt=V[-1]; cur=[]; gains=[]
        for k in range(layers):
            own=nxt[k]; miss=nxt[k] if rule is None else nxt[min(k+1,layers-1)]
            wait=[ev(rows[i],own) for i in range(n)]
            val=wait[:]; gain=[None]*n
            for i in range(n):
                if not ok[i]: continue
                if rule is not None and not rule(h,i,k): continue
                a,w=rows[i]
                moved=0.
                if expo:
                    r0=rec[i]-1e-15
                    for p,j in zip(w,range(a,a+len(w))): moved+=p*(rec[j] if rec[j]>=r0 else miss[j])
                s=(1-expo)*rec[i]+expo*moved-fee
                gain[i]=s-wait[i]
                if rule is not None or s>=wait[i]: val[i]=s
            cur.append(val); gains.append(gain)
        V.append(cur); G.append(gains)
    return V,G
def edge(g,rec,gain):
    """receipt at the highest XOR price at which selling is still best"""
    i=next((i for i,v in enumerate(gain) if v is not None and v>=0),None)
    if i is None: return None
    while i+1<len(gain) and gain[i+1] is not None and gain[i+1]>=0: i+=1
    if i+1==len(gain) or gain[i+1] is None: return 0.
    s=gain[i]/(gain[i]-gain[i+1]); return rec[i]+s*(rec[i+1]-rec[i])

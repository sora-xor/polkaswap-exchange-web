# independent required fall: find the price ratio by bisection on explicit reserves (no closed form)
from decimal import Decimal as D, getcontext
getcontext().prec=40
FEE=D('0.100020612589707326'); KB=D('0.994'); 
def ratio(lot,pool,fails=0,depth=2,hs=D('0.995'),ks=D('0.994'),hb=D('0.995'),t=D(130),fees=2,swap=True):
    lot=D(str(lot));x=D(pool); held=t*lot*KB/(x+lot*KB)*hb      # purchase signed 50 bp under the quote
    need=lot+(fees+fails)*FEE
    lo,hi=D('0.01'),D('1.5')
    for _ in range(120):
        m=(lo+hi)/2                       # m = later DAI per XOR / at purchase, reserves move on the curve
        s=m.sqrt(); X=x/s; T=t*s
        d=held; got=(X/depth)*d/(T/depth+d)*ks*hs
        if got>=need: lo=m
        else: hi=m
    return 1-lo
A='1.179979387410292674'
if __name__=='__main__':
  for lot in (A,2,3,5,8):
    print(lot[:4] if isinstance(lot,str) else lot,*[f'{float(ratio(lot,p))*100:.2f}' for p in (65,75,81,100,200,1000,10**9)])
  print('one failed',[f'{float(ratio(A,p,1))*100:.2f}' for p in(65,75,81)],'3 XOR',f'{float(ratio(3,65,1))*100:.2f}')
  for p in(65,75,81):
    best=min((float(ratio(l/100,p)),l/100) for l in range(150,300)); print('min',p,best)
  for lot in(3,5): print(lot,'impact of a purchase',[f'{float(((D(p)+lot*KB)/D(p))**2-1)*100:.1f}%' for p in(65,75,81)])

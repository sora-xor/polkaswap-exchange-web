import os
exec(open(os.path.dirname(os.path.abspath(__file__))+'/user.py').read().split("for carry in(False,True):")[0])
import itertools
for carry in(False,True):
    print('persistent' if carry else 'hourly')
    for key,rd in (('fast','fast'),('archived','archived'),('life414','stopped')):
        for cell in ((50,50),(100,50),(50,25),(100,25)):
            own=[x for x in runs[(carry,key)] if (x[0]['schedule']['depth'],x[0]['schedule']['haircut'])==cell]
            if not own: continue
            rows,info,left=score(own,rd); print('  ',rd,'depth %d haircut %d'%cell,'schedules',len(own),'sessions',len(rows),'spendable',stat(rows,2),'marked',stat(rows,3))

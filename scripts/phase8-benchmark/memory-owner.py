"""External Windows Job sampler. Controller is outside the owned Chromium job.
Reference: Microsoft Job Objects / PROCESS_MEMORY_COUNTERS_EX documentation.
No breakaway flags, PID+creation-time ledger, completion events AND reconciliation.
"""
import ctypes as c
from ctypes import wintypes as w
import json, os, pathlib, subprocess, sys, time, traceback, queue, threading

folder = pathlib.Path(sys.argv[1]).resolve()
folder.mkdir(parents=True, exist_ok=True)
output = folder / 'process.jsonl'
if output.exists(): raise RuntimeError('Refuse to overwrite process evidence')
k = c.WinDLL('kernel32', use_last_error=True)
p = c.WinDLL('psapi', use_last_error=True)
SIZE = c.c_size_t
class Startup(c.Structure):
    _fields_ = [('cb',w.DWORD),('reserved',w.LPWSTR),('desktop',w.LPWSTR),('title',w.LPWSTR),('x',w.DWORD),('y',w.DWORD),('xs',w.DWORD),('ys',w.DWORD),('xc',w.DWORD),('yc',w.DWORD),('fill',w.DWORD),('flags',w.DWORD),('show',w.WORD),('reserved2size',w.WORD),('reserved2',c.c_void_p),('stdin',w.HANDLE),('stdout',w.HANDLE),('stderr',w.HANDLE)]
class PI(c.Structure):
    _fields_ = [('process',w.HANDLE),('thread',w.HANDLE),('pid',w.DWORD),('tid',w.DWORD)]
class Basic(c.Structure):
    _fields_ = [('processTime',c.c_longlong),('jobTime',c.c_longlong),('flags',w.DWORD),('minws',SIZE),('maxws',SIZE),('active',w.DWORD),('affinity',SIZE),('priority',w.DWORD),('scheduling',w.DWORD)]
class IO(c.Structure):
    _fields_ = [(n,c.c_ulonglong) for n in ['readOps','writeOps','otherOps','readBytes','writeBytes','otherBytes']]
class Limits(c.Structure):
    _fields_ = [('basic',Basic),('io',IO),('processMemory',SIZE),('jobMemory',SIZE),('peakProcess',SIZE),('peakJob',SIZE)]
class Assoc(c.Structure):
    _fields_ = [('key',c.c_void_p),('port',w.HANDLE)]
class PMC(c.Structure):
    _fields_ = [('cb',w.DWORD),('faults',w.DWORD)] + [(n,SIZE) for n in ['peakWS','workingSet','peakPaged','paged','peakNonpaged','nonpaged','pagefile','peakPagefile','private']]
def bind(dll, name, restype, args):
    f = getattr(dll,name); f.restype=restype; f.argtypes=args; return f
createJob=bind(k,'CreateJobObjectW',w.HANDLE,[c.c_void_p,w.LPCWSTR])
setJob=bind(k,'SetInformationJobObject',w.BOOL,[w.HANDLE,c.c_int,c.c_void_p,w.DWORD])
queryJob=bind(k,'QueryInformationJobObject',w.BOOL,[w.HANDLE,c.c_int,c.c_void_p,w.DWORD,c.c_void_p])
assign=bind(k,'AssignProcessToJobObject',w.BOOL,[w.HANDLE,w.HANDLE])
inJob=bind(k,'IsProcessInJob',w.BOOL,[w.HANDLE,w.HANDLE,c.POINTER(w.BOOL)])
createPort=bind(k,'CreateIoCompletionPort',w.HANDLE,[w.HANDLE,w.HANDLE,SIZE,w.DWORD])
getEvent=bind(k,'GetQueuedCompletionStatus',w.BOOL,[w.HANDLE,c.POINTER(w.DWORD),c.POINTER(SIZE),c.POINTER(c.c_void_p),w.DWORD])
create=bind(k,'CreateProcessW',w.BOOL,[w.LPCWSTR,w.LPWSTR,c.c_void_p,c.c_void_p,w.BOOL,w.DWORD,c.c_void_p,w.LPCWSTR,c.POINTER(Startup),c.POINTER(PI)])
resume=bind(k,'ResumeThread',w.DWORD,[w.HANDLE])
openProc=bind(k,'OpenProcess',w.HANDLE,[w.DWORD,w.BOOL,w.DWORD])
times=bind(k,'GetProcessTimes',w.BOOL,[w.HANDLE,c.POINTER(w.FILETIME),c.POINTER(w.FILETIME),c.POINTER(w.FILETIME),c.POINTER(w.FILETIME)])
exitCode=bind(k,'GetExitCodeProcess',w.BOOL,[w.HANDLE,c.POINTER(w.DWORD)])
mem=bind(p,'GetProcessMemoryInfo',w.BOOL,[w.HANDLE,c.POINTER(PMC),w.DWORD])
terminate=bind(k,'TerminateJobObject',w.BOOL,[w.HANDLE,w.UINT])
terminateProc=bind(k,'TerminateProcess',w.BOOL,[w.HANDLE,w.UINT])
close=bind(k,'CloseHandle',w.BOOL,[w.HANDLE])
current=bind(k,'GetCurrentProcess',w.HANDLE,[])
priority=bind(k,'SetPriorityClass',w.BOOL,[w.HANDLE,w.DWORD])
createTimer=bind(k,'CreateWaitableTimerExW',w.HANDLE,[c.c_void_p,w.LPCWSTR,w.DWORD,w.DWORD])
setTimer=bind(k,'SetWaitableTimer',w.BOOL,[w.HANDLE,c.POINTER(c.c_longlong),w.LONG,c.c_void_p,c.c_void_p,w.BOOL])
wait=bind(k,'WaitForSingleObject',w.DWORD,[w.HANDLE,w.DWORD])
def checked(value, label):
    if not value: raise c.WinError(c.get_last_error(),label)
    return value
start=time.perf_counter_ns()
def ms(): return (time.perf_counter_ns()-start)/1e6
stream=output.open('x',encoding='utf8',buffering=1)
messages=queue.Queue(maxsize=20000)
writerFailures=[]
def writeRecords():
    try:
        while True:
            item=messages.get()
            if item is None: break
            stream.write(json.dumps(item)+'\n')
    except Exception as e: writerFailures.append(str(e))
writer=threading.Thread(target=writeRecords,name='evidence-writer',daemon=True)
writer.start()

def emit(kind, **data): messages.put_nowait(dict(type=kind,t=ms(),**data))
job=port=timer=None; pi=PI(); ledger={}; failures=[]
def fail(message):
    if message not in failures: failures.append(message); emit('failure',message=message)
def members():
    buf=c.create_string_buffer(8+8*4096)
    checked(queryJob(job,3,buf,len(buf),None),'Query job membership')
    assigned,n=c.cast(buf,c.POINTER(w.DWORD))[:2]
    if assigned != n: raise RuntimeError('Truncated job membership')
    return set(c.cast(c.addressof(buf)+8,c.POINTER(SIZE))[:n])
def track(pid):
    if pid in ledger: return ledger[pid]
    handle=openProc(0x100410,False,pid)
    checked(handle,f'Open owned PID {pid}')
    ft=[w.FILETIME() for _ in range(4)]
    checked(times(handle,*[c.byref(x) for x in ft]),f'Creation time PID {pid}')
    belongs=w.BOOL(); checked(inJob(handle,job,c.byref(belongs)),'Membership check')
    if not belongs.value: raise RuntimeError(f'PID {pid} is not in owned job')
    identity=(ft[0].dwHighDateTime<<32)|ft[0].dwLowDateTime
    ledger[pid]={'handle':handle,'creation':identity,'ended':False}
    emit('born',pid=pid,creation=identity)
    return ledger[pid]
def read(pid,record):
    counter=PMC(); counter.cb=c.sizeof(counter)
    checked(mem(record['handle'],c.byref(counter),c.sizeof(counter)),f'Memory counters PID {pid}')
    return {'pid':pid,'creation':record['creation'],'private':counter.private,'workingSet':counter.workingSet,'lifetimePeakPrivate':counter.peakPagefile}
def events():
    while True:
        message=w.DWORD(); key=SIZE(); pid=c.c_void_p()
        if not getEvent(port,c.byref(message),c.byref(key),c.byref(pid),0):
            if c.get_last_error()==258: break
            raise c.WinError(c.get_last_error())
        number=pid.value or 0
        emit('jobEvent',message=message.value,pid=number)
        if message.value==6:
            try: track(number)
            except Exception as e: fail(f'Missed/inaccessible new process {number}: {e}')
        elif message.value in (7,8):
            record=ledger.get(number)
            if not record: fail(f'Exited PID without identity/counters: {number}')
            else:
                try: final=read(number,record)
                except Exception as e: final={'unavailable':str(e)}
                record['ended']=True
                emit('exited',pid=number,creation=record['creation'],final=final)
def scan():
    began=ms(); events(); ids=members(); values=[]
    for pid in sorted(ids):
        try:
            record=track(pid)
            if record['ended']:
                # Membership may retain a signalled process after its exit event.
                code=w.DWORD(); checked(exitCode(record['handle'],c.byref(code)),'Exited membership status')
                if code.value==259: fail(f'Exit event for still-live identity: {pid}')
                else: emit('exitedInMembership',pid=pid,creation=record['creation'],code=code.value)
                continue
            try: values.append(read(pid,record))
            except Exception:
                code=w.DWORD(); checked(exitCode(record['handle'],c.byref(code)),'Exit status')
                if code.value==259: raise
                emit('exitedDuringScan',pid=pid,code=code.value)
        except Exception as e: fail(str(e))
    for pid,record in ledger.items():
        code=w.DWORD(); checked(exitCode(record['handle'],c.byref(code)),'Ledger status')
        if code.value==259 and pid not in ids: fail(f'Live PID missing from job reconciliation: {pid}')
        if code.value!=259 and not record['ended']:
            record['ended']=True; emit('reconciledExit',pid=pid,code=code.value,creation=record['creation'])
    emit('sample',scanStart=began,scanEnd=ms(),pids=values,private=sum(v['private'] for v in values),workingSet=sum(v['workingSet'] for v in values))
    return ids
try:
    config=json.loads((folder/'launch.json').read_text(encoding='utf-8-sig'))
    # Local sampler priority and high-resolution waits, not global timer changes.
    checked(priority(current(),0x8000),'Above-normal sampler priority')
    timer=checked(createTimer(None,None,2,0x1f0003),'High-resolution waitable timer')
    job=checked(createJob(None,None),'Create job')
    limits=Limits(); limits.basic.flags=0x2000
    checked(setJob(job,9,c.byref(limits),c.sizeof(limits)),'Kill-on-close; no breakaway')
    port=checked(createPort(w.HANDLE(-1),None,0,1),'Completion port')
    association=Assoc(1,port)
    checked(setJob(job,7,c.byref(association),c.sizeof(association)),'Associate completion port before launch')
    startup=Startup(); startup.cb=c.sizeof(startup); startup.flags=1; startup.show=1 if config.get('foreground') else 0
    args=[config['executable'],*config['args']]
    command=c.create_unicode_buffer(subprocess.list2cmdline(args))
    checked(create(args[0],command,None,None,False,0x08000004,None,str(folder),c.byref(startup),c.byref(pi)),'Create suspended Chromium')
    try: checked(assign(job,pi.process),'Assign suspended Chromium to job')
    except Exception:
        terminateProc(pi.process,1); raise
    track(pi.pid)
    if resume(pi.thread)==0xffffffff: raise c.WinError(c.get_last_error())
    close(pi.thread); pi.thread=None
    emit('launch',pid=pi.pid,args=args,controllerPid=os.getpid(),jobFlags=limits.basic.flags)
    (folder/'ready.json').write_text(json.dumps({'pid':pi.pid,'controllerPid':os.getpid()}))
    deadline=time.perf_counter()+float(config.get('deadlineSeconds',120))
    nextTick=time.perf_counter()
    emit('sampler',requestedMs=10,wait='high-resolution waitable timer',priority='above-normal')
    while not (folder/'stop').exists() and time.perf_counter()<deadline:
        scan()
        nextTick+=.010
        remaining=nextTick-time.perf_counter()
        if remaining>0:
            due=c.c_longlong(-max(1,int(remaining*1e7)))
            checked(setTimer(timer,c.byref(due),0,None,None,False),'Arm sampler timer')
            if wait(timer,1000)!=0: raise RuntimeError('Sampler wait failed')
        else:
            # Never synthesize missed samples or hide real scheduling gaps.
            nextTick=time.perf_counter()
    if time.perf_counter()>=deadline: fail('Controller timeout')
except Exception as e:
    fail(str(e)); emit('exception',traceback=traceback.format_exc())
finally:
    if job:
        terminate(job,0)
        try:
            for _ in range(200):
                if not scan(): break
                time.sleep(.01)
            remaining=members()
            if remaining: fail(f'Living descendants after job shutdown: {sorted(remaining)}')
        except Exception as e: fail(f'Shutdown reconciliation: {e}')
    else: remaining=[]
    emit('summary',failures=failures,tracked=len(ledger),livingAfterShutdown=list(remaining))
    for record in ledger.values(): close(record['handle'])
    if pi.process: close(pi.process)
    if pi.thread: close(pi.thread)
    if port: close(port)
    if timer: close(timer)
    if job: close(job)
    messages.put(None); writer.join(timeout=10)
    if writer.is_alive(): failures.append('Evidence writer did not finish')
    failures.extend(writerFailures)
    stream.close()
    (folder/'owner-summary.json').write_text(json.dumps({'failures':failures,'tracked':len(ledger),'livingAfterShutdown':list(remaining)},indent=2))
sys.exit(bool(failures))


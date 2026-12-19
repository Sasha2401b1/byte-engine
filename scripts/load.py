"""Локальная смешанная нагрузка, включая полное чтение тела ответа."""
import concurrent.futures
import http.client
import json
import os
from pathlib import Path
import time

cgroup = Path('/sys/fs/cgroup')


def cpu():
    return int((cgroup / 'cpu.stat').read_text().split()[1])


def memory():
    return sum(int(x.split()[1]) for x in (cgroup / 'memory.stat').read_text().splitlines() if x.split()[0] in ('anon', 'shmem')) // 1048576


def client(_):
    conn = http.client.HTTPConnection('127.0.0.1', int(os.getenv('PORT', 3100)), timeout=60)
    results = []
    for url in ['/', '/collection/5-it-info.html?download=1', '/comics-reader/5-it-train',
                '/comics-reader/5-it-train/1/1.webp'] * 30:
        start = time.monotonic()
        try:
            conn.request('GET', url)
            response = conn.getresponse()
            ok = response.status == 200 and bool(response.read())
        except (OSError, http.client.HTTPException):
            ok = False
            conn.close()
        results.append(((time.monotonic()-start)*1000, ok))
    conn.close()
    return results


print('idle MiB', memory(), flush=True)
for n in [10, 25, 50, 100]:
    with concurrent.futures.ThreadPoolExecutor(n) as pool:
        start = time.monotonic()
        initial = cpu()
        jobs = [pool.submit(client, i) for i in range(n)]
        peak = memory()
        while not all(j.done() for j in jobs):
            peak = max(peak, memory())
            time.sleep(.05)
        elapsed = time.monotonic() - start
        usage = (cpu() - initial) / elapsed / 10000
        rows = [r for j in jobs for r in j.result()]
        ms = sorted(x for x, _ in rows)
        print(json.dumps(dict(users=n, requests=len(ms), errors=sum(not ok for _, ok in rows),
                              rps=round(len(ms)/elapsed, 2), cpu=round(usage, 1), peakMiB=peak,
                              avg=round(sum(ms)/len(ms), 2), p50=round(ms[len(ms)//2-1], 2),
                              p95=round(ms[int(len(ms)*.95)-1], 2))), flush=True)

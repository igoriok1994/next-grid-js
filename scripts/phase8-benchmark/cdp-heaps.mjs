// Attach to every script-bearing target, deduplicating shared isolates.
export async function captureHeaps(browser, gc = true) {
    const session = await browser.newBrowserCDPSession();
    const pending = new Map();
    let sequence = 0;
    const receive = ({ sessionId, message }) => {
        const response = JSON.parse(message);
        if (!response.id) return;
        const item = pending.get(`${sessionId}:${response.id}`);
        if (!item) return;
        pending.delete(`${sessionId}:${response.id}`);
        clearTimeout(item.timer);
        if (response.error) item.reject(new Error(JSON.stringify(response.error)));
        else item.resolve(response.result);
    };
    session.on('Target.receivedMessageFromTarget', receive);
    const call = (sessionId, method) =>
        new Promise((resolve, reject) => {
            const id = ++sequence;
            const key = `${sessionId}:${id}`;
            const timer = setTimeout(() => {
                pending.delete(key);
                reject(new Error(`CDP target timeout: ${method}`));
            }, 5000);
            pending.set(key, { resolve, reject, timer });
            session
                .send('Target.sendMessageToTarget', {
                    sessionId,
                    message: JSON.stringify({ id, method }),
                })
                .catch((error) => {
                    clearTimeout(timer);
                    pending.delete(key);
                    reject(error);
                });
        });
    const attached = [];
    try {
        const { targetInfos } = await session.send('Target.getTargets');
        const isolates = new Map();
        const targets = [];
        for (const target of targetInfos) {
            // The browser target owns no page JS isolate; its private memory is in the job.
            if (target.type === 'browser') {
                targets.push({ ...target, classification: 'browser-process' });
                continue;
            }
            const { sessionId } = await session.send('Target.attachToTarget', {
                targetId: target.targetId,
                flatten: false,
            });
            attached.push(sessionId);
            const { id } = await call(sessionId, 'Runtime.getIsolateId');
            targets.push({ ...target, isolateId: id });
            if (!isolates.has(id)) {
                if (gc) await call(sessionId, 'HeapProfiler.collectGarbage');
                const heap = await call(sessionId, 'Runtime.getHeapUsage');
                isolates.set(id, heap);
            }
        }
        const after = await session.send('Target.getTargets');
        const known = new Set(targetInfos.map((t) => t.targetId));
        if (after.targetInfos.some((t) => !known.has(t.targetId)))
            throw new Error('Target born during heap accounting');
        return {
            targets,
            isolates: [...isolates].map(([id, heap]) => ({ id, ...heap })),
            usedSize: [...isolates.values()].reduce((sum, h) => sum + h.usedSize, 0),
        };
    } finally {
        for (const sessionId of attached)
            await session.send('Target.detachFromTarget', { sessionId }).catch(() => {});
        session.off('Target.receivedMessageFromTarget', receive);
        await session.detach();
    }
}

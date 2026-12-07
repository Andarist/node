'use strict';
const common = require('../common');

common.skipIfInspectorDisabled();

// A message that a worker session posts to the main thread while a
// Runtime.evaluate is still running there must be dispatched once that
// evaluation pauses, and so must the Debugger.resume that follows it.

const assert = require('assert');
const { once } = require('events');
const { Session } = require('inspector/promises');
const { Worker, isMainThread, parentPort, workerData } =
  require('worker_threads');

if (!workerData && !isMainThread) {
  common.skip('This test only works on a main thread');
}

if (isMainThread) {
  const state = new Int32Array(new SharedArrayBuffer(4));
  globalThis.run = () => {
    Atomics.store(state, 0, 1);
    Atomics.notify(state, 0);
    while (Atomics.load(state, 0) !== 2);
    // The worker has posted its second message, which requested a dispatch
    // interrupt. Atomics.wait() runs pending interrupts before it times out,
    // so that interrupt is serviced here, while the first message is still
    // being dispatched.
    Atomics.wait(state, 0, 2, 0);
    debugger;  // eslint-disable-line no-debugger
    return 'done';
  };
  common.allowGlobals(globalThis.run);
  new Worker(__filename, { workerData: state })
    .on('exit', common.mustCall((code) => assert.strictEqual(code, 0)));
} else {
  const state = workerData;
  // Pending inspector replies do not keep the worker alive.
  parentPort.ref();
  (async () => {
    const session = new Session();
    session.connectToMainThread();
    await session.post('Debugger.enable');
    const paused = once(session, 'Debugger.paused');
    const first = session.post('Runtime.evaluate', { expression: 'run()' });
    Atomics.wait(state, 0, 0);
    const second = session.post('Runtime.evaluate', { expression: '1 + 1' });
    Atomics.store(state, 0, 2);
    await paused;
    await session.post('Debugger.resume');
    assert.strictEqual((await second).result.value, 2);
    assert.strictEqual((await first).result.value, 'done');
    session.disconnect();
    parentPort.unref();
  })().then(common.mustCall());
}

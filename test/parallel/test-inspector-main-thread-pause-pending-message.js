'use strict';
const common = require('../common');

common.skipIfInspectorDisabled();

// A message that a worker session posts to the main thread while a
// Runtime.evaluate is still running there must be dispatched once that
// evaluation pauses, and so must the Debugger.resume that follows it.

const assert = require('assert');
const { Session } = require('inspector');
const { Worker, isMainThread, workerData } = require('worker_threads');

if (isMainThread) {
  const state = new Int32Array(new SharedArrayBuffer(4));
  globalThis.run = () => {
    Atomics.store(state, 0, 1);
    Atomics.notify(state, 0);
    // Keep running JavaScript until the worker has posted its second
    // message, so that the dispatch interrupt it requests is serviced
    // here, in the middle of the first one.
    let posted = false;
    while (!posted) {
      posted = Atomics.load(state, 0) === 2;
    }
    debugger;  // eslint-disable-line no-debugger
    return 'done';
  };
  common.allowGlobals(globalThis.run);
  new Worker(__filename, { workerData: state })
    .on('exit', common.mustCall((code) => assert.strictEqual(code, 0)));
} else {
  const state = workerData;
  const session = new Session();
  session.connectToMainThread();
  session.on('Debugger.paused', common.mustCall(() => {
    session.post('Debugger.resume', common.mustSucceed());
  }));
  session.post('Debugger.enable', common.mustSucceed());
  session.post('Runtime.evaluate', { expression: 'run()' },
               common.mustSucceed(({ result }) => {
                 assert.strictEqual(result.value, 'done');
                 session.disconnect();
               }));
  Atomics.wait(state, 0, 0);
  session.post('Runtime.evaluate', { expression: '1 + 1' },
               common.mustSucceed(({ result }) => {
                 assert.strictEqual(result.value, 2);
               }));
  Atomics.store(state, 0, 2);
}

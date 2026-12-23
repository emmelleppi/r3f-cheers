import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let AudioManager;
let contexts;
let decodeGate;
const realFetch = globalThis.fetch;

class FakeParam {
  value = 1;
  events = [];
  setValueAtTime(value, time) {
    this.value = value;
    this.events.push(['set', value, time]);
  }
  linearRampToValueAtTime(value, time) {
    this.events.push(['ramp', value, time]);
  }
  setTargetAtTime() {}
  cancelScheduledValues() {
    this.value = -1; // a cancelled ramp no longer reports the audible value
  }
}

class FakeContext {
  state = 'suspended';
  currentTime = 2;
  destination = {};
  constructor() {
    contexts.push(this);
  }
  async resume() {
    if (this.blocked) throw new Error('NotAllowedError');
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  async close() {}
  createGain() {
    return { gain: new FakeParam(), connect() {}, disconnect() {} };
  }
  createBufferSource() {
    this.source = {
      loopStart: 0,
      loopEnd: 0,
      playbackRate: { value: 1 },
      connect() {},
      start: (...args) => {
        this.started = args;
      },
      stop() {},
    };
    return this.source;
  }
  async decodeAudioData() {
    await decodeGate;
    return { duration: 4 };
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  ({ AudioManager } = await vite.ssrLoadModule('/src/engine/audio/AudioManager.ts'));
});

after(async () => {
  await vite?.close();
});

beforeEach(() => {
  contexts = [];
  decodeGate = undefined;
  globalThis.window = Object.assign(new EventTarget(), { AudioContext: FakeContext });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.fetch = async () => new Response(new ArrayBuffer(8));
});

afterEach(() => {
  delete globalThis.window;
  delete globalThis.document;
  globalThis.fetch = realFetch;
});

describe('AudioManager', () => {
  it('unlocks once on the first gesture and decodes sounds fetched before it', async () => {
    const audio = new AudioManager();
    let unlocks = 0;
    audio.onUnlock.add(() => {
      unlocks++;
    });
    audio.attach();
    await audio.load('hit', '/hit.mp3');
    assert.equal(contexts.length, 0);

    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('keydown'));
    await settle();
    assert.equal(contexts.length, 1);
    assert.equal(unlocks, 1);
    assert.ok(audio.play('hit'));
    audio.dispose();
  });

  it('stays silent until unlock() when automatic unlocking is off', async () => {
    const audio = new AudioManager();
    audio.attach(false);
    window.dispatchEvent(new Event('pointerdown'));
    await settle();
    assert.equal(contexts.length, 0);
    await audio.unlock();
    assert.equal(audio.isUnlocked, true);
    audio.dispose();
  });

  it('retries on the next gesture when the browser refuses to resume', async () => {
    window.AudioContext = class extends FakeContext {
      blocked = true;
    };
    const audio = new AudioManager();
    audio.attach();
    window.dispatchEvent(new Event('pointerdown'));
    await settle();
    assert.equal(audio.isUnlocked, false);
    contexts[0].blocked = false;
    window.dispatchEvent(new Event('pointerdown'));
    await settle();
    assert.equal(audio.isUnlocked, true);
    audio.dispose();
  });

  it('resumes after a system interruption when the page becomes visible', async () => {
    const audio = new AudioManager();
    audio.attach();
    await audio.unlock();
    contexts[0].state = 'interrupted';
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    assert.equal(contexts[0].state, 'running');
    audio.dispose();
  });

  it('can unlock at touchend even when the initial resume is still pending', async () => {
    let release;
    window.AudioContext = class extends FakeContext {
      async resume() {
        if (!release)
          await new Promise((resolve) => {
            release = resolve;
          });
        await super.resume();
      }
    };
    const audio = new AudioManager();
    let starts = 0;
    audio.onUnlock.add(() => starts++);
    audio.attach();
    window.dispatchEvent(new Event('pointerdown'));
    await settle();
    assert.equal(starts, 0);
    window.dispatchEvent(new Event('touchend'));
    await settle();
    assert.equal(starts, 1);
    release();
    await settle();
    assert.equal(starts, 1);
    assert.equal(contexts.length, 1);
    audio.dispose();
  });

  it('recovers on a tap when returning to the page did not restore audio', async () => {
    const audio = new AudioManager();
    let starts = 0;
    audio.onUnlock.add(() => starts++);
    audio.attach();
    await audio.unlock();
    const context = contexts[0];
    context.state = 'interrupted';
    context.blocked = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    assert.equal(context.state, 'interrupted');
    context.blocked = false;
    window.dispatchEvent(new Event('pointerup'));
    await settle();
    assert.equal(context.state, 'running');
    assert.equal(starts, 1);
    audio.dispose();
    window.dispatchEvent(new Event('touchend'));
    window.dispatchEvent(new Event('click'));
    assert.equal(contexts.length, 1);
  });

  it('plays the loop region with a fade-in and fades out from the audible level', async () => {
    const audio = new AudioManager();
    await audio.unlock();
    await audio.load('bed', '/bed.mp3');
    const sound = audio.play('bed', {
      loop: true,
      loopStart: 0.5,
      loopEnd: 3.5,
      fadeInSec: 1,
      volume: 0.8,
    });
    assert.deepEqual([sound.source.loopStart, sound.source.loopEnd], [0.5, 3.5]);
    assert.deepEqual(contexts[0].started, [2, 0.5]);
    assert.deepEqual(sound.gain.gain.events, [
      ['set', 0, 2],
      ['ramp', 0.8, 3],
    ]);

    sound.gain.gain.value = 0.4; // halfway through the fade-in
    sound.stop(0.2);
    assert.deepEqual(sound.gain.gain.events[2], ['set', 0.4, 2]);
    audio.dispose();
  });

  it('drops sounds aborted or disposed while decoding', async () => {
    const audio = new AudioManager();
    await audio.unlock();
    let release;
    decodeGate = new Promise((resolve) => {
      release = resolve;
    });
    const abort = new AbortController();
    const aborted = audio.load('a', '/a.mp3', abort.signal);
    const orphan = audio.load('b', '/b.mp3');
    await settle();
    abort.abort();
    audio.dispose();
    release();
    await assert.rejects(aborted, { name: 'AbortError' });
    await orphan;
    await audio.unlock();
    assert.equal(audio.play('a'), null);
    assert.equal(audio.play('b'), null);
    audio.dispose();
  });
});

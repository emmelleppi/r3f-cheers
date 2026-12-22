import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let FallbackOverlay;

/** Just enough DOM to observe which element receives focus. */
class FakeElement {
  children = [];
  attributes = {};
  constructor(tag, doc) {
    this.tag = tag;
    this.doc = doc;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  appendChild(node) {
    this.children.push(node);
  }
  addEventListener() {}
  remove() {}
  focus() {
    if (this.tag === 'button' || this.tabIndex !== undefined) this.doc.activeElement = this;
  }
}

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  ({ FallbackOverlay } = await vite.ssrLoadModule('/src/engine/core/FallbackOverlay.ts'));
  const doc = { activeElement: null, getElementById: () => null };
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.body = new FakeElement('body', doc);
  globalThis.document = doc;
});

after(async () => {
  delete globalThis.document;
  await vite?.close();
});

describe('FallbackOverlay focus', () => {
  it('focuses the action when there is one, otherwise the dialog', () => {
    const overlay = new FallbackOverlay();
    overlay.show('device-lost');
    assert.equal(document.activeElement.tag, 'button');

    overlay.show('webgpu-required');
    assert.equal(document.activeElement.attributes.role, 'alertdialog');
    assert.equal(document.activeElement.tabIndex, -1);
    overlay.dispose();
  });

  it('shows the texts given to the engine for that failure only', async () => {
    const { Engine } = await vite.ssrLoadModule('/src/engine/core/Engine.ts');
    const fallbackContent = { 'device-lost': { title: 'Grafica interrotta' } };
    const engine = new Engine({ canvas: {}, backend: {}, fallbackContent });
    const titleOf = (reason) => {
      engine.reportFailure(reason, 'test');
      return document.body.children.at(-1).children[0].children[0].textContent;
    };
    assert.equal(titleOf('device-lost'), 'Grafica interrotta');
    assert.equal(titleOf('webgpu-required'), 'WebGPU is not available');
  });
});

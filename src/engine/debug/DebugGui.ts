import type { FolderApi, Pane } from 'tweakpane';
import type { LookValues } from './LookPreset';

/**
 * Lazy-loaded Tweakpane wrapper (?debug).
 * Dynamically imported so Tweakpane costs 0 KB in normal production sessions.
 */
export class DebugGui {
  private pane: Pane | null = null;

  /** Objects bound to scene controls, by scene name. Registered here, they are saved in look presets. */
  readonly sceneLooks: Record<string, LookValues> = {};

  async init(title = 'Look-Dev'): Promise<Pane> {
    if (this.pane) return this.pane;
    const { Pane: PaneCtor } = await import('tweakpane');
    this.pane = new PaneCtor({ title, expanded: true });
    return this.pane;
  }

  get instance(): Pane | null {
    return this.pane;
  }

  addFolder(title: string, expanded = true): FolderApi | null {
    if (!this.pane) return null;
    return this.pane.addFolder({ title, expanded });
  }

  download(filename: string, blob: Blob): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  pickFile(accept: string, onPick: (file: File) => void): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) onPick(file);
    });
    input.click();
  }

  dispose(): void {
    this.pane?.dispose();
    this.pane = null;
  }
}

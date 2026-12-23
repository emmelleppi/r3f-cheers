import { GlossyPrint } from './GlossyPrint';

type Setup = { output: OffscreenCanvas; resolution: number };

self.onmessage = ({ data: { output, resolution } }: MessageEvent<Setup>) => {
  const context = output.getContext('2d')!;
  const print = new GlossyPrint(output.width, output.height);
  self.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    context.putImageData(print.paint(data, resolution), 0, 0);
    self.postMessage(null);
  };
};

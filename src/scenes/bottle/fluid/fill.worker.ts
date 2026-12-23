import { fill, type Pour } from './fill';

self.onmessage = ({ data }: MessageEvent<Pour>) => {
  const result = fill(data);
  self.postMessage(result, { transfer: Object.values(result).map((array) => array.buffer) });
};

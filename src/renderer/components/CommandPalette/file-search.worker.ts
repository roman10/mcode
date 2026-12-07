import { rankFiles } from './file-ranking';

let paths: string[] = [];

self.onmessage = ({ data }: MessageEvent<string[] | string>) => {
  if (Array.isArray(data)) {
    paths = data;
  } else {
    self.postMessage(rankFiles(paths, data));
  }
};

import uFuzzy from '@leeoniya/ufuzzy';

const fuzzy = new uFuzzy({ intraMode: 1 });
export const FILE_RESULT_LIMIT = 50;

export interface FileMatch {
  index: number;
  ranges: number[] | null;
}

export function rankFiles(paths: string[], query: string): FileMatch[] {
  const indices = fuzzy.filter(paths, query);
  if (!indices?.length) return [];

  const info = fuzzy.info(indices, paths, query);
  return fuzzy.sort(info, paths, query).slice(0, FILE_RESULT_LIMIT).map((i) => ({
    index: info.idx[i],
    ranges: info.ranges[i] ?? null,
  }));
}

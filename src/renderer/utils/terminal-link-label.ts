import type { Terminal } from '@xterm/xterm';

export function terminalLinkLabel(term: Terminal, event: MouseEvent): string | undefined {
  const rect = term.element?.querySelector('.xterm-screen')?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return;
  const x = Math.floor((event.clientX - rect.left) * term.cols / rect.width);
  const y = Math.floor((event.clientY - rect.top) * term.rows / rect.height);
  if (x < 0 || x >= term.cols || y < 0 || y >= term.rows) return;
  const buffer = term.buffer.active;
  const line = buffer.getLine(buffer.viewportY + y);
  if (!line?.getCell(x)?.isUnderline()) return;
  let start = x;
  let end = x + 1;
  while (start > 0 && line.getCell(start - 1)?.isUnderline()) start--;
  while (end < term.cols && line.getCell(end)?.isUnderline()) end++;
  return line.translateToString(true, start, end).trim() || undefined;
}

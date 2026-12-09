import { parser } from '@lezer/markdown';
import { sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Codex handles document clicks inside its TUI. The terminal receives styled
// cells for the label, but the Markdown destination lives in the transcript.
export function resolveCodexLabel(messages: string[], label: string, cwd: string): string | null {
  const base = pathToFileURL(cwd.endsWith(sep) ? cwd : cwd + sep);
  const targets = new Set<string>();
  for (const message of messages) {
    if (!message.includes('](')) continue;
    parser.parse(message).iterate({
      enter(node) {
        if (node.name !== 'Link') return;
        const marks = node.node.getChildren('LinkMark');
        const url = node.node.getChild('URL');
        if (!url || marks.length < 2) return;
        // Strip only parser-identified formatting marks so literal punctuation
        // (including asterisks inside inline code) remains part of the label.
        let start = marks[0].to;
        const end = marks[1].from;
        let text = '';
        node.node.cursor().iterate(part => {
          if (part.to <= start || part.from >= end) return false;
          if (part.name === 'CodeMark' || part.name === 'EmphasisMark' || part.name === 'Escape') {
            text += message.slice(start, part.from);
            start = part.name === 'Escape' ? part.from + 1 : part.to;
          }
          return true;
        });
        text += message.slice(start, end);
        // A hard-wrapped label can occupy several terminal rows.
        if (!text.includes(label)) return;
        let target = message.slice(url.from, url.to).replace(/^<(.+)>$/, '$1')
          .replace(/\\([!-/:-@[-`{-~])/g, '$1');
        if (!/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith('//')) {
          try {
            const local = new URL(target, base);
            const path = fileURLToPath(local);
            target = local.search || local.hash ? local.href : path;
          } catch {
            return;
          }
        }
        targets.add(target);
      },
    });
  }
  return targets.size === 1 ? [...targets][0] : null;
}

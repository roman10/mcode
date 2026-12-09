// OSC 8 targets are supplied by terminal output. Restrict OS launches to
// web pages and local HTML previews, while allowing any target to be copied.
export function externalTerminalLink(target: string): URL | null {
  try {
    const url = target.startsWith('/') && !target.startsWith('//')
      ? new URL('file://' + target.split('/').map(encodeURIComponent).join('/'))
      : new URL(target);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url;
    if (url.protocol === 'file:' && !url.host && !url.pathname.startsWith('//') && !/%2f|%5c/i.test(url.pathname)
      && /\.html?$/i.test(decodeURIComponent(url.pathname))) return url;
  } catch {
    // Non-URL targets and malformed escapes can still be copied.
  }
  return null;
}

export function literalBody(text: string) {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const linked = escaped.replace(/https?:\/\/[^\s<>"']+/gi, (raw) => {
    const trailing = raw.match(/[),.!?;:]+$/)?.[0] ?? '';
    const url = trailing ? raw.slice(0, -trailing.length) : raw;
    return `<a href="${url}" rel="noopener noreferrer">${url}</a>${trailing}`;
  });
  return linked.replace(/\r\n?|\n/g, '<br>');
}

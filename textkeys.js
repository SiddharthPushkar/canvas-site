// The shortcuts for text: which key asks for what, and what that means for text that looks a certain way.

// Returns { kind, … } for a text shortcut, or null.
export function textKey(e) {
  if (!(e.ctrlKey || e.metaKey)) return null;
  const { code, shiftKey: shift, altKey: alt } = e;
  if (!alt && !shift) return { KeyB: { kind: 'bold' }, KeyI: { kind: 'italic' }, KeyU: { kind: 'line', line: 'underline' } }[code] ?? null;
  if (!alt) return { KeyX: { kind: 'line', line: 'line-through' }, Period: { kind: 'size', by: 1 }, Comma: { kind: 'size', by: -1 } }[code] ?? null;
  if (!shift) return { KeyL: { kind: 'align', to: 'left' }, KeyT: { kind: 'align', to: 'center' }, KeyR: { kind: 'align', to: 'right' } }[code] ?? null;
  return null;
}

// The CSS that does it. `looks` are the computed styles of all the texts: what they all have is taken away, otherwise all get it.
export function textChange(key, looks) {
  const all = (test) => looks.every(test);
  if (key.kind === 'bold') { const on = all((s) => Number(s.fontWeight) >= 600); return () => ({ 'font-weight': on ? '400' : '700' }); }
  if (key.kind === 'italic') { const on = all((s) => s.fontStyle === 'italic'); return () => ({ 'font-style': on ? 'normal' : 'italic' }); }
  if (key.kind === 'size') return (s) => ({ 'font-size': `${Math.max(1, Math.round(Number.parseFloat(s.fontSize)) + key.by)}px` });
  if (key.kind === 'line') {
    const on = all((s) => s.textDecorationLine.includes(key.line));
    return (s) => {
      const lines = s.textDecorationLine.split(' ').filter((l) => l !== 'none' && l !== key.line);
      return { 'text-decoration-line': [...lines, ...(on ? [] : [key.line])].join(' ') || 'none' };
    };
  }
  return () => ({ 'text-align': key.to });
}

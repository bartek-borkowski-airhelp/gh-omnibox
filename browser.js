// Differences between Firefox and Chrome in how address bar rows are shown.
const XML = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

// Chrome parses descriptions as XML, which also forbids control characters.
const escapeXml = s => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/[&<>"']/g, c => XML[c]);

// Returns (text, rows) => { first, suggestions }. `first` describes the row that Enter opens.
export function createPresenter(isFirefox) {
  if (isFirefox) {
    // Firefox shows plain text, and updates the first row one keystroke late, so its text stays fixed.
    return (text, rows) => ({
      first: "Enter opens the top match",
      suggestions: rows.map(({ content, label }) => ({ content, description: label })),
    });
  }
  return (text, [top, ...rest]) => ({
    first: top ? `<match>${escapeXml(top.label)}</match>` : text.trim() ? "No match. Enter opens GitHub" : "Type a repository name",
    suggestions: rest.map(({ content, label }) => ({ content, description: escapeXml(label) })),
  });
}

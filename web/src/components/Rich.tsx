/** Renders **bold** markers as <strong> without parsing HTML (text is user/AI supplied). */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*.+?\*\*)/g).map((part, i) =>
        part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>,
      )}
    </>
  );
}

export const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1");

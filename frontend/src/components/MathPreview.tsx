import React, { useMemo } from "react";
import katex from "katex";

interface Props {
  latex: string;
  display?: boolean;
  onClick?: () => void;
  title?: string;
}

export const MathPreview: React.FC<Props> = ({ latex, display = false, onClick, title }) => {
  const rendered = useMemo(() => {
    try {
      return {
        ok: true,
        html: katex.renderToString(latex || "", {
          displayMode: display,
          throwOnError: false,
          strict: false,
        }),
      };
    } catch {
      return { ok: false, html: "" };
    }
  }, [latex, display]);

  if (!rendered.ok) {
    return (
      <span className="math-chip" onClick={onClick} title={title || "Bấm để sửa công thức"}>
        <code>{latex}</code>
      </span>
    );
  }

  return (
    <span
      className="math-chip"
      onClick={onClick}
      title={title || "Bấm để sửa công thức"}
      style={display ? { display: "block", textAlign: "center", margin: "6px 0" } : undefined}
      dangerouslySetInnerHTML={{ __html: rendered.html }}
    />
  );
};

import React, { useEffect, useRef, useState } from "react";
import "mathlive";
import { MathPreview } from "./MathPreview";

interface Props {
  initialLatex: string;
  initialDisplay: boolean;
  onSave: (latex: string, display: boolean) => void;
  onClose: () => void;
}

export const MathEditModal: React.FC<Props> = ({
  initialLatex,
  initialDisplay,
  onSave,
  onClose,
}) => {
  const [latex, setLatex] = useState(initialLatex);
  const [display, setDisplay] = useState(initialDisplay);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const fieldRef = useRef<any>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = "";
    const mf = document.createElement("math-field") as any;
    mf.value = initialLatex;
    mf.style.width = "100%";
    mf.style.padding = "8px";
    mf.style.border = "1px solid #d1d5db";
    mf.style.borderRadius = "4px";
    mf.style.fontSize = "18px";
    mf.style.background = "#ffffff";
    const onInput = () => {
      setLatex(mf.value || "");
    };
    mf.addEventListener("input", onInput);
    host.appendChild(mf);
    fieldRef.current = mf;
    return () => {
      mf.removeEventListener("input", onInput);
    };
  }, [initialLatex]);

  const handleRawChange = (val: string) => {
    setLatex(val);
    if (fieldRef.current && fieldRef.current.value !== val) {
      fieldRef.current.value = val;
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Sửa công thức toán">
      <div className="modal-box">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Sửa công thức toán</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Đóng
          </button>
        </div>

        <div className="form-group">
          <label>Trình soạn công thức trực quan (MathLive)</label>
          <div ref={hostRef} />
        </div>

        <div className="form-group">
          <label htmlFor="raw-latex-input">Mã LaTeX (có thể sửa trực tiếp)</label>
          <input
            id="raw-latex-input"
            className="input"
            value={latex}
            onChange={(e) => handleRawChange(e.target.value)}
            style={{ fontFamily: "monospace" }}
          />
        </div>

        <div className="form-group">
          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={display}
              onChange={(e) => setDisplay(e.target.checked)}
            />
            Công thức đứng riêng một dòng (căn giữa trong Word)
          </label>
        </div>

        <div className="form-group">
          <label>Xem trước</label>
          <div style={{ padding: 10, border: "1px solid #e5e7eb", borderRadius: 4, background: "#f9fafb" }}>
            <MathPreview latex={latex} display={display} />
          </div>
        </div>

        <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onSave(latex.trim(), display)}
          >
            Lưu công thức
          </button>
        </div>
      </div>
    </div>
  );
};

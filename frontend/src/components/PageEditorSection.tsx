import React, { useEffect, useRef, useState } from "react";
import {
  apiFetch,
  ApiError,
  AssetInfo,
  Block,
  PageIR,
  Run,
  statusLabel,
} from "../api/client";
import { MathEditModal } from "./MathEditModal";
import { MathPreview } from "./MathPreview";

interface Props {
  jobId: string;
  pageIndex: number;
  pageStatus: string;
  zoom: number;
  onlyReview: boolean;
  onStatusChanged?: () => void;
}

interface PageDetailResp {
  page: {
    id: string;
    page_index: number;
    width: number;
    height: number;
    status: string;
    review_count: number;
    image_url: string | null;
    orig_image_url: string | null;
  };
  ir: PageIR | null;
  ir_version: number;
  assets: Record<string, AssetInfo>;
  can_edit: boolean;
}

interface EditingMathTarget {
  blockId: string;
  choiceIdx: number | null;
  runIdx: number;
  latex: string;
  display: boolean;
}

function parseTableToGrid(html: string): string[][] {
  try {
    const doc = new DOMParser().parseFromString(html || "<table></table>", "text/html");
    const rows = Array.from(doc.querySelectorAll("tr"));
    return rows.map((tr) =>
      Array.from(tr.querySelectorAll("th,td")).map((cell) => cell.textContent || "")
    );
  } catch {
    return [[""]];
  }
}

function gridToTableHtml(grid: string[][]): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (grid.length === 0) return "<table></table>";
  const [head, ...rest] = grid;
  const headHtml = `<thead><tr>${head.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>`;
  const bodyHtml =
    rest.length > 0
      ? `<tbody>${rest
          .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody>`
      : "";
  return `<table>${headHtml}${bodyHtml}</table>`;
}

export const PageEditorSection: React.FC<Props> = ({
  jobId,
  pageIndex,
  pageStatus,
  zoom,
  onlyReview,
  onStatusChanged,
}) => {
  const [pageInfo, setPageInfo] = useState<PageDetailResp["page"] | null>(null);
  const [ir, setIr] = useState<PageIR | null>(null);
  const [undoStack, setUndoStack] = useState<PageIR[]>([]);
  const [assets, setAssets] = useState<Record<string, AssetInfo>>({});
  const [canEdit, setCanEdit] = useState(false);

  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState("");
  const [error, setError] = useState("");
  const [mathTarget, setMathTarget] = useState<EditingMathTarget | null>(null);
  const [rereadModal, setRereadModal] = useState<{ blockId: string; proposed: Block; model: string } | null>(null);
  const [busyBlockId, setBusyBlockId] = useState<string | null>(null);
  const [recropBlockId, setRecropBlockId] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const blockRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const saveTimerRef = useRef<number | null>(null);

  const isReady = pageStatus === "completed" || pageStatus === "needs_review";

  useEffect(() => {
    if (!isReady) return;
    let active = true;
    apiFetch<PageDetailResp>(`/api/jobs/${jobId}/pages/${pageIndex}`)
      .then((res) => {
        if (!active) return;
        setPageInfo(res.page);
        setIr(res.ir);
        setAssets(res.assets || {});
        setCanEdit(res.can_edit);
        setError("");
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : "Không tải được dữ liệu trang.");
      });
    return () => {
      active = false;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [jobId, pageIndex, isReady]);

  const persistIr = async (nextIr: PageIR) => {
    if (!canEdit) return;
    setSaveState("Đang lưu...");
    try {
      await apiFetch(`/api/jobs/${jobId}/pages/${pageIndex}/ir`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextIr),
      });
      const hhmm = new Intl.DateTimeFormat("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date());
      setSaveState(`Đã lưu lúc ${hhmm}`);
      if (onStatusChanged) onStatusChanged();
    } catch (err) {
      setSaveState("Lưu thất bại");
      setError(err instanceof ApiError ? err.message : "Không thể lưu thay đổi.");
    }
  };

  const applyIrChange = (updater: (prev: PageIR) => PageIR, immediate = false) => {
    setIr((prev) => {
      if (!prev) return prev;
      setUndoStack((st) => [...st.slice(-19), prev]);
      const next = updater(structuredClone(prev));
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (immediate) {
        persistIr(next);
      } else {
        saveTimerRef.current = window.setTimeout(() => persistIr(next), 900);
      }
      return next;
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((st) => st.slice(0, -1));
    setIr(prev);
    persistIr(prev);
  };

  const focusBlock = (blockId: string, scrollRight = false) => {
    setSelectedBlockId(blockId);
    if (scrollRight) {
      const el = blockRefs.current[blockId];
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const handleReread = async (blockId: string) => {
    setBusyBlockId(blockId);
    setError("");
    try {
      const res = await apiFetch<{ block_id: string; model: string; proposed: Block }>(
        `/api/jobs/${jobId}/pages/${pageIndex}/blocks/${blockId}/reread`,
        { method: "POST" }
      );
      setRereadModal({ blockId, proposed: res.proposed, model: res.model });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể đọc lại phần này.");
    } finally {
      setBusyBlockId(null);
    }
  };

  const handleRecropSubmit = async (blockId: string, bbox: [number, number, number, number]) => {
    setBusyBlockId(blockId);
    setError("");
    try {
      const res = await apiFetch<{ asset: AssetInfo; ir: PageIR }>(
        `/api/jobs/${jobId}/pages/${pageIndex}/blocks/${blockId}/recrop`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bbox }),
        }
      );
      setAssets((prev) => ({ ...prev, [res.asset.id]: res.asset }));
      setIr(res.ir);
      if (onStatusChanged) onStatusChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể cắt lại vùng hình.");
    } finally {
      setBusyBlockId(null);
      setRecropBlockId(null);
    }
  };

  const getRelPoint = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!recropBlockId) return;
    e.preventDefault();
    const pt = getRelPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!recropBlockId || !dragStart) return;
    const pt = getRelPoint(e);
    if (pt) setDragCurrent(pt);
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!recropBlockId || !dragStart) return;
    const pt = getRelPoint(e) || dragCurrent || dragStart;
    const x0 = Math.min(dragStart.x, pt.x);
    const y0 = Math.min(dragStart.y, pt.y);
    const x1 = Math.max(dragStart.x, pt.x);
    const y1 = Math.max(dragStart.y, pt.y);
    setDragStart(null);
    setDragCurrent(null);
    if (x1 - x0 >= 0.02 && y1 - y0 >= 0.02) {
      handleRecropSubmit(recropBlockId, [x0, y0, x1, y1]);
    }
  };

  const handleRedraw = async (blockId: string) => {
    setBusyBlockId(blockId);
    setError("");
    try {
      const res = await apiFetch<{ asset: AssetInfo; ir: PageIR }>(
        `/api/jobs/${jobId}/pages/${pageIndex}/blocks/${blockId}/redraw`,
        { method: "POST" }
      );
      setAssets((prev) => ({ ...prev, [res.asset.id]: res.asset }));
      setIr(res.ir);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể vẽ lại hình.");
    } finally {
      setBusyBlockId(null);
    }
  };

  const handleFigureDecision = async (blockId: string, decision: "keep_original" | "use_redraw") => {
    setBusyBlockId(blockId);
    setError("");
    try {
      const res = await apiFetch<{ ir: PageIR }>(
        `/api/jobs/${jobId}/pages/${pageIndex}/blocks/${blockId}/figure-decision`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        }
      );
      setIr(res.ir);
      if (onStatusChanged) onStatusChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể lưu lựa chọn hình.");
    } finally {
      setBusyBlockId(null);
    }
  };

  const reviewCount = ir ? ir.blocks.filter((b) => b.needs_review).length : 0;
  const visibleBlocks = ir
    ? onlyReview
      ? ir.blocks.filter((b) => b.needs_review)
      : ir.blocks
    : [];

  const renderRunsEditor = (block: Block, runs: Run[], choiceIdx: number | null) => (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
      {runs.map((run, rIdx) =>
        run.t === "text" ? (
          <input
            key={rIdx}
            className="input"
            style={{ width: "auto", minWidth: 160, flex: "1 1 200px", padding: "4px 8px" }}
            disabled={!canEdit}
            value={run.s}
            onChange={(e) => {
              const val = e.target.value;
              applyIrChange((draft) => {
                const target = draft.blocks.find((b) => b.id === block.id);
                if (!target) return draft;
                const arr = choiceIdx === null ? target.runs : target.choices[choiceIdx].runs;
                const r = arr[rIdx];
                if (r && r.t === "text") r.s = val;
                return draft;
              });
            }}
          />
        ) : (
          <MathPreview
            key={rIdx}
            latex={run.latex}
            display={run.display}
            onClick={() => {
              if (!canEdit) return;
              setMathTarget({
                blockId: block.id,
                choiceIdx,
                runIdx: rIdx,
                latex: run.latex,
                display: run.display,
              });
            }}
          />
        )
      )}
    </div>
  );

  return (
    <section
      id={`page-section-${pageIndex}`}
      className="card"
      style={{ padding: 14, marginBottom: 18 }}
    >
      <div className="row-between" style={{ marginBottom: 10 }}>
        <div className="row">
          <h2 style={{ margin: 0 }}>Trang {pageIndex + 1}</h2>
          <span className={`badge badge-${pageStatus}`}>{statusLabel(pageStatus)}</span>
          {reviewCount > 0 && (
            <span className="muted">({reviewCount} chỗ cần xem lại)</span>
          )}
        </div>
        {canEdit && isReady && (
          <div className="row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
            >
              Hoàn tác
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => ir && persistIr(ir)}
            >
              Lưu trang {pageIndex + 1}
            </button>
            {saveState && <span className="muted">{saveState}</span>}
          </div>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {!isReady ? (
        <p className="muted" style={{ margin: "6px 0" }}>
          Trang {pageIndex + 1} hiện đang ở trạng thái: <strong>{statusLabel(pageStatus)}</strong>. Khi đọc xong nội dung sẽ tự động hiện tại đây.
        </p>
      ) : (
        <div className="editor-split">
          <div className="editor-pane" style={{ maxHeight: "82vh" }}>
            <div className="row-between" style={{ marginBottom: 8 }}>
              <strong>Ảnh gốc trang {pageIndex + 1}</strong>
              <span className="muted">
                {recropBlockId
                  ? "Giữ chuột trái kéo khung mới quanh hình"
                  : "Bấm vào vùng trên ảnh để nhảy tới khối tương ứng"}
              </span>
            </div>
            {recropBlockId && (
              <div className="alert alert-info row-between" style={{ padding: "8px 10px", marginBottom: 8 }}>
                <span>Đang chọn lại vùng cắt hình: hãy kéo chuột trên ảnh bên dưới để khoanh trọn hình vẽ.</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setRecropBlockId(null);
                    setDragStart(null);
                    setDragCurrent(null);
                  }}
                >
                  Huỷ
                </button>
              </div>
            )}
            {pageInfo?.image_url ? (
              <div style={{ overflow: "auto" }}>
                <div
                  ref={stageRef}
                  className="page-image-stage"
                  style={{
                    width: `${zoom}%`,
                    cursor: recropBlockId ? "crosshair" : "default",
                    userSelect: recropBlockId ? "none" : "auto",
                  }}
                  onPointerDown={handleStagePointerDown}
                  onPointerMove={handleStagePointerMove}
                  onPointerUp={handleStagePointerUp}
                >
                  <img
                    src={pageInfo.image_url}
                    alt={`Ảnh gốc trang ${pageIndex + 1}`}
                    draggable={false}
                  />
                  {ir?.blocks.map((b) => (
                    <div
                      key={b.id}
                      className={`bbox-overlay ${b.needs_review ? "needs-review" : ""} ${
                        selectedBlockId === b.id ? "selected" : ""
                      }`}
                      style={{
                        left: `${b.bbox[0] * 100}%`,
                        top: `${b.bbox[1] * 100}%`,
                        width: `${Math.max(1, (b.bbox[2] - b.bbox[0]) * 100)}%`,
                        height: `${Math.max(1, (b.bbox[3] - b.bbox[1]) * 100)}%`,
                        pointerEvents: recropBlockId ? "none" : "auto",
                      }}
                      title={b.needs_review ? b.review_reason || "Cần xem lại" : b.id}
                      onClick={() => focusBlock(b.id, true)}
                    />
                  ))}
                  {dragStart && dragCurrent && (
                    <div
                      style={{
                        position: "absolute",
                        left: `${Math.min(dragStart.x, dragCurrent.x) * 100}%`,
                        top: `${Math.min(dragStart.y, dragCurrent.y) * 100}%`,
                        width: `${Math.abs(dragCurrent.x - dragStart.x) * 100}%`,
                        height: `${Math.abs(dragCurrent.y - dragStart.y) * 100}%`,
                        border: "2px dashed #1d4ed8",
                        background: "rgba(29, 78, 216, 0.18)",
                        pointerEvents: "none",
                        zIndex: 10,
                      }}
                    />
                  )}
                </div>
              </div>
            ) : (
              <p className="muted">Đang tải ảnh trang...</p>
            )}
          </div>

          <div className="editor-pane" style={{ maxHeight: "82vh" }}>
            <div className="row-between" style={{ marginBottom: 8 }}>
              <strong>Bản dựng lại trang {pageIndex + 1}</strong>
              <span className="muted">Bấm vào công thức để mở hộp sửa MathLive</span>
            </div>

            {!ir ? (
              <p className="muted">Đang tải nội dung trang...</p>
            ) : visibleBlocks.length === 0 ? (
              <p className="muted">Không còn mục nào cần xem lại trên trang này.</p>
            ) : (
              visibleBlocks.map((block) => (
                <div
                  key={block.id}
                  ref={(el) => {
                    blockRefs.current[block.id] = el;
                  }}
                  className={`block-card ${block.needs_review ? "needs-review" : ""} ${
                    selectedBlockId === block.id ? "selected" : ""
                  }`}
                  onClick={() => focusBlock(block.id, false)}
                >
                  <div className="row-between" style={{ marginBottom: 8 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="muted" style={{ fontWeight: 600 }}>
                        [{block.type}]
                      </span>
                      {block.needs_review && (
                        <span className="badge badge-needs_review">
                          {block.review_reason || "Máy chưa đọc chắc phần này, thầy/cô xem lại giúp"}
                        </span>
                      )}
                    </div>
                    {canEdit && (
                      <div className="row" style={{ gap: 6 }}>
                        {block.needs_review && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              applyIrChange((draft) => {
                                const t = draft.blocks.find((b) => b.id === block.id);
                                if (t) {
                                  t.needs_review = false;
                                  t.review_reason = null;
                                }
                                return draft;
                              }, true);
                            }}
                          >
                            Đã soát xong
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busyBlockId === block.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleReread(block.id);
                          }}
                        >
                          {busyBlockId === block.id ? "Đang đọc..." : "Đọc lại phần này"}
                        </button>
                      </div>
                    )}
                  </div>

                  {block.runs.length > 0 && renderRunsEditor(block, block.runs, null)}

                  {block.choices.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      {block.choices.map((ch, cIdx) => (
                        <div key={cIdx} className="row" style={{ marginBottom: 6 }}>
                          <strong style={{ minWidth: 28 }}>{ch.label}</strong>
                          <div style={{ flex: 1 }}>{renderRunsEditor(block, ch.runs, cIdx)}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {block.table_html && (
                    <div className="table-wrap" style={{ marginTop: 8 }}>
                      {(() => {
                        const grid = parseTableToGrid(block.table_html);
                        return (
                          <table className="data-table">
                            <tbody>
                              {grid.map((row, rIdx) => (
                                <tr key={rIdx}>
                                  {row.map((cell, cIdx) => (
                                    <td key={cIdx} style={{ padding: 4 }}>
                                      <input
                                        className="input"
                                        style={{ padding: "4px 6px" }}
                                        disabled={!canEdit}
                                        value={cell}
                                        onChange={(e) => {
                                          const nextGrid = grid.map((r) => [...r]);
                                          nextGrid[rIdx][cIdx] = e.target.value;
                                          const html = gridToTableHtml(nextGrid);
                                          applyIrChange((draft) => {
                                            const t = draft.blocks.find((b) => b.id === block.id);
                                            if (t) t.table_html = html;
                                            return draft;
                                          });
                                        }}
                                      />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        );
                      })()}
                    </div>
                  )}

                  {block.type === "figure" && block.figure && (
                    <div style={{ marginTop: 8 }}>
                      <div className="row" style={{ alignItems: "flex-start" }}>
                        {block.figure.asset_id && assets[block.figure.asset_id] && (
                          <div style={{ flex: 1, minWidth: 160 }}>
                            <div className="muted" style={{ marginBottom: 4 }}>Hình cắt từ bản gốc</div>
                            <img
                              src={assets[block.figure.asset_id].url}
                              alt="Hình cắt từ gốc"
                              style={{ maxWidth: "100%", border: "1px solid #d1d5db" }}
                            />
                          </div>
                        )}
                        {block.figure.redraw_asset_id && assets[block.figure.redraw_asset_id] && (
                          <div style={{ flex: 1, minWidth: 160 }}>
                            <div className="muted" style={{ marginBottom: 4 }}>
                              Hình vẽ lại ({block.figure.redraw_status === "approved" ? "Đã chọn" : "Chờ duyệt"})
                            </div>
                            <img
                              src={assets[block.figure.redraw_asset_id].url}
                              alt="Hình vẽ lại"
                              style={{ maxWidth: "100%", border: "1px solid #1d4ed8" }}
                            />
                          </div>
                        )}
                      </div>
                      {canEdit && (
                        <div className="row" style={{ marginTop: 8 }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${recropBlockId === block.id ? "btn-primary" : ""}`}
                            disabled={busyBlockId === block.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedBlockId(block.id);
                              setRecropBlockId(recropBlockId === block.id ? null : block.id);
                            }}
                          >
                            {recropBlockId === block.id ? "Đang chọn vùng cắt..." : "Chọn lại vùng cắt"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busyBlockId === block.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRedraw(block.id);
                            }}
                          >
                            {busyBlockId === block.id ? "Đang vẽ lại..." : "Vẽ lại hình"}
                          </button>
                          {block.figure.redraw_asset_id && (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={busyBlockId === block.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleFigureDecision(block.id, "use_redraw");
                                }}
                              >
                                Dùng hình vẽ lại
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={busyBlockId === block.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleFigureDecision(block.id, "keep_original");
                                }}
                              >
                                Giữ hình gốc
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {mathTarget && (
        <MathEditModal
          initialLatex={mathTarget.latex}
          initialDisplay={mathTarget.display}
          onClose={() => setMathTarget(null)}
          onSave={(newLatex, newDisplay) => {
            applyIrChange((draft) => {
              const target = draft.blocks.find((b) => b.id === mathTarget.blockId);
              if (!target) return draft;
              const arr =
                mathTarget.choiceIdx === null
                  ? target.runs
                  : target.choices[mathTarget.choiceIdx].runs;
              const r = arr[mathTarget.runIdx];
              if (r && r.t === "math") {
                r.latex = newLatex;
                r.display = newDisplay;
              }
              return draft;
            }, true);
            setMathTarget(null);
          }}
        />
      )}

      {rereadModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-box">
            <h2 style={{ marginTop: 0 }}>Kết quả đọc lại phần đã chọn</h2>
            <p className="muted">
              Thầy/cô so sánh bản mới với bản hiện tại rồi chọn giữ bản cũ hay lấy bản mới.
            </p>
            <div style={{ padding: 12, border: "1px solid #d1d5db", borderRadius: 4, background: "#f9fafb", marginBottom: 14 }}>
              {rereadModal.proposed.runs.map((r, i) =>
                r.t === "text" ? (
                  <span key={i}>{r.s}</span>
                ) : (
                  <MathPreview key={i} latex={r.latex} display={r.display} />
                )
              )}
            </div>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" onClick={() => setRereadModal(null)}>
                Giữ bản cũ
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  applyIrChange((draft) => {
                    const idx = draft.blocks.findIndex((b) => b.id === rereadModal.blockId);
                    if (idx !== -1) {
                      draft.blocks[idx] = {
                        ...rereadModal.proposed,
                        id: draft.blocks[idx].id,
                        bbox: draft.blocks[idx].bbox,
                      };
                    }
                    return draft;
                  }, true);
                  setRereadModal(null);
                }}
              >
                Lấy bản mới
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

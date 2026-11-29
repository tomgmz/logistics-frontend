"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBodyScrollLock } from "@/hooks/useBodyScrollLock";
import { FieldError, errorBorder } from "@/components/ui/FieldError";

/**
 * Render into <body>, not where the modal is declared. A modal declared inside
 * the header (the notification bell's "Mark all as read") was trapped in the
 * header's stacking context, so its z-index lost to the full-screen
 * notifications sheet on mobile, which is itself portaled to <body>.
 */
const noopSubscribe = () => () => {};

export function BodyPortal({ children }: { children: ReactNode }) {
  // false on the server, true in the browser — without a setState-in-effect.
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  return mounted ? createPortal(children, document.body) : null;
}

export interface ReusableModalProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Only the confirm button (a notice with one way out). Esc/backdrop still call onCancel. */
  hideCancel?: boolean;
  onConfirm?: () => void;
  onCancel?: () => void;
  disableBackdropClose?: boolean;
  /** Stacking layer; raise it when opening over a pop-up that sits above z-[70]. */
  zClassName?: string;
  /** Extra content under the description (e.g. a list of warnings). */
  children?: ReactNode;
}

const backdropVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1 },
  exit: { opacity: 0 },
};

const modalVariants = {
  hidden: { opacity: 0, scale: 0.93, y: 16 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: {
      type: "spring" as const,
      stiffness: 320,
      damping: 28,
    },
  },
  exit: {
    opacity: 0,
    scale: 0.95,
    y: 8,
    transition: {
      duration: 0.16,
      ease: "easeIn" as const,
    },
  },
};

const sheetVariants = {
  hidden: { opacity: 0, y: "100%" },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      type: "spring" as const,
      stiffness: 300,
      damping: 32,
    },
  },
  exit: {
    opacity: 0,
    y: "100%",
    transition: {
      duration: 0.2,
      ease: "easeIn" as const,
    },
  },
};

export default function ReusableModal({
  open,
  title,
  description,
  confirmLabel = "Yes",
  cancelLabel = "No",
  hideCancel = false,
  onConfirm,
  onCancel,
  disableBackdropClose = false,
  zClassName = "z-[70]",
  children,
}: ReusableModalProps) {
  useEffect(() => {
    if (!open) return;

    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel?.();
    };

    window.addEventListener("keydown", handler);

    return () => window.removeEventListener("keydown", handler);
  }, [open, onCancel]);

  useBodyScrollLock(open);

  const isMobile =
    typeof window !== "undefined" && window.innerWidth < 640;

  return (
    <BodyPortal>
    <AnimatePresence>
      {open && (
        <motion.div
          key="modal-backdrop"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          transition={{ duration: 0.2 }}
          onClick={disableBackdropClose ? undefined : onCancel}
          aria-modal="true"
          role="dialog"
          aria-labelledby="modal-title"
          aria-describedby={
            description ? "modal-description" : undefined
          }
          className={`fixed inset-0 ${zClassName} flex items-end justify-center sm:items-center sm:p-4`}
          style={{
            backgroundColor: "rgba(0,0,0,0.55)",
            backdropFilter: "",
          }}
        >
          <motion.div
            key="modal-card"
            variants={isMobile ? sheetVariants : modalVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={(e) => e.stopPropagation()}
            className="relative flex flex-col w-full max-h-[90dvh] rounded-t-[18px] sm:rounded-[20px] max-w-full sm:max-w-[420px] md:max-w-[480px]"
            style={{ backgroundColor: "#424242" }}
          >
            <div
              className="shrink-0 flex justify-center pt-2.5 pb-1 sm:hidden"
              aria-hidden
            >
              <div className="w-8 h-[3px] rounded-full bg-white/25" />
            </div>

            {/* Only the content scrolls; the buttons below stay in view. */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 sm:px-7 pt-4 sm:pt-5 pb-3">
              <h2
                id="modal-title"
                className="m-0 text-white break-words"
                style={{
                  fontFamily: "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif",
                  fontWeight: 700,
                  fontSize: "clamp(15px, 3.5vw, 20px)",
                  lineHeight: "1.25",
                  letterSpacing: "0.02em",
                }}
              >
                {title}
              </h2>

              {description && (
                <p
                  id="modal-description"
                  className="mt-2 m-0 text-white/75 break-words whitespace-pre-line"
                  style={{
                    fontFamily: "var(--font-alegreya), 'Alegreya Sans', sans-serif",
                    fontWeight: 400,
                    fontSize: "clamp(12px, 2.8vw, 15px)",
                    lineHeight: "1.55",
                  }}
                >
                  {description}
                </p>
              )}
              {children}
            </div>

            <div className="shrink-0 flex flex-col-reverse gap-2 px-5 pt-2 pb-7 sm:flex-row sm:justify-end sm:px-7 sm:pb-5 sm:pt-1">
              {!hideCancel && <motion.button
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                onClick={onCancel}
                className="flex items-center justify-center rounded-[8px] text-white cursor-pointer select-none w-full h-[44px] sm:w-[88px] sm:h-[40px]"
                style={{
                  border: "1px solid #818181",
                  background: "transparent",
                  fontFamily: "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif",
                  fontWeight: 400,
                  fontSize: "clamp(13px, 2.5vw, 15px)",
                }}
              >
                {cancelLabel}
              </motion.button>}

              <motion.button
                whileHover={{
                  scale: 1.03,
                  backgroundColor: "rgba(255,255,255,0.18)",
                }}
                whileTap={{ scale: 0.96 }}
                onClick={onConfirm}
                className="flex items-center justify-center rounded-[8px] text-white cursor-pointer select-none whitespace-nowrap w-full h-[44px] sm:w-auto sm:min-w-[88px] sm:px-4 sm:h-[40px]"
                style={{
                  backgroundColor: "rgba(255,255,255,0.10)",
                  border: "none",
                  fontFamily: "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif",
                  fontWeight: 400,
                  fontSize: "clamp(13px, 2.5vw, 15px)",
                }}
              >
                {confirmLabel}
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </BodyPortal>
  );
}

export interface RemarksModalProps {
  open: boolean;
  title: string;
  description?: string;
  remarksLabel?: string;
  remarksPlaceholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: (remarks: string) => void;
  onCancel?: () => void;
  disableBackdropClose?: boolean;
  busy?: boolean;
  /** Extra fields shown above the remarks box (e.g. a reason picker). */
  children?: ReactNode;
  /** Keeps Confirm disabled until those extra fields are filled in. */
  confirmDisabled?: boolean;
  /** 'danger' (red, the default) for reject/cancel; 'approve' (blue) for approvals. */
  tone?: "danger" | "approve";
  /** Pre-fills the remarks when the modal mounts (still editable); mount it when opening. */
  initialRemarks?: string;
  /** Fewest characters the remarks need. Too short on Confirm: the message shows under the box, red outline. */
  minRemarks?: number;
  /** That message (default: "Write at least N characters."). */
  minRemarksMessage?: string;
}

// Confirm button and focus colours per tone, from the fixed palette.
const REMARKS_TONE = {
  danger:  { rgb: "246,38,38",  solid: "#f62626", focus: "focus:border-red-400/50" },
  approve: { rgb: "77,249,237", solid: "#4df9ed", focus: "focus:border-[#4df9ed]/50" },
} as const;

export function RemarksModal({
  open,
  title,
  description,
  remarksLabel = "Remarks",
  remarksPlaceholder = "Provide a reason…",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  disableBackdropClose = false,
  busy = false,
  children,
  confirmDisabled = false,
  tone = "danger",
  initialRemarks,
  minRemarks = 0,
  minRemarksMessage,
}: RemarksModalProps) {
  const toneStyle = REMARKS_TONE[tone];
  // Seeded when the modal mounts; a caller with a draft mounts it fresh.
  const [remarks, setRemarks] = useState(initialRemarks ?? "");
  // Confirm pressed with too short remarks: the message shows under the box, live.
  const [tried, setTried] = useState(false);
  const tooShort = remarks.trim().length < minRemarks;
  const remarksError = tried && tooShort
    ? minRemarksMessage ?? `Write at least ${minRemarks} characters.`
    : undefined;

  const handleCancel = () => {
    setRemarks("");
    setTried(false);
    setAskDiscard(false);
    onCancel?.();
  };

  // Remarks typed and then Cancel / Esc / backdrop: "Discard your remarks?"
  // first (user 2026-11-27). This pop-up is itself the decision's confirmation.
  const [askDiscard, setAskDiscard] = useState(false);
  const remarksDirty = !!remarks.trim() && remarks.trim() !== (initialRemarks ?? "").trim();
  const requestCancel = () => {
    if (busy) return;
    if (remarksDirty) setAskDiscard(true);
    else handleCancel();
  };

  const handleConfirm = () => {
    const trimmed = remarks.trim();

    if (!trimmed || confirmDisabled) return;
    if (trimmed.length < minRemarks) { setTried(true); return; }

    onConfirm?.(trimmed);
    setRemarks("");
    setTried(false);
  };

  useEffect(() => {
    if (!open) return;

    const handler = (e: KeyboardEvent) => {
      // The discard question handles its own Esc.
      if (e.key === "Escape" && !busy && !askDiscard) {
        requestCancel();
      }
    };

    window.addEventListener("keydown", handler);

    return () => window.removeEventListener("keydown", handler);
  });

  useBodyScrollLock(open);

  const isMobile =
    typeof window !== "undefined" && window.innerWidth < 640;

  const trimmed = remarks.trim();
  const canConfirm = !!trimmed && !confirmDisabled;

  return (
    <>
    <BodyPortal>
    <AnimatePresence>
      {open && (
        <motion.div
          key="remarks-backdrop"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          transition={{ duration: 0.2 }}
          onClick={
            disableBackdropClose || busy
              ? undefined
              : requestCancel
          }
          aria-modal="true"
          role="dialog"
          aria-labelledby="remarks-modal-title"
          className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
          style={{ backgroundColor: "rgba(0,0,0,0.55)" }}
        >
          <motion.div
            key="remarks-card"
            variants={isMobile ? sheetVariants : modalVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={(e) => e.stopPropagation()}
            className="relative flex flex-col w-full max-h-[90dvh] rounded-t-[18px] sm:rounded-[20px] max-w-full sm:max-w-[420px] md:max-w-[480px]"
            style={{ backgroundColor: "#424242" }}
          >
            <div
              className="shrink-0 flex justify-center pt-2.5 pb-1 sm:hidden"
              aria-hidden
            >
              <div className="w-8 h-[3px] rounded-full bg-white/25" />
            </div>

            {/* Only the content scrolls; the buttons below stay in view. */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 sm:px-7 pt-4 sm:pt-5 pb-3 space-y-3">
              <h2
                id="remarks-modal-title"
                className="m-0 text-white break-words"
                style={{
                  fontFamily: "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif",
                  fontWeight: 700,
                  fontSize: "clamp(15px, 3.5vw, 20px)",
                  lineHeight: "1.25",
                  letterSpacing: "0.02em",
                }}
              >
                {title}
              </h2>

              {description && (
                <p
                  className="m-0 text-white/75 break-words"
                  style={{
                    fontFamily: "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif",
                    fontWeight: 400,
                    fontSize: "clamp(12px, 2.8vw, 15px)",
                    lineHeight: "1.55",
                  }}
                >
                  {description}
                </p>
              )}

              {children}

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-white/50">
                  {remarksLabel}{" "}
                  <span className="text-red-400">*</span>
                </label>

                <textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder={remarksPlaceholder}
                  rows={3}
                  disabled={busy}
                  aria-invalid={!!remarksError}
                  className={`w-full rounded-lg border border-white/10 bg-black/30 text-sm text-white/85
                             px-3 py-2 outline-none resize-none placeholder:text-white/30
                             ${toneStyle.focus} disabled:opacity-50 transition-colors ${errorBorder(remarksError)}`}
                />
                <FieldError>{remarksError}</FieldError>
              </div>
            </div>

            <div className="shrink-0 flex flex-col-reverse gap-2 px-5 pt-2 pb-7 sm:flex-row sm:justify-end sm:px-7 sm:pb-5 sm:pt-1">
              <motion.button
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                disabled={busy}
                onClick={requestCancel}
                className="flex items-center justify-center rounded-[8px] text-white cursor-pointer
                           select-none w-full h-[44px] sm:w-[88px] sm:h-[40px] disabled:opacity-40"
                style={{
                  border: "1px solid #818181",
                  background: "transparent",
                  fontFamily: "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif",
                  fontWeight: 400,
                  fontSize: "clamp(13px, 2.5vw, 15px)",
                }}
              >
                {cancelLabel}
              </motion.button>

              <motion.button
                whileHover={
                  !busy && canConfirm
                    ? {
                        scale: 1.03,
                        backgroundColor:
                          `rgba(${toneStyle.rgb},0.25)`,
                      }
                    : {}
                }
                whileTap={
                  !busy && canConfirm
                    ? { scale: 0.96 }
                    : {}
                }
                disabled={busy || !canConfirm}
                onClick={handleConfirm}
                className="flex items-center justify-center rounded-[8px] cursor-pointer
                           select-none w-full h-[44px] sm:w-[88px] sm:h-[40px] disabled:opacity-40
                           disabled:cursor-not-allowed transition-colors"
                style={{
                  backgroundColor: `rgba(${toneStyle.rgb},0.15)`,
                  border:
                    `1px solid rgba(${toneStyle.rgb},0.35)`,
                  fontFamily:
                    "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif",
                  fontWeight: 400,
                  fontSize: "clamp(13px, 2.5vw, 15px)",
                  color: toneStyle.solid,
                }}
              >
                {busy ? "Submitting…" : confirmLabel}
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </BodyPortal>
    <ReusableModal
      open={open && askDiscard}
      zClassName="z-[95]"
      title="Discard your remarks?"
      description="What you typed has not been saved. If you close now, it will be lost."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={handleCancel}
      onCancel={() => setAskDiscard(false)}
    />
    </>
  );
}
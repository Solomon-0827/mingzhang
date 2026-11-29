import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export function LedgerDialog({ title, description, className, busy, onClose, children }: {
  title: string;
  description?: string;
  className?: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return <Dialog.Root open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="ledger-dialog-backdrop" />
      <Dialog.Viewport className="ledger-dialog-viewport">
        <Dialog.Popup className="ledger-dialog-popup">
          <div className={`modal ${className ?? ""}`}>
            <div className="modal-head">
              <div>
                <Dialog.Title render={<h2 />}>{title}</Dialog.Title>
                {description && <Dialog.Description render={<small />}>{description}</Dialog.Description>}
              </div>
              <Dialog.Close type="button" className="icon-button" aria-label="关闭窗口" title="关闭窗口" disabled={busy}>
                <X size={20} />
              </Dialog.Close>
            </div>
            {children}
          </div>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  </Dialog.Root>;
}

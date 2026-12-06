import { BookOpen, Plus } from "lucide-react";

export function Empty({ text, action }: { text: string; action?: () => void }) {
  return (
    <div className="empty">
      <BookOpen size={28} />
      <p>{text}</p>
      {action && (
        <button aria-label="开始记录" title="开始记录" className="text-button" onClick={action}><Plus size={18} aria-hidden="true" /></button>
      )}
    </div>
  );
}

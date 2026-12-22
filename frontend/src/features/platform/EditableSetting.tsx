import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { SettingRow } from "./ManagementViews";
import { platformMessages } from "./messages";

type EditorProps = {
  // The form's accessible name.
  label: string;
  submitLabel: string;
  // Under a nested row, or set apart by the same line.
  nested?: boolean;
  // Why the last value was refused, checked here instead of by the browser.
  error?: string;
  noValidate?: boolean;
  locked: boolean;
  onSubmit: (data: FormData) => void;
  onCancel: () => void;
  children: ReactNode;
};

// The form that opens under a setting's row: its fields, what is wrong with them, then the buttons.
export function SettingEditor({
  label,
  submitLabel,
  nested = false,
  error,
  noValidate,
  locked,
  onSubmit,
  onCancel,
  children,
}: EditorProps) {
  const m = platformMessages[useStaffLanguage()];
  return (
    <form
      aria-label={label}
      noValidate={noValidate}
      className={cn("space-y-3 pb-3", nested && "ml-1 border-l-2 pl-4")}
      onSubmit={(event) => {
        event.preventDefault();
        if (!locked) onSubmit(new FormData(event.currentTarget));
      }}
    >
      {children}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={locked}>
          {submitLabel}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          {m.cancel}
        </Button>
      </div>
    </form>
  );
}

// A setting changed in place: its row, whose button opens the editor below it.
export function EditableSetting({
  name,
  value,
  action,
  open,
  setOpen,
  ...editor
}: Omit<EditorProps, "onCancel"> & {
  name: string;
  value: ReactNode;
  // The button that opens the editor: edit, set or add.
  action: string;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  return (
    <>
      <SettingRow nested={editor.nested} label={name} value={value}>
        {!open && (
          <Button variant="outline" disabled={editor.locked} onClick={() => setOpen(true)}>
            {action}
          </Button>
        )}
      </SettingRow>
      {open && <SettingEditor {...editor} onCancel={() => setOpen(false)} />}
    </>
  );
}

export function MapLink({
  href,
  label,
  children,
}: {
  href: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
    >
      {children}
      <ExternalLink aria-hidden="true" className="size-3.5" />
    </a>
  );
}

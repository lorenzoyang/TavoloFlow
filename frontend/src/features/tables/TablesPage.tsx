import { useRef, useState, type FormEvent, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Pencil, Plus, QrCode, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CreateButton } from "@/components/create-button";
import { EmptyState } from "@/components/empty-state";
import { LoadingState } from "@/components/loading-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AuthBoundary } from "@/features/accounts/AuthBoundary";
import { ServiceSuspendedNotice } from "@/features/dining/ServiceNotice";
import type { CurrentAccount } from "@/features/accounts/api";
import { ServiceNotOffered } from "@/features/accounts/ServiceNotOffered";
import { isSameAccount, refreshAfterWrite } from "@/features/accounts/queries";
import { ApiError, errorMessage, fieldErrors } from "@/lib/api";
import { staffMessages } from "@/lib/staff-messages";
import { useClosingContent } from "@/lib/useClosingContent";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import {
  createTable,
  deleteTable,
  renameTable,
  setTableEnabled,
  tablesQuery,
  type RestaurantTable,
} from "./api";
import { tableMessages } from "./messages";
import { TableQr } from "./TableQr";

type Editor =
  | { kind: "create" }
  | { kind: "rename"; table: RestaurantTable }
  | { kind: "delete"; table: RestaurantTable };

// Creating and renaming share one label form; deletion is confirmed separately.
function TableLabelForm({
  editor,
  busy,
  error,
  submit,
  cancel,
  inputRef,
}: {
  editor: Extract<Editor, { kind: "create" | "rename" }>;
  busy: boolean;
  error: unknown;
  submit: (send: () => Promise<unknown>) => void;
  cancel: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const language = useStaffLanguage();
  const m = tableMessages[language];
  const [label, setLabel] = useState(editor.kind === "create" ? "" : editor.table.tableLabel);
  function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (editor.kind === "create") submit(() => createTable(label));
    else submit(() => renameTable(editor.table.id, label));
  }
  return (
    <form onSubmit={save} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="table-label">{m.label}</Label>
        <Input
          ref={inputRef}
          id="table-label"
          required
          maxLength={50}
          value={label}
          disabled={busy}
          onChange={(event) => setLabel(event.target.value)}
          placeholder={m.placeholder}
        />
        {fieldErrors(error, language).tableLabel?.map((message) => (
          <p key={message} className="text-sm text-destructive">
            {message}
          </p>
        ))}
      </div>
      {!!error && !(error instanceof ApiError && error.errors.tableLabel) && (
        <Notice tone="error">{errorMessage(error, m.unknownResult, language)}</Notice>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
          {staffMessages[language].cancel}
        </Button>
        <Button type="submit" disabled={busy || !label.trim()}>
          {busy ? m.saving : m.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

function TablesContent({ account }: { account: CurrentAccount }) {
  const client = useQueryClient();
  const language = useStaffLanguage();
  const m = tableMessages[language];
  const c = staffMessages[language];
  const options = tablesQuery(account);
  const query = useQuery(options);
  const owner = account.role === "OWNER";
  const [editor, setEditor] = useState<Editor | null>(null);
  const [qrId, setQrId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // The table whose enabled switch was used last: its result shows in its own card, which may be far
  // down the page.
  const [inline, setInline] = useState<string | null>(null);
  const labelInput = useRef<HTMLInputElement>(null);
  // Each mutation runs one request built by the table API functions.
  const mutation = useMutation({
    mutationFn: (send: () => Promise<unknown>) => send(),
    onMutate: () => setNotice(""),
    onSuccess: async () => {
      if (!isSameAccount(client, account)) return;
      setEditor(null);
      const result = await refreshAfterWrite(client, account, options);
      if (result === "refreshed") setNotice(m.saved);
      else if (result === "failed") setNotice(m.refreshFailed);
    },
  });
  function open(next: Editor) {
    mutation.reset();
    setNotice("");
    setInline(null);
    setEditor(next);
  }
  function cancel() {
    setEditor(null);
    mutation.reset();
  }
  const tables = query.data;
  const qrTable = tables?.find((table) => table.id === qrId);
  const busy = mutation.isPending;
  // Both dialogs keep what they showed while they fade out after their state is cleared.
  const formOpen = editor?.kind === "create" || editor?.kind === "rename";
  const formEditor = useClosingContent(formOpen, formOpen ? editor : null);
  const shownQr = useClosingContent(!!qrTable, qrTable);
  return (
    <div>
      <PageHeader
        title={m.title}
        back={{ to: "/staff", label: c.home }}
        actions={
          <>
            <RefreshButton
              label={m.refresh}
              fetching={query.isFetching}
              disabled={busy}
              onClick={() => void query.refetch()}
            />
            {owner && (
              <CreateButton
                label={m.add}
                disabled={busy || !!editor}
                onClick={() => open({ kind: "create" })}
              />
            )}
          </>
        }
      />
      <div className="mb-5 space-y-3 empty:hidden">
        <ServiceSuspendedNotice account={account} />
        {notice && inline === null && <Notice tone="success">{notice}</Notice>}
        {(query.isError || query.fetchStatus === "paused") && (
          <Notice tone="error">{m.readError}</Notice>
        )}
      </div>
      {query.isPending && (
        <LoadingState label={query.fetchStatus === "paused" ? m.offline : m.loading} />
      )}
      {tables?.length === 0 && (
        <EmptyState
          icon={QrCode}
          title={m.empty}
          description={owner ? m.ownerEmpty : m.staffEmpty}
          action={
            owner && (
              <Button disabled={busy || !!editor} onClick={() => open({ kind: "create" })}>
                <Plus />
                {m.add}
              </Button>
            )
          }
        />
      )}
      {/* One compact row per table. Columns follow the width left beside the nav rail. */}
      <div className="@container">
        <div className="grid gap-2 @2xl:grid-cols-2 @5xl:grid-cols-3">
          {tables?.map((table) => (
            <article
              key={table.id}
              className={cn(
                "surface flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1 pr-1 pl-4",
                !table.isEnabled && "border-dashed bg-muted/60",
              )}
            >
              <div className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="min-w-0 text-lg font-semibold wrap-break-word">
                  {table.tableLabel}
                </h2>
                <Badge variant={table.activeSessionId ? "soft" : "outline"}>
                  {table.activeSessionId ? m.dining : m.free}
                </Badge>
                {!owner && !table.isEnabled && <Badge variant="outline">{m.disabled}</Badge>}
              </div>
              {owner && (
                <>
                  <Switch
                    aria-label={m.enable(table.tableLabel)}
                    checked={table.isEnabled}
                    disabled={busy || !!editor}
                    onCheckedChange={() => {
                      setInline(table.id);
                      mutation.mutate(() => setTableEnabled(table.id, !table.isEnabled));
                    }}
                  />
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={m.moreActions(table.tableLabel)}
                        />
                      }
                    >
                      <MoreHorizontal />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-auto min-w-44">
                      <DropdownMenuItem onClick={() => setQrId(table.id)}>
                        <QrCode />
                        {m.qr}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={busy || !!editor}
                        onClick={() => open({ kind: "rename", table })}
                      >
                        <Pencil />
                        {m.rename}
                      </DropdownMenuItem>
                      {/* An open visit blocks deletion; the group's label says why. */}
                      <DropdownMenuGroup>
                        <DropdownMenuItem
                          variant="destructive"
                          disabled={busy || !!editor || !!table.activeSessionId}
                          onClick={() => open({ kind: "delete", table })}
                        >
                          <Trash2 />
                          {m.remove}
                        </DropdownMenuItem>
                        {table.activeSessionId && (
                          <DropdownMenuLabel className="max-w-56 font-normal leading-5">
                            {m.activeHint}
                          </DropdownMenuLabel>
                        )}
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
              {/* Enabled is the usual state; only a disabled table says what guests can still do. */}
              {owner && !table.isEnabled && (
                <p className="basis-full pb-2 text-sm text-muted-foreground">{m.disabledHint}</p>
              )}
              {!editor && inline === table.id && (
                <div className="basis-full pr-3 pb-3">
                  {mutation.isError ? (
                    <Notice tone="error">
                      {errorMessage(mutation.error, m.unknownResult, language)}
                    </Notice>
                  ) : (
                    notice && <Notice tone="success">{notice}</Notice>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
      <Dialog
        open={formOpen}
        onOpenChange={(next) => {
          if (!next && !busy) cancel();
        }}
      >
        <DialogContent initialFocus={labelInput}>
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold">
              {formEditor?.kind === "create" ? m.add : m.renameTitle}
            </DialogTitle>
            <DialogDescription>{m.labelHint}</DialogDescription>
          </DialogHeader>
          {formEditor && (
            <TableLabelForm
              key={formEditor.kind === "create" ? "create" : `rename-${formEditor.table.id}`}
              editor={formEditor}
              busy={busy}
              error={mutation.error}
              submit={(send) => mutation.mutate(send)}
              cancel={cancel}
              inputRef={labelInput}
            />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={editor?.kind === "delete"}
        tone="destructive"
        title={m.removeTitle(editor?.kind === "delete" ? editor.table.tableLabel : "")}
        description={m.removeHint}
        confirmLabel={busy ? m.saving : m.confirmRemove}
        busy={busy}
        onConfirm={() => {
          if (editor?.kind === "delete") {
            const id = editor.table.id;
            mutation.mutate(() => deleteTable(id));
          }
        }}
        onCancel={cancel}
      >
        {mutation.isError && (
          <Notice tone="error">{errorMessage(mutation.error, m.unknownResult, language)}</Notice>
        )}
      </ConfirmDialog>
      {owner && (
        <Dialog
          open={!!qrTable}
          onOpenChange={(next) => {
            if (!next) setQrId(null);
          }}
        >
          <DialogContent>
            {shownQr && (
              <>
                <DialogHeader>
                  <DialogTitle className="text-lg font-semibold wrap-break-word">
                    {m.qrTitle(shownQr.tableLabel)}
                  </DialogTitle>
                  <DialogDescription>{account.restaurantName}</DialogDescription>
                </DialogHeader>
                <TableQr key={shownQr.id} table={shownQr} restaurantName={account.restaurantName} />
              </>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function TablesPage() {
  return (
    <AuthBoundary mode="account">
      {(account) =>
        account.services.dineIn ? (
          <TablesContent key={account.userId} account={account} />
        ) : (
          <ServiceNotOffered messages={tableMessages} backToHome />
        )
      }
    </AuthBoundary>
  );
}

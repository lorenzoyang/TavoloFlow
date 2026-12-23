import { useState, type ReactNode } from "react";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { LoadingState } from "@/components/loading-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { platformSubscriptionKey } from "@/features/subscriptions/api";
import { PlatformSubscription } from "@/features/subscriptions/PlatformSubscription";
import { errorMessage } from "@/lib/api";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { readRestaurant } from "./api";
import { AppearanceSection } from "./AppearanceSection";
import { confirmedWrite } from "./confirmations";
import { FeaturesSection } from "./FeaturesSection";
import type { PlatformIdentity } from "./identity";
import { listSearch } from "./list-search";
import { AccountRow, Section, SettingRow, TemporaryPasswords } from "./ManagementViews";
import { platformMessages } from "./messages";
import { PlatformBoundary } from "./PlatformAuth";
import { RestaurantConfirmDialog } from "./RestaurantConfirmDialog";
import {
  confirmationOutdated,
  type Confirmation,
  type PendingManagement,
  type Restaurant,
} from "./state";
import { StripeSection, type StripeEditor } from "./StripeSection";
import { useManagement } from "./useManagement";

// The card a write started from shows its result; null is the page top, where results recovered
// after a reload also appear.
type Origin = "features" | "payments" | "appearance" | "accounts" | "danger" | null;
type Editor = "map" | "theme" | "holidays" | "slug" | "origin" | "language" | StripeEditor;

// What the page gives a section of settings.
export type SectionProps = {
  restaurant: Restaurant;
  locked: boolean;
  // One inline editor at a time, opened inside the row it changes.
  editing: Editor | null;
  setEditing: (editor: Editor | null) => void;
  // A write either opens the confirmation or saves at once and then closes its editor.
  ask: (confirmation: Confirmation) => void;
  save: (kind: PendingManagement["kind"], send: (signal: AbortSignal) => Promise<unknown>) => void;
  feedback: ReactNode;
};

function RestaurantView({ identity, id }: { identity: PlatformIdentity; id: string }) {
  const language = useStaffLanguage();
  const m = platformMessages[language];
  const client = useQueryClient();
  // The name of the restaurant this page deleted; the page stops reading it from then on.
  const [deleted, setDeleted] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["platform", "restaurant", identity.userId, id],
    queryFn: ({ signal }) => readRestaurant(id, signal),
    enabled: deleted === null,
  });
  const subscriptionKey = platformSubscriptionKey(identity.userId, id);
  const subscriptionFetching = useIsFetching({ queryKey: subscriptionKey }) > 0;
  const actions = useManagement("platform", identity.userId);
  // The open confirmation and the card that asked for it, which becomes the result's place only once
  // confirmed, so a cancelled dialog never moves an earlier result.
  const [asked, setAsked] = useState<{ confirmation: Confirmation; from: Origin } | null>(null);
  const [origin, setOrigin] = useState<Origin>(null);
  const [editing, setEditing] = useState<Editor | null>(null);
  const outdated = !!asked && !!query.data && confirmationOutdated(asked.confirmation, query.data);
  // A background refresh leaves the controls usable; a confirmation still waits for it to finish.
  const writeLocked =
    actions.busy || !!actions.pending || actions.damaged || query.isError || !query.data;
  const confirmLocked = writeLocked || query.isFetching;
  const locked = writeLocked || !!asked;
  const ask = (confirmation: Confirmation, from: Origin) => {
    if (!writeLocked) setAsked({ confirmation, from });
  };
  const submit = async () => {
    if (!asked || !query.data || confirmLocked || outdated) return;
    const { confirmation, from } = asked;
    const { name } = query.data.restaurant;
    setAsked(null);
    setOrigin(from);
    const { action, send } = confirmedWrite(confirmation, id);
    if (!(await actions.run(action, send))) return;
    if (confirmation.kind === "delete") setDeleted(name);
    if (confirmation.kind === "slug") setEditing(null);
  };
  const save = async (
    from: Origin,
    kind: PendingManagement["kind"],
    send: (signal: AbortSignal) => Promise<unknown>,
  ) => {
    if (writeLocked) return;
    setOrigin(from);
    if (await actions.run({ kind, restaurantId: id }, send)) setEditing(null);
  };
  const refresh = () => {
    void query.refetch();
    void client.invalidateQueries({ queryKey: subscriptionKey });
  };
  const feedback = (where: Origin, className = "mt-3") =>
    origin === where && actions.message ? (
      <Notice className={className}>{actions.message}</Notice>
    ) : null;
  if (deleted !== null)
    return (
      <>
        <PageHeader
          title={deleted}
          back={{ to: "/platform/restaurants", search: listSearch(), label: m.backToList }}
        />
        <Notice tone="success">{m.deleted(deleted)}</Notice>
      </>
    );
  const restaurant = query.data?.restaurant;
  const accounts = query.data?.accounts ?? [];
  const services = restaurant?.services;
  const section = (where: Origin) => ({
    locked,
    editing,
    setEditing,
    ask: (confirmation: Confirmation) => ask(confirmation, where),
    save: (kind: PendingManagement["kind"], send: (signal: AbortSignal) => Promise<unknown>) =>
      void save(where, kind, send),
    feedback: feedback(where),
  });
  return (
    <>
      <PageHeader
        title={restaurant?.name ?? m.detailTitle}
        back={{ to: "/platform/restaurants", search: listSearch(), label: m.backToList }}
        actions={
          <RefreshButton
            label={m.refreshRestaurant}
            fetching={query.isFetching || subscriptionFetching}
            onClick={refresh}
          />
        }
      />
      {query.isPending && <LoadingState label={m.loading} />}
      {query.error && (
        <Notice tone="error" className="mb-4">
          {errorMessage(query.error, undefined, language)}
        </Notice>
      )}
      {actions.pending && (
        <Notice
          tone="warning"
          className="mb-4"
          action={
            <Button
              variant="outline"
              disabled={actions.busy}
              onClick={() => void actions.recover()}
            >
              {m.verify}
            </Button>
          }
        >
          <span className="break-all">{m.pendingRestaurant(actions.pending.restaurantId)}</span>
        </Notice>
      )}
      {feedback(null, "mb-4")}
      {restaurant && services && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Badge variant={restaurant.serviceStatus === "ACTIVE" ? "success" : "outline"}>
              {restaurant.serviceStatus === "ACTIVE" ? m.serviceOn : m.serviceOff}
            </Badge>
            {services.dineIn && <Badge variant="secondary">{m.serviceDineIn}</Badge>}
            {services.online && <Badge variant="secondary">{m.serviceOnline}</Badge>}
          </div>
          {restaurant.serviceStatus === "SUSPENDED" && (
            <Notice
              tone="warning"
              action={
                <Button
                  disabled={locked}
                  onClick={() => ask({ kind: "status", status: "SUSPENDED" }, null)}
                >
                  {m.activateService}
                </Button>
              }
            >
              {m.suspendedNotice}
            </Notice>
          )}
          <PlatformSubscription userId={identity.userId} restaurantId={id} />
          <FeaturesSection restaurant={restaurant} {...section("features")} />
          <StripeSection
            restaurantId={id}
            restaurantName={restaurant.name}
            connection={restaurant.stripe ?? null}
            online={services.online}
            payment={restaurant.payment}
            delivery={restaurant.delivery}
            locked={locked}
            confirmLocked={confirmLocked}
            editing={editing === "stripe" || editing === "payment" ? editing : null}
            setEditing={setEditing}
            run={actions.run}
            onStart={() => setOrigin("payments")}
            feedback={feedback("payments")}
          />
          <AppearanceSection restaurant={restaurant} {...section("appearance")} />
          <Section title={m.accounts}>
            <div className="divide-y">
              {accounts.map((a) => (
                <div key={a.id} className="py-3">
                  <AccountRow
                    account={a}
                    platform
                    disabled={locked}
                    choose={(kind, account) => ask({ kind, account }, "accounts")}
                  />
                </div>
              ))}
            </div>
            <TemporaryPasswords credentials={actions.secrets} close={actions.clearSecrets} />
            {feedback("accounts")}
          </Section>
          <Section title={m.danger} className="ring-destructive/40">
            <div className="divide-y">
              {restaurant.serviceStatus === "ACTIVE" && (
                <SettingRow label={m.suspendService} value={m.suspendHint}>
                  <Button
                    variant="outline"
                    disabled={locked}
                    onClick={() => ask({ kind: "status", status: "ACTIVE" }, "danger")}
                  >
                    {m.suspendService}
                  </Button>
                </SettingRow>
              )}
              <SettingRow
                label={m.deleteSection}
                value={restaurant.serviceStatus === "SUSPENDED" ? m.deleteReady : m.deleteBlocked}
              >
                <Button
                  variant="outline"
                  className="text-destructive"
                  disabled={locked || restaurant.serviceStatus !== "SUSPENDED"}
                  onClick={() => ask({ kind: "delete" }, "danger")}
                >
                  <Trash2 />
                  {m.deleteForever}
                </Button>
              </SettingRow>
            </div>
            {feedback("danger")}
          </Section>
          <RestaurantConfirmDialog
            confirmation={asked?.confirmation ?? null}
            restaurant={restaurant}
            outdated={outdated}
            locked={confirmLocked}
            onConfirm={() => void submit()}
            onCancel={() => setAsked(null)}
          />
        </div>
      )}
    </>
  );
}

export function RestaurantPage({ id }: { id: string }) {
  return (
    <PlatformBoundary>
      {(account) => <RestaurantView key={`${account!.userId}:${id}`} identity={account!} id={id} />}
    </PlatformBoundary>
  );
}

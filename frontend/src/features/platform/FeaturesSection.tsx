import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { originMapsUrl, parseOrigin } from "@/features/online/state";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { setDeliveryOrigin } from "./api";
import { EditableSetting, MapLink } from "./EditableSetting";
import { Section, SettingRow } from "./ManagementViews";
import { platformMessages } from "./messages";
import type { SectionProps } from "./RestaurantPage";
import { isSlug } from "./state";

// The link changes what customers can reach, so it goes through the confirmation; the editor stays open
// until the change is saved.
function SlugSetting({ restaurant, locked, editing, setEditing, ask }: SectionProps) {
  const m = platformMessages[useStaffLanguage()];
  const [error, setError] = useState("");
  return (
    <EditableSetting
      nested
      name={m.onlineLink}
      value={restaurant.slug ? `/r/${restaurant.slug}` : m.notSet}
      action={restaurant.slug ? m.edit : m.set}
      open={editing === "slug"}
      setOpen={(open) => {
        setError("");
        setEditing(open ? "slug" : null);
      }}
      label={m.slugForm}
      submitLabel={m.checkContinue}
      noValidate
      error={error}
      locked={locked}
      onSubmit={(data) => {
        const value = String(data.get("slug") ?? "").trim();
        const valid = isSlug(value);
        setError(valid ? "" : m.slugInvalid);
        if (!valid) return;
        if (value === restaurant.slug) setEditing(null);
        else ask({ kind: "slug", from: restaurant.slug, to: value });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="restaurant-slug">{m.slugField}</Label>
        <Input
          id="restaurant-slug"
          name="slug"
          maxLength={40}
          defaultValue={restaurant.slug ?? ""}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="restaurant-slug-hint"
          aria-invalid={!!error}
        />
        <p id="restaurant-slug-hint" className="text-sm text-muted-foreground">
          {m.slugHint}
        </p>
      </div>
    </EditableSetting>
  );
}

// The restaurant's point for delivery routes, pasted from Google Maps. Like the map link it saves without
// a confirmation; an empty field clears it, which delivery being on forbids.
function OriginSetting({ restaurant, locked, editing, setEditing, save }: SectionProps) {
  const m = platformMessages[useStaffLanguage()];
  const [error, setError] = useState("");
  const current = restaurant.deliveryOrigin;
  const text = current ? `${current.lat}, ${current.lng}` : "";
  return (
    <EditableSetting
      nested
      name={m.deliveryOrigin}
      value={
        current ? (
          <>
            {text}
            <br />
            <MapLink href={originMapsUrl(current)}>{m.originOpen}</MapLink>
          </>
        ) : (
          m.notSet
        )
      }
      action={current ? m.edit : m.set}
      open={editing === "origin"}
      setOpen={(open) => {
        setError("");
        setEditing(open ? "origin" : null);
      }}
      label={m.originForm}
      submitLabel={m.saveOrigin}
      noValidate
      error={error}
      locked={locked}
      onSubmit={(data) => {
        const value = String(data.get("origin") ?? "").trim();
        const origin = value === "" ? null : parseOrigin(value);
        const problem =
          value !== "" && !origin
            ? m.originInvalid
            : !origin && restaurant.delivery?.enabled
              ? m.originRequired
              : "";
        setError(problem);
        if (problem) return;
        if (origin?.lat === current?.lat && origin?.lng === current?.lng) setEditing(null);
        else save("origin", (signal) => setDeliveryOrigin(restaurant.id, origin, signal));
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="restaurant-origin">{m.originField}</Label>
        <Input
          id="restaurant-origin"
          name="origin"
          defaultValue={text}
          placeholder={m.originPlaceholder}
          autoComplete="off"
          spellCheck={false}
          aria-describedby="restaurant-origin-hint"
          aria-invalid={!!error}
        />
        <p id="restaurant-origin-hint" className="text-sm text-muted-foreground">
          {m.originHint} {restaurant.delivery?.enabled ? m.originKeep : current && m.originClear}
        </p>
      </div>
    </EditableSetting>
  );
}

// QR dine-in and online ordering, each with the settings that belong to it. At least one stays on, and
// online ordering needs its link first.
export function FeaturesSection(props: SectionProps) {
  const { restaurant, locked, ask, feedback } = props;
  const { services } = restaurant;
  const m = platformMessages[useStaffLanguage()];
  return (
    <Section title={m.services} description={m.servicesRule}>
      <div className="divide-y">
        <div>
          <SettingRow labelId="feature-dine-in" label={m.serviceDineIn} value={m.serviceDineInHint}>
            <Switch
              aria-labelledby="feature-dine-in"
              checked={services.dineIn}
              disabled={locked || (services.dineIn && !services.online)}
              onCheckedChange={() =>
                ask({
                  kind: "services",
                  from: services,
                  to: { ...services, dineIn: !services.dineIn },
                })
              }
            />
          </SettingRow>
          {services.dineIn && (
            <>
              <SettingRow
                nested
                labelId="feature-join-code"
                label={m.joinCode}
                value={restaurant.joinCodeRequired ? m.codeRequired : m.codeNotRequired}
              >
                <Switch
                  aria-labelledby="feature-join-code"
                  checked={restaurant.joinCodeRequired}
                  disabled={locked}
                  onCheckedChange={() =>
                    ask({ kind: "joinCode", required: restaurant.joinCodeRequired })
                  }
                />
              </SettingRow>
              <SettingRow
                nested
                label={m.ordering}
                value={m.orderingValue(restaurant.orderingEnabled)}
              />
            </>
          )}
        </div>
        <div>
          <SettingRow
            labelId="feature-online"
            label={m.serviceOnline}
            value={!services.online && !restaurant.slug ? m.servicesNeedSlug : m.serviceOnlineHint}
          >
            <Switch
              aria-labelledby="feature-online"
              checked={services.online}
              disabled={
                locked ||
                (!services.online && !restaurant.slug) ||
                (services.online && !services.dineIn)
              }
              onCheckedChange={() =>
                ask({
                  kind: "services",
                  from: services,
                  to: { ...services, online: !services.online },
                })
              }
            />
          </SettingRow>
          <SlugSetting {...props} />
          <OriginSetting {...props} />
        </div>
      </div>
      {feedback}
    </Section>
  );
}

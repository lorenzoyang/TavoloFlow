import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { formatDayRange } from "@/lib/format";
import { isHoliday } from "@/lib/holidays";
import { isLanguage, LANGUAGE_NAMES, LANGUAGES } from "@/lib/language";
import { isTheme } from "@/lib/theme";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { setDefaultLanguage, setGoogleMapsUrl, setHolidays, setTheme } from "./api";
import { EditableSetting, MapLink } from "./EditableSetting";
import { Section, ThemeChoices, ThemeName } from "./ManagementViews";
import { platformMessages } from "./messages";
import type { SectionProps } from "./RestaurantPage";

// Colours, holiday decorations, map link and menu language. Neither money nor irreversible, so each
// saves without a confirmation; the restaurant's pages follow at their next load or poll.
export function AppearanceSection({
  restaurant,
  locked,
  editing,
  setEditing,
  save,
  feedback,
}: SectionProps) {
  const language = useStaffLanguage();
  const m = platformMessages[language];
  const { id } = restaurant;
  const holidays = restaurant.holidays ?? [];
  const editor = (name: "theme" | "holidays" | "map" | "language") => ({
    locked,
    open: editing === name,
    setOpen: (open: boolean) => setEditing(open ? name : null),
  });
  return (
    <Section title={m.appearance}>
      <div className="divide-y">
        <div>
          <EditableSetting
            {...editor("theme")}
            name={m.theme}
            value={<ThemeName theme={restaurant.theme} />}
            action={m.edit}
            label={m.themeForm}
            submitLabel={m.saveTheme}
            onSubmit={(data) => {
              const theme = data.get("theme");
              if (isTheme(theme)) save("theme", (signal) => setTheme(id, theme, signal));
            }}
          >
            <ThemeChoices name="theme" defaultValue={restaurant.theme} />
            <p className="text-sm text-muted-foreground">{m.themeHint}</p>
          </EditableSetting>
        </div>
        <div>
          <EditableSetting
            {...editor("holidays")}
            name={m.holidays}
            value={
              holidays
                .filter((item) => item.enabled)
                .map((item) => m.holidayNames[item.holiday])
                .join(" · ") || m.noHolidays
            }
            action={m.edit}
            label={m.holidaysForm}
            submitLabel={m.saveHolidays}
            onSubmit={(data) => {
              const chosen = data.getAll("holidays").filter(isHoliday);
              save("holidays", (signal) => setHolidays(id, chosen, signal));
            }}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              {holidays.map(({ holiday, enabled, startsOn, endsOn }) => (
                <label key={holiday} className="choice-row">
                  <Checkbox name="holidays" value={holiday} defaultChecked={enabled} />
                  <span className="min-w-0">
                    <span className="block font-medium">{m.holidayNames[holiday]}</span>
                    <span className="block text-muted-foreground">
                      {formatDayRange(startsOn, endsOn, language)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">{m.holidaysHint}</p>
          </EditableSetting>
        </div>
        <div>
          <EditableSetting
            {...editor("map")}
            name={m.map}
            value={
              restaurant.googleMapsUrl ? (
                <MapLink href={restaurant.googleMapsUrl} label={m.openMap(restaurant.name)}>
                  {m.mapOpen}
                </MapLink>
              ) : (
                m.noMap
              )
            }
            action={restaurant.googleMapsUrl ? m.edit : m.add}
            label={m.editMapForm}
            submitLabel={m.saveMap}
            onSubmit={(data) => {
              // A blank value clears the link.
              const value = String(data.get("googleMapsUrl") ?? "").trim();
              save("maps", (signal) => setGoogleMapsUrl(id, value || null, signal));
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="restaurant-maps">{m.mapField}</Label>
              <Input
                id="restaurant-maps"
                name="googleMapsUrl"
                type="url"
                inputMode="url"
                maxLength={2048}
                defaultValue={restaurant.googleMapsUrl ?? ""}
                placeholder="https://maps.app.goo.gl/…"
                autoComplete="off"
              />
            </div>
          </EditableSetting>
        </div>
        <div>
          <EditableSetting
            {...editor("language")}
            name={m.menuLanguage}
            value={LANGUAGE_NAMES[restaurant.defaultLanguage]}
            action={m.edit}
            label={m.languageForm}
            submitLabel={m.saveLanguage}
            onSubmit={(data) => {
              const chosen = data.get("defaultLanguage");
              if (!isLanguage(chosen)) return;
              if (chosen === restaurant.defaultLanguage) setEditing(null);
              else save("language", (signal) => setDefaultLanguage(id, chosen, signal));
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="restaurant-language">{m.menuLanguage}</Label>
              <NativeSelect
                id="restaurant-language"
                name="defaultLanguage"
                defaultValue={restaurant.defaultLanguage}
                className="w-full"
                aria-describedby="restaurant-language-hint"
              >
                {LANGUAGES.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {LANGUAGE_NAMES[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <p id="restaurant-language-hint" className="text-sm text-muted-foreground">
                {m.languageHint}
              </p>
            </div>
          </EditableSetting>
        </div>
      </div>
      {feedback}
    </Section>
  );
}

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronDown, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldLabel, FieldDescription, FieldError, FieldSet } from "@/components/ui/field";
import { ApiError, fieldErrors } from "@/lib/api";
import { formatCents, formatMoney, parsePrice } from "@/lib/format";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { Category, Menu, MenuItem } from "./api";
import type { Language, Names } from "@/lib/language";
import { displayName } from "@/lib/language";
import { allergenLabel, languages, menuMessages } from "./messages";
import {
  firstName,
  languageOf,
  namesFrom,
  optionPreview,
  otherLanguages,
  othersStartOpen,
  reveal,
} from "./form-values";

export type FormProps = {
  busy: boolean;
  error: unknown;
  cancel: () => void;
  save: (body: unknown) => void;
  feedback: ReactNode;
};

export function Errors({ error }: { error: unknown }) {
  const language = useStaffLanguage();
  const m = menuMessages[language];
  if (!(error instanceof ApiError) || Object.keys(error.errors).length === 0) return null;
  return (
    <FieldError>
      <p>{m.fieldError}</p>
      <ul className="list-inside list-disc">
        {Object.entries(fieldErrors(error, language)).map(([field, errors]) => (
          <li key={field}>{errors.join(" ")}</li>
        ))}
      </ul>
    </FieldError>
  );
}

// Which other languages already have a name, on the button that unfolds them.
export function OtherLanguagesToggle({
  others,
  filled,
  open,
  controls,
  toggle,
}: {
  others: readonly Language[];
  filled: Record<Language, boolean>;
  open: boolean;
  controls: string;
  toggle: () => void;
}) {
  const m = menuMessages[useStaffLanguage()];
  return (
    <Button
      type="button"
      variant="outline"
      className="flex-wrap justify-start gap-x-2 gap-y-1"
      aria-expanded={open}
      aria-controls={controls}
      onClick={toggle}
    >
      {m.otherLanguages}
      {others.map((code) => (
        <span
          key={code}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-normal",
            filled[code]
              ? "border-transparent bg-secondary text-secondary-foreground"
              : "border-dashed text-muted-foreground",
          )}
        >
          {filled[code] && <Check aria-hidden="true" className="size-3" />}
          {m.languageNames[code]}
          <span className="sr-only">{filled[code] ? m.filled : m.notFilled}</span>
        </span>
      ))}
      <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
    </Button>
  );
}

// The name and, for dishes, the description: the menu's default language shows at once, the other two
// fold behind a button. Folded inputs stay in the form (hidden), so it still reads and sends them.
export function NameFields({
  initial,
  descriptions = false,
  defaultLanguage,
  error,
}: {
  initial?: Names & Partial<MenuItem>;
  descriptions?: boolean;
  defaultLanguage: Language;
  error: unknown;
}) {
  const language = useStaffLanguage();
  const m = menuMessages[language];
  const errors = fieldErrors(error, language);
  const othersId = useId();
  const others = otherLanguages(defaultLanguage);
  const [open, setOpen] = useState(() => othersStartOpen(initial, defaultLanguage));
  const [filled, setFilled] = useState(
    () =>
      Object.fromEntries(
        languages.map(({ code, suffix }) => [code, !!initial?.[`name${suffix}`]?.trim()]),
      ) as Record<Language, boolean>,
  );
  // A server error on a folded field unfolds it, so the marked field can be seen.
  const othersInvalid = others.some(
    ({ suffix }) => errors[`name${suffix}`] || errors[`description${suffix}`],
  );
  const shown = open || othersInvalid;
  const fields = ({ code, suffix }: (typeof languages)[number]) => (
    <>
      <Field>
        <FieldLabel htmlFor={`name${suffix}`}>{m.nameIn(m.languageNames[code])}</FieldLabel>
        <Input
          id={`name${suffix}`}
          name={`name${suffix}`}
          lang={code}
          maxLength={descriptions ? 150 : 100}
          defaultValue={initial?.[`name${suffix}`] ?? ""}
          aria-invalid={!!errors[`name${suffix}`]}
          aria-describedby={errors[`name${suffix}`] ? `name${suffix}-error` : undefined}
          onChange={(event) => {
            const now = !!event.target.value.trim();
            setFilled((current) => (current[code] === now ? current : { ...current, [code]: now }));
          }}
        />
        {errors[`name${suffix}`] && (
          <FieldError id={`name${suffix}-error`}>{errors[`name${suffix}`].join(" ")}</FieldError>
        )}
      </Field>
      {descriptions && (
        <Field>
          <FieldLabel htmlFor={`description${suffix}`}>
            {m.descriptionIn(m.languageNames[code])}
          </FieldLabel>
          <Textarea
            id={`description${suffix}`}
            name={`description${suffix}`}
            lang={code}
            className="min-h-20"
            defaultValue={initial?.[`description${suffix}`] ?? ""}
            aria-invalid={!!errors[`description${suffix}`]}
            aria-describedby={
              errors[`description${suffix}`] ? `description${suffix}-error` : undefined
            }
          />
          {errors[`description${suffix}`] && (
            <FieldError id={`description${suffix}-error`}>
              {errors[`description${suffix}`].join(" ")}
            </FieldError>
          )}
        </Field>
      )}
    </>
  );
  return (
    <div className="space-y-3">
      {fields(languageOf(defaultLanguage))}
      <OtherLanguagesToggle
        others={others.map(({ code }) => code)}
        filled={filled}
        open={shown}
        controls={othersId}
        toggle={() => setOpen(!shown)}
      />
      <div id={othersId} hidden={!shown} className="space-y-4">
        {others.map((other) => (
          <fieldset key={other.code} className="space-y-3 rounded-xl border p-3">
            <legend className="px-1 text-sm font-medium text-muted-foreground">
              {m.languageNames[other.code]}
            </legend>
            {fields(other)}
          </fieldset>
        ))}
      </div>
    </div>
  );
}

// The EU allergen checklist, shared by dishes and their options: compact names in two or three
// columns, with each allergen's description only on request.
export function AllergenChecks({
  menu,
  codes,
  change,
}: {
  menu: Menu;
  codes: string[];
  change: (codes: string[]) => void;
}) {
  const language = useStaffLanguage();
  const m = menuMessages[language];
  const [details, setDetails] = useState(false);
  const listId = useId();
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="ghost"
        className="-ml-3"
        aria-expanded={details}
        aria-controls={listId}
        onClick={() => setDetails(!details)}
      >
        <Info aria-hidden="true" />
        {m.allergenDetails}
        <ChevronDown className={cn("transition-transform", details && "rotate-180")} />
      </Button>
      <div
        id={listId}
        className={cn("grid gap-2", details ? "sm:grid-cols-2" : "grid-cols-2 sm:grid-cols-3")}
      >
        {menu.allergens.map((option) => (
          <label
            key={option.code}
            className={cn(
              "flex min-h-11 min-w-0 cursor-pointer rounded-xl border text-sm transition-colors has-data-checked:border-primary/40 has-data-checked:bg-accent",
              details ? "items-start gap-3 p-3" : "items-center gap-2 px-2.5 py-2",
            )}
          >
            <Checkbox
              className={cn(details && "mt-0.5")}
              checked={codes.includes(option.code)}
              onCheckedChange={(checked) =>
                change(
                  checked ? [...codes, option.code] : codes.filter((code) => code !== option.code),
                )
              }
            />
            <span className="min-w-0 wrap-break-word">
              {allergenLabel(option, language)}
              {details && (
                <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                  {m.allergenHints[option.code] ?? option.description}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

// Stays in view at the bottom of the editor sheet, however long the form is. The message (a failed
// check or save) sits above the buttons, so it appears where Save was tapped.
export function Actions({
  busy,
  cancel,
  message,
  saveDisabled = false,
}: Pick<FormProps, "busy" | "cancel"> & { message?: ReactNode; saveDisabled?: boolean }) {
  const m = menuMessages[useStaffLanguage()];
  return (
    <div className="sticky bottom-0 -mx-4 space-y-3 border-t bg-popover px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {message}
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="outline" onClick={cancel} disabled={busy}>
          {m.cancel}
        </Button>
        <Button type="submit" disabled={busy || saveDisabled}>
          {busy ? m.saving : m.save}
        </Button>
      </div>
    </div>
  );
}

export function CategoryForm({
  initial,
  defaultLanguage,
  busy,
  error,
  cancel,
  save,
  feedback,
}: FormProps & { initial?: Category; defaultLanguage: Language }) {
  const m = menuMessages[useStaffLanguage()];
  const [validation, setValidation] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const names = namesFrom(new FormData(event.currentTarget));
    if (!Object.values(names).some(Boolean)) {
      setValidation(m.namesInvalid);
      reveal(firstName(event.currentTarget, defaultLanguage));
      return;
    }
    setValidation("");
    save(names);
  }
  return (
    <form onSubmit={submit} className="space-y-5" aria-busy={busy}>
      <FieldDescription>{m.nameHint}</FieldDescription>
      <FieldSet disabled={busy} className="gap-5">
        <NameFields initial={initial} defaultLanguage={defaultLanguage} error={error} />
        <Errors error={error} />
        <Actions
          busy={busy}
          cancel={cancel}
          message={validation ? <FieldError>{validation}</FieldError> : feedback}
        />
      </FieldSet>
    </form>
  );
}

export function ItemForm({
  initial,
  menu,
  categoryId,
  busy,
  error,
  cancel,
  save,
  feedback,
}: FormProps & {
  initial?: MenuItem;
  menu: Menu;
  categoryId: string;
}) {
  const language = useStaffLanguage();
  const m = menuMessages[language];
  const [codes, setCodes] = useState(initial?.allergenCodes ?? []);
  const [reviewed, setReviewed] = useState(initial?.allergenReviewed ?? false);
  const [groupIds, setGroupIds] = useState(initial?.optionGroupIds ?? []);
  // Followed only to show how much the sale takes off; the form still reads both fields on submit.
  const [priceText, setPriceText] = useState(initial ? formatCents(initial.priceCents) : "");
  const [saleText, setSaleText] = useState(() => {
    const sale = initial?.salePriceCents ?? null;
    return sale === null ? "" : formatCents(sale);
  });
  const [validation, setValidation] = useState("");
  const reviewBox = useRef<HTMLElement>(null);
  const typedPrice = parsePrice(priceText);
  const typedSale = saleText.trim() ? parsePrice(saleText) : null;
  const saving =
    typedPrice !== null && typedSale !== null && typedSale < typedPrice
      ? {
          amount: formatMoney(typedPrice - typedSale, language),
          percent: Math.round(((typedPrice - typedSale) * 100) / typedPrice),
        }
      : null;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const names = namesFrom(data);
    const priceCents = parsePrice(String(data.get("price")));
    const saleInput = String(data.get("salePrice")).trim();
    const salePriceCents = saleInput ? parsePrice(saleInput) : null;
    function fail(message: string, field: Element | null) {
      setValidation(message);
      reveal(field);
    }
    if (!Object.values(names).some(Boolean)) {
      fail(m.namesInvalid, firstName(form, menu.defaultLanguage));
      return;
    }
    if (priceCents === null) {
      fail(m.priceInvalid, form.elements.namedItem("price") as Element | null);
      return;
    }
    if (saleInput && (salePriceCents === null || salePriceCents >= priceCents)) {
      fail(m.saleInvalid, form.elements.namedItem("salePrice") as Element | null);
      return;
    }
    if (!reviewed) {
      fail(m.reviewRequired, reviewBox.current);
      return;
    }
    setValidation("");
    save({
      ...names,
      categoryId: data.get("categoryId"),
      itemCode: data.get("itemCode"),
      priceCents,
      salePriceCents,
      ...Object.fromEntries(
        languages.map(({ suffix }) => [`description${suffix}`, data.get(`description${suffix}`)]),
      ),
      allergenCodes: codes,
      allergenReviewed: reviewed,
      // Sent in the restaurant-wide order; the server keeps that order whatever it receives.
      optionGroupIds: menu.optionGroups.map((g) => g.id).filter((id) => groupIds.includes(id)),
    });
  }
  return (
    <form onSubmit={submit} className="space-y-5" aria-busy={busy}>
      <FieldDescription>{m.nameHint}</FieldDescription>
      <FieldSet disabled={busy} className="gap-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="categoryId">{m.category}</FieldLabel>
            <NativeSelect
              id="categoryId"
              name="categoryId"
              defaultValue={initial?.categoryId ?? categoryId}
              required
              className="w-full"
            >
              {menu.categories.map((category) => (
                <NativeSelectOption key={category.id} value={category.id}>
                  {displayName(category, menu.defaultLanguage, language).text}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="price">{m.price}</FieldLabel>
            <Input
              id="price"
              name="price"
              inputMode="decimal"
              required
              maxLength={17}
              defaultValue={initial ? formatCents(initial.priceCents) : ""}
              aria-describedby="price-hint"
              onChange={(event) => setPriceText(event.target.value)}
            />
            <FieldDescription id="price-hint">{m.priceHint}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="salePrice">{m.salePrice}</FieldLabel>
            <Input
              id="salePrice"
              name="salePrice"
              inputMode="decimal"
              maxLength={17}
              defaultValue={saleText}
              aria-describedby="sale-price-hint"
              onChange={(event) => setSaleText(event.target.value)}
            />
            <FieldDescription id="sale-price-hint">
              {saving ? m.saleSaving(saving.amount, saving.percent) : m.salePriceHint}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="itemCode">{m.itemCode}</FieldLabel>
            <Input
              id="itemCode"
              name="itemCode"
              defaultValue={initial?.itemCode ?? ""}
              maxLength={40}
            />
          </Field>
        </div>
        <NameFields
          initial={initial}
          descriptions
          defaultLanguage={menu.defaultLanguage}
          error={error}
        />
        <fieldset className="space-y-3">
          <legend className="mb-3 font-medium">{m.allergens}</legend>
          <AllergenChecks
            menu={menu}
            codes={codes}
            change={(next) => {
              setCodes(next);
              setReviewed(false);
            }}
          />
          <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-warning/60 bg-warning-soft p-3 text-sm font-medium">
            <Checkbox
              ref={reviewBox}
              className="mt-0.5"
              checked={reviewed}
              onCheckedChange={(checked) => setReviewed(checked)}
            />
            {m.review}
          </label>
          <FieldDescription>{m.reviewHint}</FieldDescription>
          {/* Options taken from a dish keep no link to it, so a changed recipe needs a second edit. */}
          {menu.optionGroups.length > 0 && (
            <FieldDescription>{m.dishInGroupsHint}</FieldDescription>
          )}
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-1 font-medium">{m.optionGroupsField}</legend>
          <FieldDescription>
            {menu.optionGroups.length ? m.optionGroupsHint : m.noGroupsForItem}
          </FieldDescription>
          <div className="grid gap-2 sm:grid-cols-2">
            {menu.optionGroups.map((group) => (
              <label
                key={group.id}
                className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition-colors has-data-checked:border-primary/40 has-data-checked:bg-accent"
              >
                <Checkbox
                  className="mt-0.5"
                  checked={groupIds.includes(group.id)}
                  onCheckedChange={(checked) =>
                    setGroupIds(
                      checked ? [...groupIds, group.id] : groupIds.filter((id) => id !== group.id),
                    )
                  }
                />
                <span className="min-w-0">
                  <span className="font-medium wrap-break-word">
                    {displayName(group, menu.defaultLanguage, language).text}
                  </span>
                  <span className="mt-1 block text-xs leading-5 wrap-break-word text-muted-foreground">
                    {m.rule(group.minSelect, group.maxSelect)} ·{" "}
                    {optionPreview(group, menu, language)}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <Errors error={error} />
        <Actions
          busy={busy}
          cancel={cancel}
          message={validation ? <FieldError>{validation}</FieldError> : feedback}
        />
      </FieldSet>
    </form>
  );
}

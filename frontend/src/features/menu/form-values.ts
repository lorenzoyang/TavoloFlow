import { formatCents } from "@/lib/format";
import { displayName, type Language, type Names } from "@/lib/language";
import type { Menu, OptionGroup } from "./api";
import { languages } from "./messages";

// The trimmed name fields of a menu form, null where left blank.
export function namesFrom(data: FormData) {
  return Object.fromEntries(
    languages.map(({ suffix }) => [
      `name${suffix}`,
      String(data.get(`name${suffix}`) ?? "").trim() || null,
    ]),
  );
}

// Name forms show the menu's default language first; the other two fold away behind a button.
export const languageOf = (code: Language) => languages.find((language) => language.code === code)!;
export const otherLanguages = (first: Language) =>
  languages.filter((language) => language.code !== first);

// The default language's name input, always shown: where a form without any name is fixed.
export const firstName = (form: HTMLFormElement, first: Language) =>
  form.elements.namedItem(`name${languageOf(first).suffix}`) as Element | null;

// The other languages start folded unless they hold the only name, so a dish named only in Chinese on
// an English menu never opens on an empty name field.
export function othersStartOpen(names: Partial<Names> | undefined, first: Language) {
  const filled = (code: Language) => !!names?.[`name${languageOf(code).suffix}`]?.trim();
  return !filled(first) && otherLanguages(first).some(({ code }) => filled(code));
}

// Save sits in the editor's sticky footer, so a failed check brings the field to fix into the middle
// of the sheet and focuses it.
export function reveal(field: Element | null) {
  if (!(field instanceof HTMLElement)) return;
  field.scrollIntoView({ block: "center", behavior: "smooth" });
  field.focus({ preventScroll: true });
}

// "中杯 · 大杯 +1.00": tells apart groups with the same name, such as two size groups priced differently.
export function optionPreview(group: OptionGroup, menu: Menu, language: Language) {
  return group.options
    .map(
      (option) =>
        displayName(option, menu.defaultLanguage, language).text +
        (option.priceDeltaCents > 0 ? ` +${formatCents(option.priceDeltaCents)}` : ""),
    )
    .join(" · ");
}

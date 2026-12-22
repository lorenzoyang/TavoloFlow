export type Language = "zh" | "it" | "en";
export type Names = { nameZh: string | null; nameIt: string | null; nameEn: string | null };

export const LANGUAGES: readonly Language[] = ["zh", "it", "en"];

// Each language names itself, so someone who cannot read the current interface still finds theirs.
export const LANGUAGE_NAMES: Record<Language, string> = {
  zh: "中文",
  it: "Italiano",
  en: "English",
};

export function isLanguage(value: unknown): value is Language {
  return value === "zh" || value === "it" || value === "en";
}

// The first browser language we support, by primary subtag: "zh-TW" is Chinese, "it-IT" Italian.
export function browserLanguage(languages: readonly string[]): Language {
  for (const tag of languages) {
    const primary = tag.split("-")[0].toLowerCase();
    if (isLanguage(primary)) return primary;
  }
  return "en";
}

const htmlLanguages: Record<Language, string> = { zh: "zh-CN", it: "it", en: "en" };

// The value for <html lang>, so screen readers and fonts pick the right language.
export function htmlLang(language: Language) {
  return htmlLanguages[language];
}

// An explicit viewer choice takes precedence over the restaurant's persistent preference.
export function displayName(names: Names, defaultLanguage: Language, selectedLanguage?: Language) {
  const values = { zh: names.nameZh, it: names.nameIt, en: names.nameEn };
  const priority = new Set<Language>([
    ...(selectedLanguage ? [selectedLanguage] : []),
    defaultLanguage,
    "it",
    "zh",
    "en",
  ]);
  const language = [...priority].find((key) => values[key]?.trim()) ?? defaultLanguage;
  return { text: values[language]?.trim() ?? "", language };
}

type Descriptions = Record<"descriptionZh" | "descriptionIt" | "descriptionEn", string | null>;

// A description follows the language its dish's name resolved to, so the two never mix languages.
export const descriptionIn = (item: Descriptions, language: Language) =>
  ({ zh: item.descriptionZh, it: item.descriptionIt, en: item.descriptionEn })[language];

import type { MenuItem } from "../menu/api.ts";

type SearchedDish = Pick<MenuItem, "itemCode" | "nameZh" | "nameIt" | "nameEn">;

// Case and accents never matter, so "caffe" finds "Caffè".
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

// Dishes whose code or name, in any language, contains every typed word: staff search in their own
// language or by the number printed on the menu. An exact code comes first, so "1" shows dish 1 before
// 10 and 21; the rest keep the menu's order.
export function searchDishes<T extends SearchedDish>(items: readonly T[], query: string): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const code = words.join(" ");
  const isCode = (item: T) => plain(item.itemCode ?? "") === code;
  return items
    .filter((item) => {
      const text = plain(
        [item.itemCode, item.nameZh, item.nameIt, item.nameEn].filter(Boolean).join("\n"),
      );
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => Number(isCode(b)) - Number(isCode(a)));
}

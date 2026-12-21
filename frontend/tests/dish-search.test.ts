import assert from "node:assert/strict";
import test from "node:test";
import { searchDishes } from "../src/features/dining/dish-search.ts";

const dish = (itemCode: string | null, nameZh: string | null, nameIt: string, nameEn = "") => ({
  itemCode,
  nameZh,
  nameIt,
  nameEn,
});
const menu = [
  dish("10", "豚骨拉面", "Ramen tonkotsu", "Tonkotsu ramen"),
  dish("1", "日式煎饺", "Gyoza alla piastra"),
  dish("B2", null, "Caffè freddo", "Iced coffee"),
];
const codes = (query: string) => searchDishes(menu, query).map((item) => item.itemCode);

test("a dish is found by any of its names, whatever the interface language", () => {
  assert.deepEqual(codes("豚骨"), ["10"]);
  assert.deepEqual(codes("piastra"), ["1"]);
  assert.deepEqual(codes("coffee"), ["B2"]);
});

test("case, accents and surrounding spaces do not matter", () => {
  assert.deepEqual(codes("  CAFFE "), ["B2"]);
  assert.deepEqual(codes("caffè"), ["B2"]);
  assert.deepEqual(codes("b2"), ["B2"]);
});

test("every typed word must match, in any order", () => {
  assert.deepEqual(codes("tonk ram"), ["10"]);
  assert.deepEqual(codes("ramen freddo"), []);
});

test("an exact code comes before the codes that contain it", () => {
  assert.deepEqual(codes("1"), ["1", "10"]);
});

test("nothing typed keeps the menu as it is, and nothing found is empty", () => {
  assert.deepEqual(codes("   "), ["10", "1", "B2"]);
  assert.deepEqual(codes("pizza"), []);
});

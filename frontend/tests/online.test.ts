import assert from "node:assert/strict";
import { test } from "node:test";
import { onlineOrdersMessages } from "../src/features/online/messages.ts";
import { pickupMessages } from "../src/features/online/pickup-messages.ts";
import {
  activeProgress,
  applyTierAmount,
  bandMinOrderShortfall,
  CLOSING_MINUTES,
  couponInput,
  DELIVERY_MINUTES,
  deliveryAutoQuotes,
  deliveryDraft,
  deliveryInput,
  deliveryTierRanges,
  emptyTierDraft,
  formatCountdown,
  showsCountdown,
  formatMinute,
  hourRuns,
  mapsUrl,
  MAX_DELIVERY_TIERS,
  originMapsUrl,
  parseOrigin,
  routeUrl,
  MAX_WAITING_REQUESTS,
  normalizeCouponCode,
  normalizePhone,
  OPENING_MINUTES,
  paymentDeliveryWarning,
  pendingBanner,
  PICKUP_MINUTES,
  rejectReasons,
  requestTimes,
  restoresBaseDeliveryFee,
  sameDelivery,
  sameDeliveryTier,
  tierAmountConflict,
  tierAmountLimit,
  copyDay,
  sameHours,
  typedDeliveryFee,
  weekDraft,
  weekHours,
  type WeekDraft,
} from "../src/features/online/state.ts";
import {
  namesSession,
  sessionDetail,
  sessionText,
  sessionTitle,
  type SessionNaming,
} from "../src/lib/session-label.ts";

test("phones keep an optional plus and 6-15 digits, like the server", () => {
  assert.equal(normalizePhone(" +39 333 123 4567 "), "+393331234567");
  assert.equal(normalizePhone("0212345678"), "0212345678");
  assert.equal(normalizePhone("+123456789012345"), "+123456789012345");
  for (const invalid of [
    "12345",
    "+1234567890123456",
    "+39-333-1234567",
    "++39333",
    "39+333123",
    "",
  ])
    assert.equal(normalizePhone(invalid), null, invalid);
});

test("the hours editor offers 24-hour quarter hours, ending up to 24:00", () => {
  assert.equal(OPENING_MINUTES.length, 96);
  assert.equal(CLOSING_MINUTES.length, 96);
  assert.deepEqual(OPENING_MINUTES.slice(0, 3), [0, 15, 30]);
  assert.equal(OPENING_MINUTES.at(-1), 1425);
  assert.deepEqual(CLOSING_MINUTES.slice(0, 2), [15, 30]);
  assert.equal(CLOSING_MINUTES.at(-1), 1440);
  assert.ok(OPENING_MINUTES.every((minute, index) => CLOSING_MINUTES[index] === minute + 15));
  assert.equal(formatMinute(0), "00:00");
  assert.equal(formatMinute(75), "01:15");
  assert.equal(formatMinute(1425), "23:45");
  assert.equal(formatMinute(1440), "24:00");
});

const empty = (): WeekDraft => weekDraft([]);

test("the hours summary joins consecutive days with the same slots", () => {
  const lunch = (weekday: number) => ({ weekday, opensMinute: 720, closesMinute: 870 });
  const dinner = (weekday: number) => ({ weekday, opensMinute: 1140, closesMinute: 1440 });
  // Monday to Friday lunch and dinner (given out of order), Saturday dinner only, Sunday closed.
  const hours = [1, 2, 3, 4, 5].flatMap((day) => [dinner(day), lunch(day)]).concat(dinner(6));
  assert.deepEqual(hourRuns(hours), [
    {
      from: 1,
      to: 5,
      slots: [
        { opens: 720, closes: 870 },
        { opens: 1140, closes: 1440 },
      ],
    },
    { from: 6, to: 6, slots: [{ opens: 1140, closes: 1440 }] },
    { from: 7, to: 7, slots: [] },
  ]);
  // A different day in the middle splits the run; closed days join like open ones.
  assert.deepEqual(
    hourRuns([lunch(1), dinner(2), lunch(3)]).map(({ from, to }) => [from, to]),
    [
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 7],
    ],
  );
  assert.deepEqual(hourRuns([]), [{ from: 1, to: 7, slots: [] }]);
});

test("a valid week becomes sorted hours and round-trips through the draft", () => {
  const week = empty();
  week[1] = [
    { opens: 1080, closes: 1440 },
    { opens: 720, closes: 900 },
  ];
  week[7] = [{ opens: 660, closes: 870 }];
  const result = weekHours(week);
  assert.deepEqual(result, {
    ok: true,
    hours: [
      { weekday: 1, opensMinute: 720, closesMinute: 900 },
      { weekday: 1, opensMinute: 1080, closesMinute: 1440 },
      { weekday: 7, opensMinute: 660, closesMinute: 870 },
    ],
  });
  assert.ok(result.ok);
  const again = weekHours(weekDraft(result.hours));
  assert.ok(again.ok && sameHours(again.hours, result.hours));
  // A slot ending at midnight stays 24:00 in the draft, the value the closing menu offers.
  assert.deepEqual(weekDraft(result.hours)[1][1], { opens: 1080, closes: 1440 });
  // Adjacent slots are allowed.
  week[2] = [
    { opens: 720, closes: 900 },
    { opens: 900, closes: 960 },
  ];
  assert.equal(weekHours(week).ok, true);
});

test("copying a day replaces the chosen days' slots with independent copies", () => {
  const week = empty();
  week[2] = [
    { opens: 720, closes: 900 },
    { opens: 1140, closes: 1440 },
  ];
  week[3] = [{ opens: 660, closes: 840 }];
  const copied = copyDay(week, 2, [2, 3, 4]);
  assert.deepEqual(copied[3], week[2]);
  assert.deepEqual(copied[4], week[2]);
  // The source day, the days not chosen and the original draft stay as they were.
  assert.equal(copied[2], week[2]);
  assert.deepEqual(copied[1], []);
  assert.deepEqual(week[3], [{ opens: 660, closes: 840 }]);
  // Editing a copy never edits the source.
  copied[3][0].opens = 600;
  assert.equal(week[2][0].opens, 720);
  // Copying a closed day closes the chosen days.
  assert.deepEqual(copyDay(week, 1, [3])[3], []);
});

test("invalid days name the weekday and the problem", () => {
  const cases: [WeekDraft[number], string][] = [
    [[{ opens: 900, closes: 720 }], "order"],
    [[{ opens: 720, closes: 720 }], "order"],
    [
      [
        { opens: 720, closes: 900 },
        { opens: 840, closes: 1080 },
      ],
      "overlap",
    ],
    [
      [
        { opens: 480, closes: 540 },
        { opens: 720, closes: 900 },
        { opens: 1080, closes: 1320 },
      ],
      "tooMany",
    ],
  ];
  for (const [slots, problem] of cases) {
    const week = empty();
    week[3] = slots;
    assert.deepEqual(weekHours(week), { ok: false, weekday: 3, problem });
  }
  assert.equal(
    sameHours(
      [{ weekday: 1, opensMinute: 720, closesMinute: 900 }],
      [{ weekday: 1, opensMinute: 720, closesMinute: 901 }],
    ),
    false,
  );
});

test("the banner counts waiting and paid requests and warns once the cap stops new orders", () => {
  const requests = (count: number, paid = 0) =>
    Array.from({ length: count }, (_, i) => ({ paid: i < paid }));
  assert.equal(pendingBanner([]), null);
  assert.deepEqual(pendingBanner(requests(3)), { full: false, count: 3, paid: 0 });
  assert.deepEqual(pendingBanner(requests(3, 2)), { full: false, count: 3, paid: 2 });
  assert.deepEqual(pendingBanner(requests(MAX_WAITING_REQUESTS, 1)), {
    full: true,
    count: 20,
    paid: 1,
  });
  // The banner can still describe an oversized list, including requests made before the cross-day lock.
  assert.deepEqual(pendingBanner(requests(21)), { full: true, count: 21, paid: 0 });
});

test("waiting and remaining time follow the server's clock, not the device's", () => {
  const request = { submittedAt: "2026-11-16T11:00:00Z", expiresAt: "2026-11-16T11:10:00Z" };
  // The device clock runs an hour behind; only the time since the list arrived comes from it.
  const receivedAt = Date.parse("2026-11-16T10:03:00Z");
  assert.deepEqual(requestTimes(request, "2026-11-16T11:03:00Z", receivedAt, receivedAt + 30_500), {
    waitedMinutes: 3,
    remainingSeconds: 390,
  });
  assert.deepEqual(requestTimes(request, "2026-11-16T11:12:00Z", receivedAt, receivedAt), {
    waitedMinutes: 12,
    remainingSeconds: 0,
  });
  assert.equal(formatCountdown(390), "6:30");
  assert.equal(formatCountdown(65), "1:05");
  assert.equal(formatCountdown(0), "0:00");
});

test("only a request with more than ten minutes left shows by when to confirm", () => {
  assert.equal(showsCountdown(600), true);
  assert.equal(showsCountdown(0), true);
  // A reservation made outside the hours, waiting for the opening.
  assert.equal(showsCountdown(601), false);
});

test("an accepted order is cooking, ready or entirely cancelled", () => {
  assert.equal(activeProgress({ newItemCount: 1, readyItemCount: 2 }), "preparing");
  assert.equal(activeProgress({ newItemCount: 0, readyItemCount: 1 }), "ready");
  assert.equal(activeProgress({ newItemCount: 0, readyItemCount: 0 }), "cancelled");
});

test("sessions are named by their table or their online ticket in every language", () => {
  const table: SessionNaming = { channel: "DINE_IN", tableLabel: "5", online: null };
  const pickup: SessionNaming = {
    channel: "PICKUP",
    tableLabel: null,
    online: { number: 12, customerName: "Marco", estimatedAt: "2026-11-16T17:25:00Z" },
  };
  assert.equal(sessionTitle(table, "zh"), "5 桌");
  assert.equal(sessionDetail(table, "it"), null);
  assert.equal(sessionText(table, "en"), "Table 5");
  assert.equal(sessionTitle(pickup, "zh"), "自取 #12");
  assert.equal(sessionTitle(pickup, "it"), "Ritiro #12");
  assert.equal(sessionText(pickup, "en"), "Pickup #12 · Marco · Expected 18:25");
  assert.equal(sessionTitle({ ...pickup, channel: "DELIVERY" }, "it"), "Consegna #12");
  const scheduled: SessionNaming = {
    ...pickup,
    online: { ...pickup.online!, requestedPickupAt: "2026-11-22T11:00:00Z" },
  };
  assert.match(
    sessionDetail(scheduled, "en")?.time ?? "",
    /^Scheduled pickup · Sun,? 22 Nov,? 12:00$/,
  );
  assert.match(sessionDetail(scheduled, "it")?.time ?? "", /^Ritiro programmato · .*12:00$/);
  assert.match(sessionDetail(scheduled, "zh")?.time ?? "", /^预约取餐 · .*12:00$/);
  // Contact data cleared after 30 days leaves the number and the estimated time.
  const cleared = { ...pickup, online: { ...pickup.online!, customerName: null } };
  assert.equal(sessionText(cleared, "zh"), "自取 #12 · 预计 18:25");
  assert.equal(namesSession(table), true);
  assert.equal(namesSession(pickup), true);
  assert.equal(namesSession({ ...table, tableLabel: null }), false);
  assert.equal(namesSession({ ...pickup, online: null }), false);
});

const noDelivery = {
  deliveryEnabled: false,
  deliveryNoteZh: null,
  deliveryNoteIt: null,
  deliveryNoteEn: null,
  deliveryOriginLat: null,
  deliveryOriginLng: null,
  deliveryTiers: [],
  deliveryAutoQuote: false,
};
const noNotes = { zh: "", it: "", en: "" };
const blankDraft = { tiers: [], notes: noNotes, enabled: false };

test("a picked delivery band survives only an unchanged refresh, including its minimum", () => {
  const picked = { maxMeters: 3000, feeCents: 250, minOrderCents: 500, freeDeliveryMinCents: 2000 };
  assert.ok(sameDeliveryTier(picked, { ...picked }));
  for (const edit of [
    { minOrderCents: 1000 },
    { minOrderCents: null },
    { freeDeliveryMinCents: null },
    { feeCents: 0 },
    { maxMeters: 4000 },
  ]) {
    assert.equal(sameDeliveryTier(picked, { ...picked, ...edit }), false);
  }
});

test("delivery settings trim notes, store blanks as null and reject notes over 500 characters", () => {
  const saved = { ...noDelivery, deliveryNoteIt: "Solo Prato centro" };
  const draft = deliveryDraft(saved);
  assert.deepEqual(draft, { ...blankDraft, notes: { zh: "", it: "Solo Prato centro", en: "" } });
  const unchanged = deliveryInput(draft, false);
  assert.ok(unchanged.ok && sameDelivery(unchanged.input, saved));

  const edited = deliveryInput(
    {
      ...blankDraft,
      notes: { zh: "   ", it: "  Solo Prato centro  ", en: ` ${"a".repeat(500)} ` },
    },
    false,
  );
  assert.deepEqual(edited, {
    ok: true,
    input: {
      enabled: false,
      noteZh: null,
      noteIt: "Solo Prato centro",
      noteEn: "a".repeat(500),
      tiers: [],
    },
  });
  assert.ok(edited.ok && !sameDelivery(edited.input, saved));

  assert.deepEqual(
    deliveryInput({ ...blankDraft, notes: { zh: "配".repeat(501), it: "", en: "" } }, false),
    { ok: false, problem: { field: "note", language: "zh" } },
  );
});

test("each band keeps its minimum order, and its free threshold must be above it", () => {
  const saved = {
    ...noDelivery,
    deliveryTiers: [
      { maxMeters: 3000, feeCents: 200, minOrderCents: 1500, freeDeliveryMinCents: 3000 },
      { maxMeters: 6000, feeCents: 400, minOrderCents: 2500, freeDeliveryMinCents: null },
    ],
  };
  const draft = deliveryDraft(saved);
  assert.deepEqual(
    draft.tiers.map((tier) => [tier.minOrderCents, tier.freeDeliveryMinCents]),
    [
      [1500, 3000],
      [2500, null],
    ],
  );
  const same = deliveryInput(draft, false);
  assert.ok(same.ok && sameDelivery(same.input, saved));
  // A changed minimum is a change to save.
  const raised = deliveryInput(
    { ...draft, tiers: applyTierAmount(draft.tiers, "minOrderCents", 2500, [1], 2600) },
    false,
  );
  assert.ok(raised.ok && !sameDelivery(raised.input, saved));
  // A threshold equal to or below the band's minimum would always be free: refused, naming the band.
  for (const threshold of [1500, 1000]) {
    const tiers = draft.tiers.map((tier, index) =>
      index === 0 ? { ...tier, freeDeliveryMinCents: threshold } : tier,
    );
    assert.deepEqual(tierAmountConflict(tiers), 0);
    assert.deepEqual(deliveryInput({ ...draft, tiers }, false), {
      ok: false,
      problem: { field: "tierAmounts", index: 0 },
    });
  }
  assert.equal(tierAmountConflict(draft.tiers), null);
});

test("a group's amount must clear the other amount of every band it selects", () => {
  const tiers = [
    { ...emptyTierDraft, km: "2", fee: "2", minOrderCents: 1500, freeDeliveryMinCents: 3000 },
    { ...emptyTierDraft, km: "4", fee: "3", minOrderCents: 2000, freeDeliveryMinCents: 4000 },
    { ...emptyTierDraft, km: "6", fee: "4", minOrderCents: null, freeDeliveryMinCents: null },
  ];
  // A threshold must be above the highest minimum it covers, which is the amount reported.
  assert.equal(tierAmountLimit(tiers, "freeDeliveryMinCents", [0, 1], 2000), 2000);
  assert.equal(tierAmountLimit(tiers, "freeDeliveryMinCents", [0, 1], 2001), null);
  assert.equal(tierAmountLimit(tiers, "freeDeliveryMinCents", [0], 1500), 1500);
  // A minimum must be below the lowest threshold it covers.
  assert.equal(tierAmountLimit(tiers, "minOrderCents", [0, 1], 3000), 3000);
  assert.equal(tierAmountLimit(tiers, "minOrderCents", [0, 1], 2999), null);
  assert.equal(tierAmountLimit(tiers, "minOrderCents", [1], 3500), null);
  // A band without the other amount sets no limit.
  assert.equal(tierAmountLimit(tiers, "minOrderCents", [2], 99_999), null);
  assert.equal(tierAmountLimit(tiers, "freeDeliveryMinCents", [2], 1), null);
});

test("staff see how much a picked band's minimum is still missing", () => {
  assert.equal(bandMinOrderShortfall({ minOrderCents: 2500 }, 2000), 500);
  assert.equal(bandMinOrderShortfall({ minOrderCents: 2500 }, 2500), 0);
  assert.equal(bandMinOrderShortfall({ minOrderCents: 2500 }, 3000), 0);
  assert.equal(bandMinOrderShortfall({ minOrderCents: null }, 0), 0);
});

test("coordinates are pasted as Google Maps copies them, latitude first, rounded to six decimals", () => {
  assert.deepEqual(parseOrigin("43.88015, 11.09612"), { lat: 43.88015, lng: 11.09612 });
  assert.deepEqual(parseOrigin(" 43.8801534 ,11.0961216 "), { lat: 43.880153, lng: 11.096122 });
  assert.deepEqual(parseOrigin("-33.8688, 151.2093"), { lat: -33.8688, lng: 151.2093 });
  // Google's own example of the format it uses.
  assert.deepEqual(parseOrigin("41.40338, 2.17403"), { lat: 41.40338, lng: 2.17403 });
  for (const value of [
    "",
    "43.88015",
    "43,88015, 11,09612",
    "41,40338, 2,17403",
    "91, 11",
    "43.88, 181",
    "https://maps.app.goo.gl/abc123",
    "@43.88015,11.09612,17z",
  ])
    assert.equal(parseOrigin(value), null, value);
  assert.equal(
    originMapsUrl({ lat: 43.88015, lng: 11.09612 }),
    "https://www.google.com/maps/search/?api=1&query=43.88015,11.09612",
  );
  assert.equal(
    routeUrl({ lat: 43.88015, lng: 11.09612 }, "Via Roma 1, Prato"),
    "https://www.google.com/maps/dir/?api=1&origin=43.88015,11.09612&destination=Via%20Roma%201%2C%20Prato&travelmode=driving",
  );
});

test("fee bands take kilometres and a fee, save nearest first and round-trip unchanged", () => {
  const saved = {
    ...noDelivery,
    deliveryEnabled: true,
    deliveryOriginLat: 43.88015,
    deliveryOriginLng: 11.09612,
    deliveryTiers: [
      { maxMeters: 2500, feeCents: 0, minOrderCents: null, freeDeliveryMinCents: null },
      { maxMeters: 6000, feeCents: 400, minOrderCents: 1500, freeDeliveryMinCents: 3000 },
    ],
  };
  const draft = deliveryDraft(saved);
  assert.deepEqual(draft, {
    ...blankDraft,
    enabled: true,
    tiers: [
      { km: "2.5", fee: "0.00", minOrderCents: null, freeDeliveryMinCents: null },
      { km: "6", fee: "4.00", minOrderCents: 1500, freeDeliveryMinCents: 3000 },
    ],
  });
  const same = deliveryInput(draft, true);
  assert.ok(same.ok && sameDelivery(same.input, saved));

  // Typed in any order with a decimal comma; saved nearest first.
  const typed = deliveryInput(
    {
      ...draft,
      tiers: [
        { ...emptyTierDraft, km: "10", fee: "6" },
        { ...emptyTierDraft, km: "0,5", fee: "0" },
        { ...emptyTierDraft, km: "30", fee: "12,50" },
      ],
    },
    true,
  );
  assert.ok(typed.ok);
  assert.deepEqual(typed.input.tiers, [
    { maxMeters: 500, feeCents: 0, minOrderCents: null, freeDeliveryMinCents: null },
    { maxMeters: 10_000, feeCents: 600, minOrderCents: null, freeDeliveryMinCents: null },
    { maxMeters: 30_000, feeCents: 1250, minOrderCents: null, freeDeliveryMinCents: null },
  ]);
  assert.ok(!sameDelivery(typed.input, saved));

  for (const [tiers, problem] of [
    [[{ km: "0", fee: "2" }], { field: "tier", index: 0, part: "km" }],
    [[{ km: "30.1", fee: "2" }], { field: "tier", index: 0, part: "km" }],
    [[{ km: "2.55", fee: "2" }], { field: "tier", index: 0, part: "km" }],
    [[{ km: "3", fee: "" }], { field: "tier", index: 0, part: "fee" }],
    [[{ km: "3", fee: "-1" }], { field: "tier", index: 0, part: "fee" }],
    [
      [
        { km: "3", fee: "2" },
        { km: "3,0", fee: "4" },
      ],
      { field: "tier", index: 1, part: "repeated" },
    ],
  ] as const)
    assert.deepEqual(
      deliveryInput(
        { ...draft, tiers: tiers.map((tier) => ({ ...emptyTierDraft, ...tier })) },
        true,
      ),
      { ok: false, problem },
    );
  // Eight bands: one per kilometre up to 8 km, and they still fit two rows of the staff picker.
  assert.equal(MAX_DELIVERY_TIERS, 8);
});

test("a band amount applies to selected bands, and editing can move or clear it", () => {
  const tiers = ["6", "2", "4"].map((km) => ({ ...emptyTierDraft, km, fee: "4" }));
  assert.deepEqual(deliveryTierRanges(tiers), [
    { index: 1, minMeters: 0, maxMeters: 2000 },
    { index: 2, minMeters: 2000, maxMeters: 4000 },
    { index: 0, minMeters: 4000, maxMeters: 6000 },
  ]);
  const amounts = (rows: typeof tiers) => rows.map((tier) => tier.freeDeliveryMinCents);
  const withNear = applyTierAmount(tiers, "freeDeliveryMinCents", null, [1, 2], 2500);
  const withFar = applyTierAmount(withNear, "freeDeliveryMinCents", null, [0], 3000);
  assert.deepEqual(amounts(withFar), [3000, 2500, 2500]);
  const replaced = applyTierAmount(withFar, "freeDeliveryMinCents", 2500, [0, 1], 2800);
  assert.deepEqual(amounts(replaced), [2800, 2800, null]);
  assert.deepEqual(amounts(applyTierAmount(replaced, "freeDeliveryMinCents", 2800, [], null)), [
    null,
    null,
    null,
  ]);
  // Minimum orders group the same way and never touch the thresholds.
  const minimums = applyTierAmount(withFar, "minOrderCents", null, [1, 2], 1500);
  assert.deepEqual(
    minimums.map((tier) => tier.minOrderCents),
    [null, 1500, 1500],
  );
  assert.deepEqual(amounts(minimums), [3000, 2500, 2500]);
  assert.deepEqual(
    applyTierAmount(minimums, "minOrderCents", 1500, [2], 2000).map((tier) => tier.minOrderCents),
    [null, null, 2000],
  );
});

test("the base fee returns only when a retained band loses its free delivery threshold", () => {
  const saved = [
    { maxMeters: 2000, feeCents: 200, minOrderCents: null, freeDeliveryMinCents: 2500 },
    { maxMeters: 4000, feeCents: 300, minOrderCents: null, freeDeliveryMinCents: 2500 },
    { maxMeters: 6000, feeCents: 450, minOrderCents: null, freeDeliveryMinCents: 3000 },
  ];
  const draft = [
    { km: "6", fee: "4.50", minOrderCents: null, freeDeliveryMinCents: 3000 },
    { km: "2,0", fee: "2.00", minOrderCents: null, freeDeliveryMinCents: 2500 },
    { km: "4", fee: "3.00", minOrderCents: null, freeDeliveryMinCents: 2500 },
  ];
  assert.equal(restoresBaseDeliveryFee(draft, saved), false);
  assert.equal(
    restoresBaseDeliveryFee(
      applyTierAmount(draft, "freeDeliveryMinCents", 2500, [1, 2], 2800),
      saved,
    ),
    false,
  );
  assert.equal(
    restoresBaseDeliveryFee(applyTierAmount(draft, "freeDeliveryMinCents", 2500, [1], 2500), saved),
    true,
  );
  assert.equal(
    restoresBaseDeliveryFee(applyTierAmount(draft, "freeDeliveryMinCents", 2500, [], null), saved),
    true,
  );
  assert.equal(restoresBaseDeliveryFee(draft.slice(0, 1), saved), false);
});

test("delivery turns on only with the platform's location and a band, and off needs neither", () => {
  const tiers = [{ ...emptyTierDraft, km: "3", fee: "2" }];
  // The location is checked first: only the platform can fix it.
  for (const draft of [
    { ...blankDraft, enabled: true, tiers },
    { ...blankDraft, enabled: true },
  ])
    assert.deepEqual(deliveryInput(draft, false), { ok: false, problem: { field: "location" } });
  assert.deepEqual(deliveryInput({ ...blankDraft, enabled: true }, true), {
    ok: false,
    problem: { field: "setup" },
  });
  assert.ok(deliveryInput({ ...blankDraft, enabled: true, tiers }, true).ok);
  const off = deliveryInput({ ...blankDraft, tiers }, false);
  assert.ok(off.ok);
  assert.deepEqual(off.input.tiers, [
    { maxMeters: 3000, feeCents: 200, minOrderCents: null, freeDeliveryMinCents: null },
  ]);
  // The owner's write never carries the coordinates.
  assert.ok(!("originLat" in off.input));
});

test("a typed delivery fee is a decimal amount, 0 when free, within the safe total", () => {
  assert.equal(typedDeliveryFee("2", 2400), 200);
  assert.equal(typedDeliveryFee(" 2,5 ", 2400), 250);
  assert.equal(typedDeliveryFee("0", 2400), 0);
  assert.equal(typedDeliveryFee("0.00", 2400), 0);
  for (const invalid of ["", " ", "-1", "2.555", "abc", "2 €"])
    assert.equal(typedDeliveryFee(invalid, 2400), null, invalid);
  const max = Number.MAX_SAFE_INTEGER;
  assert.equal(typedDeliveryFee("0.01", max - 1), 1);
  assert.equal(typedDeliveryFee("0.02", max - 1), null);
});

test("delivery has its own times and its own reasons: out of range and below the minimum", () => {
  assert.deepEqual([...PICKUP_MINUTES], [10, 20, 30, 45]);
  assert.deepEqual([...DELIVERY_MINUTES], [30, 45, 60, 90]);
  assert.deepEqual(rejectReasons("PICKUP"), ["SOLD_OUT", "BUSY", "CLOSING"]);
  assert.deepEqual(rejectReasons("DELIVERY"), [
    "SOLD_OUT",
    "BUSY",
    "CLOSING",
    "OUT_OF_RANGE",
    "BELOW_MIN_ORDER",
  ]);
});

test("the accessible name of each acceptance button contains its visible time", () => {
  for (const language of ["zh", "it", "en"] as const) {
    const m = onlineOrdersMessages[language];
    // Voice control needs the whole visible unit, including the abbreviation in Italian and English.
    const time = (minutes: number) =>
      new RegExp(m.minutes(minutes) + (language === "zh" ? "" : "\\b"));
    for (const minutes of PICKUP_MINUTES) {
      assert.match(m.acceptLabel(42, minutes), time(minutes));
      assert.match(pickupMessages[language].prepLabel(minutes), time(minutes));
    }
    for (const minutes of DELIVERY_MINUTES) {
      assert.match(m.acceptDeliveryLabel(42, minutes), time(minutes));
    }
  }
});

test("a delivery address opens a plain maps search with the address encoded", () => {
  assert.equal(
    mapsUrl("Via Roma 1, Milano & co"),
    "https://www.google.com/maps/search/?api=1&query=Via%20Roma%201%2C%20Milano%20%26%20co",
  );
});

test("coupon codes are trimmed and uppercased like the server, 3-20 letters or digits", () => {
  assert.equal(normalizeCouponCode("  estate10 "), "ESTATE10");
  assert.equal(normalizeCouponCode("abc"), "ABC");
  assert.equal(normalizeCouponCode("A".repeat(20)), "A".repeat(20));
  for (const invalid of ["AB", "A".repeat(21), "ESTATE-10", "ESTATE 10", "", "ÉTÉ10"])
    assert.equal(normalizeCouponCode(invalid), null);
});

test("the coupon form sends a whole percentage of 1-50 and an optional last day", () => {
  assert.deepEqual(couponInput({ code: " estate10", percent: "10", validUntil: "" }), {
    ok: true,
    input: { code: "ESTATE10", percentOff: 10, validUntil: null },
  });
  assert.deepEqual(couponInput({ code: "ESTATE", percent: " 50 ", validUntil: "2026-12-31" }), {
    ok: true,
    input: { code: "ESTATE", percentOff: 50, validUntil: "2026-12-31" },
  });
  for (const percent of ["0", "51", "", "10.5", "1e1", "-5", "abc"])
    assert.deepEqual(couponInput({ code: "ESTATE", percent, validUntil: "" }), {
      ok: false,
      problems: ["percent"],
    });
  assert.deepEqual(couponInput({ code: "x", percent: "0", validUntil: "" }), {
    ok: false,
    problems: ["code", "percent"],
  });
});

test("an incomplete date cannot create a coupon with no expiry; clearing or completing it can", () => {
  const draft = { code: "ESTATE", percent: "15", validUntil: "" };
  // Native date inputs expose the same empty value for a partial date and an intentional blank.
  assert.deepEqual(couponInput(draft, true), { ok: false, problems: ["date"] });
  assert.deepEqual(couponInput(draft, false), {
    ok: true,
    input: { code: "ESTATE", percentOff: 15, validUntil: null },
  });
  assert.deepEqual(couponInput({ ...draft, validUntil: "2026-12-31" }, false), {
    ok: true,
    input: { code: "ESTATE", percentOff: 15, validUntil: "2026-12-31" },
  });
  assert.deepEqual(couponInput({ ...draft, code: "x", percent: "0" }, true), {
    ok: false,
    problems: ["code", "percent", "date"],
  });
});

test("online payment only warns that delivery cannot be ordered without automatic quotes", () => {
  const delivery = {
    deliveryEnabled: true,
    deliveryNoteZh: null,
    deliveryNoteIt: null,
    deliveryNoteEn: null,
    deliveryOriginLat: 43.880153,
    deliveryOriginLng: 11.096122,
    deliveryTiers: [
      { maxMeters: 3000, feeCents: 200, minOrderCents: null, freeDeliveryMinCents: null },
    ],
    deliveryAutoQuote: true,
  };
  // Automatic quotes need the server's key, the restaurant's point and a band.
  assert.equal(deliveryAutoQuotes(delivery), true);
  assert.equal(deliveryAutoQuotes({ ...delivery, deliveryAutoQuote: false }), false);
  assert.equal(
    deliveryAutoQuotes({ ...delivery, deliveryOriginLat: null, deliveryOriginLng: null }),
    false,
  );
  assert.equal(deliveryAutoQuotes({ ...delivery, deliveryTiers: [] }), false);

  assert.equal(paymentDeliveryWarning("ONLINE_ONLY", { enabled: true, autoQuote: true }), false);
  assert.equal(paymentDeliveryWarning("ONLINE_ONLY", { enabled: true, autoQuote: false }), true);
  // In person stays possible for unpriced deliveries, and without delivery there is nothing to warn.
  for (const mode of ["OFFLINE_ONLY", "EITHER"] as const)
    assert.equal(paymentDeliveryWarning(mode, { enabled: true, autoQuote: false }), false);
  assert.equal(paymentDeliveryWarning("ONLINE_ONLY", { enabled: false, autoQuote: false }), false);
});

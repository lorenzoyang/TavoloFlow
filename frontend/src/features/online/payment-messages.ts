import type { Language } from "@/lib/language";
import type { PaymentMode } from "./state";

const zh = {
  title: "付款方式",
  testMode: "测试模式",
  modes: { OFFLINE_ONLY: "只线下", ONLINE_ONLY: "只线上", EITHER: "两者都可" } as Record<
    PaymentMode,
    string
  >,
  modeHints: {
    OFFLINE_ONLY: "顾客取餐或收货时付款。",
    ONLINE_ONLY: "顾客下单时在线付款：钱先冻结，接单时才扣款，拒单或超时自动解除冻结。",
    EITHER: "顾客结账时自己选。",
  } as Record<PaymentMode, string>,
  prepay: "预约必须在线付款",
  prepayHint: "预约自取的顾客下单时就付款，减少预约了不来取。",
  notConnected: "在线付款要先由平台连接餐厅的 Stripe 账户，目前只能选「只线下」。",
  testModeHint: "Stripe 以测试模式连接：只能用测试卡付款，不会真实扣款。",
  deliveryWarning: "结账时不能自动计算这家店的配送费，选「只线上」后配送单将无法下单。",
  futureOnly: "修改只影响之后提交的订单。",
  save: "保存付款方式",
};

export const paymentMessages: Record<Language, typeof zh> = {
  zh,
  it: {
    title: "Pagamento",
    testMode: "Modalità test",
    modes: { OFFLINE_ONLY: "Solo di persona", ONLINE_ONLY: "Solo online", EITHER: "Entrambi" },
    modeHints: {
      OFFLINE_ONLY: "Il cliente paga al ritiro o alla consegna.",
      ONLINE_ONLY:
        "Il cliente paga online quando ordina: l’importo viene bloccato, addebitato solo quando accettate l’ordine e sbloccato da solo se lo rifiutate o scade.",
      EITHER: "Il cliente sceglie al checkout.",
    },
    prepay: "Prenotazioni pagate online",
    prepayHint:
      "Chi prenota il ritiro paga quando ordina, così è più raro che poi non venga a ritirare.",
    notConnected:
      "Per il pagamento online la piattaforma deve prima collegare l’account Stripe del ristorante; per ora si può scegliere solo «Solo di persona».",
    testModeHint:
      "Stripe è collegato in modalità test: si paga solo con le carte di test, senza addebiti reali.",
    deliveryWarning:
      "Il checkout non calcola in automatico la consegna di questo ristorante: con «Solo online» le consegne non si potranno ordinare.",
    futureOnly: "Le modifiche valgono per gli ordini inviati dopo.",
    save: "Salva pagamento",
  },
  en: {
    title: "Payment",
    testMode: "Test mode",
    modes: { OFFLINE_ONLY: "In person only", ONLINE_ONLY: "Online only", EITHER: "Both" },
    modeHints: {
      OFFLINE_ONLY: "Customers pay at pickup or on delivery.",
      ONLINE_ONLY:
        "Customers pay online when they order: the amount is held, charged only when you accept and released automatically if you reject or the request expires.",
      EITHER: "Customers choose at checkout.",
    },
    prepay: "Reservations paid online",
    prepayHint:
      "Customers who book a pickup time pay when they order, so fewer of them fail to turn up.",
    notConnected:
      "Online payment needs the platform to connect the restaurant’s Stripe account first; for now only “In person only” is available.",
    testModeHint: "Stripe is connected in test mode: only test cards work and nothing is charged.",
    deliveryWarning:
      "Checkout can’t price delivery automatically for this restaurant, so with “Online only” delivery orders can’t be placed.",
    futureOnly: "Changes apply to orders placed afterwards.",
    save: "Save payment",
  },
};

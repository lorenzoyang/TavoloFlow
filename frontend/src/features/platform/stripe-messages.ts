import type { Language } from "@/lib/language";
import type { PaymentMode } from "@/features/online/state";

const zhModes: Record<PaymentMode, string> = {
  OFFLINE_ONLY: "只线下",
  ONLINE_ONLY: "只线上",
  EITHER: "两者都可",
};
const zhPaymentValue = (mode: PaymentMode, prepay: boolean) =>
  mode === "EITHER" && prepay ? "两者都可 · 预约必须在线付款" : zhModes[mode];

const zh = {
  title: "在线付款",
  description: "连接餐厅自己的 Stripe 账户后，才能让顾客在线付款；钱直接进入餐厅的账户。",
  account: "Stripe 账户",
  notConnected: "未连接",
  connected: (testMode: boolean, last4: string) =>
    `已连接 · ${testMode ? "测试模式" : "正式"} · 密钥末四位 ${last4}`,
  webhook: "付款通知（webhook）",
  webhookOn: "已在 Stripe 创建",
  webhookOff: "未创建：本服务器没有 HTTPS 公开地址（本地开发）",
  failed: "Stripe 最近拒绝了这个密钥（被删除或缺少权限），请重新连接。",
  connect: "连接",
  replace: "更换密钥",
  disconnect: "断开",
  form: "连接 Stripe",
  // The Dashboard's labels as of December 2026: Stripe now calls restricted keys secret keys.
  stepOpen:
    "在餐厅的 Stripe 后台打开「API 密钥」，点「创建私密密钥」，选「构建您自己的集成」，再选「自定义权限」。",
  stepPermissions: "下面四项选 Write，其余保持 None：",
  stepPaste:
    "复制以 rk_live_ 开头的密钥（测试用 rk_test_），当场粘贴到这里，不要经聊天软件或邮件转发。",
  keyField: "受限密钥",
  keyHint: "加密保存在服务器上，之后只显示末四位。",
  keyInvalid: "请粘贴以 rk_live_ 或 rk_test_ 开头的受限密钥，不要用 sk_ 开头的密钥。",
  missing: (names: string) => `这个密钥缺少写权限：${names}。在 Stripe 后台补上后再试一次。`,
  checkContinue: "检查并继续",
  cancel: "取消",
  confirm: "确认",
  titles: { connect: "连接 Stripe", replace: "更换 Stripe 密钥", disconnect: "断开 Stripe" },
  connectHint: (testMode: boolean, last4: string) =>
    testMode
      ? `用测试密钥（末四位 ${last4}）连接：只能用 Stripe 的测试卡付款，不会真实扣款。`
      : `用正式密钥（末四位 ${last4}）连接：顾客的付款会进入这家餐厅的 Stripe 账户。`,
  replaceHint: (from: string) =>
    `替换现在的密钥（末四位 ${from}），并删除旧的付款通知。还有未完成的在线付款时，只能换同一个 Stripe 账户的密钥。`,
  disconnectHint:
    "断开后，这家餐厅的付款方式改回只线下，Stripe 里的付款通知也会删除。Stripe 账户里的记录不受影响。还有未完成的在线付款时会被拒绝。",
  stateChanged: "连接状态刚刚变了，请关闭后重新操作。",
  // How online customers pay, chosen here at the owner's request.
  payment: "顾客付款方式",
  paymentValue: zhPaymentValue,
  paymentForm: "修改顾客付款方式",
  modes: zhModes,
  modeHints: {
    OFFLINE_ONLY: "顾客取餐或收货时付款。",
    ONLINE_ONLY: "顾客下单时在线付款：钱先冻结，餐厅接单时才扣款，拒单或超时自动解除冻结。",
    EITHER: "顾客结账时自己选。",
  } as Record<PaymentMode, string>,
  prepay: "预约必须在线付款",
  prepayHint: "预约自取的顾客下单时就付款，减少预约了不来取。",
  paymentNeedsStripe: "连接 Stripe 后才能选在线付款。",
  paymentDeliveryWarning: "这家店结账时不能自动计算配送费：选「只线上」后，顾客无法下配送单。",
  edit: "修改",
  save: "保存",
  paymentTitle: "修改顾客付款方式",
  paymentChanged: "付款方式或 Stripe 连接刚刚变了，请关闭后重新操作。",
  paymentHint: (mode: PaymentMode, prepay: boolean) =>
    `改为「${zhPaymentValue(mode, prepay)}」。只影响之后提交的订单，已提交的订单不变。`,
};

const itModes: Record<PaymentMode, string> = {
  OFFLINE_ONLY: "Solo di persona",
  ONLINE_ONLY: "Solo online",
  EITHER: "Entrambi",
};
const enModes: Record<PaymentMode, string> = {
  OFFLINE_ONLY: "In person only",
  ONLINE_ONLY: "Online only",
  EITHER: "Both",
};
const itPaymentValue = (mode: PaymentMode, prepay: boolean) =>
  mode === "EITHER" && prepay ? "Entrambi · prenotazioni pagate online" : itModes[mode];
const enPaymentValue = (mode: PaymentMode, prepay: boolean) =>
  mode === "EITHER" && prepay ? "Both · reservations paid online" : enModes[mode];

export const stripeMessages: Record<Language, typeof zh> = {
  zh,
  it: {
    title: "Pagamento online",
    description:
      "Collegato l’account Stripe del ristorante, i clienti possono pagare online; i soldi vanno direttamente sul conto del ristorante.",
    account: "Account Stripe",
    notConnected: "Non collegato",
    connected: (testMode, last4) =>
      `Collegato · ${testMode ? "modalità test" : "reale"} · chiave che finisce con ${last4}`,
    webhook: "Notifiche di pagamento (webhook)",
    webhookOn: "Creato su Stripe",
    webhookOff: "Non creato: questo server non ha un indirizzo pubblico HTTPS (sviluppo locale)",
    failed:
      "Stripe ha rifiutato di recente questa chiave (eliminata o senza permessi): collegala di nuovo.",
    connect: "Collega",
    replace: "Cambia chiave",
    disconnect: "Scollega",
    form: "Collega Stripe",
    stepOpen:
      "Nella dashboard Stripe del ristorante apri «Chiavi API», tocca «Crea chiave privata», scegli l’uso per la tua integrazione e poi «Autorizzazioni personalizzate».",
    stepPermissions: "Imposta Write per queste quattro voci e lascia None per le altre:",
    stepPaste:
      "Copia la chiave che inizia con rk_live_ (rk_test_ per le prove) e incollala qui subito, senza passare da chat o email.",
    keyField: "Chiave limitata",
    keyHint: "Resta cifrata sul server; poi se ne vedono solo gli ultimi quattro caratteri.",
    keyInvalid:
      "Incolla una chiave limitata che inizia con rk_live_ o rk_test_, non una chiave sk_.",
    missing: (names) =>
      `Alla chiave mancano permessi di scrittura: ${names}. Aggiungili nella dashboard di Stripe e riprova.`,
    checkContinue: "Controlla e continua",
    cancel: "Annulla",
    confirm: "Conferma",
    titles: {
      connect: "Collega Stripe",
      replace: "Cambia la chiave Stripe",
      disconnect: "Scollega Stripe",
    },
    connectHint: (testMode, last4) =>
      testMode
        ? `Collega con la chiave di test che finisce con ${last4}: si paga solo con le carte di test di Stripe, senza addebiti reali.`
        : `Collega con la chiave reale che finisce con ${last4}: i pagamenti dei clienti andranno sull’account Stripe di questo ristorante.`,
    replaceHint: (from) =>
      `Sostituisce la chiave attuale (che finisce con ${from}) ed elimina le vecchie notifiche di pagamento. Con pagamenti online non ancora conclusi si può usare solo una chiave dello stesso account Stripe.`,
    disconnectHint:
      "Scollegato, il ristorante torna al solo pagamento di persona e le notifiche di pagamento vengono eliminate da Stripe. I dati nell’account Stripe restano. Con pagamenti online non ancora conclusi lo scollegamento viene rifiutato.",
    stateChanged: "Il collegamento è appena cambiato: chiudi e riprova.",
    payment: "Pagamento dei clienti",
    paymentValue: itPaymentValue,
    paymentForm: "Cambia il pagamento dei clienti",
    modes: itModes,
    modeHints: {
      OFFLINE_ONLY: "Il cliente paga al ritiro o alla consegna.",
      ONLINE_ONLY:
        "Il cliente paga online quando ordina: l’importo viene bloccato, addebitato solo quando il ristorante accetta e sbloccato da solo se rifiuta o la richiesta scade.",
      EITHER: "Il cliente sceglie al checkout.",
    },
    prepay: "Prenotazioni pagate online",
    prepayHint:
      "Chi prenota il ritiro paga quando ordina, così è più raro che poi non venga a ritirare.",
    paymentNeedsStripe: "Il pagamento online si può scegliere dopo aver collegato Stripe.",
    paymentDeliveryWarning:
      "Il checkout non calcola in automatico la consegna di questo ristorante: con «Solo online» i clienti non potranno ordinare la consegna.",
    edit: "Modifica",
    save: "Salva",
    paymentTitle: "Cambiare il pagamento dei clienti",
    paymentChanged: "Il pagamento o il collegamento Stripe è appena cambiato: chiudi e riprova.",
    paymentHint: (mode, prepay) =>
      `Diventa «${itPaymentValue(mode, prepay)}». Vale solo per gli ordini inviati dopo; quelli già inviati non cambiano.`,
  },
  en: {
    title: "Online payment",
    description:
      "Once the restaurant’s own Stripe account is connected, customers can pay online; money goes straight to the restaurant’s account.",
    account: "Stripe account",
    notConnected: "Not connected",
    connected: (testMode, last4) =>
      `Connected · ${testMode ? "test mode" : "live"} · key ending ${last4}`,
    webhook: "Payment notifications (webhook)",
    webhookOn: "Created in Stripe",
    webhookOff: "Not created: this server has no public HTTPS address (local development)",
    failed: "Stripe recently refused this key (deleted or missing permissions): connect it again.",
    connect: "Connect",
    replace: "Change key",
    disconnect: "Disconnect",
    form: "Connect Stripe",
    stepOpen:
      "In the restaurant’s Stripe Dashboard open “API keys”, tap “Create secret key”, choose building your own integration, then custom permissions.",
    stepPermissions: "Set these four to Write and leave the rest at None:",
    stepPaste:
      "Copy the key starting with rk_live_ (rk_test_ for testing) and paste it here right away, never through chat or email.",
    keyField: "Restricted key",
    keyHint: "Stored encrypted on the server; afterwards only its last four characters show.",
    keyInvalid: "Paste a restricted key starting with rk_live_ or rk_test_, not an sk_ key.",
    missing: (names) =>
      `The key lacks write permissions: ${names}. Add them in the Stripe Dashboard and try again.`,
    checkContinue: "Check and continue",
    cancel: "Cancel",
    confirm: "Confirm",
    titles: {
      connect: "Connect Stripe",
      replace: "Change the Stripe key",
      disconnect: "Disconnect Stripe",
    },
    connectHint: (testMode, last4) =>
      testMode
        ? `Connect with the test key ending ${last4}: only Stripe’s test cards pay, nothing is really charged.`
        : `Connect with the live key ending ${last4}: customers’ payments go to this restaurant’s Stripe account.`,
    replaceHint: (from) =>
      `Replaces the current key (ending ${from}) and removes the old payment notifications. While online payments aren’t settled, only a key from the same Stripe account is accepted.`,
    disconnectHint:
      "Once disconnected, the restaurant goes back to in-person payment only and its payment notifications are removed from Stripe. Records in the Stripe account stay. It’s refused while online payments aren’t settled.",
    stateChanged: "The connection just changed: close this and try again.",
    payment: "Customer payment",
    paymentValue: enPaymentValue,
    paymentForm: "Change how customers pay",
    modes: enModes,
    modeHints: {
      OFFLINE_ONLY: "Customers pay at pickup or on delivery.",
      ONLINE_ONLY:
        "Customers pay online when they order: the amount is held, charged only when the restaurant accepts and released automatically if it rejects or the request expires.",
      EITHER: "Customers choose at checkout.",
    },
    prepay: "Reservations paid online",
    prepayHint:
      "Customers who book a pickup time pay when they order, so fewer of them fail to turn up.",
    paymentNeedsStripe: "Online payment can be chosen once Stripe is connected.",
    paymentDeliveryWarning:
      "Checkout can’t price delivery automatically for this restaurant, so with “Online only” customers can’t order delivery.",
    edit: "Edit",
    save: "Save",
    paymentTitle: "Change how customers pay",
    paymentChanged:
      "The payment choice or the Stripe connection just changed: close this and try again.",
    paymentHint: (mode, prepay) =>
      `It becomes “${enPaymentValue(mode, prepay)}”. It applies only to orders placed afterwards; orders already placed don’t change.`,
  },
};

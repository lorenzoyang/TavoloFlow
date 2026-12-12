import type { Language } from "@/lib/language";

const zh = {
  title: "在线付款",
  description: "连接餐厅自己的 Stripe 账户后，店主才能开启在线付款；钱直接进入餐厅的账户。",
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
};

export const stripeMessages: Record<Language, typeof zh> = {
  zh,
  it: {
    title: "Pagamento online",
    description:
      "Collegato l’account Stripe del ristorante, il titolare può attivare il pagamento online; i soldi vanno direttamente sul conto del ristorante.",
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
  },
  en: {
    title: "Online payment",
    description:
      "Once the restaurant’s own Stripe account is connected, the owner can turn on online payment; money goes straight to the restaurant’s account.",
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
  },
};

import { pickupMessages } from "../online/pickup-messages";
import type { Language } from "@/lib/language";
import type { StatusCopy } from "./state";

// The line under a short status headline when the order did not go ahead; other states have none.
const zhReasons: Partial<Record<StatusCopy, string>> = {
  awaitingPayment: "付款后餐厅才会收到这一单。",
  paymentVerifying: "请勿重复下单。核实后，这里会自动更新。",
  unpaid: "付款页已失效，订单没有发给餐厅。可以重新下单。",
  expired: "餐厅没有及时确认。可以致电餐厅，或重新下单。",
  rejectedSoldOut: "部分菜品已售完。",
  rejectedBusy: "餐厅现在太忙。",
  rejectedClosing: "餐厅即将打烊。",
  rejectedOutOfRange: "这个地址不在配送范围内。",
  rejectedBelowMinOrder: "订单没有达到你这个距离的起送金额。可以加菜后重新下单，或改为自取。",
  allCancelled: "请联系餐厅了解情况。",
};

const zh = {
  // Menu page
  title: "线上点单",
  loading: "正在读取菜单…",
  invalidLink: "这个线上点单链接无效。请向餐厅确认链接。",
  error: "暂时无法读取菜单，请检查网络后重试。",
  stale: "更新失败，显示的菜单和接单状态可能不是最新的。",
  retry: "重试",
  callNumber: (phone: string) => `拨打 ${phone}`,
  open: "餐厅确认后会显示预计时间。",
  busy: "餐厅现在待处理的订单太多，暂时无法线上下单。请稍后再试，或致电餐厅。",
  paused: "餐厅暂停了线上接单。可以先看菜单，稍后再来，或致电餐厅。",
  closedHours: (when: string) => `现在不在线上接单时间内，${when} 开始接单。可以先看菜单。`,
  closedNoHours: "现在不在线上接单时间内。可以先看菜单。",
  scheduledOnly: (opens: string, by: string) =>
    `餐厅现在休息（${opens} 开门），可以先预约自取：餐厅看到后就会确认，最晚 ${by}。`,
  deliveryInHours: (opens: string) => `配送只在营业时间内，${opens} 起可以下单。`,
  notOffered: "这家餐厅现在不接受线上点单，这里只显示菜单。",
  suspended: "这家餐厅的服务已暂停，暂时无法线上下单。",
  activeOrder: "你有一个进行中的订单。",
  browserPending: "你有一个订单正在等餐厅处理，处理后才能再下新单；购物车会保留。",
  ipWaitingLimit: "这个网络下已有较多订单等待接单，这一单尚未提交。请稍后再试。",
  browserRequired: "浏览器未能保存下单 Cookie。请允许本站 Cookie 后刷新页面。",
  contextChecking: "正在检查待接单订单…",
  contextFailed: "暂时无法检查待接单订单，请重试后再结账。",
  viewOrder: "查看订单",
  privacy: "隐私说明",
  checkoutPrivacy: "隐私说明（在新标签页打开）",
  // Cart and checkout
  cart: "购物车",
  cartHint: "关闭这个页面后，购物车会清空。",
  empty: "购物车是空的。",
  checkout: "去结账",
  cartBarClosed: "暂时不能下单",
  // The phone cart bar while its order waits for the customer's payment.
  cartBarUnpaid: "待付款",
  checkoutTitle: "确认订单",
  back: "返回购物车",
  addMore: "返回加菜",
  switchToPickup: "改为自取",
  placeOrder: "提交订单",
  working: "正在处理…",
  total: "合计",
  name: "姓名",
  phone: "电话",
  phoneHint: "餐厅可能来电确认；外国号码请加国家码，如 +86。",
  nameProblem: "请填写姓名（最多 30 个字符）。",
  phoneProblem: "请填写电话：可选的 + 和 6–15 位数字。",
  fulfillment: "取餐方式",
  pickupSlotChanged: pickupMessages.zh.chooseAgain,
  pickup: "到店自取",
  delivery: "配送",
  address: "配送地址",
  addressPlaceholder: "街道、门牌号、城市",
  addressProblem: "请填写配送地址（最多 200 个字符）。",
  deliveryNotes: "门铃、楼层（选填）",
  deliveryNotesProblem: "门铃、楼层备注最多 100 个字符。",
  deliveryNoteTitle: "配送说明",
  feeConfirmed: "餐厅按实际路程确认配送费，接单后显示在订单页。",
  // Shown with feeConfirmed when the bands ask different minimums: the order is checked against the
  // lowest, and the restaurant sees whether it reaches the customer's own band.
  minOrderByDistance: "菜品金额要达到你这个距离的起送金额。",
  feeTitle: "配送费（按路程）",
  bandsTable: {
    distance: "距离",
    fee: "配送费",
    minOrder: "起送",
    freeFrom: "满额免配送",
    free: "免费",
    none: "无",
    within: (distance: string) => `${distance} 以内`,
  },
  free: "免费",
  beyondTiers: (distance: string) => `超过 ${distance} 不配送。`,
  feeSummary: (fees: string, distance: string) => `配送费 ${fees}，最远送到 ${distance}。`,
  lookupFee: "计算配送费",
  quoteHint: "配送费按路程计算，地址会发给地图服务 Geoapify。",
  quotedTown: (town: string) => `配送到 ${town}`,
  quotedFee: (fee: string) => `配送费 ${fee}`,
  quoteTownCheck: (town: string) => `不是 ${town}？在地址里加上城市名或邮编，再算一次。`,
  outOfRange: "这个地址超出配送范围。",
  outOfRangeTown: (town: string) => `这个地址在 ${town}，超出配送范围。`,
  quoteUnknown:
    "没能算出配送费：请写上门牌号和城市，再算一次。也可以直接下单，餐厅按价目表确认配送费。",
  attribution: { geoapify: "Powered by Geoapify", osm: "© OpenStreetMap contributors" },
  itemsTotal: "菜品合计",
  minOrderOption: (amount: string) => `起送 ${amount}`,
  // A no-break space keeps 起 with the amount when the narrow delivery choice wraps.
  minOrderFrom: (amount: string) => `起送 ${amount}\u00a0起`,
  minOrderShort: (minimum: string, missing: string) => `配送起送 ${minimum}，还差 ${missing}`,
  subtotal: "小计",
  coupon: "优惠码（选填）",
  couponToggle: "有优惠码？",
  applyCoupon: "使用",
  removeCoupon: "移除",
  couponApplied: (code: string, percent: number) => `优惠码 ${code}（−${percent}%）`,
  couponInvalid: "这个优惠码不能使用：可能输错了或已过期。请检查后再试，或不用优惠码下单。",
  asap: "餐厅会尽快备餐。",
  asapDelivery: "尽快制作和配送，不能预约时间。",
  privacyLine: (restaurant: string) =>
    `你的姓名和电话只交给 ${restaurant} 处理这一单，30 天后删除。`,
  privacyLineDelivery: (restaurant: string) =>
    `你的姓名、电话和地址交给 ${restaurant} 处理这一单，30 天后删除。`,
  unknown:
    "暂时无法确认订单是否已提交，在此之前购物车不能修改。请点「查询订单结果」；如果还没提交，可以「重新提交」，不会重复下单。",
  lookup: "查询订单结果",
  retryOriginal: "重新提交",
  // Online payment
  payment: "付款方式",
  payOnline: "在线付款",
  payOnlineHint: "银行卡，餐厅接单时才扣款",
  payAtPickup: "到店付款",
  payOnDelivery: "货到付款",
  paymentMissing: "请选择付款方式。",
  prepayScheduled: "预约自取需要在线付款。",
  unpricedOffline: "这个地址的配送费由餐厅确认，所以只能货到付款。",
  testMode: "测试模式，不会真实扣款。",
  payNow: (amount: string) => `去付款 ${amount}`,
  // Right above the pay button: what tapping it does to the card.
  holdTerms: (amount: string) => `先冻结 ${amount}，餐厅接单才扣款。`,
  // Under the payment choice: what happens to the hold after the order is sent.
  holdRules: (delivery: boolean): string =>
    delivery
      ? "没接单会自动解除；接单后拒收或无人收货不退款。"
      : "没接单会自动解除；接单后不来取不退款。",
  onlineNeedsQuote:
    "这家餐厅只接受在线付款，需要先算出配送费：请补全门牌号和城市再算一次，或改为自取。",
  onlineNoDelivery: "这家餐厅只接受在线付款，配送费又要餐厅确认，所以不能下配送单。可以改为自取。",
  unpaidCart: "这一单还没付款，餐厅还看不到。可以继续付款，或修改订单后重新下单。",
  otherUnpaid: "你有一单还没付款，付款后餐厅才会收到。",
  verifyingPayment: "正在核实付款，请勿重复下单。",
  continuePayment: (amount: string | null) => (amount ? `继续付款 ${amount}` : "继续付款"),
  editOrder: "修改订单",
  paymentLapsed: "付款页已失效，订单没有发给餐厅。菜品还在购物车里，可以重新下单。",
  paymentChanged: "付款方式有变化，订单没有提交。请重新选择付款方式。",
  paymentUnavailable: "暂时打不开付款页，订单还没付款，餐厅看不到。请稍后再试，或致电餐厅。",
  goPay: (amount: string) => `去付款 ${amount}`,
  paymentHeld: (amount: string) => `已在银行卡上冻结 ${amount}，餐厅接单时才扣款。`,
  paymentReleasing: (amount: string) => `冻结的 ${amount} 会自动解除，不会扣款。`,
  paymentReleased: (amount: string) =>
    `冻结的 ${amount} 已解除，没有扣款。银行卡上的冻结记录可能要几天才消失。`,
  paymentPaid: (amount: string) => `已在线付款 ${amount}。`,
  // full: everything paid goes back (a voided bill, a cancelled reservation, a charge without an
  // order); otherwise only the dishes the restaurant cancelled.
  paymentRefunding: (paid: string, refund: string, full: boolean) =>
    full ? `已扣的 ${paid} 会全额退回。` : `已在线付款 ${paid}，已取消菜品的 ${refund} 会退回。`,
  paymentRefunded: (paid: string, refund: string, full: boolean) =>
    full
      ? `已全额退回 ${paid}，通常 5–10 个工作日到账。`
      : `已在线付款 ${paid}，已取消菜品的 ${refund} 已退回，通常 5–10 个工作日到账。`,
  // Accepted and still open, with dishes cancelled: closing refunds the difference (full: every dish).
  paymentRefundOnClose: (paid: string, refund: string, full: boolean) =>
    full
      ? `已在线付款 ${paid}，餐厅关单后全额退回。`
      : `已在线付款 ${paid}，餐厅关单后退回 ${refund}。`,
  // An accepted order paid to the restaurant: what to have ready at pickup or on delivery.
  amountDue: (amount: string, delivery: boolean) =>
    delivery ? `货到付款 ${amount}。` : `到店付款 ${amount}。`,
  // Submission problems; each notice also offers the restaurant's phone
  changed: "菜单有变化，请检查最新的价格和供应情况，再提交。",
  closed: "现在不在线上接单时间内，订单没有提交。",
  linkGone: "这个线上点单链接已失效，订单没有提交。",
  invalid: "请检查姓名、电话、地址和菜品数量。",
  deliveryOff: "餐厅现在不提供配送，可以改为到店自取。",
  minOrder: "菜品金额没到配送起送金额，订单没有提交。可以加菜，或改为到店自取。",
  quoteChanged: "配送费已失效或有变化，订单没有提交。请重新计算配送费再提交。",
  feeChanged: "配送费有变化。请重新结账并确认金额。",
  freeDeliveryRemaining: (amount: string) => `再买 ${amount} 免配送费`,
  csrf: "页面验证已过期，请再提交一次。",
  rateLimited: "提交次数太多，请稍后再试。",
  verificationRequired: "请完成安全验证后再提交；查询原订单不需要验证。",
  verificationReady: "安全验证已完成。",
  verificationFailed: "安全验证已失效或未通过，请重新验证。",
  verificationUnavailable:
    "安全验证暂时不可用。购物车已保留，请重试或致电餐厅；已提交的订单仍可查询。",
  verificationRetry: "重新验证",
  verifying: "正在进行安全验证，完成后才能提交。",
  offlineNow: "没有网络，恢复连接后才能提交。",
  notFound: "还没有查到结果，这不表示订单失败。可以稍后再查，或点「重新提交」。",
  offline: "网络或结果无法确认。请恢复网络后查询原来的订单结果。",
  generic: "操作没有完成。请检查网络，或致电餐厅。",
  limits: "最多 30 行、每行 1–20 份、总共 100 份；菜品备注最多 200 个字符。",
  amount: "金额超出支持的范围，请致电餐厅。",
  unavailable: "部分菜品已售完或暂不供应，请删除或替换后再提交。",
  options: "部分规格（大小、加料等）有变化或已售完，请删除这些菜品后重新添加。",
  storage: "浏览器无法安全保存订单。请允许本标签页存储后重新打开页面；仍可浏览和编辑。",
  damaged: "保存的购物车无法安全读取。如果之前提交过订单，请先致电餐厅确认。",
  // Status page
  orderTitle: "订单状态",
  orderNumber: (number: number) => `#${number}`,
  pickupFor: (name: string) => `到店自取 · ${name}`,
  deliveryFor: (name: string) => `配送 · ${name}`,
  feePending: "配送费待餐厅确认",
  deliveryFee: "配送费",
  numberLabel: "订单号",
  submittedAt: (time: string) => `提交于 ${time}`,
  accepted: "已接单",
  progressLabel: "订单进度",
  progress: {
    sent: "已提交",
    accepted: "已接单",
    readyPickup: "可取餐",
    readyDelivery: "已做好",
  },
  pickupAround: "预计取餐时间",
  deliveryAround: "预计送达时间",
  items: "菜品",
  cancelled: "已取消",
  notCharged: "不收费",
  remark: "备注",
  refresh: "刷新",
  updating: "页面会自动更新。",
  backToMenu: "返回菜单",
  ended: "订单已结束，或者这个订单链接无效。",
  orderLoading: "正在读取订单…",
  orderError: "暂时无法读取订单状态，请检查网络后重试。",
  orderStale: "更新失败，显示的状态可能不是最新的。",
  waitingHint: (time: string) => `餐厅会在 ${time} 前确认。`,
  cannotCancel: "如需修改或取消订单，请致电餐厅。",
  status: {
    awaitingPayment: "等待付款",
    paymentVerifying: "正在核实付款",
    unpaid: "订单没有付款",
    waiting: "等待餐厅确认",
    expired: "订单未生效",
    rejectedSoldOut: "餐厅没有接单",
    rejectedBusy: "餐厅没有接单",
    rejectedClosing: "餐厅没有接单",
    rejectedOutOfRange: "餐厅没有接单",
    rejectedBelowMinOrder: "餐厅没有接单",
    rejectedNoReason: "餐厅没有接单",
    accepted: "已接单",
    preparingPickup: "已接单，请按预计时间前来取餐",
    scheduled: pickupMessages.zh.awaiting,
    preparingDelivery: "已接单，正在准备",
    readyPickup: "可以取餐了",
    readyDelivery: "餐已做好，将尽快送到",
    allCancelled: "菜品已全部取消",
    completed: "订单已完成",
    closed: "订单已关闭",
  } satisfies Record<StatusCopy, string>,
  statusReason: zhReasons,
  // Privacy page
  privacyTitle: "隐私说明",
  // A few plain lines above the full notice, for customers who only want the gist.
  privacySummaryTitle: "简单来说",
  privacySummary: [
    "你的信息只用于处理这一单。",
    "不做统计，不做广告。",
    "姓名、电话和地址 30 天后删除。",
    "在线付款时，卡号只填在 Stripe 的页面上，餐厅和 TavoloFlow 都看不到。",
    "有任何问题，直接联系餐厅。",
  ],
  privacySections: (restaurant: string, phone: string | null) => [
    {
      heading: "谁处理你的数据",
      body: `数据控制者是 ${restaurant}${phone ? `（电话 ${phone}）` : ""}。TavoloFlow 为餐厅提供点单软件，作为处理者只按餐厅的指示处理这些数据。数据存放在 TavoloFlow 所用托管服务商的服务器上；其他接收方见下面的「安全验证」「地图服务」和「在线付款」。`,
    },
    {
      heading: "收集哪些数据",
      body: "你下单时填写的姓名和电话；选择配送时还有地址和门铃、楼层备注。姓名和电话（配送时还有地址）是下单必需的，不填就无法提交订单；门铃、楼层备注可以不填。选择在线付款时，银行卡、邮箱和持卡人姓名填在 Stripe 的页面上，见「在线付款」。",
    },
    {
      heading: "用途和法律依据",
      body: "只用于处理你这一单：确认订单、准备菜品、通知你取餐或送餐，在线付款时还有冻结、扣款和退款。法律依据是履行你自己下的订单（GDPR 第 6 条第 1 款 b 项），所以不需要另外勾选同意。防止自动刷单和恶意占位的安全措施（见「浏览器存储」和「安全验证」）的法律依据是防止滥用的正当利益（GDPR 第 6 条第 1 款 f 项）。",
    },
    {
      heading: "保存多久",
      body: "姓名、电话和地址在提交满 30 天后，于该餐厅收到下一笔线上订单时删除；备份中的副本最多再保留 7 天。订单的菜品和金额作为餐厅的账目保留，不再与你的联系方式关联；在线付款的单还保留 Stripe 的付款编号（见「在线付款」）。",
    },
    {
      heading: "你的权利",
      body: "你可以要求查看、更正或删除你的数据，以通用格式取得你提供的数据（数据可携带权），或限制处理；对基于正当利益的安全措施，你也可以提出反对。请直接联系餐厅。你也可以向意大利个人数据保护机构（Garante per la protezione dei dati personali）投诉。",
    },
    {
      heading: "浏览器存储",
      body: "本页只使用技术上必需的存储：购物车、语言选择、订单状态链接、防伪验证 Cookie 和防止重复占位的浏览器 Cookie（30 天）。服务器还保存按餐厅区分的浏览器及 IP 来源摘要，用于限制待接单占位：餐厅接单或拒单时即清除，未处理而过期的随超过 30 天的联系信息清除。没有统计或广告。",
    },
    {
      heading: "安全验证",
      body: "若启用了安全验证，结账时浏览器会直接连接 Cloudflare Turnstile，用于防止自动刷单。Cloudflare 因此会处理你的 IP 地址以及浏览器和设备的技术信息（如 User-Agent），处理可能发生在欧盟或欧洲经济区以外，传输依据欧美数据隐私框架（EU-U.S. Data Privacy Framework）或欧盟标准合同条款，并适用 Cloudflare 的 Turnstile 隐私说明。我们自己只发送验证凭证及餐厅与请求的绑定摘要，不发送姓名、电话、地址或菜品内容。",
    },
    {
      heading: "地图服务",
      body: "餐厅启用自动配送费时，你点「计算配送费」或在地址框按回车后，填写的配送地址会发给 Geoapify（欧盟的地图服务，请求只在欧盟处理），只用来算出从餐厅出发的路程；不发送姓名、电话或菜品。Geoapify 的请求记录通常最多保留 24 小时；遇到可疑或欺诈活动等特殊情况，个别请求的细节最多保留 2 个月。订单里保存路程和配送费，不保存查到的位置；地址按上面的规则删除。送餐时，餐厅员工可能在 Google 地图中打开你的地址，查看位置和路线，这时 Google 会收到这个地址，处理可能发生在欧盟以外，传输依据欧美数据隐私框架或欧盟标准合同条款，并适用 Google 的隐私政策。",
    },
    {
      heading: "在线付款",
      body: "餐厅提供在线付款、你也选择在线付款时，你在 Stripe 的付款页上付款：可以填写银行卡，也可以用 Apple Pay 或 Google Pay。完整的卡号和安全码只交给 Stripe，餐厅和 TavoloFlow 都看不到。付款页会要求填写邮箱和持卡人姓名，并选择账单国家；Stripe 还会处理你的 IP 地址以及浏览器和设备的技术信息，用于完成付款和防范欺诈。我们发给 Stripe 的只有金额、「订单 #12」这样一行、页面语言、订单的随机编号，以及付款后返回的网页地址，不发送姓名、电话、地址或菜品。钱进入餐厅自己的 Stripe 账户，餐厅在那里能看到这笔付款，包括邮箱、持卡人姓名、卡的品牌和末四位；如果餐厅开启了 Stripe 的收据邮件，Stripe 会把收据发到这个邮箱。我们和订单一起保存付款方式、金额、Stripe 的付款编号，以及冻结、扣款、解除冻结和退款的时间，作为餐厅的账目保留；你在 Stripe 页面填写的邮箱和姓名，我们不保存。Stripe 按其隐私政策处理这些数据，处理可能发生在欧盟以外；按 Stripe 的说明，传输依据欧美数据隐私框架或欧盟标准合同条款。",
    },
  ],
};

export const onlineOrderMessages: Record<Language, typeof zh> = {
  zh,
  it: {
    title: "Ordini online",
    loading: "Caricamento del menu…",
    invalidLink: "Questo link per ordinare online non è valido. Verificalo con il ristorante.",
    error: "Non riesco a caricare il menu. Controlla la connessione e riprova.",
    stale:
      "Aggiornamento non riuscito: menu e stato degli ordini potrebbero non essere aggiornati.",
    retry: "Riprova",
    callNumber: (phone) => `Chiama ${phone}`,
    open: "Dopo la conferma del ristorante vedrai l’orario previsto.",
    busy: "Il ristorante ha troppi ordini in attesa: per ora non si può ordinare online. Riprova tra poco o chiama il ristorante.",
    paused:
      "Il ristorante ha messo in pausa gli ordini online. Puoi guardare il menu, tornare più tardi o chiamare.",
    closedHours: (when) =>
      `Ora siamo fuori dall’orario degli ordini online: riaprono ${when}. Intanto puoi guardare il menu.`,
    closedNoHours:
      "Ora siamo fuori dall’orario degli ordini online. Intanto puoi guardare il menu.",
    scheduledOnly: (opens, by) =>
      `Il ristorante ora è chiuso (apre ${opens}), ma puoi già prenotare un ritiro: il ristorante lo conferma appena lo vede, al più tardi entro ${by}.`,
    deliveryInHours: (opens) =>
      `Le consegne si possono ordinare solo durante l’orario (apre ${opens}).`,
    notOffered: "Questo ristorante ora non accetta ordini online: qui c’è solo il menu.",
    suspended: "Il servizio del ristorante è sospeso: per ora non si può ordinare online.",
    activeOrder: "Hai un ordine in corso.",
    browserPending:
      "Hai già un ordine in attesa: potrai ordinarne un altro dopo la risposta del ristorante. Il carrello resta com’è.",
    ipWaitingLimit:
      "Troppi ordini da questa rete sono in attesa. Questo ordine non è stato inviato: riprova tra poco.",
    browserRequired:
      "Il browser non ha salvato il cookie per ordinare. Consenti i cookie di questo sito e ricarica la pagina.",
    contextChecking: "Controllo degli ordini in attesa…",
    contextFailed:
      "Impossibile controllare gli ordini in attesa. Riprova prima di andare alla cassa.",
    viewOrder: "Vedi l’ordine",
    privacy: "Privacy",
    checkoutPrivacy: "Privacy (si apre in una nuova scheda)",
    cart: "Carrello",
    cartHint: "Se chiudi questa pagina, il carrello si svuota.",
    empty: "Il carrello è vuoto.",
    checkout: "Vai alla cassa",
    cartBarClosed: "Ordini non disponibili ora",
    cartBarUnpaid: "Da pagare",
    checkoutTitle: "Conferma l’ordine",
    back: "Torna al carrello",
    addMore: "Aggiungi piatti",
    switchToPickup: "Scegli il ritiro",
    placeOrder: "Invia l’ordine",
    working: "Un momento…",
    total: "Totale",
    name: "Nome",
    phone: "Telefono",
    phoneHint:
      "Il ristorante potrebbe chiamarti; per un numero estero aggiungi il prefisso, es. +44.",
    nameProblem: "Inserisci il nome (al massimo 30 caratteri).",
    phoneProblem: "Inserisci il telefono: un + facoltativo e 6–15 cifre.",
    fulfillment: "Come lo ricevi",
    pickupSlotChanged: pickupMessages.it.chooseAgain,
    pickup: "Ritiro",
    delivery: "Consegna",
    address: "Indirizzo di consegna",
    addressPlaceholder: "Via, numero civico, città",
    addressProblem: "Inserisci l’indirizzo di consegna (al massimo 200 caratteri).",
    deliveryNotes: "Citofono, piano (facoltativo)",
    deliveryNotesProblem: "Citofono e piano: al massimo 100 caratteri.",
    deliveryNoteTitle: "Consegna",
    feeConfirmed:
      "Il ristorante conferma il costo in base alla distanza su strada: lo vedrai nella pagina dell’ordine dopo l’accettazione.",
    minOrderByDistance: "I piatti devono raggiungere l’ordine minimo della tua distanza.",
    feeTitle: "Costo di consegna (per distanza su strada)",
    bandsTable: {
      distance: "Distanza",
      fee: "Costo",
      minOrder: "Minimo",
      freeFrom: "Gratis da",
      free: "gratis",
      none: "nessuno",
      within: (distance) => `Entro ${distance}`,
    },
    free: "gratis",
    beyondTiers: (distance) => `Oltre ${distance} non consegniamo.`,
    feeSummary: (fees, distance) => `Consegna ${fees}, fino a ${distance}.`,
    lookupFee: "Calcola la consegna",
    quoteHint:
      "Il costo dipende dalla distanza su strada: l’indirizzo va al servizio di mappe Geoapify.",
    quotedTown: (town) => `Consegna a ${town}`,
    quotedFee: (fee) => `costo ${fee}`,
    quoteTownCheck: (town) => `Non è ${town}? Aggiungi comune o CAP all’indirizzo e ricalcola.`,
    outOfRange: "Questo indirizzo è fuori dalla zona di consegna.",
    outOfRangeTown: (town) => `Questo indirizzo è a ${town}, fuori dalla zona di consegna.`,
    quoteUnknown:
      "Non riusciamo a calcolare il costo: aggiungi numero civico e comune e ricalcola. Puoi anche ordinare subito: il ristorante conferma il costo secondo le tariffe.",
    attribution: { geoapify: "Powered by Geoapify", osm: "© OpenStreetMap contributors" },
    itemsTotal: "Totale piatti",
    minOrderOption: (amount) => `minimo ${amount}`,
    minOrderFrom: (amount) => `minimo da ${amount}`,
    minOrderShort: (minimum, missing) => `Minimo ${minimum} per la consegna: mancano ${missing}`,
    subtotal: "Subtotale",
    coupon: "Codice sconto (facoltativo)",
    couponToggle: "Hai un codice sconto?",
    applyCoupon: "Applica",
    removeCoupon: "Rimuovi",
    couponApplied: (code, percent) => `Codice ${code} (−${percent}%)`,
    couponInvalid:
      "Questo codice sconto non si può usare: forse è sbagliato o scaduto. Controllalo, oppure ordina senza codice.",
    asap: "Il ristorante preparerà l’ordine appena possibile.",
    asapDelivery: "Prepariamo e consegniamo appena possibile, senza prenotare l’orario.",
    privacyLine: (restaurant) =>
      `Nome e telefono vanno solo a ${restaurant} per questo ordine e si cancellano dopo 30 giorni.`,
    privacyLineDelivery: (restaurant) =>
      `Nome, telefono e indirizzo vanno a ${restaurant} per questo ordine e si cancellano dopo 30 giorni.`,
    unknown:
      "Non sappiamo ancora se l’ordine è stato inviato: fino ad allora il carrello non si può modificare. Tocca «Verifica l’esito»; se non è partito, «Invia di nuovo» non lo manda due volte.",
    lookup: "Verifica l’esito",
    retryOriginal: "Invia di nuovo",
    payment: "Pagamento",
    payOnline: "Paga online",
    payOnlineHint: "Con carta, addebito solo quando il ristorante accetta",
    payAtPickup: "Paghi al ritiro",
    payOnDelivery: "Paghi alla consegna",
    paymentMissing: "Scegli come pagare.",
    prepayScheduled: "Il ritiro su prenotazione si paga online.",
    unpricedOffline:
      "Il costo di consegna per questo indirizzo lo conferma il ristorante: si paga alla consegna.",
    testMode: "Modalità di prova: nessun addebito reale.",
    payNow: (amount) => `Paga ${amount}`,
    holdTerms: (amount) => `Blocchi ${amount} sulla carta: addebito solo se il ristorante accetta.`,
    holdRules: (delivery) =>
      delivery
        ? "Se il ristorante non accetta, il blocco si annulla; dopo l’accettazione un ordine rifiutato o senza nessuno a riceverlo non viene rimborsato."
        : "Se il ristorante non accetta, il blocco si annulla; dopo l’accettazione un ordine non ritirato non viene rimborsato.",
    onlineNeedsQuote:
      "Questo ristorante accetta solo pagamenti online, quindi serve il costo di consegna: completa numero civico e comune e ricalcola, oppure scegli il ritiro.",
    onlineNoDelivery:
      "Questo ristorante accetta solo pagamenti online e il costo di consegna lo conferma lui: la consegna non si può ordinare. Puoi scegliere il ritiro.",
    unpaidCart:
      "Questo ordine non è ancora pagato e il ristorante non lo vede. Puoi continuare a pagare o modificarlo e ordinare di nuovo.",
    otherUnpaid: "Hai un ordine non ancora pagato: il ristorante lo riceve dopo il pagamento.",
    verifyingPayment: "Stiamo verificando il pagamento. Non inviare di nuovo l’ordine.",
    continuePayment: (amount) => (amount ? `Continua a pagare ${amount}` : "Continua a pagare"),
    editOrder: "Modifica l’ordine",
    paymentLapsed:
      "La pagina di pagamento è scaduta: l’ordine non è arrivato al ristorante. I piatti sono ancora nel carrello: puoi ordinare di nuovo.",
    paymentChanged:
      "I metodi di pagamento sono cambiati: l’ordine non è stato inviato. Scegli di nuovo come pagare.",
    paymentUnavailable:
      "La pagina di pagamento non si apre: l’ordine non è pagato e il ristorante non lo vede. Riprova tra poco o chiama il ristorante.",
    goPay: (amount) => `Paga ${amount}`,
    paymentHeld: (amount) =>
      `${amount} bloccati sulla carta: l’addebito avviene solo quando il ristorante accetta.`,
    paymentReleasing: (amount) => `Il blocco di ${amount} si annulla da solo: nessun addebito.`,
    paymentReleased: (amount) =>
      `Il blocco di ${amount} è stato annullato: nessun addebito. Può servire qualche giorno perché sparisca dalla carta.`,
    paymentPaid: (amount) => `Pagato online: ${amount}.`,
    paymentRefunding: (paid, refund, full) =>
      full
        ? `Verranno rimborsati per intero ${paid}.`
        : `Pagato online: ${paid}. Verranno rimborsati ${refund} dei piatti annullati.`,
    paymentRefunded: (paid, refund, full) =>
      full
        ? `Rimborsati per intero ${paid}: di solito arrivano in 5–10 giorni lavorativi.`
        : `Pagato online: ${paid}. Rimborsati ${refund} dei piatti annullati: di solito arrivano in 5–10 giorni lavorativi.`,
    paymentRefundOnClose: (paid, refund, full) =>
      full
        ? `Pagato online: ${paid}. Ti verranno rimborsati per intero alla chiusura dell’ordine.`
        : `Pagato online: ${paid}. Alla chiusura dell’ordine ti verranno rimborsati ${refund}.`,
    amountDue: (amount, delivery) =>
      delivery ? `Da pagare alla consegna: ${amount}.` : `Da pagare al ritiro: ${amount}.`,
    changed: "Il menu è cambiato: controlla prezzi e disponibilità aggiornati, poi invia di nuovo.",
    closed: "Ora siamo fuori dall’orario degli ordini online: l’ordine non è stato inviato.",
    linkGone: "Questo link per ordinare online non vale più: l’ordine non è stato inviato.",
    invalid: "Controlla nome, telefono, indirizzo e quantità.",
    deliveryOff: "Ora il ristorante non fa consegne: puoi scegliere il ritiro.",
    minOrder:
      "I piatti non arrivano al minimo per la consegna: l’ordine non è stato inviato. Aggiungi qualcosa o scegli il ritiro.",
    quoteChanged:
      "Il costo di consegna è scaduto o cambiato: l’ordine non è stato inviato. Ricalcolalo e invia di nuovo.",
    feeChanged: "Il costo di consegna è cambiato. Torna alla cassa per confermare l’importo.",
    freeDeliveryRemaining: (amount) => `Aggiungi ${amount} per la consegna gratuita`,
    csrf: "La verifica della pagina è scaduta: invia di nuovo.",
    rateLimited: "Troppi invii: riprova tra poco.",
    verificationRequired:
      "Completa la verifica prima di inviare. Per controllare l’ordine precedente non serve.",
    verificationReady: "Verifica completata.",
    verificationFailed: "Verifica scaduta o non riuscita. Ripetila prima di inviare.",
    verificationUnavailable:
      "Verifica non disponibile. Il carrello è conservato: riprova o chiama il ristorante. Puoi ancora controllare un ordine già inviato.",
    verificationRetry: "Ripeti verifica",
    verifying: "Verifica di sicurezza in corso: poi potrai inviare.",
    offlineNow: "Sei offline: potrai inviare quando torna la connessione.",
    notFound:
      "Ancora nessun esito: non significa che l’ordine sia fallito. Puoi verificare più tardi o toccare «Invia di nuovo».",
    offline:
      "Connessione o esito non confermati. Torna online e verifica l’esito dell’ordine originale.",
    generic: "Operazione non riuscita. Controlla la connessione o chiama il ristorante.",
    limits:
      "Al massimo 30 righe, 1–20 per riga e 100 porzioni in tutto; note fino a 200 caratteri.",
    amount: "L’importo supera il limite consentito: chiama il ristorante.",
    unavailable:
      "Alcuni piatti sono esauriti o non disponibili: toglili o sostituiscili prima di inviare.",
    options:
      "Alcune scelte (formato, aggiunte…) sono cambiate o esaurite: togli quei piatti e aggiungili di nuovo.",
    storage:
      "Il browser non può salvare l’ordine in modo sicuro. Abilita la memoria della scheda e riapri la pagina; puoi comunque guardare e modificare.",
    damaged:
      "Il carrello salvato non si legge in modo sicuro. Se avevi già inviato un ordine, chiama prima il ristorante.",
    orderTitle: "Stato dell’ordine",
    orderNumber: (number) => `N. ${number}`,
    pickupFor: (name) => `Ritiro · ${name}`,
    deliveryFor: (name) => `Consegna · ${name}`,
    feePending: "Costo di consegna da confermare",
    deliveryFee: "Consegna",
    numberLabel: "Ordine",
    submittedAt: (time) => `Inviato alle ${time}`,
    accepted: "Ordine accettato",
    progressLabel: "Avanzamento dell’ordine",
    progress: {
      sent: "Inviato",
      accepted: "Accettato",
      readyPickup: "Pronto",
      readyDelivery: "Pronto",
    },
    pickupAround: "Ritiro previsto",
    deliveryAround: "Consegna prevista",
    items: "Piatti",
    cancelled: "Annullato",
    notCharged: "Non addebitato",
    remark: "Nota",
    refresh: "Aggiorna",
    updating: "La pagina si aggiorna da sola.",
    backToMenu: "Torna al menu",
    ended: "L’ordine è concluso, oppure questo link non è valido.",
    orderLoading: "Caricamento dell’ordine…",
    orderError: "Non riesco a leggere lo stato dell’ordine. Controlla la connessione e riprova.",
    orderStale: "Aggiornamento non riuscito: lo stato potrebbe non essere aggiornato.",
    waitingHint: (time) => `Il ristorante risponde entro le ${time}.`,
    cannotCancel: "Per modificare o annullare l’ordine, chiama il ristorante.",
    status: {
      awaitingPayment: "In attesa di pagamento",
      paymentVerifying: "Verifica pagamento",
      unpaid: "Ordine non pagato",
      waiting: "In attesa di conferma",
      expired: "Ordine non confermato",
      rejectedSoldOut: "Ordine non accettato",
      rejectedBusy: "Ordine non accettato",
      rejectedClosing: "Ordine non accettato",
      rejectedOutOfRange: "Ordine non accettato",
      rejectedBelowMinOrder: "Ordine non accettato",
      rejectedNoReason: "Ordine non accettato",
      accepted: "Ordine accettato",
      preparingPickup: "Ordine accettato: passa all’orario previsto",
      scheduled: pickupMessages.it.awaiting,
      preparingDelivery: "Ordine accettato, in preparazione",
      readyPickup: "Pronto da ritirare",
      readyDelivery: "Pronto, arriverà il prima possibile",
      allCancelled: "Piatti tutti annullati",
      completed: "Ordine completato",
      closed: "Ordine chiuso",
    },
    statusReason: {
      awaitingPayment: "Il ristorante riceve l’ordine dopo il pagamento.",
      paymentVerifying: "Non inviare di nuovo l’ordine. La pagina si aggiornerà automaticamente.",
      unpaid:
        "La pagina di pagamento è scaduta: l’ordine non è arrivato al ristorante. Puoi ordinare di nuovo.",
      expired: "Il ristorante non ha confermato in tempo. Puoi chiamarlo o ordinare di nuovo.",
      rejectedSoldOut: "Alcuni piatti sono esauriti.",
      rejectedBusy: "Il ristorante ora è troppo pieno.",
      rejectedClosing: "Il ristorante sta per chiudere.",
      rejectedOutOfRange: "Questo indirizzo è fuori dalla zona di consegna.",
      rejectedBelowMinOrder:
        "L’ordine non raggiunge il minimo per la tua distanza. Puoi aggiungere piatti e ordinare di nuovo, o scegliere il ritiro.",
      allCancelled: "Contatta il ristorante per sapere cosa è successo.",
    },
    privacyTitle: "Informativa privacy",
    privacySummaryTitle: "In breve",
    privacySummary: [
      "I tuoi dati servono solo per questo ordine.",
      "Nessuna statistica, nessuna pubblicità.",
      "Nome, telefono e indirizzo si cancellano dopo 30 giorni.",
      "Se paghi online, il numero della carta lo inserisci solo nella pagina di Stripe: né il ristorante né TavoloFlow lo vedono.",
      "Per qualsiasi domanda, contatta direttamente il ristorante.",
    ],
    privacySections: (restaurant, phone) => [
      {
        heading: "Chi tratta i tuoi dati",
        body: `Il titolare del trattamento è ${restaurant}${phone ? ` (telefono ${phone})` : ""}. TavoloFlow fornisce al ristorante il software per gli ordini e, come responsabile del trattamento, tratta i dati solo secondo le sue istruzioni. I dati sono conservati sui server del fornitore di hosting usato da TavoloFlow; gli altri destinatari sono indicati in «Verifica di sicurezza», «Servizi di mappe» e «Pagamento online».`,
      },
      {
        heading: "Quali dati",
        body: "Il nome e il telefono che inserisci quando ordini; per una consegna anche l’indirizzo e le note su citofono e piano. Nome e telefono (e per la consegna l’indirizzo) sono necessari: senza non puoi inviare l’ordine. Le note su citofono e piano sono facoltative. Se scegli il pagamento online, carta, email e nome del titolare della carta li inserisci nella pagina di Stripe (vedi «Pagamento online»).",
      },
      {
        heading: "Finalità e base giuridica",
        body: "Servono solo a gestire il tuo ordine: confermarlo, prepararlo e avvisarti per il ritiro o la consegna; con il pagamento online anche bloccare l’importo sulla carta, addebitarlo e rimborsarlo. La base giuridica è l’esecuzione dell’ordine che fai tu (art. 6, par. 1, lett. b del GDPR), quindi non serve un consenso separato. Le misure contro gli invii automatici e gli ordini in attesa abusivi (vedi «Memoria del browser» e «Verifica di sicurezza») si basano sul legittimo interesse a prevenire gli abusi (art. 6, par. 1, lett. f del GDPR).",
      },
      {
        heading: "Per quanto tempo",
        body: "Nome, telefono e indirizzo si cancellano con il primo nuovo ordine online ricevuto dal ristorante dopo 30 giorni dall’invio; le copie di backup restano al massimo altri 7 giorni. Piatti e importi dell’ordine restano nella contabilità del ristorante, senza i tuoi contatti; per un pagamento online restano anche i riferimenti del pagamento Stripe (vedi «Pagamento online»).",
      },
      {
        heading: "I tuoi diritti",
        body: "Puoi chiedere di accedere ai tuoi dati, correggerli o cancellarli, ricevere in un formato di uso comune i dati che hai fornito (portabilità) o limitarne il trattamento; puoi anche opporti alle misure di sicurezza basate sul legittimo interesse. Contatta direttamente il ristorante. Puoi anche presentare reclamo al Garante per la protezione dei dati personali.",
      },
      {
        heading: "Memoria del browser",
        body: "Questa pagina usa solo la memoria tecnicamente necessaria: carrello, lingua scelta, link allo stato dell’ordine, cookie anti-falsificazione e cookie del browser per limitare gli ordini in attesa (30 giorni). Il server conserva impronte del browser e dell’IP separate per ristorante per limitare gli ordini in attesa: si cancellano quando il ristorante accetta o rifiuta l’ordine, altrimenti insieme ai contatti più vecchi di 30 giorni. Nessuna statistica o pubblicità.",
      },
      {
        heading: "Verifica di sicurezza",
        body: "Se la verifica di sicurezza è attiva, alla cassa il browser si collega direttamente a Cloudflare Turnstile per bloccare gli invii automatici. Cloudflare tratta quindi il tuo indirizzo IP e informazioni tecniche sul browser e sul dispositivo (come lo user agent), eventualmente anche fuori dall’UE o dallo SEE, sulla base dell’EU-U.S. Data Privacy Framework o delle clausole contrattuali standard dell’UE, secondo l’informativa privacy di Cloudflare per Turnstile. Noi inviamo solo la prova e un’impronta del ristorante e della richiesta, senza nome, telefono, indirizzo o piatti.",
      },
      {
        heading: "Servizi di mappe",
        body: "Se il ristorante calcola il costo di consegna in automatico, quando tocchi «Calcola la consegna» (o premi Invio nel campo dell’indirizzo) l’indirizzo che hai inserito viene inviato a Geoapify (servizio di mappe dell’UE, che tratta la richiesta nell’UE) solo per calcolare la distanza su strada dal ristorante; nome, telefono e piatti non vengono inviati. Di norma Geoapify conserva i registri delle richieste al massimo 24 ore; in casi eccezionali, come attività sospette o fraudolente, può conservare i dettagli di singole richieste fino a 2 mesi. L’ordine conserva la distanza e il costo, non il punto trovato; l’indirizzo viene cancellato come indicato sopra. Per la consegna, il personale del ristorante può aprire il tuo indirizzo in Google Maps per vedere posizione e percorso: Google riceve così l’indirizzo, eventualmente anche fuori dall’UE, sulla base dell’EU-U.S. Data Privacy Framework o delle clausole contrattuali standard dell’UE, secondo l’informativa privacy di Google.",
      },
      {
        heading: "Pagamento online",
        body: "Se il ristorante offre il pagamento online e lo scegli, paghi nella pagina di pagamento di Stripe: con la carta oppure con Apple Pay o Google Pay. Il numero completo della carta e il codice di sicurezza vanno solo a Stripe: né il ristorante né TavoloFlow li vedono. La pagina chiede email, nome del titolare della carta e paese di fatturazione; Stripe tratta anche il tuo indirizzo IP e informazioni tecniche sul browser e sul dispositivo, per completare il pagamento e prevenire le frodi. A Stripe inviamo solo l’importo, una riga come «Ordine #12», la lingua della pagina, un codice casuale dell’ordine e gli indirizzi delle pagine a cui tornare dopo il pagamento; non inviamo nome, telefono, indirizzo o piatti. Il denaro va sull’account Stripe del ristorante, dove il ristorante vede il pagamento, compresi email, nome del titolare, circuito e ultime quattro cifre della carta; se il ristorante ha attivato le ricevute email di Stripe, Stripe invia la ricevuta a quell’email. Insieme all’ordine conserviamo metodo di pagamento, importo, riferimenti del pagamento Stripe e orari di blocco, addebito, sblocco e rimborso, che restano nella contabilità del ristorante; non conserviamo l’email e il nome inseriti nella pagina di Stripe. Stripe tratta questi dati secondo la propria informativa privacy, eventualmente anche fuori dall’UE; secondo Stripe, il trasferimento si basa sull’EU-U.S. Data Privacy Framework o sulle clausole contrattuali standard dell’UE.",
      },
    ],
  },
  en: {
    title: "Online ordering",
    loading: "Loading the menu…",
    invalidLink: "This online ordering link isn’t valid. Please check it with the restaurant.",
    error: "The menu couldn’t be loaded. Check your connection and try again.",
    stale: "Update failed: the menu and ordering status may be out of date.",
    retry: "Try again",
    callNumber: (phone) => `Call ${phone}`,
    open: "You’ll see the expected time once the restaurant confirms.",
    busy: "The restaurant has too many orders waiting, so online ordering is closed for now. Try again shortly or call the restaurant.",
    paused:
      "The restaurant has paused online orders. You can browse the menu, come back later or call.",
    closedHours: (when) =>
      `Online ordering is outside its hours right now and opens ${when}. You can still browse the menu.`,
    closedNoHours: "Online ordering is outside its hours right now. You can still browse the menu.",
    scheduledOnly: (opens, by) =>
      `The restaurant is closed now (opens ${opens}), but you can already book a pickup: they confirm it as soon as they see it, by ${by} at the latest.`,
    deliveryInHours: (opens) =>
      `Delivery can only be ordered during opening hours (opens ${opens}).`,
    notOffered: "This restaurant isn’t taking online orders right now; this is just the menu.",
    suspended: "This restaurant’s service is suspended, so online ordering isn’t available.",
    activeOrder: "You have an order in progress.",
    browserPending:
      "You already have an order waiting for the restaurant; you can place another once it answers. Your cart is kept.",
    ipWaitingLimit:
      "Too many orders from this network are awaiting acceptance. This order was not submitted: try again shortly.",
    browserRequired:
      "The browser could not save the ordering cookie. Allow this site’s cookies and reload the page.",
    contextChecking: "Checking for orders awaiting acceptance…",
    contextFailed: "Could not check for orders awaiting acceptance. Retry before checking out.",
    viewOrder: "View order",
    privacy: "Privacy",
    checkoutPrivacy: "Privacy (opens in a new tab)",
    cart: "Your cart",
    cartHint: "Closing this page empties the cart.",
    empty: "Your cart is empty.",
    checkout: "Checkout",
    cartBarClosed: "Can’t order right now",
    cartBarUnpaid: "Awaiting payment",
    checkoutTitle: "Confirm your order",
    back: "Back to cart",
    addMore: "Add dishes",
    switchToPickup: "Switch to pickup",
    placeOrder: "Place order",
    working: "Working…",
    total: "Total",
    name: "Name",
    phone: "Phone",
    phoneHint: "The restaurant may call you; for a foreign number add the country code, e.g. +44.",
    nameProblem: "Enter your name (up to 30 characters).",
    phoneProblem: "Enter your phone: an optional + and 6–15 digits.",
    fulfillment: "How you get it",
    pickupSlotChanged: pickupMessages.en.chooseAgain,
    pickup: "Pickup",
    delivery: "Delivery",
    address: "Delivery address",
    addressPlaceholder: "Street, number, town",
    addressProblem: "Enter the delivery address (up to 200 characters).",
    deliveryNotes: "Doorbell, floor (optional)",
    deliveryNotesProblem: "Doorbell and floor: up to 100 characters.",
    deliveryNoteTitle: "Delivery",
    feeConfirmed:
      "The restaurant confirms the fee from the road distance; you’ll see it on the order page once accepted.",
    minOrderByDistance: "Your dishes must reach the minimum order for your distance.",
    feeTitle: "Delivery fee (by road distance)",
    bandsTable: {
      distance: "Distance",
      fee: "Fee",
      minOrder: "Minimum",
      freeFrom: "Free from",
      free: "free",
      none: "none",
      within: (distance) => `Within ${distance}`,
    },
    free: "free",
    beyondTiers: (distance) => `No delivery beyond ${distance}.`,
    feeSummary: (fees, distance) => `Delivery ${fees}, up to ${distance}.`,
    lookupFee: "Calculate delivery fee",
    quoteHint:
      "The fee depends on the road distance; the address goes to the Geoapify map service.",
    quotedTown: (town) => `Delivery to ${town}`,
    quotedFee: (fee) => `fee ${fee}`,
    quoteTownCheck: (town) =>
      `Not ${town}? Add the town or postcode to the address and calculate again.`,
    outOfRange: "This address is outside the delivery area.",
    outOfRangeTown: (town) => `This address is in ${town}, outside the delivery area.`,
    quoteUnknown:
      "We couldn’t work out the fee: add the house number and town, then calculate again. You can also order now: the restaurant confirms the fee from the price list.",
    attribution: { geoapify: "Powered by Geoapify", osm: "© OpenStreetMap contributors" },
    itemsTotal: "Items total",
    minOrderOption: (amount) => `min. ${amount}`,
    minOrderFrom: (amount) => `min. from ${amount}`,
    minOrderShort: (minimum, missing) => `Delivery minimum ${minimum}: ${missing} to go`,
    subtotal: "Subtotal",
    coupon: "Coupon code (optional)",
    couponToggle: "Have a coupon code?",
    applyCoupon: "Apply",
    removeCoupon: "Remove",
    couponApplied: (code, percent) => `Coupon ${code} (−${percent}%)`,
    couponInvalid:
      "This coupon code can’t be used: it may be mistyped or expired. Check it, or order without a code.",
    asap: "The restaurant will prepare your order as soon as possible.",
    asapDelivery: "Made and delivered as soon as possible; you can’t book a time.",
    privacyLine: (restaurant) =>
      `Your name and phone go only to ${restaurant} for this order and are deleted after 30 days.`,
    privacyLineDelivery: (restaurant) =>
      `Your name, phone and address go to ${restaurant} for this order and are deleted after 30 days.`,
    unknown:
      "We can’t confirm yet whether the order was sent, so the cart can’t be changed for now. Tap “Check the result”; if it wasn’t sent, “Send again” won’t send it twice.",
    lookup: "Check the result",
    retryOriginal: "Send again",
    payment: "Payment",
    payOnline: "Pay online",
    payOnlineHint: "By card, charged only when the restaurant accepts",
    payAtPickup: "Pay at pickup",
    payOnDelivery: "Pay on delivery",
    paymentMissing: "Choose how to pay.",
    prepayScheduled: "Scheduled pickups are paid online.",
    unpricedOffline:
      "The restaurant confirms the delivery fee for this address, so you pay on delivery.",
    testMode: "Test mode: no real charge.",
    payNow: (amount) => `Pay ${amount}`,
    holdTerms: (amount) =>
      `${amount} is held on your card and charged only if the restaurant accepts.`,
    holdRules: (delivery) =>
      delivery
        ? "If the restaurant doesn’t accept, the hold is released; once accepted, an order refused or with nobody to receive it isn’t refunded."
        : "If the restaurant doesn’t accept, the hold is released; once accepted, an order not collected isn’t refunded.",
    onlineNeedsQuote:
      "This restaurant takes online payments only, so it needs the delivery fee: add the house number and town and calculate again, or switch to pickup.",
    onlineNoDelivery:
      "This restaurant takes online payments only and confirms delivery fees itself, so delivery can’t be ordered. You can switch to pickup.",
    unpaidCart:
      "This order isn’t paid yet, so the restaurant can’t see it. Continue paying, or change the order and place it again.",
    otherUnpaid: "You have an order not paid yet: the restaurant gets it once you pay.",
    verifyingPayment: "We’re checking your payment. Please don’t place the order again.",
    continuePayment: (amount) => (amount ? `Continue paying ${amount}` : "Continue paying"),
    editOrder: "Change order",
    paymentLapsed:
      "The payment page expired, so the order didn’t reach the restaurant. Your dishes are still in the cart: you can order again.",
    paymentChanged: "Payment options changed, so the order wasn’t sent. Choose how to pay again.",
    paymentUnavailable:
      "The payment page won’t open. The order isn’t paid, so the restaurant can’t see it. Try again shortly or call the restaurant.",
    goPay: (amount) => `Pay ${amount}`,
    paymentHeld: (amount) =>
      `${amount} held on your card, charged only when the restaurant accepts.`,
    paymentReleasing: (amount) =>
      `The ${amount} hold is released automatically: nothing is charged.`,
    paymentReleased: (amount) =>
      `The ${amount} hold was released: nothing was charged. Your bank may take a few days to remove it.`,
    paymentPaid: (amount) => `Paid online: ${amount}.`,
    paymentRefunding: (paid, refund, full) =>
      full
        ? `The ${paid} charged will be refunded in full.`
        : `Paid online: ${paid}. The ${refund} for cancelled dishes will be refunded.`,
    paymentRefunded: (paid, refund, full) =>
      full
        ? `${paid} refunded in full; it usually arrives within 5–10 business days.`
        : `Paid online: ${paid}. ${refund} for cancelled dishes refunded; it usually arrives within 5–10 business days.`,
    paymentRefundOnClose: (paid, refund, full) =>
      full
        ? `Paid online: ${paid}. It will be refunded in full when the restaurant closes the order.`
        : `Paid online: ${paid}. ${refund} will be refunded when the restaurant closes the order.`,
    amountDue: (amount, delivery) =>
      delivery ? `Pay on delivery: ${amount}.` : `Pay at pickup: ${amount}.`,
    changed: "The menu has changed. Check the latest prices and availability, then send again.",
    closed: "Online ordering is outside its hours right now; the order wasn’t sent.",
    linkGone: "This online ordering link no longer works; the order wasn’t sent.",
    invalid: "Check the name, phone, address and quantities.",
    deliveryOff: "The restaurant isn’t delivering right now; you can choose pickup.",
    minOrder:
      "The dishes don’t reach the minimum for delivery, so the order wasn’t sent. Add something or choose pickup.",
    quoteChanged:
      "The delivery fee expired or changed, so the order wasn’t sent. Calculate it again and resend.",
    feeChanged: "The delivery fee changed. Return to checkout to confirm the amount.",
    freeDeliveryRemaining: (amount) => `Add ${amount} for free delivery`,
    csrf: "The page check expired. Please send again.",
    rateLimited: "Too many attempts. Try again shortly.",
    verificationRequired:
      "Complete verification before submitting. Checking your existing order needs no verification.",
    verificationReady: "Verification complete.",
    verificationFailed: "Verification expired or failed. Complete it again before submitting.",
    verificationUnavailable:
      "Verification is unavailable. Your cart is saved: retry or call the restaurant. You can still check an order already submitted.",
    verificationRetry: "Retry verification",
    verifying: "Security check in progress; you can submit once it’s done.",
    offlineNow: "You’re offline; you can submit once you’re back online.",
    notFound:
      "No result found yet. That doesn’t mean the order failed: check again later or tap “Send again”.",
    offline:
      "The connection or result couldn’t be confirmed. Reconnect and check the original order.",
    generic: "That didn’t work. Check your connection or call the restaurant.",
    limits: "Up to 30 lines, 1–20 per line and 100 items in total; notes up to 200 characters.",
    amount: "The amount is beyond the supported range. Please call the restaurant.",
    unavailable: "Some dishes are sold out or unavailable. Remove or replace them before sending.",
    options:
      "Some choices (size, toppings…) have changed or sold out. Remove those dishes and add them again.",
    storage:
      "Your browser can’t save the order safely. Allow storage for this tab and reopen the page; you can still browse and edit.",
    damaged:
      "The saved cart couldn’t be read safely. If you had already sent an order, call the restaurant first.",
    orderTitle: "Order status",
    orderNumber: (number) => `No. ${number}`,
    pickupFor: (name) => `Pickup · ${name}`,
    deliveryFor: (name) => `Delivery · ${name}`,
    feePending: "Delivery fee to be confirmed",
    deliveryFee: "Delivery fee",
    numberLabel: "Order",
    submittedAt: (time) => `Sent at ${time}`,
    accepted: "Order accepted",
    progressLabel: "Order progress",
    progress: {
      sent: "Sent",
      accepted: "Accepted",
      readyPickup: "Ready",
      readyDelivery: "Ready",
    },
    pickupAround: "Estimated pickup",
    deliveryAround: "Estimated delivery",
    items: "Dishes",
    cancelled: "Cancelled",
    notCharged: "Not charged",
    remark: "Note",
    refresh: "Refresh",
    updating: "This page updates by itself.",
    backToMenu: "Back to the menu",
    ended: "This order has ended, or the link isn’t valid.",
    orderLoading: "Loading the order…",
    orderError: "The order status couldn’t be loaded. Check your connection and try again.",
    orderStale: "Update failed: the status may be out of date.",
    waitingHint: (time) => `The restaurant answers by ${time}.`,
    cannotCancel: "To change or cancel the order, call the restaurant.",
    status: {
      awaitingPayment: "Waiting for payment",
      paymentVerifying: "Checking payment",
      unpaid: "Order not paid",
      waiting: "Waiting for the restaurant",
      expired: "Order not confirmed",
      rejectedSoldOut: "Order not accepted",
      rejectedBusy: "Order not accepted",
      rejectedClosing: "Order not accepted",
      rejectedOutOfRange: "Order not accepted",
      rejectedBelowMinOrder: "Order not accepted",
      rejectedNoReason: "Order not accepted",
      accepted: "Order accepted",
      preparingPickup: "Accepted: come at the estimated time",
      scheduled: pickupMessages.en.awaiting,
      preparingDelivery: "Accepted and being prepared",
      readyPickup: "Ready to collect",
      readyDelivery: "Ready, coming to you as soon as possible",
      allCancelled: "All dishes cancelled",
      completed: "Order completed",
      closed: "Order closed",
    },
    statusReason: {
      awaitingPayment: "The restaurant gets the order once you pay.",
      paymentVerifying: "Please don’t place the order again. This page will update automatically.",
      unpaid:
        "The payment page expired, so the order didn’t reach the restaurant. You can order again.",
      expired: "The restaurant didn’t confirm in time. You can call it or order again.",
      rejectedSoldOut: "Some dishes are sold out.",
      rejectedBusy: "The restaurant is too busy right now.",
      rejectedClosing: "The restaurant is about to close.",
      rejectedOutOfRange: "This address is outside the delivery area.",
      rejectedBelowMinOrder:
        "The order didn’t reach the minimum for your distance. You can add dishes and order again, or choose pickup.",
      allCancelled: "Please contact the restaurant to find out what happened.",
    },
    privacyTitle: "Privacy notice",
    privacySummaryTitle: "In short",
    privacySummary: [
      "Your details are used only for this order.",
      "No analytics, no advertising.",
      "Name, phone and address are deleted after 30 days.",
      "If you pay online, you enter your card number only on Stripe’s page: neither the restaurant nor TavoloFlow sees it.",
      "Any questions? Contact the restaurant directly.",
    ],
    privacySections: (restaurant, phone) => [
      {
        heading: "Who handles your data",
        body: `The controller is ${restaurant}${phone ? ` (phone ${phone})` : ""}. TavoloFlow provides the restaurant’s ordering software and, as processor, handles the data only on the restaurant’s instructions. The data is stored on the servers of the hosting provider TavoloFlow uses; the other recipients are listed under “Security verification”, “Map services” and “Online payment”.`,
      },
      {
        heading: "What we collect",
        body: "The name and phone you enter when you order; for a delivery, also the address and doorbell or floor notes. The name and phone (and, for a delivery, the address) are required: without them the order can’t be sent. Doorbell and floor notes are optional. If you choose to pay online, you enter your card, email and cardholder name on Stripe’s page (see “Online payment”).",
      },
      {
        heading: "Purpose and legal basis",
        body: "Only to handle your order: confirm it, prepare it and tell you about pickup or delivery; when you pay online, also to hold the amount on your card, charge it and refund it. The legal basis is performing the order you place (GDPR Article 6(1)(b)), so no separate consent is needed. The measures against automated orders and abusive waiting orders (see “Browser storage” and “Security verification”) rely on the legitimate interest in preventing abuse (GDPR Article 6(1)(f)).",
      },
      {
        heading: "How long",
        body: "Name, phone and address are deleted with the restaurant’s next online order once 30 days have passed since yours was sent; backup copies are kept for at most 7 more days. The dishes and amounts stay in the restaurant’s accounts without your contact details; an online payment also keeps its Stripe payment references (see “Online payment”).",
      },
      {
        heading: "Your rights",
        body: "You can ask to access, correct or delete your data, to receive the data you provided in a commonly used format (portability) or to restrict its use; you can also object to the security measures based on legitimate interest. Contact the restaurant directly. You can also complain to the Italian data protection authority (Garante per la protezione dei dati personali).",
      },
      {
        heading: "Browser storage",
        body: "This page uses only technically necessary storage: the cart, your language, the order status link, the anti-forgery cookie and a browser cookie to limit waiting orders (30 days). The server also stores restaurant-specific browser and IP digests to limit waiting orders: they are cleared when the restaurant accepts or rejects the order, otherwise along with contact data older than 30 days. No analytics or advertising.",
      },
      {
        heading: "Security verification",
        body: "When security verification is enabled, your browser connects directly to Cloudflare Turnstile at checkout to block automated orders. Cloudflare therefore processes your IP address and technical browser and device information (such as the user agent), possibly outside the EU/EEA, on the basis of the EU-U.S. Data Privacy Framework or the EU standard contractual clauses, under Cloudflare’s Turnstile privacy policy. We send only the proof and a restaurant/request binding digest, not names, phones, addresses or dishes.",
      },
      {
        heading: "Map services",
        body: "If the restaurant calculates delivery fees automatically, when you tap “Calculate delivery fee” (or press Enter in the address field) the delivery address you entered is sent to Geoapify (an EU mapping service that processes the request within the EU) only to work out the road distance from the restaurant; names, phones and dishes are not sent. Geoapify normally keeps request logs for at most 24 hours; in exceptional cases, such as suspicious or fraudulent activity, it may keep details of individual requests for up to 2 months. The order keeps the distance and the fee, not the point found; the address is deleted as described above. To deliver, restaurant staff may open your address in Google Maps to see the location and route: Google then receives the address, possibly outside the EU, on the basis of the EU-U.S. Data Privacy Framework or the EU standard contractual clauses, under Google’s privacy policy.",
      },
      {
        heading: "Online payment",
        body: "If the restaurant offers online payment and you choose it, you pay on Stripe’s payment page: by card, or with Apple Pay or Google Pay. The full card number and security code go only to Stripe: neither the restaurant nor TavoloFlow sees them. The page asks for your email, the cardholder name and the billing country; Stripe also processes your IP address and technical browser and device information to complete the payment and prevent fraud. We send Stripe only the amount, a line such as “Order #12”, the page language, a random order reference and the addresses of the pages to return to after paying; not names, phones, addresses or dishes. The money goes to the restaurant’s own Stripe account, where the restaurant sees the payment, including the email, cardholder name, card brand and last four digits; if the restaurant has turned on Stripe’s email receipts, Stripe sends the receipt to that email. With the order we keep the payment method, the amount, the Stripe payment references and the times of the hold, charge, release and refund, which stay in the restaurant’s accounts; we don’t keep the email and name you enter on Stripe’s page. Stripe processes this data under its own privacy policy, possibly outside the EU; according to Stripe, the transfer relies on the EU-U.S. Data Privacy Framework or the EU standard contractual clauses.",
      },
    ],
  },
};

// Plain-text notices the cart can show.
export type OnlineOrderMessage =
  | "unknown"
  | "changed"
  | "busy"
  | "paused"
  | "closed"
  | "notOffered"
  | "deliveryOff"
  | "minOrder"
  | "pickupSlotChanged"
  | "quoteChanged"
  | "feeChanged"
  | "suspended"
  | "linkGone"
  | "invalid"
  | "csrf"
  | "rateLimited"
  | "verificationRequired"
  | "verificationFailed"
  | "verificationUnavailable"
  | "browserPending"
  | "ipWaitingLimit"
  | "browserRequired"
  | "couponInvalid"
  | "paymentLapsed"
  | "paymentChanged"
  | "paymentUnavailable"
  | "notFound"
  | "offline"
  | "generic"
  | "limits"
  | "amount"
  | "unavailable"
  | "options"
  | "storage"
  | "damaged";

// The server writes errors in English for developers; customers see the translated code.
export const onlineOrderError = (code: string): OnlineOrderMessage =>
  (
    ({
      MENU_CHANGED: "changed",
      ONLINE_BUSY: "busy",
      ONLINE_PAUSED: "paused",
      ONLINE_CLOSED: "closed",
      ONLINE_NOT_OFFERED: "notOffered",
      DELIVERY_NOT_OFFERED: "deliveryOff",
      DELIVERY_MIN_ORDER: "minOrder",
      ONLINE_PICKUP_SLOT_CHANGED: "pickupSlotChanged",
      DELIVERY_QUOTE_INVALID: "quoteChanged",
      DELIVERY_FEE_CHANGED: "feeChanged",
      DELIVERY_TOTAL_TOO_LARGE: "amount",
      SERVICE_SUSPENDED: "suspended",
      ONLINE_LINK_NOT_FOUND: "linkGone",
      VALIDATION_FAILED: "invalid",
      CSRF_VALIDATION_FAILED: "csrf",
      RATE_LIMITED: "rateLimited",
      ONLINE_VERIFICATION_FAILED: "verificationFailed",
      ONLINE_VERIFICATION_UNAVAILABLE: "verificationUnavailable",
      ONLINE_BROWSER_PENDING: "browserPending",
      ONLINE_IP_WAITING_LIMIT: "ipWaitingLimit",
      ONLINE_BROWSER_REQUIRED: "browserRequired",
      ONLINE_REQUEST_NOT_FOUND: "notFound",
      COUPON_INVALID: "couponInvalid",
      PAYMENT_METHOD_NOT_ALLOWED: "paymentChanged",
      ONLINE_PAYMENT_UNAVAILABLE: "paymentUnavailable",
    }) as Record<string, OnlineOrderMessage>
  )[code] ?? "generic";

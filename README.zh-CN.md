[English](README.md) · [Italiano](README.it.md) · **中文**

# Qiao TavoloFlow

一个面向小餐厅、可以自行部署的扫码点餐应用，也可以接收到店自取和配送的线上订单。顾客扫桌上的二维码，
用手机点餐；不在店里的顾客通过餐厅自己的链接下单，员工接单后订单才进入厨房。厨房和传菜台在菜品到达时
立即看到；店主在收银台、取餐或送达时收款后关闭账单。线上订单也可以用银行卡在线付款，钱进入餐厅自己的
Stripe 账户。

[![CI](https://github.com/lorenzoyang/TavoloFlow/actions/workflows/ci.yml/badge.svg)](https://github.com/lorenzoyang/TavoloFlow/actions/workflows/ci.yml)
[![许可证: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![.NET 10](https://img.shields.io/badge/.NET-10-512BD4)](https://dotnet.microsoft.com)
[![React 19](https://img.shields.io/badge/React-19-61DAFB)](https://react.dev)
[![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-4169E1)](https://www.postgresql.org)

![平板上的厨房屏和手机上的顾客菜单](docs/images/hero-zh.webp)

**[用手机看看顾客菜单](https://app.qiaotavoloflow.it/r/demohotpot)**：一家火锅演示店，已关闭下单，仅供浏览。想体验完整
功能，请看[快速体验](#快速体验)。

所有界面（顾客、员工、管理员）都支持中文、意大利语和英语。员工端可以作为 PWA 安装在手机和厨房平板上，
并能在锁屏时收到新线上订单的通知。管理员端也可安装为 PWA，在锁屏时收到续费提醒。
在线付款是可选的：下单时在顾客的银行卡上冻结金额，员工接单时才扣款，钱进入餐厅自己的 Stripe 账户。
本应用不替代收银机。

## 功能

- **顾客**扫桌上固定的二维码，浏览带照片和过敏原的菜单，用四位入桌码加入本桌这一轮用餐，用餐期间可以
  多次下单。
- **线上顾客**通过餐厅链接下单，可以尽快自取，也可以在餐厅开启预约时选择取餐时间。提供配送的餐厅也可以送货上门。
  查价成功时，下单前就能看到配送费。无法报价时，顾客会看到按路程分档的价目表，由餐厅在接单时确认费用。算出地址超出配送范围时，
  结账页会阻止提交配送单。顾客可以用优惠码按百分比减免菜品金额、在取餐或送达时付款，餐厅提供时也可以用银行卡在线付款，并在订单状态页
  查看进度。
- **员工**在「桌台」开桌和代客点餐。全店暂停扫码时也能代点。在「厨房」跟进订单（按菜品或按订单分组，有提示音，每块屏幕可以只显示部分
  分类）。开通扫码堂食时，在「传菜」页面把菜标为已送达，线上单整单一次交出。已在线付款的线上单带「已付款」标签，接单时扣款。员工接线上单时为即时订单选择预计时间，为预约自取单选择提前多久备餐，
  没有报价的配送单还要选配送档位。有订单待接单时，每个员工页面都会显示横幅并响铃，开启了锁屏通知的
  设备也会收到通知。
- **店主**管理菜单（包括可多道菜共用的选项，例如杯型、甜度、小料或辣度，可设置加价；也可以给菜品设
  折后价，所有菜单都会划掉原价并显示折后价）和桌位，下载二维码和可打印的桌卡，收款后关闭账单，查看
  历史账单。线上点单方面，店主设置餐厅电话、营业时间、预约自取的提前量和配送规则。各路程档位可分别设置起送金额和
  满额免配送费，都按优惠券折扣后的菜品金额计算。店主可以创建优惠码、修改配送费，并在顾客取餐或送达后
  关闭订单；需要退款时会自动退款。店主可在首页查看本店的订阅通知，并确认已读。
- **平台管理员**创建餐厅及其账号，为每家餐厅选择配色主题、顾客菜单的节日装饰和默认菜单语言，按餐厅开通扫码堂食和线上点单，
  设置线上链接和配送用的餐厅位置，为在线付款连接餐厅的 Stripe 账户并选择线上顾客的付款方式，设置月费，可一次登记多个月，并确认在线下收到的付款。

不包含厨房单打印、扫码堂食的在线付款、分单结账、库存管理、会员积分和外部配送平台。配送订单按尽快送达处理。完整
范围见[产品需求](docs/reference/product-requirements.md)（英文）。

## 截图

**一桌客人的完整流程**（约 20 秒）：开桌、手机点菜、厨房、传菜和结账。

![一轮完整的用餐：开桌、手机点菜、厨房、传菜和结账](docs/images/walkthrough-zh.webp)

**顾客**：带照片和过敏原的菜单、点开的菜品（完整介绍和选项，这里是辣度和加料）和购物车。

![手机上的菜单、菜品面板和购物车](docs/images/guest-zh.webp)

**一张线上订单的完整流程**（约 25 秒）：顾客打开餐厅的链接，在结账页计算配送费并提交订单。员工选择预计
送达时间接单，然后是厨房、传菜和结账。

![一张线上配送单：顾客下单、员工接单、厨房、传菜和结账](docs/images/walkthrough-online-zh.webp)

**线上顾客**：餐厅的线上菜单、用了优惠码并可选自取或配送的确认订单页，以及订单状态页。

![手机上的线上菜单、用了优惠码的配送确认订单和订单状态](docs/images/online-zh.webp)

**员工和店主**：平板上的线上订单、传菜、结账和菜品编辑页面。

![平板上的线上订单、传菜、结账和菜品编辑页面](docs/images/staff-zh.webp)

**主题**：五套配色，由平台管理员为每家餐厅选择。

![顾客菜单的五种主题](docs/images/themes-zh.webp)

**节日装饰**：圣诞、春节、复活节和万圣节期间，顾客菜单会自动换上装饰。每家餐厅显示哪些节日由平台管理员选择。

![圣诞、春节、复活节和万圣节时的顾客菜单](docs/images/holidays-zh.webp)

所有截图都来自下面[快速体验](#快速体验)里的虚构餐厅 Demo Ramen。

## 快速体验

需要 Git 和带 Compose v2 的 Docker（Windows 上用使用 Linux 容器的 Docker Desktop）。不需要 .NET、
Node，也不需要 `.env` 文件。

```bash
git clone https://github.com/lorenzoyang/TavoloFlow.git
cd TavoloFlow
docker compose -f demo/compose.yaml up -d
```

Docker 会下载最新版本预先构建好的镜像；下载不到时会用你的代码在本地构建（需要几分钟）。加上 `--build`
则总是用本地代码构建。然后打开 <http://127.0.0.1:8080>。

| 角色       | 用户名             | 密码     | 登录地址                                                |
| ---------- | ------------------ | -------- | ------------------------------------------------------- |
| 店主       | `demo.ramen.owner` | `123456` | [/staff/login](http://127.0.0.1:8080/staff/login)       |
| 员工       | `demo.ramen.staff` | `123456` | [/staff/login](http://127.0.0.1:8080/staff/login)       |
| 平台管理员 | `demo.admin`       | `123456` | [/platform/login](http://127.0.0.1:8080/platform/login) |

虚构的示例餐厅 **Demo Ramen** 有八张空桌和十二道菜，照片由 AI 生成。五分钟体验：以店主身份在
**桌位与二维码**里复制 T01 桌的链接；在**桌台**为 T01 开桌；在另一个标签页粘贴链接，输入入桌码并下单；
在**厨房**点**出餐完成**，在**传菜**点**已送达**；在**结账**里关闭账单。
[本地运行指南](docs/zh-CN/local-development.md)详细介绍了演示，包括如何重置和修改演示数据。

## 架构

```mermaid
flowchart LR
  G["顾客<br>/q/{token}"] --> C
  O["线上顾客<br>/r/{slug}, /o/{token}"] --> C
  S["员工与店主<br>/staff/*"] --> C
  P["管理员<br>/platform/*"] --> C
  C["Caddy<br>HTTPS 与 SPA 文件"] -->|"/api/*"| A["ASP.NET Core API"]
  A --> D[("PostgreSQL")]
  A --> K["Data Protection 密钥"]
  O -.->|"在线付款"| T["Stripe"]
  A --> T
  T -->|"webhook"| C
```

React 单页应用和 ASP.NET Core API 在 Caddy 后面共用同一个 HTTPS 源：没有 CORS，cookie 也从不跨域。
一个 API 进程服务三类用户，由请求路径决定使用哪个 cookie 身份：`/api/public` 是堂食顾客和线上顾客，
`/api/platform` 是管理员，其余都是餐厅员工。API 还会通过浏览器的推送服务发送锁屏通知；配置之后，也会用
Geoapify 计算配送费，用 Cloudflare Turnstile 验证线上订单。在线付款使用每家餐厅自己的 Stripe 账户：创建付款页、
接单时扣款、解除冻结和退款。

大多数设计选择都在回答两个问题：两个人在同一时刻操作会怎样？写操作进行到一半网络断了会怎样？
[开发笔记](docs/zh-CN/development-notes.md)逐一解释了它们；简单来说：

- **按固定顺序加行锁。** service 用 `SELECT ... FOR SHARE/FOR UPDATE` 锁住决策所依赖的行，顺序始终是
  餐厅 → 桌位 → 用餐，并发的写操作会排队，而不会死锁。条件 UPDATE 是第二道防线。
- **由数据库保证的规则。** 部分唯一索引保证每张桌只有一轮进行中的用餐，复合外键让各餐厅的数据互不
  混杂，检查约束让状态字段始终一致。
- **账单的乐观版本。** 店主确认的是自己看到的版本和总额；如果期间来了新订单，服务器返回
  `BILL_CHANGED`，而不会关错账单。
- **幂等的订单。** 每个订单都带有浏览器生成的请求 ID，并由唯一索引保护：响应丢失后重试，也永远不会
  产生重复订单。
- **只用 GET 恢复。** 写操作结果未知时，浏览器只读取原始资源，并请人重新确认；它从不自动重发 POST。
- **用轮询而不是 WebSocket。** 页面每 10–30 秒刷新一次，通过从索引读取的「水位线」发现新工作：对小
  餐厅来说足够，运维也简单得多。
- **cookie 和按身份隔离的 CSRF 令牌**，而不是存在 `localStorage` 里的 JWT：HttpOnly，可以通过凭据版本
  撤销，每个 CSRF 令牌只对自己的身份有效。
- **显式迁移。** API 从不在启动时迁移；每次发布都会先备份，再执行 EF Core 的迁移包。

## 技术栈

| 领域   | 技术                                                                                          |
| ------ | --------------------------------------------------------------------------------------------- |
| 后端   | C#、ASP.NET Core 10（控制器）、EF Core + Npgsql、处理菜品照片的 SkiaSharp                     |
| 数据库 | PostgreSQL 18                                                                                 |
| 前端   | React 19、TypeScript、Vite、TanStack Router 和 Query、Tailwind CSS、基于 Base UI 的 shadcn/ui |
| 测试   | 在真实 PostgreSQL 上运行的 xUnit 集成测试（Testcontainers），纯逻辑用 Node 自带的测试运行器   |
| 部署   | 单台 VPS 上的 Docker Compose 和 Caddy，发布包在本地构建                                       |

## 仓库结构

| 目录        | 内容                                              |
| ----------- | ------------------------------------------------- |
| `backend/`  | API、实体和迁移，以及基于 PostgreSQL 的集成测试   |
| `frontend/` | 顾客、员工和管理员共用的 SPA，逻辑测试和 PWA 资源 |
| `demo/`     | 独立的 Docker 演示及其虚构数据                    |
| `deploy/`   | 生产环境的 Compose，发布、迁移、备份和回滚脚本    |
| `docs/`     | 指南（中文、意大利语、英语）和英文的参考文档      |

## 在本地运行

开发需要 `global.json` 指定的 .NET SDK、Node 24 和 Docker。在仓库目录下：

```bash
cp .env.example .env
# 在 .env 里设置 POSTGRES_PASSWORD，然后启动数据库
docker compose up -d db
dotnet tool restore
dotnet user-secrets set 'ConnectionStrings:Default' \
  'Host=localhost;Port=5432;Database=tavoloflow_dev;Username=tavoloflow;Password=你的密码' \
  --project backend/TavoloFlow.Api
dotnet ef database update --project backend/TavoloFlow.Api
# 可选：把演示数据导入空数据库
Demo__DataPath="$PWD/demo" dotnet run --project backend/TavoloFlow.Api --launch-profile http -- --seed-demo
# 启动 API，地址 http://localhost:5093
dotnet run --project backend/TavoloFlow.Api --launch-profile http
```

在第二个终端里：

```bash
cd frontend
npm ci
npm run dev
```

打开 <http://localhost:5173/staff/login>；Vite 会把 `/api` 转发给 API。
[本地运行指南](docs/zh-CN/local-development.md)介绍了每一步、测试，以及如何用同一 Wi-Fi 下的手机试用。

## 部署

发布包在本地针对一个公开地址构建，再用脚本安装到服务器上：

```bash
PUBLIC_ORIGIN=https://app.example.com bash deploy/build-release.sh
```

[自托管指南](docs/zh-CN/self-hosting.md)一步步介绍在 Ubuntu VPS 上的首次安装：DNS 和 HTTPS、显式迁移、
每晚备份、恢复和回滚。日常发布见[发布指南](docs/zh-CN/releasing.md)：两个脚本，一个在你的电脑上上传发布包，
另一个在服务器上安装。

## 测试

```bash
# 后端集成测试（Docker 必须在运行）
dotnet test TavoloFlow.slnx
# 前端
cd frontend
node --test --test-isolation=none tests/*.test.ts
npm run build
npm run lint
```

每个后端测试类都会启动一个自己的一次性 PostgreSQL，并执行真实的迁移。

## 文档

- **指南**，用意大利语写成并翻译：开发笔记、本地运行、自托管和发布，有[中文](docs/zh-CN/)、
  [意大利语](docs/it/)和[英语](docs/en/)版本。
- **参考文档**，英文：[产品需求](docs/reference/product-requirements.md)、
  [数据库结构](docs/reference/er-diagram.png)，以及[文档索引](docs/README.md)里列出的各功能约定。
- 代码和界面规范见 [AGENTS.md](AGENTS.md)；如何参与贡献见 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。

## 它是怎么来的

这是我的第一个全栈项目。产品是我设计的，架构上的决策也是我做的；大部分代码是我和 AI 编程智能体
（Claude Code 和 Codex）一起写的。它是为意大利的中餐馆做的，我现在仍在
[qiaotavoloflow.it](https://qiaotavoloflow.it) 为餐厅提供托管服务。拜访餐厅之后，我发现大多数餐厅都想要打印厨房单，
这个功能我决定不做。我把代码开源，是为了让任何人都能研究它，或者部署到自己的服务器上。
[开发笔记](docs/zh-CN/development-notes.md)讲述了完整的经过，并解释了每个选择背后的原因。

## 许可证

Copyright (c) 2026 lorenzoyang。本项目采用 [GNU Affero 通用公共许可证 第 3 版（AGPL-3.0）](LICENSE)：如果你修改了 TavoloFlow 并通过网络向用户提供服务，就必须以同样的许可证向这些用户公开修改后的源代码。

许可证只授权代码，不包括 Qiao TavoloFlow 这个名称：如果你分发或在线提供修改后的版本，请给它换一个名字。

[English](../en/self-hosting.md) · [Italiano](../it/self-hosting.md) · **中文**

# 自托管 TavoloFlow

这份指南写给想把 TavoloFlow 安装到自己服务器上的人：一台 Linux VPS、一个域名和 Docker。完成之后，你的应用可以通过 HTTPS 在你自己的子域名上访问，比如 `https://app.example.com`，有可以作为 PWA 安装的员工端和管理员后台、指向你域名的桌位二维码，以及每晚自动备份。

这也是我自己把它部署上线的经历。构建发布包时，我用的是一台装了 WSL2（Ubuntu）和 Docker Desktop 的 Windows 电脑；服务器是 netcup 的 VPS；域名在 OVHcloud 注册，DNS 由 Cloudflare 管理。凡是取决于我个人情况的选择，我都会写明，方便你按自己的情况调整。

怎么读：

- **总览**介绍各个部分和你需要准备什么：动手之前先读它；
- **第 1 部分**是首次安装，只需做一次；
- **第 2 部分**是会反复进行的操作：发布新版本、备份、维护。日常发布另有一份指南：[用脚本发布新版本](releasing.md)；
- **第 3 部分**用于应急：验证备份，在新服务器上重新开始；
- 最后是我遇到的问题，以及带检查清单的速查。

所有脚本和配置都在 [`deploy/`](../../deploy/) 目录里。应用内部是怎么做的（模块、身份、锁……），见[开发笔记](development-notes.md#架构)；这里只讲怎么把它部署上线并保持运行。

## 总览

### 一次发布是怎么进行的

服务器上不编译任何东西：没有 .NET SDK，没有 Node，也没有源代码。所有东西都在你的电脑上、在 Docker 容器里构建，然后打成一个压缩包。服务器接收压缩包，检查完整性，再用一个脚本安装。

```mermaid
flowchart LR
  subgraph PC["你的电脑（Linux 或 WSL + Docker）"]
    B["deploy/build-release.sh"] --> P["artifacts/tavoloflow-版本.tar.gz<br>+ .sha256"]
  end
  P -->|"scp，以 deploy 用户身份"| U["~/tavoloflow-upload<br>中转目录"]
  subgraph VPS["VPS"]
    U -->|"sudo install-release.sh"| O["/opt/tavoloflow<br>属于 root"]
    O --> D["Docker Compose<br>db、api、caddy"]
  end
```

这样服务器保持精简、干净，而且每个安装的版本都对应你电脑上仍然保存着的一个压缩包：你可以重新安装它，也可以用它回滚，或者从零重建一台服务器。

首次安装之后，有两个脚本替你完成这些步骤，一个在你的电脑上，一个在 VPS 上：见[用脚本发布新版本](releasing.md)。

### 生产环境架构

```mermaid
flowchart LR
  DNS["DNS<br>A app → VPS 的 IP"] -.-> B["浏览器<br>顾客、员工、管理员"]
  B -->|"HTTPS 443<br>（80 只用于跳转和证书）"| C
  subgraph VPS["VPS · Docker Compose"]
    C["caddy<br>证书、SPA 文件"] -->|"proxy 网络 · /api/*"| A["api<br>ASP.NET Core，端口 8080"]
    A -->|"database 网络（internal）"| P[("db<br>PostgreSQL 18")]
    C --- W["web/<br>前端的各个版本"]
    A --- K["protection_keys 卷"]
    P --- V["postgres_data 卷"]
  end
```

VPS 上运行三个容器，定义在 [`deploy/compose.yaml`](../../deploy/compose.yaml) 里：

| 服务    | 镜像                  | 作用                                                              |
| ------- | --------------------- | ----------------------------------------------------------------- |
| `caddy` | `caddy:2-alpine`      | 接收所有请求，申请并续期 HTTPS 证书，提供 SPA 文件，转发 `/api/*` |
| `api`   | `tavoloflow-api:版本` | ASP.NET Core 后端，由你构建，包含在发布包里                       |
| `db`    | `postgres:18-alpine`  | 数据库                                                            |

还有四个卷，每次更新或重建容器后都会保留：

| 卷                           | 内容                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `postgres_data`              | 数据库的数据                                                                                          |
| `protection_keys`            | Data Protection 密钥，用来加密登录 cookie、入桌码和 Stripe 密钥（见[开发笔记](development-notes.md)） |
| `caddy_data`、`caddy_config` | HTTPS 证书和 Caddy 的状态                                                                             |

几个重要的选择：

- **只有 Caddy 对外暴露**，端口 80 和 443。API 和数据库不在主机上发布任何端口。这不只是为了整洁：Docker 发布的端口可能绕过 UFW 防火墙的规则，所以不暴露数据库的唯一安全方式，就是不发布它的端口。
- **两个独立的网络。** `proxy` 连接 Caddy 和 API；`database` 连接 API 和 PostgreSQL，并且是 `internal` 的，也就是不能访问互联网。Caddy 看不到数据库。
- **Caddy 有固定 IP**（`172.30.80.2`）。在代理后面，API 看到的每个请求都来自 Caddy，所以 Caddy 会加上 `X-Forwarded-For`（访客的真实 IP）和 `X-Forwarded-Proto`（请求是否是 HTTPS）请求头。API **只**信任来自这个地址的这些请求头（`compose.yaml` 里的 `ReverseProxy__KnownProxies__0`，在 `Operations/DeploymentHosting.cs` 中读取）：否则任何人都可以手动写这些请求头、伪造自己的 IP，绕过登录和入桌码的限流。
- **自动重启。** 每个服务都设置了 `restart: unless-stopped`，Docker 也会随系统启动：你可以关掉 SSH 会话，VPS 重启后应用会自己恢复运行。
- **日志不会塞满磁盘：** 每个容器最多 3 个 10 MB 的文件，之后轮转。
- **只有一个地址。** 前端和 `/api` 在同一个子域名下：没有 CORS，cookie 也只属于这个子域名。

在服务器上，所有不在卷里的东西都放在 `/opt/tavoloflow`。首次安装之后，这个目录是这样的：

```text
/opt/tavoloflow/                  root:root 755
├── compose.yaml, Caddyfile       配置                                  644
├── lib.sh, tf.sh                 公共函数和 Compose 快捷脚本            644
├── install-release.sh            安装与升级                            644
├── upgrade.sh                    用脚本发布（releasing.md）            644
├── rollback.sh                   回到之前的版本                        644
├── bootstrap-admin.sh            第一个管理员、重置密码                 644
├── backup.sh                     备份                                  644
├── tavoloflow-backup.service     备份的 systemd 服务                    644
├── tavoloflow-backup.timer       备份的 systemd 定时器                  644
├── .env.example                  配置模板                              644
├── .env                          真正的配置，包含密码                   600
├── .operation.lock               锁：同一时间只能有一个发布、备份或回滚
├── state/                        700：current 和 previous，已安装的版本
├── backups/                      700：备份
└── web/                          755：Caddy 唯一读取的部分
    ├── current -> releases/版本
    ├── releases/版本/            每个版本的完整前端
    └── assets/                   所有版本的 JS 和 CSS 文件，从不删除
```

### 需要准备什么

| 项目         | 要求                                                                                        | 我的情况                                                  |
| ------------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| VPS          | **AMD64（x86-64）**，至少 2 个 vCPU、4 GB 内存、40 GB 磁盘、一个公网 IPv4；Ubuntu 24.04 LTS | netcup VPS Lite 1 G12.5s（2 vCPU、4 GB、80 GB），欧洲机房 |
| 域名         | 一个你能管理 DNS 的域名；会用到一个子域名                                                   | OVHcloud 上的 `qiaotavoloflow.it`                         |
| DNS          | 任何能创建 `A` 记录的服务商                                                                 | Cloudflare，免费套餐                                      |
| 构建用的电脑 | Linux，或者 Windows + WSL2 + Docker Desktop；Git 和 Bash                                    | Windows 11、WSL2 Ubuntu、Docker Desktop                   |
| Stripe       | 可选：每家要在线付款的餐厅自己的 Stripe 账户，由餐厅自己开设                                | 一个用于测试的 Stripe 沙盒                                |
| 邮箱         | 一个真实的地址，用于接收 HTTPS 证书的通知                                                   |                                                           |

VPS 必须是 AMD64，因为脚本只为 `linux/amd64` 构建镜像：不支持 ARM。构建用的电脑则随意，只要有 Docker 就行；在 Apple Silicon 的 Mac 上，构建大概要经过模拟，会变慢，但我没有试过。

开始之前要知道，有些东西是写死在代码里的：

- **欧元和罗马时区。** 每家餐厅创建时都是 `EUR` 和 `Europe/Rome`（`Entities/Restaurant.cs`），没有修改它们的界面。备份定时器在罗马时间 03:30 运行。
- **三种语言。** 员工端、管理员后台和顾客菜单都有中文、意大利语和英语。服务器的错误消息是英文写的：前端在三种语言下都根据错误码翻译它们。
- **单实例。** 限流器把计数器放在内存里：架构是为一台服务器上的一个 API 设计的。

## 第 1 部分：首次安装

每条命令都会注明在哪里执行：在**你的电脑**上（我的情况是 WSL 终端），还是在 **VPS** 上。命令里的 `VPS_IP` 是 VPS 的公网 IPv4，`app.example.com` 是你的子域名：请换成你自己的值。

### 1. 准备服务器

#### 1.1 SSH 密钥

连接服务器用 SSH，不用密码，而是用一对密钥：

- **私钥**留在你的电脑上，永远不要分享；
- **公钥**放到服务器上，写在你要登录的用户的 `~/.ssh/authorized_keys` 文件里：它就是允许以这个用户登录的名单。

登录时，客户端用私钥对连接数据签名，服务器用公钥验证签名：私钥从不在网络上传输。服务器信任的不是某台电脑，而是持有私钥的人：好好保管它。

**在你的电脑上：**

```bash
# 生成密钥对：tavoloflow（私钥）和 tavoloflow.pub（公钥）
ssh-keygen -t ed25519 -C "tavoloflow" -f ~/.ssh/tavoloflow
# 显示公钥：复制整行，从 ssh-ed25519 到 tavoloflow
cat ~/.ssh/tavoloflow.pub
```

如果密钥已经存在，不要重新生成：那样会覆盖它。

#### 1.2 安装 Ubuntu

在服务商的控制面板里安装 **Ubuntu 24.04 LTS**，并选择刚创建的公钥：安装程序会把它写进 `/root/.ssh/authorized_keys`，这样你就能用密钥以 root 登录。

我的情况是，netcup 交付的 VPS 装的是 Debian，我在它的服务器控制面板（SCP）里重装了系统：

1. 在 **Options → SSH Keys** 里把公钥保存到我的账号；
2. 在 **Media → Images → Official Images** 里选择 Ubuntu 24.04 LTS Minimal，整个磁盘一个分区，按默认使用 UEFI，并选择那把密钥；
3. 完成后面板会显示 root 密码，在网页控制台（**Screen**）里可以看到系统已经启动。

重装会清空整个磁盘。

#### 1.3 第一次以 root 登录

第一次连接时，SSH 会显示服务器的指纹（fingerprint），问你是否信任它。为了确认连接的确实是你的 VPS，把它和服务商网页控制台里看到的指纹对比一下。

**在 VPS 上，通过服务商的网页控制台：**

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

**在你的电脑上：**

```bash
# IdentitiesOnly=yes：只使用 -i 指定的密钥
ssh -o IdentitiesOnly=yes -i ~/.ssh/tavoloflow root@VPS_IP
```

只有指纹一致时才回答 `yes`。然后检查系统和架构：

```bash
cat /etc/os-release   # 应该是 Ubuntu 24.04
uname -m              # 应该是 x86_64
```

#### 1.4 deploy 用户

不要以 root 身份工作。创建一个普通用户 `deploy`，它用密钥登录，只在需要时用 `sudo` 和自己的密码成为 root。这样攻击者必须同时拿到私钥和 `deploy` 的密码。

**在 VPS 上，以 root 身份**（在确认新的登录方式可用之前，保持这个会话不要关）：

```bash
apt update
apt install -y sudo openssh-server nano
# 创建用户及其主目录；密码只用于 sudo
adduser deploy
# 把 deploy 加入 sudo 组；不加 -a 会丢掉其他组
usermod -aG sudo deploy
# 只有 deploy 能访问的 .ssh 目录
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
# 粘贴公钥那一行；Ctrl+O、回车保存，Ctrl+X 退出
nano /home/deploy/.ssh/authorized_keys
# 由 root 运行的 nano 会以 root 身份创建文件：要把它还给 deploy
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys
```

如果在网页控制台里无法粘贴，就复制 root 已有的密钥：`cp /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys`，然后执行同样的 `chown` 和 `chmod`。如果所有者或权限不对，SSH 会忽略这把密钥而不说明原因：密钥是对的，登录却失败。

**在你的电脑上，打开一个新终端：**

```bash
ssh -o IdentitiesOnly=yes -i ~/.ssh/tavoloflow deploy@VPS_IP
whoami    # deploy
sudo -v   # 会要求输入 deploy 的密码，并且必须成功
```

从现在开始，你始终以 `deploy` 身份工作。

#### 1.5 更新、时区与防火墙

**在 VPS 上：**

```bash
sudo apt update
sudo apt upgrade -y
# 安装程序需要 python3 来检查 .env，dnsutils 提供 dig
sudo apt install -y ca-certificates curl openssl python3 ufw dnsutils nano
sudo timedatectl set-timezone Europe/Rome
# 先允许 SSH，再打开防火墙：否则会把自己锁在外面
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

只应开放三个端口：SSH、80 和 443。80 端口也是必需的：Caddy 用它申请证书，并把 HTTP 跳转到 HTTPS。如果服务商还有自己的防火墙（netcup 的面板里就有），保持默认设置，或者开放同样的入站端口，并且不要阻止出站流量。如果系统要求重启，执行 `sudo reboot`，然后重新以 `deploy` 登录。

#### 1.6 关闭密码登录和 root 登录

现在 `deploy` 已经能用密钥登录，就把其他的登录方式关掉：不允许密码登录（没有密钥的人无法进入，猜密码也不行），也不允许直接以 root 登录。

**在 VPS 上**（在确认之前，保持一个 `sudo` 可用的会话不要关）：

```bash
# 用 tee 而不是 "sudo echo ... > file"：> 重定向由 deploy 的 shell 执行，没有权限
sudo tee /etc/ssh/sshd_config.d/00-tavoloflow.conf >/dev/null <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
EOF
# 语法检查：没有输出表示没有错误
sudo sshd -t
# 实际生效的值：三个都必须是 "no"
sudo sshd -T | grep -E 'passwordauthentication|kbdinteractiveauthentication|permitrootlogin'
sudo systemctl reload ssh
```

为什么文件名以 `00-` 开头：我原本习惯「最后一个设置生效」，但在 sshd 里正好相反。sshd 按字母顺序读取 `sshd_config.d/` 里的文件，对每个选项保留**它找到的第一个值**。云镜像里常常有一个类似 `50-cloud-init.conf` 的文件，写着 `PasswordAuthentication yes`；用 `00-` 开头，我们的设置就排在它前面。也正因为如此，两个检查都需要：`-t` 只检查语法，`-T` 才显示真正生效的值。

然后，**在你电脑上打开一个新终端**，再次确认 `deploy` 能用密钥登录，并且 `sudo -v` 可用。确认之后才关闭旧会话。如果把自己锁在外面了，可以通过服务商的网页控制台补救，它不经过 SSH。

#### 1.7 安装 Docker

服务器上只需要 Docker Engine 和 Compose 插件，从 Docker 的官方仓库安装（[Ubuntu 安装说明](https://docs.docker.com/engine/install/ubuntu/)）。

**在 VPS 上：**

```bash
# 添加 Docker 的仓库及其签名密钥
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
# 安装并启动 Docker，每次开机也会启动
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
# 验证：Client 和 Server 的版本，然后是 hello-world 的消息
sudo docker version
sudo docker compose version
sudo docker run --rm hello-world
```

**不要把 `deploy` 加入 `docker` 组。** 能控制 Docker 的人，可以启动一个以 root 身份挂载系统任意文件的容器：加入 `docker` 组，实际上就等于不用密码的 root。所有 Docker 命令都用 `sudo` 执行。

### 2. 域名与 DNS

创建一条 DNS 记录，让子域名指向 VPS 的 IPv4：

| 字段 | 值                                  |
| ---- | ----------------------------------- |
| 类型 | `A`                                 |
| 名称 | `app`（即 `app.example.com`）       |
| 值   | VPS 的 IPv4，不带 `https://` 和端口 |
| TTL  | 自动                                |

不要为这个子域名创建 `AAAA`（IPv6）记录：这套部署只使用 IPv4。

**如果用 Cloudflare，选择「仅 DNS」（灰色云朵）。** 橙色云朵看起来像免费的礼物（CDN、防护、HTTPS），但那样请求会经过 Cloudflare 的服务器：API 看到的所有请求都来自 Cloudflare 的 IP，而不是访客的 IP，按 IP 的限流就失效了，HTTPS 证书也得用另一种方式配置。用灰色云朵时，Cloudflare 只负责解析域名，浏览器直接和 Caddy 通信。

我的情况是，本来想全部在 OVHcloud 买，但我需要的那款欧洲 VPS 缺货了，而 Cloudflare 又不卖 `.it` 域名：所以域名在 OVHcloud 注册，DNS 由 Cloudflare 管理，VPS 是 netcup 的。把 DNS 转到 Cloudflare 的步骤：

1. 在 Cloudflare 免费套餐里添加域名，检查导入的记录是否正确（如果域名有邮箱，保留 MX、SPF、DKIM 和 DMARC）；
2. 在 OVHcloud 上**先关闭 DNSSEC**，然后在 **DNS servers** 里把域名服务器替换为 Cloudflare 分配的两个（是替换，不是添加为 NS 记录）；
3. Cloudflare 把域名标记为 Active 之后，在 Cloudflare 上重新开启 DNSSEC，并把 DS 记录复制到 OVHcloud。

这本来是个偶然，后来却成了优点：域名、DNS 和服务器在三家不同的服务商那里，互不绑定；换 VPS 时只需要修改一条 `A` 记录，不用重印二维码，也不用改配置。

主域名和 `www` 不能指向这台 VPS：在我的情况里，它们留给一个独立的展示网站。Caddy 只响应应用的子域名。

**验证，在你的电脑或 VPS 上：**

```bash
dig +short NS example.com                    # 你的 DNS 服务商的域名服务器
dig @1.1.1.1 +short A app.example.com        # VPS 的 IPv4
dig @1.1.1.1 +short AAAA app.example.com     # 没有输出
```

DNS 没有设置正确之前不要继续：Caddy 申请证书需要它。

### 3. 构建发布包

先提交你的修改：版本 ID 里包含 commit 的哈希，但构建使用的是工作目录里的文件，如果有修改没有提交，两者就对不上了。

**在你的电脑上，在仓库目录下，Docker 处于运行状态：**

```bash
PUBLIC_ORIGIN=https://app.example.com bash deploy/build-release.sh
```

`PUBLIC_ORIGIN` 是应用的公开地址：全部小写，不带端口、路径和结尾斜杠。这个脚本（[`deploy/build-release.sh`](../../deploy/build-release.sh)）：

- **在容器里构建一切**，前端用 Node 24，后端用 .NET 10：结果不取决于你电脑上装了什么。第一次运行会下载基础镜像，需要几分钟；
- **为 `linux/amd64` 构建**，也就是 VPS 的架构；
- **把公开地址写进前端。** 桌位二维码在店主的浏览器里生成，包含的就是这个地址（`VITE_PUBLIC_BASE_URL`）。构建不会读取你的 `.env.local`，那里可能写着你用手机测试时的家庭网络地址：用那个地址打印出来的二维码，对任何顾客都没用。这个地址还会写进 `public-origin.txt`，安装程序会把它和服务器上配置的域名进行比较；
- **准备迁移程序** `efbundle`，放在 API 镜像里（见第 5 步）；
- **只把一份明确清单里的文件放进发布包**：没有真正的 `.env`，没有密钥，没有开发数据，没有 `node_modules`；
- **计算校验和**：每个文件的（`SHA256SUMS`）和整个压缩包的（`.sha256`）。

版本 ID 由构建时的 UTC 时间加上 commit 的短哈希组成。脚本最后会打印生成的两个文件，例如：

```text
artifacts/tavoloflow-20261026T094909Z-4c9535b.tar.gz
artifacts/tavoloflow-20261026T094909Z-4c9535b.tar.gz.sha256
```

压缩包里（大约 120 MB）有：

```text
api-image.tar.gz     API 的 Docker 镜像，包含 efbundle
image.id             镜像 ID，安装时会检查
frontend/            SPA 的静态文件
ops/                 将放进 /opt/tavoloflow 的脚本和配置
release.txt          版本 ID
public-origin.txt    写进前端的公开地址
SHA256SUMS           每个文件的校验和
```

在你的电脑上至少保留生产环境当前版本和上一个版本的发布包：回滚和重建服务器都要用到它们。

**可选：在本地完整测试。** [`deploy/smoke-test.sh`](../../deploy/smoke-test.sh) 会把发布包安装到一个临时的、隔离的 Docker 里（Docker-in-Docker，使用本地测试证书），检查安装、迁移、HTTPS、三种身份的 cookie 和 CSRF、连续两次发布、备份、恢复和回滚，然后清理本次测试创建的资源。它使用发布包里写的地址，所以任何 `PUBLIC_ORIGIN` 都可以：

冒烟测试还检查 VAPID 密钥缺失或无效、Turnstile 配置不合法时，发布会在旧 API 停止前退出，并核对升级、重启、恢复 `production.env` 和回滚后 VAPID 公钥保持一致。安装器的 Geoapify 用例覆盖引号、注释、变量展开和进程环境覆盖。测试也会在安装后应用 key。演练使用假 key 并关闭 Turnstile。真实服务及通知的手机验收见第 6 步。

```bash
PUBLIC_ORIGIN=https://app.example.com bash deploy/build-release.sh
bash deploy/smoke-test.sh artifacts/tavoloflow-版本.tar.gz
```

**把发布包上传到 VPS，在你的电脑上：**

```bash
# 脚本打印出的版本 ID
RELEASE=20261026T094909Z-4c9535b
# 单引号：~ 要展开成 VPS 上 deploy 的主目录，而不是你的
ssh -i ~/.ssh/tavoloflow deploy@VPS_IP 'mkdir -p ~/tavoloflow-upload'
scp -i ~/.ssh/tavoloflow \
  "artifacts/tavoloflow-$RELEASE.tar.gz" \
  "artifacts/tavoloflow-$RELEASE.tar.gz.sha256" \
  deploy@VPS_IP:~/tavoloflow-upload/
```

发布包先到 `deploy` 的一个**中转目录**，而不是直接放进 `/opt/tavoloflow`：那个目录属于 root，以 `deploy` 登录的 `scp` 写不进去。这样也更安全：从外部来的文件，在检查之前一直放在一个没有特权的地方。如果上传中断，重新上传同一个发布包即可。

### 4. 准备 `/opt/tavoloflow`

**在 VPS 上**（你电脑上的变量不会带到这里：重新设置 `RELEASE`）：

```bash
RELEASE=20261026T094909Z-4c9535b
cd ~/tavoloflow-upload
# 压缩包的校验和：必须输出 OK
sha256sum -c "tavoloflow-$RELEASE.tar.gz.sha256"
# 每个版本放在自己的目录里：压缩包里的文件没有顶层目录
mkdir "$RELEASE"
tar -xzf "tavoloflow-$RELEASE.tar.gz" -C "$RELEASE"
cd "$RELEASE"
# 每个文件的校验和：没有输出表示一切正常
sha256sum --check --quiet SHA256SUMS
# 生产目录和运维文件属于 root
sudo install -d -o root -g root -m 755 /opt/tavoloflow
sudo install -o root -g root -m 644 ops/* ops/.env.example /opt/tavoloflow/
# 真正的 .env，只有 root 能读。只在首次安装时执行！
sudo install -o root -g root -m 600 ops/.env.example /opt/tavoloflow/.env
# 生成 POSTGRES_PASSWORD：复制第一个值
openssl rand -hex 32
# 生成 VAPID_PRIVATE_KEY：复制第二个值，与第一个不同
openssl rand -hex 32
sudo nano /opt/tavoloflow/.env
```

这里的 `install` 不是安装软件包：它复制文件，同时设置所有者和权限。`ops/*` 不包含隐藏文件，所以 `.env.example` 要单独写出来。如果校验和检查不通过，重新上传发布包：不要跳过检查。

**之后的发布中，永远不要再执行创建 `.env` 的那一行**：那样会用空模板覆盖你的配置。

#### 线上订单的 Turnstile 验证

生产默认启用 Turnstile。在 Cloudflare 面板进入 **Turnstile → Add widget**：选择 **Managed**，允许 `DOMAIN` 中的完整主机名（不含 `https://`、端口或路径），保持 **Pre-clearance** 关闭。无需迁移 DNS、代理或服务器；同一域名下的餐厅共用一个组件。

在服务器 `.env` 中添加：

```dotenv
TURNSTILE_ENABLED=true
TURNSTILE_SITE_KEY=REPLACE_WITH_TURNSTILE_SITE_KEY
TURNSTILE_SECRET_KEY=REPLACE_WITH_TURNSTILE_SECRET_KEY
```

将示例替换成组件的两类完整密钥，不能用 `openssl` 生成。Secret key 只保存在受保护的 `.env` 中，不提交 Git、不写进前端。Compose 将配置传给 API，并从 `DOMAIN` 取得预期主机名；前端从 API 读取公开 Site key，无需为换密钥单独重建。[免费方案](https://developers.cloudflare.com/turnstile/plans/)不按验证次数收费。

在刚才打开的 nano 中填写配置，按 `Ctrl+O` 保存，按回车确认文件名，再按 `Ctrl+X` 退出。需要重新编辑时，在 VPS 上执行 `sudo nano /opt/tavoloflow/.env`。如果服务器已经运行了一段时间，现在才升级到带验证的版本，请按[日常发布中的完整步骤](#首次升级到带-turnstile-的版本)操作，不要重新执行上面从模板创建 `.env` 的命令。

安装器会在停止旧 API 前检查配置、占位值和测试密钥，API 启动时再次检查。本地预检无法证明真实密钥和 Cloudflare 面板中的域名配置正确：开放给顾客之前，应在真实域名的浏览器里提交一单，再接单并核对结果。我们不会向验证服务发送姓名、电话、地址或菜品内容。Cloudflare 故障时会阻止新提交，保留购物车和餐厅电话入口；已提交订单仍可找回。

自托管部署若明确选择不使用外部验证，可设 `TURNSTILE_ENABLED=false`，IP、Cookie 和待接单名额限制仍然生效。开发与 Demo 默认已关闭。通知保持原样。升级已有服务器时，请先补齐这些配置，再运行新版本安装器。不要输出或公开 Secret key。

#### 配送费自动报价（可选）

[Geoapify](https://www.geoapify.com/) key 对整个部署生效。餐厅正在接单，并设置好坐标和档位且开启配送时，顾客可以在下单前查价。算出的驾车路程超过最远档位时，结账页会阻止提交配送单。没有 key 或查价失败时，顾客看到价目表，由接单的人选择档位。

1. **在自己电脑的浏览器里创建 key。** 在 Geoapify 打开 **My projects**，创建一个项目，从 **API keys** 复制 key。免费版不用绑卡，允许商用；它要求的署名（Geoapify 和 OpenStreetMap 贡献者，带链接）结账页已经有了。
2. **把 key 限制在 VPS 的 IP 上。** 在 key 的限制设置中，允许 VPS 访问互联网时实际使用的公网出口 IP。只有 API 使用这个 key，设置 IP 限制即可。开发时另用一个 key。
3. **加到服务器的 `.env` 里**，在 VPS 上用 `sudo nano /opt/tavoloflow/.env`：

   ```dotenv
   GEOAPIFY_API_KEY=REPLACE_WITH_GEOAPIFY_KEY
   ```

   用复制的 key 替换整个占位值。按示例书写，不加引号，`=` 两边不加空格。留空会关闭自动报价。发布前加 key 时，安装器会在停服务前校验 Compose 实际传给 API 的值。如果已安装带有下列命令的版本，请在打烊后应用修改。命令会先做同样的检查，通过后才重建 API 容器，服务会短暂中断。

   ```bash
   sudo bash /opt/tavoloflow/tf.sh apply-geoapify-key
   ```

   如果预检提示 `Set GEOAPIFY_API_KEY`，原 API 会继续运行。改正或清空该值，再运行同一命令。如果容器重建后等待健康检查失败，请先检查容器状态，并用 `sudo bash /opt/tavoloflow/tf.sh logs --tail 100 api` 查看日志。日志中的 `Set Geoapify:ApiKey to a complete key` 表明 API 启动时拒绝了 key 的格式。

4. **试下一单。** 在正式域名上新开 `/r/{slug}`，选**「配送」**，填一个配送范围内带门牌号的地址，再点**「计算配送费」**。核对配送费，若显示城市也一并核对。如果计算后仍只显示价目表，检查餐厅坐标和档位，并用 `sudo bash /opt/tavoloflow/tf.sh logs --tail 100 api` 查看日志。日志会记录 HTTP 状态码或异常类型，不记录地址或 key。

免费版每天有 3000 个 credits。通常查地址用一个，计算本地路线再用一个。API 默认每家餐厅最多 200 次报价、整个部署最多 1200 次，按 24 小时窗口计数，重启会清零，另有按 IP 的限流。达到任一上限，或 Geoapify 无响应、拒绝请求时，结账会退回价目表，由餐厅确认配送费。只有顾客点「计算配送费」时，地址才会发往 `api-eu.geoapify.com`，用于计算路程，隐私说明中也有写明。

#### `.env` 文件

| 变量                  | 填什么                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `DOMAIN`            | 子域名，比如 `app.example.com`，不带 `https://`：`https://` + `DOMAIN` 必须等于 `PUBLIC_ORIGIN`               |
| `ACME_EMAIL`        | 你真实的邮箱，用于接收证书通知                                                                                 |
| `POSTGRES_PASSWORD` | `openssl rand -hex 32` 生成的 64 个十六进制字符                                                           |
| `VAPID_PRIVATE_KEY` | 另行运行 `openssl rand -hex 32` 生成的不同值，用于推送通知                                                       |
| `TURNSTILE_ENABLED` | `true` 启用线上下单验证（生产默认）；明确不使用时填 `false`，不能只留空 |
| `TURNSTILE_SITE_KEY` | Cloudflare Managed 组件的完整 Site key；启用验证时必填 |
| `TURNSTILE_SECRET_KEY` | 同一组件的完整 Secret key；启用验证时必填，只保存在服务器上 |
| `GEOAPIFY_API_KEY` | 可选：用于配送费自动报价的 Geoapify key；留空则功能关闭 |

其他保持不变。不要加引号，`=` 两边不要有空格。

- **数据库密码只在第一次生效。** PostgreSQL 只在数据卷为空时，用 `POSTGRES_PASSWORD` 创建用户。之后在 `.env` 里改密码，数据库并不知道，API 就再也连不上了。用十六进制，是因为它只包含 `0-9` 和 `a-f`：无论在 Compose 里还是在连接字符串里，都没有需要转义的字符。
- **通知密钥需要跨版本保留。** API 从 `VAPID_PRIVATE_KEY` 推导公钥并签名推送；更换后旧订阅失效，每台设备都需要重新开启通知。它必须与数据库密码分别生成。Compose 自动把推送联系地址设为 `https://` + `DOMAIN`。 即使目前只使用桌台扫码点单，也必须配置通知密钥。它必须是有效的 P-256 私钥；安装器会在停止旧 API 前检查格式和取值范围。
- **停止旧 API 前，安装器会检查配置。** 数据库密码和 VAPID 密钥都须是 64 个十六进制字符，VAPID 密钥须符合 P-256，邮箱须替换模板值，`https://` + `DOMAIN` 须匹配 `public-origin.txt`。启用 Turnstile 时检查密钥是否完整、是否为占位值或禁止的测试密钥，以及主机名格式。Geoapify 由新镜像按启动规则检查 Compose 传入的值。可以留空，否则去掉首尾空白后须有 10–256 个字符，内部不能有空白，也不能是占位值。格式检查不会请求外部服务。
- `PROXY_SUBNET`、`PROXY_DYNAMIC_RANGE` 和 `CADDY_IP` 定义 Caddy 与 API 之间的网络，以及 Caddy 的固定 IP。只有当 VPS 上已经有另一个 Docker 网络在用 `172.30.80.0/24` 时才需要修改，而且三个要一起改，并在第一次启动之前改。
- 安装程序已经会用 `docker compose config --quiet` 检查配置；安装之后，你可以自己用 `sudo bash /opt/tavoloflow/tf.sh config --quiet` 检查。不加 `--quiet` 会打印全部内容，包括密码。

#### 为什么是这些权限

| 路径                              | 权限        | `deploy` 能做什么                      |
| --------------------------------- | ----------- | -------------------------------------- |
| `/home/deploy/tavoloflow-upload/` | 属于 deploy | 什么都能做：这是中转目录               |
| `/opt/tavoloflow/`                | 755         | 进入和读取，但不能创建、删除或替换文件 |
| 脚本和配置                        | 644         | 只能读                                 |
| `.env`                            | 600         | 什么都不能做，连读都不行               |

原因是：每天晚上，systemd 会**以 root 身份**运行 `/opt/tavoloflow/backup.sh`，而它又会加载 `lib.sh` 和 `compose.yaml`。如果 `deploy` 能修改其中任何一个文件，它就能在里面写入任意命令，让 root 在下一次备份时执行：不知道 `sudo` 密码也能获得 root。目录本身也要保护，因为删除或替换一个文件，只需要对它所在的目录有写权限。所以要用 `install -o root`，而不是 `cp -a`，后者会保留上传文件的所有者 `deploy`（见「遇到的问题」）。

**检查权限，在 VPS 上：**

```bash
# 主要文件的所有者和权限
sudo stat -c '%U:%G %a %n' /opt/tavoloflow /opt/tavoloflow/backup.sh /opt/tavoloflow/lib.sh /opt/tavoloflow/compose.yaml /opt/tavoloflow/.env
# 不属于 root，或者组和其他人可写的文件：不能有任何输出
sudo find /opt/tavoloflow \( ! -user root -o ! -group root -o \( ! -type l -perm /022 \) \) -print
# 从 deploy 的角度：不加 sudo
test ! -w /opt/tavoloflow && test ! -w /opt/tavoloflow/backup.sh && echo 'deploy 不能修改或替换备份脚本'
```

你应该看到：所有地方都是 `root:root`，目录是 `755`，脚本和配置是 `644`，`.env` 是 `600`，`find` 没有输出，最后打印出那条消息。每次发布之后、以及启用自动备份之前，都重复这个检查。

### 5. 安装

**在 VPS 上，仍然在解压出的目录里**（比如 `~/tavoloflow-upload/20261026T094909Z-4c9535b/`）：

```bash
sudo bash ops/install-release.sh "$PWD" /opt/tavoloflow
```

运行的是**新发布包里的**脚本，这样脚本和发布包永远是同一个版本。第一个参数是发布包目录，第二个是生产目录。这个脚本（[`deploy/install-release.sh`](../../deploy/install-release.sh)）依次：

1. **检查**：以 root 运行、`.env` 存在、发布包的校验和；
2. **修复** `/opt/tavoloflow` 的**权限**，然后才读取或执行其中的任何文件；
3. **获取锁** `.operation.lock`，保证发布、备份和回滚永远不会同时进行；
4. **检查 `.env`**（上面说的四项检查）；
5. 用 `docker load` **加载 API 镜像**，并确认它的 ID 与 `image.id` 一致；
6. **准备目录** `state/`、`backups/`（700）和 `web/`（755）；
7. 如果已经装过某个版本，**停止 API 并做一次备份**；首次安装时跳过这一步；
8. 把**运维文件复制**到 `/opt/tavoloflow`（`.env` 不在其中，永远不会被改动）；
9. **启动数据库**并等待它就绪；第一次启动时，PostgreSQL 用 `.env` 里的密码创建用户；
10. **执行迁移**；
11. 把**前端复制**到 `web/releases/版本/`，并把它的 JS 和 CSS 文件复制到 `web/assets/`；
12. **启动新的 API**，等待它在 `/health/ready` 上返回健康状态（检查数据库是否可以访问）；
13. 把 **`web/current` 链接**指向新版本；
14. **重新创建 Caddy 容器**，第一次时它会申请证书；
15. 把版本**写入** `state/current`（上一个版本写入 `state/previous`）。

PostgreSQL 和 Caddy 的镜像不在发布包里：第一次启动时由 Docker 下载，看到它们在下载是正常的。

第 13 步是**原子操作**：脚本先创建一个临时链接，再用 `mv -T` 把它重命名覆盖到 `current` 上，这是一次文件系统操作。访客看到的要么是旧版本，要么是新版本，绝不会是中间状态。

#### 迁移

开发时，修改模型后用 `dotnet ef migrations add` 创建迁移，再用 `dotnet ef database update` 应用到本地数据库。生产环境不能这样做：服务器上既没有 SDK，也没有源代码。

- **`efbundle`。** 构建时，[`Dockerfile.api`](../../deploy/Dockerfile.api) 执行 `dotnet ef migrations bundle`，把所有迁移打包成一个独立的程序 `efbundle`，放进 API 镜像里。它做的事情和 `database update` 一样，但不需要 SDK。安装程序在一个一次性容器里运行它：`compose run --rm --entrypoint /app/efbundle api`。
- **首次安装。** 空数据库也请用安装脚本。`dotnet ef migrations script 0` 导出的 SQL 文件里，旧迁移 `MonthlyRestaurantSubscriptions` 有两条语句缺少结束符，PostgreSQL 执行到这里会报错。安装脚本用 `efbundle` 分别执行这两条语句。
- **可以重复执行。** EF Core 把已经执行的迁移记录在 `__EFMigrationsHistory` 表里：每次发布时 `efbundle` 都会运行，但只执行新的迁移。
- **从不在 API 启动时执行。** 容器重启的原因有很多（崩溃、VPS 重启）：如果启动时执行迁移，数据库可能在任何时候发生变化。现在的做法是，数据库只在发布时、并且在备份之后才会变化；如果某个迁移失败，脚本会停下来，而不是留下一个不断崩溃的 API。
- **只能向前。** 生产环境不撤销迁移（比如用 `dotnet ef database update 0`，它会删除表和数据）：如果有问题，就写一个新的迁移来修正。这也限制了回滚（见第 2 部分）。

#### HTTPS

证书由 Caddy 通过 ACME 协议（Let's Encrypt 或 ZeroSSL）自动管理：第一次启动时申请，到期前自动续期，不需要 cron，也不需要任何命令。要让它工作，需要三个条件：`A` 记录已经指向 VPS，80 和 443 端口可以从互联网访问，`ACME_EMAIL` 是一个真实的地址。

[`Caddyfile`](../../deploy/Caddyfile) 只服务 `DOMAIN` 指定的域名。对其他任何域名、或者直接访问 IP 的 HTTP 请求，返回 404 而不是跳转：这台 VPS 不会冒充别人的网站。缓存也由这个文件决定：`/api` 从不缓存，文件名带哈希的文件缓存一年，页面（`index.html`）从不保存（`no-store`：恢复页面或「后退」时，浏览器会直接用保存的副本、不问服务器，即使是 `no-cache` 也一样，结果会跑起旧版本的代码），两个 service worker 及各自的 manifest 每次都要重新验证（`no-cache`）。

#### 检查

**在 VPS 上：**

```bash
# db、api 和 caddy 必须是 running 且 healthy
sudo bash /opt/tavoloflow/tf.sh ps
# 证书：在最后几行里找错误
sudo bash /opt/tavoloflow/tf.sh logs --tail 80 caddy
```

`tf.sh` 是 `docker compose` 的快捷方式，自动使用生产环境的目录、`.env` 和 `compose.yaml`，并从 `state/current` 读取版本。所有 Compose 命令都通过它执行；它需要 `sudo`，因为 `deploy` 不在 `docker` 组里，而且 `.env` 只有 root 能读。

**在你的电脑上：**

```bash
curl -I http://app.example.com                    # 跳转到 https
curl -I https://app.example.com/staff/login       # 200，没有证书错误，Cache-Control: no-store
curl -I https://app.example.com/sw.js             # JavaScript，Cache-Control: no-cache
curl -I https://app.example.com/staff.webmanifest # application/manifest+json，no-cache
curl -I https://app.example.com/platform-sw.js # JavaScript，Cache-Control: no-cache
curl -I https://app.example.com/platform.webmanifest # application/manifest+json，no-cache
curl -i https://app.example.com/api/auth/csrf     # JSON，Cache-Control: no-store
```

不要用 `curl -k` 掩盖证书问题：问题必须解决。`https://app.example.com/` 会跳转到 `/staff`。

### 6. 首次使用

#### 平台管理员

数据库是空的，而只有平台管理员能创建餐厅。第一个管理员在 VPS 上创建：

```bash
sudo bash /opt/tavoloflow/bootstrap-admin.sh
```

它会询问用户名和密码（6–128 个字符；输入时屏幕上什么都不显示，这是正常的）。这个脚本（[`bootstrap-admin.sh`](../../deploy/bootstrap-admin.sh)）用 API 镜像启动一个一次性容器，执行 `--seed-platform-admin` 命令，创建账号后退出，不处理任何请求（`Operations/MaintenanceCommands.cs`）。密码通过按名称传递的环境变量（`-e NAME`）进入容器：它不会出现在进程参数里，不会出现在 shell 历史里，也不会出现在 `.env` 里。只有当还没有任何管理员时，这个命令才会创建管理员：用同一个用户名再次运行不会改变任何东西，用不同的用户名则会拒绝。

#### 各个入口

| 谁            | 地址                                                         |
| ------------ | ---------------------------------------------------------- |
| 平台管理员        | `https://app.example.com/platform/login`                   |
| 店主和员工        | `https://app.example.com/staff/login`                      |
| 堂食顾客，已开通扫码服务 | `https://app.example.com/q/{token}`，来自桌位二维码                |
| 线上顾客，已开通线上点单 | `https://app.example.com/r/{slug}`；提交后通过 `/o/{token}` 查看状态 |
| Stripe 付款通知 | `https://app.example.com/api/webhooks/stripe/{id}`，连接密钥时自动创建 |

#### 第一家餐厅

1. 进入 `/platform/login`，点**「创建餐厅」**（手机上只显示**「+」**），创建一家测试餐厅：名称、菜单默认语言、店主和员工用户名，以及可选的首个服务期。选择要开通的功能：桌台扫码、线上点单或两者；默认只开通桌台扫码，线上点单还需要设置链接标识（`slug`）。
2. 立即保存两个**临时密码**：它们只显示一次。
3. 店主进入 `/staff/login` 设置新密码，然后准备菜单：分类、菜品、价格、过敏原和所需选项。
4. 员工也完成首次修改密码。
5. 新餐厅默认**暂停服务**。在平台后台打开它的详情页，点页面顶部提示里的**「启用服务」**，再按已开通的功能完成下面的流程。

**已开通桌台扫码时：**

1. 店主在「桌位与二维码」里配置桌位，再由店主或员工从桌台页面开启「扫码接单」；平台启用餐厅服务不会自动打开这个开关。
2. 下载并打印一张桌的二维码，确认扫描后打开 `https://app.example.com/q/...`，而不是 `localhost` 或家庭网络地址。
3. 开桌、手机扫码、按需输入入桌码并下单；走完厨房出餐、传菜确认、店主结账，再检查历史账单。

**已开通线上点单时：**

1. 店主从首页进入「线上点单设置」（`/staff/online-settings`），填写联系电话和每周营业时间，复制 `https://app.example.com/r/{slug}` 链接。
2. 确认没有暂停接单，当前时间处于保存的营业时段内，页面提示顾客可以下单。电话和营业时间缺一不可；「扫码接单」开关不控制线上订单。
3. 用另一台手机打开链接，加入菜品并进入订单确认。启用 Turnstile 时，确认验证组件出现；验证未完成前不能提交，完成后才能下单。只浏览菜单、打开隐私页或查询订单状态时不应加载验证组件。
4. 提交一笔到店自取订单。在 `/staff/online` 选择预计时间并接单，再检查厨房、传菜（仅开通扫码堂食时）、店主结账和顾客状态页 `/o/{token}`。容器健康、部署预检通过，都不能代替这次真实域名和真实密钥的检查。
5. 如果餐厅提供配送，在餐厅详情页设置「餐厅位置（配送用）」：粘贴 Google 地图上的坐标，并用地图链接核对。然后店主在「线上点单设置」打开「配送」卡片，设置档位及各档可选的起送金额，打开「提供配送」后点「保存配送设置」。新开顾客页面准备一笔配送单。使用 Geoapify 时，先点「计算配送费」，核对金额后再提交。接单后核对报价保持一致。若要由餐厅确认费用，接单时选档位，再到顾客订单页核对费用。
6. 如果餐厅要在线付款，需要有自己的 Stripe 账户，用餐厅自己的增值税号（P.IVA）开设。店主打开 Stripe 后台，你在餐厅详情页的「在线付款」点「连接」，两人一起按页面上的步骤操作：创建私密密钥，Checkout Sessions、Payment Intents、Charges and Refunds 和 Webhook Endpoints 四项选 Write，当场粘贴到输入框，不经聊天软件或邮件。先用餐厅沙盒的 `rk_test_` 密钥：分区应显示「已连接 · 测试模式」，付款通知一栏显示「已在 Stripe 创建」。然后在同一个分区的「顾客付款方式」里选店主要的方式。用 Stripe 的测试卡（4242 4242 4242 4242；3D Secure 用 4000 0025 0000 3155）分别试一笔付款后接单、一笔被拒（约一分钟内解除冻结），以及一笔取消一道菜后关单（自动退款）。所有测试单都结束、离最后一次提交也过了 35 分钟以后，点「更换密钥」粘贴 `rk_live_` 密钥：还有未完成的款项时，服务器只接受同一个账户的密钥，而沙盒是另一个账户。还要告诉店主：拒付（chargeback）在 Stripe 后台处理，也可以在那里打开收据邮件。

仅线上点单的餐厅跳过桌位和桌台步骤。管理员不能代替店主结账。测试订单会保留在历史中，因此请使用明确标记的测试餐厅，不要用 SQL 手动删除记录。

#### 员工端 PWA

在每台设备上打开 `https://app.example.com/staff` 并安装应用：

- **Android、电脑（Chrome、Edge）：** 首页「安装到本设备」→「安装应用」，或通过浏览器菜单安装；
- **iPhone 和 iPad：** 「分享」→「添加到主屏幕」，从图标打开，按需重新登录。

检查当前角色和服务可用的页面；在厨房测试提示音和屏幕常亮。断网后打开或重新加载页面，应显示离线页面。

**新线上订单通知**，先完成上面的线上点单准备：

1. iPhone、iPad 使用 iOS/iPadOS 16.4 及以上的主屏幕应用；Android 和电脑也可以使用浏览器。在首页开启锁屏通知、允许权限，并**等到显示“本设备已开启锁屏通知”**。如果同步失败，先重试，再锁屏。
2. 测试时保持联网，在系统设置里允许锁屏展示和通知声音，关闭可能干扰测试的静音或专注模式。实际展示和声音还取决于设备及其系统设置。
3. 锁屏后，用另一台手机从线上链接提交新订单。核对通知单号，点击应进入 `/staff/online`。系统提示音响一次；页面打开后由横幅持续响铃。
4. 测试退出：成功退出后不再向该设备发送新通知，已经发出的通知仍可能到达。缺少员工端 Service Worker 注册或 Push API 的浏览器也应能正常退出，请求不携带设备 endpoint。实际读取浏览器订阅或撤销失败时保留登录，按界面提示重试或核对身份。
5. 重新登录后，应用重新注册保留的订阅，服务器确认成功才显示已开启；权限仍有效时无需再次授权。同步失败可重试，回到前台或恢复网络时也会重新核对。

`/q/...`、`/r/...`、`/o/...` 的顾客页面和平台后台都不应提示安装员工应用。详情见 [`pwa.md`](../reference/pwa.md)（英文）。

#### 管理员端 PWA

打开 `/platform` 安装应用，并在餐厅列表开启「锁屏通知」。设备登记随 30 天的登录到期。为测试餐厅新登记一个已到期且没有已付款续期的周期。下一轮检查会在 30 分钟内运行。点锁屏通知进入餐厅列表，查看未读汇总。点「我知道了」后，尚未处理的续费仍显示在列表里。

### 7. 在录入真实数据之前启用备份

现在就做，在餐厅录入真实菜单之前。我自己也曾经拖延过（见「遇到的问题」）。

**在 VPS 上：**

```bash
# 手动备份一次，确认脚本可用
sudo bash /opt/tavoloflow/backup.sh
# 把服务和定时器复制到 systemd 读取的位置
sudo install -o root -g root -m 644 /opt/tavoloflow/tavoloflow-backup.service /etc/systemd/system/
sudo install -o root -g root -m 644 /opt/tavoloflow/tavoloflow-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
# 启用定时器，立即生效并且每次开机生效（不会马上执行备份）
sudo systemctl enable --now tavoloflow-backup.timer
# 下次执行时间和已有的备份
sudo systemctl list-timers tavoloflow-backup.timer
sudo ls -lh /opt/tavoloflow/backups/
```

在 systemd 里，一个定时任务由两个文件组成：**服务**说明做什么，**定时器**说明什么时候做。

| 文件                        | 配置行                                  | 含义                                    |
| --------------------------- | --------------------------------------- | --------------------------------------- |
| `tavoloflow-backup.service` | `Type=oneshot`                          | 启动、完成工作、结束；不是常驻服务      |
|                             | `User=root`                             | 以 root 运行（所以才需要第 4 步的权限） |
|                             | `Requires=` / `After=docker.service`    | 依赖 Docker，并在它之后启动             |
|                             | `UMask=0077`                            | 创建的文件只有 root 能读                |
| `tavoloflow-backup.timer`   | `OnCalendar=*-*-* 03:30:00 Europe/Rome` | 每天罗马时间 03:30                      |
|                             | `RandomizedDelaySec=300`                | 随机延迟最多 5 分钟                     |
|                             | `Persistent=true`                       | 如果那个时间服务器关机，开机后补做      |

`/opt/tavoloflow` 里的文件只是随发布包来的副本：systemd 读取的是 `/etc/systemd/system/` 里的文件。所以要复制过去，而且如果某次发布修改了它们，要重新复制。

然后马上把第一个备份下载到你的电脑上，方法见第 2 部分「备份」。并且尽快做一次恢复演练（第 3 部分）。

## 第 2 部分：日常操作

### 发布新版本

日常发布请按[用脚本发布新版本](releasing.md)操作：两条命令，一条在你的电脑上，一条在 VPS 上，替你执行下面的手动流程，并多做几项检查。这里保留的是：

- 新版本需要在服务器 `.env` 里添加新配置时，**只做一次**的步骤；
- [手动流程](#手动流程)，在脚本不可用时使用，也用来理解脚本做了什么。

无论用哪种方式，都要保留已有配置：不重新创建管理员或 `.env`。新版本需要新的变量时，先按下面的步骤补上，再安装。可选的变量，比如 `GEOAPIFY_API_KEY`，也可以之后再加。尤其是已经部署很久、现在才加入 Turnstile 的服务器：新版本在生产默认启用验证，旧 `.env` 没有密钥时，安装器会拒绝升级。

#### 首次升级到带推送的版本

仅当服务器的 `.env` 缺少 `VAPID_PRIVATE_KEY` 时需要。先在你的电脑终端中登录 VPS（将 `VPS_IP` 替换为服务器 IP；已有 SSH 会话可直接使用）：

```bash
ssh -o IdentitiesOnly=yes -i ~/.ssh/tavoloflow deploy@VPS_IP
```

登录后，以下配置操作都在 VPS 上执行。先用 `sudo nano /opt/tavoloflow/.env` 检查配置。变量已存在就保留原值，跳过以下命令；仅在缺失时执行：

```bash
# 仅在 VPS 的 .env 还没有 VAPID_PRIVATE_KEY 时执行
openssl rand -hex 32
sudo nano /opt/tavoloflow/.env
```

添加 `VAPID_PRIVATE_KEY=`，后面填入刚生成的 64 个字符。不要修改 `POSTGRES_PASSWORD`、用模板重建 `.env`，或每次发布都重新生成密钥。变量缺失或无效时，安装器会在停止旧 API 前拒绝发布；修正后重试。已有值被报告无效时，先核对输入和备份，再决定如何处理。

完成后，执行 `exit` 返回本地终端，或另开一个本地终端，继续发布。

#### 首次升级到带 Turnstile 的版本

这是已有服务器补配置的步骤，只需在首次启用时做；之后发布保留已有值。整个部署共用一个组件，不需要每家餐厅分别申请。

1. **在你的电脑浏览器中准备密钥。** 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，打开 **Turnstile → Add widget**，填写便于识别的名称，例如 `TavoloFlow online orders`。在主机名中添加服务器 `.env` 的 `DOMAIN`，例如 `app.example.com`；我的部署填写 `app.qiaotavoloflow.it`，不填营销站点的根域名，也不带 `https://`、端口或路径。选择 **Managed**，保持 **Pre-clearance** 关闭，再点 **Create**，保存显示的 **Site key** 和 **Secret key**。已有组件时可直接使用同一组件的有效密钥，不要每次发布重新创建。步骤可对照 [Cloudflare 官方说明](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)。无需迁移 DNS、启用橙色云朵或更换 VPS。

2. **在你的电脑终端登录 VPS：**

   ```bash
   ssh -o IdentitiesOnly=yes -i ~/.ssh/tavoloflow deploy@VPS_IP
   ```

   将 `VPS_IP` 替换成服务器 IP。`deploy` 是首次安装时创建的用户；如果你的私钥保存在别处，把 `~/.ssh/tavoloflow` 换成实际路径。已经有这个用户的 SSH 会话时，直接使用即可。

3. **以下在 VPS 上执行，打开现有配置：**

   ```bash
   sudo nano /opt/tavoloflow/.env
   ```

   按提示输入 `deploy` 用户的 sudo 密码；输入时终端不显示字符是正常的。在文件末尾添加下面三行；如果变量已经存在，就修改原来的行，每个变量只保留一处：

   ```dotenv
   TURNSTILE_ENABLED=true
   TURNSTILE_SITE_KEY=REPLACE_WITH_TURNSTILE_SITE_KEY
   TURNSTILE_SECRET_KEY=REPLACE_WITH_TURNSTILE_SECRET_KEY
   ```

   用刚取得的完整 Site key 和同一组件的完整 Secret key，分别替换 `REPLACE_WITH_...` 的整个占位值，不加引号，`=` 两边不加空格。它们来自 Cloudflare，不能用 `openssl` 生成，也不能用本地开发的官方测试密钥。保留原有 `DOMAIN`、`POSTGRES_PASSWORD`、`VAPID_PRIVATE_KEY` 和其他配置；不要从 `.env.example` 重建文件。不要把 Secret key 发到聊天、截图或 Git 中。

4. **在 nano 中保存并退出。** 按 `Ctrl+O`（字母 O），底部出现文件名 `/opt/tavoloflow/.env` 后按回车确认；再按 `Ctrl+X` 返回 VPS 的命令行。只编辑 `.env` 不会改变正在运行的容器，这次配置会由下面的新版本安装流程带入 API。生产 Compose 会从 `DOMAIN` 设置预期主机名，不需要另填 `TURNSTILE_HOSTNAME`，也不用把密钥写入前端或为此单独重建前端。

5. **返回你的电脑继续打包。** 在 SSH 会话中执行：

   ```bash
   exit
   ```

   这会结束 SSH 会话、回到电脑终端；也可以保留 VPS 会话，另开一个电脑终端进行构建与上传。然后继续发布：用脚本（[用脚本发布新版本](releasing.md)），或者用下面的手动流程。已有配置正确时，以后发布不需要重复这些步骤。

如果明确选择不使用外部验证，在同一个文件中将 `TURNSTILE_ENABLED` 设为 `false`；不需要填写两类密钥，但浏览器、IP 和待接单名额限制仍然生效。这是部署者主动选择关闭验证，不是缺少密钥时的自动降级。

**首次启用 Turnstile 后，还要验收顾客下单。** 在真实业务域名上重新加载 `/r/{slug}`，不要继续使用升级前一直开着的旧页面：旧页面不会携带新验证凭证。在明确标记的测试餐厅中加入菜品、进入确认、完成验证并提交一单，员工接单后核对状态、厨房和账单。验证组件通常会自动完成检查，不一定要求顾客点击。再确认原订单状态页能正常查询，员工通知和响铃仍按原方式工作。测试订单应按真实流程处理，不用 SQL 删除。

如果验证未完成、过期或加载失败，不应发出新订单；购物车应保留，加载失败时应有重新验证和餐厅电话入口。发生网络中断或“结果未知”时，先用页面的查询入口找回原订单；「重新提交」会先 GET 查询，只有尚未查到才使用新验证重试同一个请求。不要清空购物车另下一张来代替核对。验证服务暂时不可用时，新提交会被阻止，但原订单的查询与恢复仍然可用。

#### 首次升级到按路程计算配送费的版本

适用于从“接配送单时手填配送费”的版本升级。不需要新的变量：Geoapify key 是可选的，按[配送费自动报价](#配送费自动报价可选)添加即可，也可以在安装之前加。

- **三个迁移。** `upgrade.sh` 摘要中会看到分别以 `DeliveryMinOrder`、`DeliveryTiers` 和 `DeliveryQuotes` 结尾的 ID。手动流程用 `git diff --name-only` 查看新增文件。迁移会添加可空列、`delivery_tiers` 表和约束。安装前先下载一份备份。
- **所有餐厅的配送都会被关闭。** `DeliveryTiers` 会关闭已有的配送开关，并保留配送说明。提前告诉店主，在恢复配送前线上订单只能自取。升级后先刷新所有员工设备，再由店主按[第一家餐厅](#第一家餐厅)第 5 步设置并开启配送。验收时新开顾客页面。
- **照常在打烊后安装**：还在等待的配送请求只能选当前的某个档位来接单，没有档位时卡片会提示打电话或拒单。
- **回滚。** 使用 `--schema-compatible` 前，先暂停线上点单并处理所有待接单。旧版本会忽略待接单已显示给顾客的报价和起送金额，接单时恢复手填费用。已开账单保留记下的费用。回滚会保留迁移以及迁移关闭的配送开关。没有坐标时，`ck_restaurant_delivery_ready` 约束会阻止旧版本开启配送。回滚后先刷新设备，再恢复营业。

#### 首次升级到支持预约自取和满额免配送费的版本

`upgrade.sh` 的摘要会列出 `StaffPlacedOrders`、`DeliveryFreeMinimum`、`ScheduledPickup`、`PickupReservationRange` 和 `ReservationCancellationReason` 这些迁移。`StaffPlacedOrders` 标记员工在「桌台」代点的订单，已有的订单都算顾客自己下的。已有档位保留基础配送费，默认没有免配送费门槛。预约自取默认关闭。迁移使用现有配置，保留原先开启的服务。

升级后先刷新员工页面，再修改配送设置。店主可在「线上点单设置」为各档配置门槛并开启预约自取。验收时新开顾客页面，按[本地开发指南](local-development.md#试用预约自取和满额免配送费)里的场景试单。

使用 `--schema-compatible` 回滚前，先暂停新线上订单，并处理所有待接单。回滚会保留订单和已执行的迁移。如果目标版本早于预约自取功能，先完成或取消所有已经接单但还没开始备餐的预约。旧版会把它们立即显示在厨房队列里。无法在回滚前处理时，发布仍支持预约的新修复版本。早于免配送费门槛的版本会用基础费用报价，保存档位时还可能清除已配置的门槛。已开账单中记录的费用会保留。

#### 首次升级到按月收费的版本

`upgrade.sh` 的摘要会列出 `MonthlyRestaurantSubscriptions` 迁移。收费从按年改为按月，这个迁移会**删除所有已登记的收费周期及其付款记录，并清空每家餐厅的默认年费**：上线之前这些都只是测试数据。如果你的服务器上有真实的周期，安装前先记下来并下载备份；升级后在餐厅页面的收费部分按月重新登记。要找回旧数据，只能恢复那份备份。

不需要新的变量：管理员端的锁屏续费提醒和员工的通知用同一个 VAPID 密钥。每位管理员在安装为 PWA 的管理员端里为自己的设备开启。

不要用 `--schema-compatible` 回滚到旧版本：这个迁移重命名了几列，旧代码找不到它们。需要退回时，在餐厅打烊后恢复备份，或者修复后发布新版本。

#### 首次升级到支持在线付款的版本

`upgrade.sh` 的摘要会列出四个迁移：`StripeConnection`、`OnlinePaymentCheckout`、`OnlinePaymentCapture` 和 `OnlinePaymentSettlement`。它们新增 `stripe_accounts` 表、可空列、约束和索引，不改动现有数据：每家餐厅都从「只线下」开始，已有的请求和账单都算线下付款。安装前照样下载一份备份。

不需要新的变量。生产 Compose 把 `Stripe__PublicOrigin` 设为 `https://${DOMAIN}`，Stripe 把付款通知（webhook）发到这个地址，顾客付款后也回到这里。Stripe 密钥不放在 `.env` 里：每家餐厅有自己的密钥，由你粘贴到餐厅详情页（[第一家餐厅](#第一家餐厅)线上点单的第 6 步），服务器用 Data Protection 密钥加密保存。升级后刷新员工和管理员的页面。给餐厅接 `rk_live_` 密钥之前，先在真实域名上用 `rk_test_` 密钥走一遍。

用 `--schema-compatible` 回滚到旧版本之前，先在每家连了 Stripe 的餐厅详情页点「断开」。旧版本不会解除冻结或退款，还会把仍在等待付款的请求显示给员工。只有所有款项都处理完才能断开，断开后餐厅回到「只线下」。为了这期间不再产生新的款项，先在「顾客付款方式」里选「只线下」；顾客放弃在付款页上的请求，在提交后 35 分钟内都会挡住断开。

#### 首次升级到分档起送金额的版本

`upgrade.sh` 的摘要会显示迁移 `DeliveryTierMinimum`。配送起送金额从全店一个改为每个档位各自设置：迁移把每家餐厅原来的起送金额复制到它的所有档位，然后**删除餐厅上的这一列**。档位上限改为 8 个。

如果某档的免配送费门槛等于或低于原来的起送金额，所有达到起送金额的订单在这一档本来就免配送费。迁移会把该档配送费设为 0 并清除免配送费门槛，当前关闭配送的餐厅也会这样处理。其他档位的配送费和门槛保持不变。安装前先下载备份，无需提前修改档位。

以后设置的免配送费门槛必须高于该档起送金额。调低起送金额后，零配送费的档位仍会免费，想恢复收费需要重新设置配送费。

不需要新的环境变量。升级后在所有员工设备上刷新页面：旧页面保存配送设置会直接失败，而不会清空起送金额。店主可以在「配送」卡片的「起送金额」里看到复制过来的金额，并按档位分别调整。

不要用 `--schema-compatible` 回滚到旧版本：旧版本会去找已删除的列。需要回退时，在餐厅打烊时恢复备份，或者修复后发布新版本。

#### 手动流程

这些就是[用脚本发布新版本](releasing.md)里的两个脚本替你执行的步骤。

**开始之前：**

1. 代码已经测试并且**已提交**。
2. 你的电脑上 Docker 正在运行。
3. 检查有没有新的迁移。生产环境当前版本的 ID（在 VPS 上执行 `sudo cat /opt/tavoloflow/state/current`）以构建它的 commit 哈希结尾：

   ```bash
   # 在你的电脑上：把 4c9535b 换成生产环境版本的哈希。
   # 列出新增的迁移文件，排除 Designer 文件。
   git diff --name-only --diff-filter=A 4c9535b HEAD -- ':(glob)backend/TavoloFlow.Api/Data/Migrations/[0-9]*.cs' ':(exclude,glob)**/*.Designer.cs'
   ```

4. 如果有迁移，或者是一次重要的更新，先把最新的备份下载到你的电脑上。
5. 选一个餐厅打烊的时间：安装程序做备份、执行迁移、重启 API 的过程中，页面能打开，但每个 `/api` 请求都会失败。

**在你的电脑上：**

```bash
PUBLIC_ORIGIN=https://app.example.com bash deploy/build-release.sh
RELEASE=新版本
scp -i ~/.ssh/tavoloflow \
  "artifacts/tavoloflow-$RELEASE.tar.gz" \
  "artifacts/tavoloflow-$RELEASE.tar.gz.sha256" \
  deploy@VPS_IP:~/tavoloflow-upload/
```

`scp` 只复制文件，不会在 VPS 上打开 shell。**在你的电脑上**，以 `deploy` 身份登录（或者回到已经打开的 SSH 会话）：

```bash
ssh -o IdentitiesOnly=yes -i ~/.ssh/tavoloflow deploy@VPS_IP
```

**在 VPS 上**（重新设置 `RELEASE`：你电脑上的变量不会传到这里）：

```bash
RELEASE=新版本
cd ~/tavoloflow-upload
sha256sum -c "tavoloflow-$RELEASE.tar.gz.sha256"
mkdir "$RELEASE"
tar -xzf "tavoloflow-$RELEASE.tar.gz" -C "$RELEASE"
# 检查解压后每个文件；没有输出表示通过
cd "$RELEASE"
sha256sum --check --quiet SHA256SUMS
cd ..
# 新发布包里的预检脚本：旧服务器上可能还没有这个文件
sudo python3 "$RELEASE/ops/validate-turnstile.py" /opt/tavoloflow/.env
```

任一检查报错都先停下。Turnstile 预检正常结束且没有输出，表示开关、密钥格式和主机名格式符合要求；它不会联网验证密钥是否真实、是否属于同一个组件，也不能检查面板允许的域名。修改 `.env` 时仍用 `sudo nano /opt/tavoloflow/.env`，保存退出后重新预检。不要用打印整个配置文件或不带 `--quiet` 的 Compose 命令来检查密钥。

**仍在 VPS 的 `~/tavoloflow-upload` 中，检查通过后安装：**

```bash
# 你在 ~/tavoloflow-upload 里，所以路径以 $RELEASE/ 开头
sudo bash "$RELEASE/ops/install-release.sh" "$PWD/$RELEASE" /opt/tavoloflow
sudo bash /opt/tavoloflow/tf.sh ps
sudo bash /opt/tavoloflow/tf.sh logs --tail 100 api
```

安装前会重新检查包内文件和原有配置，包括 Turnstile 与 Geoapify。检查在停止旧 API 前完成。已经安装过版本且检查通过时，流程如下。

```text
停止 API → 备份 → 迁移 → 新 API → 切换 web/current → 重新创建 Caddy 容器 → 保存版本
└─────────────────────── API 无响应 ───────────────────────┘
```

- **每次都会备份**，即使没有新的迁移。
- **备份之前先停止 API**，这样备份期间没有人写入，备份是一致的。
- **备份在迁移之前**：如果某个迁移出了问题，还有一份之前的副本。

**发布后**同样按「用脚本发布新版本」里的[发布之后](releasing.md#3-发布之后)操作。[已经打开的页面](releasing.md#已经打开的页面)一节说明了旧页面如何与新 API 交互。如果发布修改了 `tavoloflow-backup.service` 或 `.timer`，请重复第 1 部分第 7 步的 `install` 和 `daemon-reload` 命令。使用发布脚本时，`upgrade.sh` 会提醒你。

### 发布出问题时

安装程序遇到第一个错误就会停止。在做任何其他事情之前，先看日志：

```bash
sudo bash /opt/tavoloflow/tf.sh logs --tail 100 api db caddy
```

- **不要删除卷，也不要马上恢复数据库。** 脚本出错不会删除数据。
- 如果 API 处于停止状态，在查明原因之前，先别让餐厅恢复使用系统。
- **如果 Turnstile 或 Geoapify 预检失败，**旧 API 仍在运行，新前端目录尚未创建。按错误提示修正，必要时用 `sudo nano /opt/tavoloflow/.env` 修改配置。然后用同一发布包重试。使用发布脚本时，重新运行 `bash /opt/tavoloflow/upgrade.sh` 即可。
- **已经进入后续安装阶段时：** 先查日志和容器状态；如果已创建 `web/releases/版本`，安装器会拒绝再次使用同一个 ID。修复代码或安装问题后，用一个**新的 ID** 打包发布，不要手动删除版本目录来强行重试。迁移包会跳过已执行的迁移。

如果失败的正是首次安装，`state/current` 还不存在，`tf.sh` 不知道该用哪个版本。你需要自己传给它，在 `sudo` 后面用 `env`，因为 `sudo` 会清除写在它前面的环境变量：

```bash
sudo env RELEASE_ID=失败的版本 bash /opt/tavoloflow/tf.sh logs --tail 100 api db caddy
```

#### Turnstile 的常见问题

| 现象 | 检查与处理 |
| --- | --- |
| 安装器提示 `Set TURNSTILE_...` 或生产禁止测试密钥 | 在 VPS 用 `sudo nano /opt/tavoloflow/.env` 检查三项配置，填同一组件的真实密钥；不能保留 `REPLACE_WITH_...` 占位值或使用开发测试密钥。保存后重新运行预检。 |
| 确认订单时验证组件加载失败 | 检查顾客网络是否能访问 `challenges.cloudflare.com`，以及浏览器扩展是否拦截了组件；使用页面的“重新验证”，仍失败可拨打餐厅电话。无需为 Turnstile 开放新的 VPS 入站端口。 |
| 容器健康、预检通过，顾客仍收到验证失败 | 检查 Site key、Secret key 是否配套，组件模式是否为 Managed，面板主机名是否包含实际业务域名且与 `DOMAIN` 一致；使用刷新后的顾客页面重新验证。预检和健康检查不会测试 Cloudflare 的真实验证。 |
| API 日志出现 `ONLINE_VERIFICATION_UNAVAILABLE`，或页面一直无法完成提交 | 检查密钥是否仍有效、API 容器是否能通过 HTTPS 访问 Cloudflare 的 Siteverify 服务。凭证错误、服务超时和网络故障都会阻止新提交；先查询原订单，避免重复下单。不要打印或公开密钥、原始 token 或请求正文。 |

首次启用之后，如果只修改服务器 `.env` 中的验证配置，也需要重新创建 API 容器才会生效；普通 `restart` 不会重新读取 Compose 环境变量。可以在维护窗口操作，先在 VPS 上检查：

```bash
sudo python3 /opt/tavoloflow/validate-turnstile.py /opt/tavoloflow/.env
```

检查通过后再执行（会短暂中断 API）：

```bash
sudo bash /opt/tavoloflow/tf.sh up -d --no-deps --force-recreate --wait --wait-timeout 120 api
sudo bash /opt/tavoloflow/tf.sh ps
sudo bash /opt/tavoloflow/tf.sh logs --tail 100 api
```

然后按上面的真实下单流程验收。这是已经安装带 Turnstile 版本后的操作，不能代替首次升级的安装流程。

#### 在线付款的常见问题

| 现象 | 检查与处理 |
| --- | --- |
| 餐厅详情页的「在线付款」说 Stripe 拒绝了这个密钥 | 密钥在 Stripe 后台被删除或少了权限。在同一个账户里新建一把有四项 Write 权限的私密密钥，用「更换密钥」换上。换好之前顾客不能在线付款，解除冻结和退款也会等着。 |
| 顾客付了款，员工却看不到这一单 | 通常顾客回到订单页时就会出现。在 Stripe 后台打开 Developers → Webhooks，查看 `https://app.example.com/api/webhooks/stripe/...` 的投递记录：400 表示签名被拒（用「更换密钥」重建付款通知），5xx 或网络错误是 API 的问题。再看 `sudo bash /opt/tavoloflow/tf.sh logs --since 1h api \| grep -i stripe`：日志只写操作、餐厅和 HTTP 状态，不写密钥和金额。如果这一单一直没出现，服务器在付款页过期时（提交后 35 分钟）会自动解除冻结。 |
| 「断开」或删除餐厅时提示还有未完成的款项 | 这是有意的：服务器还要用这个密钥解除冻结或退款。等待中的请求被处理或超时（放弃的付款页最多 35 分钟）、店主关掉还没结账的预付单、退款发出（约一分钟内）之后再试。这期间可以先在「顾客付款方式」里选「只线下」，不再产生新的款项。 |

#### 回滚到上一个版本

跨过这些迁移回滚时，先按[预约自取和满额免配送费](#首次升级到支持预约自取和满额免配送费的版本)一节核对现有预约和配送档位，按[在线付款](#首次升级到支持在线付款的版本)一节断开 Stripe。[按月收费](#首次升级到按月收费的版本)和[分档起送金额](#首次升级到分档起送金额的版本)的迁移不能回滚到旧版本。

```bash
sudo cat /opt/tavoloflow/state/current
sudo cat /opt/tavoloflow/state/previous
# 只有在确认旧代码能在当前数据库结构上运行之后才执行
sudo bash /opt/tavoloflow/rollback.sh --schema-compatible 上一个版本
```

[`rollback.sh`](../../deploy/rollback.sh) 会检查旧版本的前端和镜像还在，停止 API，做一次备份，启动旧的 API，把 `web/current` 指回旧的前端，重新创建 Caddy 容器，并更新 `state/`。**它只改变代码，不改变数据库**：迁移保持已执行的状态，这段时间里的订单也保留。所以旧代码必须能在新的数据库结构上运行：

| 新迁移做了什么               | 旧代码能运行吗？                 |
| ---------------------------- | -------------------------------- |
| 新增了一张表或一个可为空的列 | 通常可以：它不知道也不使用它们   |
| 删除或重命名了一列           | 不行：它会去找一个已经不存在的列 |
| 新增了一个没有默认值的必填列 | 不行：它的 INSERT 不会填写这一列 |
| 新增了一个约束（CHECK）      | 旧代码的写入也必须符合新约束   |

`--schema-compatible` 选项是必需的，就是为了让你停下来想一想：没有它，脚本会拒绝执行。如果数据库结构不兼容，最好的办法是修复后发布一个新版本；另一种办法是在打烊时恢复备份，但会丢失备份之后发生的一切。

### 备份

每次运行 [`backup.sh`](../../deploy/backup.sh)，都会在 `/opt/tavoloflow/backups/` 里生成一个压缩包：

```text
tavoloflow-20261027T023000Z-12345.tar.gz    UTC 时间和进程号
├── database.dump      数据库，用 pg_dump 导出
├── keys.tar.gz        Data Protection 密钥
├── production.env     .env 副本，包括数据库密码、VAPID、Turnstile 配置和 Geoapify key
├── compose.yaml, Caddyfile
├── state/             当时已安装的版本
└── SHA256SUMS
```

- **密钥和验证配置也要恢复。** `keys.tar.gz` 保存 Data Protection 密钥；VAPID 通知密钥和 Turnstile 配置保存在 `production.env`。保留原 VAPID 密钥才能保留通知订阅，恢复时不要重新生成。旧备份可能还没有 Turnstile 配置：如果准备运行带验证的新版本，安装前要补齐，不能因为 `.env` 来自备份就跳过检查。Cloudflare 面板的组件和主机名设置不包含在这个备份里。

- **`pg_dump` 从同一个快照读取所有数据：** 即使导出时有订单进来，文件也是一致的，就像在同一瞬间拍下的照片。
- **密钥必须和数据库放在一起。** 登录 cookie 和入桌码都是用这些密钥加密的：只有数据库而没有密钥，所有设备都得重新登录，正在进行的用餐的入桌码也无法读取。餐厅的 Stripe 密钥也一样：没有 Data Protection 密钥时，要逐家用「更换密钥」重新连接；还有未完成的款项时，只能用同一个账户的密钥。
- **不包含** Docker 镜像和前端（它们在你电脑上的发布包里），也不包含证书（在新服务器上 Caddy 会重新申请）。菜品照片保存在数据库中，因此包含在 `database.dump` 里。
- **它包含密码和密钥：** 绝不要放在公开目录里，也绝不要放进 Git。
- 备份先写入一个 `.part` 文件，最后才重命名：永远不会留下写了一半的备份。它和发布、回滚使用同一把锁：如果发现正在发布，就报错退出。

有四种情况会产生备份：每天晚上由定时器触发，每次发布时（在迁移之前），每次回滚时，以及你手动运行时。它们都放在同一个目录里，**超过 7 天的会被删除**：如果某次发布的问题在八天后才暴露，发布前的那个备份已经不在服务器上了。这也是应该把备份下载下来的另一个原因。

#### 把备份下载到你的电脑

只放在服务器上的备份，会和服务器一起消失（磁盘损坏、VPS 被删除、账号被封）。你多久下载一次，决定了最坏情况下会丢失几天的数据；我选择每周一次，外加每次重要发布之前。

没法用一条命令直接下载：备份属于 root，`deploy` 读不了；而 `ssh deploy@VPS_IP sudo cat ...` 也不行，因为 `sudo` 会要求输入密码，没有交互式终端就没有地方输入。所以要先做一份属于 `deploy` 的临时副本。

**在 VPS 上，在交互式终端里**（用 `sudo ls -lh /opt/tavoloflow/backups/` 找到文件名）：

```bash
BACKUP=tavoloflow-日期-编号.tar.gz
install -d -m 700 /home/deploy/tavoloflow-download
sudo install -m 600 -o deploy -g deploy \
  "/opt/tavoloflow/backups/$BACKUP" "/home/deploy/tavoloflow-download/$BACKUP"
```

**在你的电脑上：**

```bash
BACKUP=tavoloflow-日期-编号.tar.gz
# 从这里开始创建的文件只有你能读
umask 077
mkdir -p ~/tavoloflow-backups
scp -i ~/.ssh/tavoloflow \
  "deploy@VPS_IP:/home/deploy/tavoloflow-download/$BACKUP" \
  "$HOME/tavoloflow-backups/$BACKUP"
# 能列出文件，说明压缩包是完整的
tar -tzf "$HOME/tavoloflow-backups/$BACKUP"
```

**回到 VPS 上**，删除临时副本（原件仍在 `backups/` 里）：

```bash
rm -- "/home/deploy/tavoloflow-download/$BACKUP"
```

在 WSL 上，如果删除了发行版，`~/tavoloflow-backups` 也会消失：重要的备份要另外再存一份，并记住它们包含密码和密钥。如果不想再手动下载，下一步可以用对象存储做自动复制。

### 维护

**系统状态，在 VPS 上：**

```bash
sudo bash /opt/tavoloflow/tf.sh ps                       # 运行中且健康的容器
sudo bash /opt/tavoloflow/tf.sh logs --tail 100 api      # API 的最后几行日志
sudo docker stats --no-stream                            # 每个容器的 CPU 和内存
free -h                                                  # 内存：看 available 列
df -h                                                    # 磁盘：看 / 那一行的 Use%
sudo docker system df                                    # 镜像和卷占用的空间
sudo du -sh /opt/tavoloflow/web /opt/tavoloflow/backups
# 内存是否耗尽过（OOM）？
sudo journalctl -k --no-pager | grep -i -E 'out of memory|oom'
```

磁盘用量接近 80% 时就要清理。如果内存一直在上限附近、出现 OOM 错误，或者高峰时段响应变慢，先找原因，然后再考虑换更大的 VPS。

**清理：**

```bash
# 这两个版本不要动
sudo cat /opt/tavoloflow/state/current /opt/tavoloflow/state/previous
# 中转目录里的一个旧版本（写完整的 ID，不要用范围太大的 *）
rm -rf ~/tavoloflow-upload/tavoloflow-旧版本.tar.gz* ~/tavoloflow-upload/旧版本
# 旧的 API 镜像
sudo docker image ls tavoloflow-api
sudo docker image rm tavoloflow-api:旧版本
```

| 内容                           | 每次发布增长 | 要清理吗？                       |
| ------------------------------ | ------------ | -------------------------------- |
| 中转目录                       | 约 230 MB    | 要：`upgrade.sh` 会自动清理；手动流程中，在版本装好、本地也有发布包之后 |
| `tavoloflow-api` 镜像          | 几十 MB      | 要，当前版本和上一个版本除外     |
| `web/releases/`、`web/assets/` | 约 1 MB      | 不要：旧页面和回滚需要它们       |
| 备份                           | —            | 不用：7 天后自动删除             |

**永远不要执行 `docker volume prune`，也不要执行带 `--volumes` 的清理命令：** 它们可能会删除数据库的卷。

**更新**，在餐厅打烊时进行：

```bash
# 系统安全更新，大约每月一次
sudo apt update
sudo apt upgrade -y
test -f /var/run/reboot-required && echo '需要重启'
sudo reboot   # 只在需要时；容器会自己重新启动
```

- PostgreSQL 和 Caddy 的镜像不会随发布更新。小版本升级：先备份、做恢复演练，然后执行 `sudo bash /opt/tavoloflow/tf.sh pull db caddy` 和 `sudo bash /opt/tavoloflow/tf.sh up -d --wait db caddy`。
- 不要只改版本号就从 PostgreSQL 18 升到 19：大版本升级要单独规划。
- 每次构建时，API 的 .NET 运行时都会更新到最新补丁。即使代码没有修改，也值得隔一段时间重新构建并发布一次，以获得安全补丁。

**忘记管理员密码：**

```bash
sudo bash /opt/tavoloflow/bootstrap-admin.sh --reset-platform-password
```

它会询问一个已有管理员的用户名和新密码；该账号的所有会话都会被关闭。它不会重新启用已停用的账号。店主和员工的密码则在管理员后台重置，员工的密码也可以由店主在「员工账号」页面重置。

## 第 3 部分：应急

### 恢复演练

一个从没恢复过的备份还不算备份：只是一种希望。这个演练把备份恢复到一个临时的 PostgreSQL 里，它与网络隔离、有自己的卷，不会碰生产数据库。

**在 VPS 上**（如果已经存在名为 `tavoloflow-restore-check` 的容器，先确认它是之前演练留下的）：

```bash
# 放在 /root 里，权限 700：备份包含密码和密钥
sudo install -d -m 700 /root/tavoloflow-restore-check
sudo tar -xzf /opt/tavoloflow/backups/备份文件名.tar.gz -C /root/tavoloflow-restore-check
# deploy 进不了 /root，sudo 也不能和 cd 一起用：用 sudo bash -c 进入
sudo bash -c 'cd /root/tavoloflow-restore-check && sha256sum --check --quiet SHA256SUMS'
sudo docker run -d --name tavoloflow-restore-check --network none \
  -e POSTGRES_PASSWORD=temporary-restore-check-only \
  -v /var/lib/postgresql postgres:18-alpine
# 等待 "accepting connections"；用 -h 127.0.0.1 就不会被临时服务器骗到（见「遇到的问题」）
sudo docker exec tavoloflow-restore-check pg_isready -h 127.0.0.1 -U postgres
```

然后恢复并检查：

```bash
# root 读取文件，通过管道（-i）传给容器
sudo cat /root/tavoloflow-restore-check/database.dump | \
  sudo docker exec -i tavoloflow-restore-check pg_restore -U postgres -d postgres \
    --no-owner --no-privileges --exit-on-error
sudo docker exec tavoloflow-restore-check psql -U postgres -d postgres \
  -c 'SELECT count(*) FROM restaurants;' -c 'SELECT count(*) FROM orders;'
sudo tar -tzf /root/tavoloflow-restore-check/keys.tar.gz
```

恢复过程应该没有报错，查询应该返回数字，密钥压缩包应该能正常读取。最后只删除为这次演练创建的东西：

```bash
# -f 停止并删除容器，-v 同时删除它的匿名卷
sudo docker rm -fv tavoloflow-restore-check
sudo rm -rf /root/tavoloflow-restore-check
```

### 在新服务器上恢复

如果服务器没了，就用一个下载下来的备份和同一版本的发布包，在新的 VPS 上重建一切。这个过程**会清空目标数据库**：只能用在一台还没有投入使用的新服务器上。旧服务器如果还在，必须保持关机，因为两台服务器同时接单，会产生两段不同的历史。

1. 按第 1 部分第 1 步准备新的 VPS（系统、SSH、`deploy`、防火墙、Docker）。**先不要动 DNS。**
2. 把备份上传到 VPS，解压到 `/root/tavoloflow-restore`（权限 700），并检查它的 `SHA256SUMS`。
3. 从备份的 `state/current` 确认当时版本，按第 3、4 步上传并准备同一发布包，**跳过从模板创建 `.env`、生成数据库密码和 VAPID 密钥的步骤**。恢复备份里的 `production.env`，其中包含数据库密码、通知密钥和备份时已有的 Turnstile 配置。准备好 `/opt/tavoloflow` 后执行：

   ```bash
   sudo install -o root -g root -m 600 \
     /root/tavoloflow-restore/production.env /opt/tavoloflow/.env
   ```

   如果恢复的是带 Turnstile 的版本，先在 VPS 用 `sudo nano /opt/tavoloflow/.env` 核对开关和两类密钥；较旧的备份缺少配置时，按[首次升级步骤](#首次升级到带-turnstile-的版本)补齐。沿用原业务域名时，Cloudflare 的主机名设置不需要因 VPS IP 改变而重建；若更换业务域名，还必须同步组件主机名、`DOMAIN` 和构建时的 `PUBLIC_ORIGIN`。使用在线付款的餐厅，在第 7 步之后用同一个 Stripe 账户的密钥「更换密钥」一次：会在新域名上创建付款通知，并删除旧的。

4. 按第 5 步运行 `install-release.sh`。它会创建一个空数据库和新的密钥，你接下来要替换它们。**不要创建管理员，也不要创建餐厅。** DNS 还指向旧地址，所以 Caddy 拿不到证书是正常的。
5. 用备份里的数据库和密钥替换它们：

```bash
# 恢复期间不能有写入
sudo bash /opt/tavoloflow/tf.sh stop api caddy
# 一个干净的数据库：迁移创建的空表会和导出文件冲突
sudo bash /opt/tavoloflow/tf.sh exec -T db sh -ec \
  'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB"; createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
sudo cat /root/tavoloflow-restore/database.dump | \
  sudo bash /opt/tavoloflow/tf.sh exec -T db sh -ec \
    'exec pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges --exit-on-error'
# 密钥：删掉新的，放入备份里的
sudo cat /root/tavoloflow-restore/keys.tar.gz | \
  sudo bash /opt/tavoloflow/tf.sh run --rm -T --no-deps --entrypoint sh api -ec \
    'find /var/tavoloflow/keys -maxdepth 1 -type f -delete; tar -xzf - -C /var/tavoloflow/keys --no-same-owner'
sudo bash /opt/tavoloflow/tf.sh up -d --wait api
```

6. 检查 API 是否健康、数据是否都在：

```bash
sudo bash /opt/tavoloflow/tf.sh ps
sudo bash /opt/tavoloflow/tf.sh exec -T db sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT count(*) FROM orders;"'
```

7. **到了这一步**，才把 `A` 记录改到新的 IP，用 `dig @1.1.1.1 +short A app.example.com` 确认，然后启动 Caddy，它需要 DNS 已经更新才能申请证书：

```bash
sudo bash /opt/tavoloflow/tf.sh up -d caddy
sudo bash /opt/tavoloflow/tf.sh logs --tail 80 caddy
```

8. 检查 HTTPS、登录、历史账单和仍在用餐的桌台入桌码。在原业务域名下，登录仍有效且使用原 VAPID 密钥时，通知订阅可以继续使用；再做一次新订单锁屏测试。启用 Turnstile 时，还要在真实域名上完成验证和测试下单，并确认已有订单能查询。登录已过期时，重新登录并等待显示已开启。之后恢复营业并重新启用自动备份（第 1 部分第 7 步）。

数据库会回到备份时的状态：之后发生的事情，需要和餐厅一起手动核对。

## 遇到的问题与教训

**一个把 root 拱手送人的 `cp -a`。** 指南和安装程序的第一个版本用 `cp -a` 复制运维文件，而它会保留文件的所有者。上传的文件属于 `deploy`，结果生产脚本、甚至 `/opt/tavoloflow` 目录本身都变成了 `deploy` 的：这正是第 4 步「为什么是这些权限」里解释的风险。我在 2026 年 10 月 26 日修复了它：现在始终使用带明确权限的 `install -o root -g root`，安装程序在读取或执行目录里的任何东西之前，会先修复整个目录的权限，连按旧指南安装的环境也一起修好。教训：谁执行一个文件，和谁能修改它同样重要；包含它的目录也是安全的一部分。

**Caddy 的固定 IP 被别的容器占了。** 冒烟测试发现，第一次启动时，Docker 可能把我留给 Caddy 的地址分配给另一个容器。现在 `proxy` 网络设置了 `ip_range`：Docker 只自动分配上半段的地址（`.128`–`.255`），Caddy 的地址（`.2`）始终空着。

**SkiaSharp 和它的 475 MB。** 添加菜品照片时，图片库 SkiaSharp 带上了所有操作系统的原生库，API 发布出来的目录涨到了约 475 MB。改为只针对 `linux-x64` 发布（`Dockerfile.api` 里的 `-r linux-x64`）之后，降到了约 67 MB。

**二维码地址是构建的一部分。** 公开地址在构建时写进前端，所以一个发布包是和一个域名绑定的。我把应用从主域名搬到 `app.` 子域名时才发现：已经构建好的发布包生成的二维码还是旧地址，全都没法用了。所以才有了显式指定地址、忽略本地文件的构建方式，以及安装程序对 `DOMAIN` 和 `public-origin.txt` 的检查（第 3 步和第 4 步）。

**Caddy 也替别人响应。** 开启自动 HTTPS 后，Caddy 会把任何 HTTP 请求都跳转到 HTTPS，包括主域名和 `www` 的请求，而它们属于另一个网站。加上一个 `:80 { respond 404 }` 块，它就只响应应用的子域名了。

**一个有时会说谎的 `pg_isready`。** 在恢复测试里，我用 `pg_isready` 通过 Unix socket 等待 PostgreSQL。但官方镜像第一次启动时，会先启动一个用于初始化的临时服务器，然后再关掉它；测试偶尔正好碰上它在关闭（`the database system is shutting down`）。现在检查改为通过 `127.0.0.1`，和生产环境的健康检查一样：临时服务器不监听 TCP。

**本地测试有用，但不够。** 冒烟测试在我碰 VPS 之前就发现了好几个问题。但它测不了真实的证书、真实的 DNS、服务商的网络，也测不了在 iPhone 上安装 PWA：这些只能在真实的服务器上手动检查。

**没有备份就上线。** 我坦白地说：TavoloFlow 已经上线了，但每晚的备份还没有启用，没有任何备份被下载到服务器之外，我也从来没试过恢复。唯一的备份是发布时自动做的那些，和数据放在同一台服务器上。如果服务器坏了，我会失去一切。脚本都在，只差三条命令。教训：备份是上线的一部分，而不是上线之后的事。所以在这份指南里，它放在第 1 部分，在录入真实数据之前。

## 速查

### 路径

| 内容                 | 位置                                                              | 属于   |
| -------------------- | ----------------------------------------------------------------- | ------ |
| 构建好的发布包       | 仓库里的 `artifacts/`，在你的电脑上                               | 你     |
| 下载的备份           | `~/tavoloflow-backups/`，在你的电脑上                             | 你     |
| 中转目录             | `/home/deploy/tavoloflow-upload/`                                 | deploy |
| 生产目录             | `/opt/tavoloflow/`                                                | root   |
| 当前版本和上一个版本 | `/opt/tavoloflow/state/current`、`/opt/tavoloflow/state/previous` | root   |
| 服务器上的备份       | `/opt/tavoloflow/backups/`                                        | root   |

### 常用命令

```bash
# 在你的电脑上
ssh -i ~/.ssh/tavoloflow deploy@VPS_IP
PUBLIC_ORIGIN=https://app.example.com bash deploy/build-release.sh
tf-upload                                              # 构建并上传（releasing.md）

# 在 VPS 上
bash /opt/tavoloflow/upgrade.sh                        # 检查并安装最后上传的发布包
sudo bash /opt/tavoloflow/tf.sh ps                     # 容器状态
sudo bash /opt/tavoloflow/tf.sh logs --tail 100 api    # API 日志
sudo bash /opt/tavoloflow/backup.sh                    # 立即备份
sudo ls -lh /opt/tavoloflow/backups/                   # 已有的备份
sudo systemctl list-timers tavoloflow-backup.timer     # 下一次自动备份
sudo bash /opt/tavoloflow/rollback.sh --schema-compatible 版本
df -h
```

### 最终检查清单

对外开放之前，以及每次更换服务器之后：

- [ ] 子域名的 `A` 记录指向 VPS 的 IPv4（Cloudflare 上用灰色云朵）；没有 `AAAA`。
- [ ] HTTP 跳转到 HTTPS，证书有效，刷新深层页面（比如 `/staff/kitchen`）正常。
- [ ] 只开放了 22、80 和 443 端口；SSH 只接受密钥，不允许 root 登录。
- [ ] `/opt/tavoloflow` 全部属于 root，权限与第 4 步一致。
- [ ] 管理员、店主和员工都能登录；首次登录要求修改密码；三种身份互相独立。
- [ ] 二维码指向 `https://app.example.com/q/...`；开桌、顾客加入、下单、厨房、传菜、结账和历史账单从头到尾都正常。
- [ ] PWA 能在 Android 和 iOS 上安装；提示音、屏幕常亮和离线页面都正常。
- [ ] 线上点单已配置并开放，每台设备确认通知已开启；Android 和已安装的 iPhone/iPad 锁屏测试后，点击通知进入线上订单页面。退出与重新登录符合第 6 步的检查结果。
- [ ] 恢复或升级后保留原 VAPID 密钥、重新加载员工设备，并在原业务域名下验证通知。
- [ ] Turnstile 开关已明确配置；启用时使用同一 Managed 组件的真实密钥，允许实际业务域名，关闭 Pre-clearance。刷新顾客页面后，真实下单验证通过；未通过验证不能提交，原订单仍可查询。
- [ ] 如果使用配送费自动报价，key 已限制为 VPS 的公网出口 IP。在新开的顾客页面用范围内的地址点「计算配送费」，核对费用后提交，并确认接单后费用保持一致。
- [ ] 使用在线付款的餐厅，先在真实域名上用 `rk_test_` 密钥完整走过一遍（付款后接单、被拒、关单退款），之后才换成 `rk_live_` 密钥；它的详情页里付款通知显示「已在 Stripe 创建」。
- [ ] 备份的 `production.env` 包含当前验证配置；使用旧备份恢复新版本时，已检查并补齐缺少的变量。
- [ ] VPS 重启后应用自动恢复，数据和登录都完好。
- [ ] 每晚备份已启用，并且已经下载过一个备份、成功恢复到临时数据库里。
- [ ] 你的电脑上有当前版本和上一个版本的发布包，你也知道去哪里找日志、回滚和重置密码的方法。

然后，定期：

- [ ] 每周，以及每次重要发布之前，下载一个备份；
- [ ] 隔一段时间，重复一次恢复演练；
- [ ] 每月，更新系统，检查磁盘和内存；
- [ ] 隔一段时间，重新构建并发布，以获得 .NET 的补丁。

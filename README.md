<picture>
  <source media="(prefers-color-scheme: dark)" srcset="app/assets/guosen-logo-dark.png">
  <img src="app/assets/guosen-logo-light.png" alt="国信财富（海南）" width="420">
</picture>

# 国信财富（海南）桌面客户端

这是一个基于 [Longbridge Lite](https://github.com/longbridge/longbridge-lite) 的 fork。
它保留原项目的原生 GPUI 窗口、Omarchy 主题、自选、图表、持仓和委托界面，只把账户与行情的数据边界换成了 ctrade：

- **账户与委托**：ctrade cli-server（默认 `http://172.20.2.4:8866`）
- **行情**：szmd（同一台主机的 `8867`）
- **登录**：应用窗口内填写柜台、客户代码和交易密码
- **自选**：与 ctrade CLI 共用的 `~/.ctrade/watchlist.json`

本仓库不包含 ctrade 服务端本身。下单和撤单会调用真实 cli-server / 柜台接口，使用前请确认账户和风险控制状态。

## 当前功能

- KCBP / ATP 柜台窗口登录，token 保存在窗口的 localStorage 中，重启后可直接恢复会话
- 自选列表增删，读写 `~/.ctrade/watchlist.json`
- A 股实时报价、五档盘口、逐笔、分时与 K 线
- Intraday 优先使用 szmd `/intraday` 的逐笔序列；无逐笔时使用 L1 5 秒采样，并用 `/kline` 补齐更早的分钟段；每 30 秒刷新一次
- 持仓、资金、当日委托和历史委托
- 委托预览、提交和撤单已映射到 ctrade 规范接口
- 交易票据不预填价格，显示最新价和当日涨跌停价，并在 Review 前拦截越界价格
- 自选添加会按精确市场校验证券、拒绝不支持的代码并去重
- 组合账户、现金、购买力、盈亏和资产分配统一按 CNY 展示，不做 USD 换算
- `omarchy-ui` 随 app 内置，启动不再从 GitHub 拉取 Git 依赖
- Omarchy 跟随系统主题、深浅色切换、原有键盘导航和快捷键
- 保留 Longbridge Lite 的可调整分栏、虚拟列表和 GPUI Shell 渲染层

## 安装

当前发行版：[v0.7.5](https://github.com/R3habDroid/longbridge-lite/releases/tag/v0.7.5)

Windows x64（Windows 10 及以上）在 PowerShell 中安装：

```powershell
irm https://raw.githubusercontent.com/R3habDroid/longbridge-lite/main/install.ps1 | iex
```

内网可直接从 172 镜像安装，不依赖 GitHub：

```powershell
irm http://172.20.2.4:8868/install.ps1 | iex
```

安装脚本会把程序放到 `%LOCALAPPDATA%\guosen-wealth`，加入用户 PATH，并创建“国信财富（海南）”开始菜单快捷方式。

Linux x86_64 / macOS arm64：

```sh
curl -fsSL https://raw.githubusercontent.com/R3habDroid/longbridge-lite/main/install.sh | sh
```

内网镜像：

```sh
curl -fsSL http://172.20.2.4:8868/install.sh | sh
```

镜像服务为 `172.20.2.4:8868` 上的 `guosen-install.service`，文件目录是
`/opt/guosen-install`；更新版本时把新的 release 资产和安装脚本复制到该目录即可。

也可以从源码运行：

```sh
# 方式一：从本仓库构建 host 和 app
cargo run

# 方式二：使用已安装的 host，加载本仓库 app
GUOSEN_WEALTH_APP_DIR="$PWD/app" guosen-wealth
```

host 使用 gpui-shell 0.8.1（app manifest 要求最低 0.8.0），支持 `${homeDir}` 和 `os.homedir()`；Linux/macOS 的 ctrade 目录是 `~/.ctrade`，Windows 是 `%USERPROFILE%\.ctrade`。旧的官方 Longbridge Lite v0.6.0 host 不支持这些能力，不能加载当前 app。Linux 上 host 需要 `libxkbcommon-x11-0` 和 `libxcb-xkb1`。`omarchy-ui` 已随 app 内置（`app/vendor/omarchy-ui`），首次运行不再需要从 GitHub 拉取 Git 依赖。

登录时显示的服务地址来自 `~/.ctrade/server`。文件不存在时回退到 `http://172.20.2.4:8866`；行情地址由这个地址的端口从 `8866` 换成 `8867` 得到。

## 数据与接口

| 功能 | 当前实现 |
| --- | --- |
| 登录 | `POST /api/v1/auth/login`（KCBP / ATP），token key `ctrade.session.v1`；无 refresh token，退出时尽力调用 `/api/v1/auth/logout` |
| 资金 | `GET /api/v1/balances` |
| 持仓 | `GET /api/v1/positions`，界面只显示 `qty > 0` 的行 |
| 组合币种 | 账户和持仓使用 CNY；总资产、现金、购买力、盈亏和资产分配都直接以 CNY 展示，不做 USD 换算 |
| 自选 | 读 `~/.ctrade/watchlist.json`，规范分组 id 为 `1`、名称为 `自选`；增删通过 `/v1/watchlist/groups` 适配 |
| 委托读取 | `GET /api/v1/orders?limit=500`，按本地日期拆分为 today / history |
| 下单 | 先 `POST /api/v1/orders/preview`，再 `POST /api/v1/orders` |
| 撤单 | `POST /api/v1/orders/{id}/cancel` |
| 改单 | ctrade 规范接口暂没有对应能力，界面返回“不支持改单” |
| 报价 | szmd `GET /quotes?codes=...`，80 个代码一批，约 2 秒轮询 |
| 图表 | szmd `/kline`；详情盘口与逐笔读取 `/ticks`、`/quotes` |
| 委托推送 | 3 秒轮询规范委托列表，而不是 Longbridge WebSocket |

交易写入路径已经接入，但本轮没有实际提交真实订单或做撤单回归测试；改单不支持。下单前请自行确认 cli-server、柜台和风险控制状态。

## 架构

```text
ctrade cli-server + szmd
        │ HTTP
        ▼
JavaScript app（QuickJS，app/）
├── ctrade_auth.js             窗口登录和本地会话
├── ctrade_http.js             自选、资金、持仓、委托 HTTP 适配
├── ctrade_market.js           szmd 报价、K 线、逐笔和搜索
├── ctrade_stream.js           轮询行情/详情流，保持原 stream 接口
├── ctrade_trade_stream.js     轮询委托变化，保持原 trade stream 接口
└── main.js / ui.js / 图表    继承的界面和交互
        │ declarative snapshot
        ▼
gpui-shell runtime（gpui-kit）
├── QuickJS ES modules、timers、storage、HTTP bridge
└── GPUI 原生元素和事件
        │
        ▼
Rust host（src/main.rs）
└── 创建 GPUI 窗口并加载 app/ 资源
```

`src/main.rs` 仍然只负责 host：选择 app 根目录、配置资源、创建 `ShellRuntime`、读取 manifest 权限并打开窗口。产品状态和界面留在 JavaScript。渲染快照、GPUI 元素、字体和主题仍是 Longbridge Lite 的原有实现。

## 目录与模块

| 路径 | 职责 |
| --- | --- |
| `src/main.rs` | 原生 host、资源加载、窗口与权限 |
| `app/main.js` | 视图生命周期、登录、选择、委托操作和组合 |
| `app/ctrade_auth.js` | 窗口登录、token 存储、服务地址 |
| `app/ctrade_http.js` | cli-server HTTP 适配：自选、资金、持仓、委托、下单、撤单 |
| `app/ctrade_market.js` | szmd HTTP 适配和报价/图表字段转换 |
| `app/ctrade_stream.js` | 兼容原 quote stream 接口的轮询实现 |
| `app/ctrade_trade_stream.js` | 兼容原 trade stream 接口的委托轮询 |
| `app/ctrade_orders.js` | 规范委托状态到界面订单状态的映射 |
| `app/ui.js` | 原有产品界面组件 |
| `app/price_chart_view.js` | 原有图表视图 |
| `app/chart_modes.js`、`app/chart_mode_preference.js` | 图表周期和数据整理；默认周期为 Intraday |
| `app/market.js`、`app/orders.js`、`app/trade.js` | 纯状态归并、排序和表单校验 |
| `app/auth.js`、`app/http.js`、`app/quote_stream.js`、`app/trade_stream.js` | 上游 OAuth / WebSocket 实现，当前不再被 `main.js` 导入 |
| `app/assets/guosen-*.png` | 当前品牌 logo 和深色版本 |

## 已知限制

- 应用 manifest 要求 gpui-shell 0.8.0；旧的官方 Longbridge Lite v0.6.0 host 不能加载当前 app。需要从本 fork 构建 host 或使用本 fork 发布的安装包。
- szmd 目前只有当日分钟数据。默认图表为 Intraday；5D/1D 等历史周期仍可选择，但只能显示当日已有切片，不会伪造历史。
- szmd 需要升级到带 `/intraday` 的版本才能让 Intraday 使用逐笔或 L1 高频采样；旧服务仍回退到 1 分钟 `/kline`。当前测试环境 UMS 不推送逐笔，因此多数证券会显示 L1 采样曲线。
- 持仓按 `qty > 0` 过滤；港股等非 A 股持仓和北交所行情不在当前行情源支持范围内。
- szmd ticks 在收盘后可能为空；盘口和其他行情仍会刷新。
- 改单没有规范接口对应实现。
- 二进制名、安装脚本、CI 产物名和 `PLUGIN_ID`（`com.guosenwealth.desktop`）已经切换到 guosen-wealth / 国信财富；GitHub 仓库地址仍沿用 fork `R3habDroid/longbridge-lite`。部分上游类型名、注释和旧测试仍保留 Longbridge 字样。
- 上游 OAuth/Longbridge 模块仍留在仓库中但未使用；上游 Rust 测试仍按旧 OAuth/WebSocket 边界和旧 logo 断言，尚未完整迁移到 ctrade 边界。
- 下单和撤单都已映射到规范接口，但本轮没有做真实委托/撤单回归；改单显式拒绝。
- cli-server 的 preview 在本次检查中没有拦截越涨停价的请求（服务可能以 `-risk-off` 运行）；客户端现在会先拦截，生产环境仍建议开启服务端风控。
- Windows 版目前通过了 GitHub Actions 构建、安装脚本解析和 `--check-resources`；还没有在真实 Windows 桌面会话里做交互式 UI 回归。

## 快捷键

Linux / Windows 使用 `ctrl`，macOS 使用对应的 `cmd`；按 `ctrl-k` 打开应用内快捷键说明。

| 快捷键 | 动作 |
| --- | --- |
| `ctrl-1` / `ctrl-2` / `ctrl-3` | Watchlist / Portfolio / Orders |
| `ctrl-k` | 打开快捷键帮助 |
| `ctrl-r` | 重新连接 |
| `ctrl-t` | 切换深色/浅色主题 |
| `ctrl-shift-f` | 全屏 |
| `up` / `k` | 上一行 |
| `down` / `j` | 下一行 |
| `home` / `g g` | 第一行 |
| `end` / `shift-g` | 最后一行 |
| `enter` / `o` | 打开当前行的主视图 |
| `escape` | 关闭当前浮层 |

## 验证状态

- `v0.7.5` 的 Portfolio 数据路径已改为 CNY：账户金额不再乘 `0.139`，总资产、现金、购买力、盈亏、分配图和提示全部以 CNY 显示。
- `v0.7.4` 的 app 使用内置 `omarchy-ui`，在空依赖缓存条件下启动到登录页且不发起 Git 依赖拉取；Windows release host 使用 `windows_subsystem = "windows"`，不再附带控制台窗口。
- `v0.7.2` 的 Intraday 自动刷新在 Linux + gpui-shell 0.8.1 host 上验证：登录 35 秒后图表加载次数由 1 增至 2，图表持续补齐当日分钟线。
- `v0.7.3` 的 szmd `/intraday` 已在部署机 8867 上验证返回 L1 回退序列；客户端在 `/intraday` 可用时合并高频点和 `/kline` 分钟历史，旧服务 404 时回退 1 分钟。
- `v0.7.1` 的修改在 Linux x86_64 + gpui-shell 0.8.1 host 上实测：交易票据价格默认为空，输入新价格不会拼接到旧值；输入超过涨停价 12.83 会被 Review 拦截；`000001.SH` 可正确以“上证指数”加入自选，`000001.US` 被拒绝且不写入文件。
- `v0.7.0` 的 Linux x86_64 构建产物已用新的 gpui-shell 0.8.1 host 在 Xvfb 中启动，验证了 `os.homedir()`/`${homeDir}` 路径、窗口登录、`.ctrade/watchlist.json` 读取、自选、报价和五档显示；登录页和主界面品牌显示正常。
- Windows x86_64 产物已由 GitHub Actions 构建成功（PE32+，包含 `guosen-wealth.exe`、新图标和 `${homeDir}` manifest）；Windows runner 上通过了 `install.ps1` 解析和 `--check-resources` smoke。
- macOS arm64 同样由 CI 构建成功；本轮没有 macOS 实机交互验证。
- 此前的试运行还覆盖了重启恢复会话、退出登录、自选新增、持仓、当日委托、图表和加自选后的详情刷新；这些交互尚未在 Windows 实机上重复。

`cargo test --locked` 仍主要覆盖上游的 OAuth/WebSocket 数据边界和旧 logo 断言；新的 ctrade 边界目前没有等价自动化测试。因此不要把这个 fork 的测试状态当作 ctrade 接口的完整回归。

## 许可证与上游

本项目基于 [Longbridge Lite](https://github.com/longbridge/longbridge-lite)（Apache-2.0）修改，保留原许可证和版权声明。窗口和渲染层依赖 [gpui-kit](https://github.com/longbridge/gpui-kit) / GPUI Shell；界面组件来自 [Omarchy UI](https://github.com/huacnlee/omarchy-ui)。

本 fork：[R3habDroid/longbridge-lite](https://github.com/R3habDroid/longbridge-lite)

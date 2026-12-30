# 日语小说站 · 账号与权限服务

Cloudflare Worker + D1。权限与配额只由服务端判定；前端拿到的 `state` / `tier` 只是缓存。

> 2026-12-30 校准：本 README 早于 W55–W109。旧「member 72 小时 / 每日 15 分钟 / 游客本地计时」已废弃。现行口径以 `CLAUDE.md`「账号与权限」、`src/index.js` 与 `contracts/commands.md` 为准。

## 现行档位与配额

| tier | 条件 | 基础阅读 / 朗读 | AI 每日次数（免费档 / 通票） |
|---|---|---|---|
| `paid` | `users.access_until > now`（通票 ¥100 / 730 天） | 不限时 | explain 10/100、translate 60/600、verify 20/200、chat 5/100、reading 8/200 |
| `trial` | `trial_ends_at > now`（注册 72 小时；仅身份标签，额度与 registered 相同） | 不限时 | 同 registered |
| `registered` | 其余登录用户 | 不限时 | 同上免费档 |

- 基础阅读与朗读对三档、含游客都不限时；`decide()` 一律 `full:true, unlimited:true`。
- 打字独立按句数：匿名 10 / 注册·试用 20 / 通票 1000 句/日（上海自然日，`TYPING_DAILY_*`）。
- 精听独立按分钟 / 空间 / 保留天数，见 `contracts/ingest.md` 与 `src/entitlements.js`。
- 全站熔断：`AI_DAILY_CNY`（默认 ¥20/日）、`AI_DAILY_BUDGET`（30000 次/日），超限只回缓存。
- 登录 token 30 天；验证码失败按邮箱 8 次/小时、IP 30 次/小时限流；下单按 IP 20 单/日。

## 常用接口（节选，全部路由见 `src/index.js:712-1069`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/auth/request-code` | `{email}` → 发 6 位验证码；dev 模式返回 `devCode` |
| POST | `/auth/verify` | `{email, code}` → `{token, ...}`，首次登录自动建号 |
| POST | `/heartbeat` | 需 Bearer；累加当天阅读秒数（仅统计） |
| GET | `/entitlement` | 需 Bearer；当前档位与权限结论 |
| GET | `/ai-quota` | 需 Bearer；explain / translate / verify / chat / reading 五类 used/limit |
| POST | `/explain` `/translate` `/translate-track` `/verify-roundtrip` `/chat` `/reading/verify` | 需 Bearer + 各自每日额度 |
| GET/POST | `/cards` | 我的句子收藏（私有，2000 上限） |
| POST/GET | `/typing/attempts` `/typing/quota` `/typing/progress` | 打字成绩与每日句数额度 |
| POST | `/tts` | 需 Bearer + `tts_wallet` 字符余额 |
| GET/HEAD | `/song-audio/<key>` | 媒体读取；`ingest/` 前缀需 24h 签名或 `X-Admin-Key` |
| GET | `/health` | 存活检查 |

阅读心跳每 15 秒一次，服务端只认实际间隔（单次最多 +30 秒），客户端谎报无效。

## 发信限流

每次 `request-code` 都往 `send_log` 记一条（IP + 时刻），据此叠加三道闸：

| 维度 | 阈值 | 说明 |
|---|---|---|
| 同一邮箱 | 5 次 / 小时 | 原有规则，按 `login_codes` 统计 |
| 同一 IP | 5 次 / 自然日 | 取 `CF-Connecting-IP`，取不到归 `unknown` 桶；移动/校园网共用出口时容易触顶 |
| 全站 | 500 次 / 自然日 | 按 `Asia/Shanghai` 切日，防被换 IP 刷爆账单 |

三道都通过才发信。`send_log` 只保留 2 天，每次请求顺带清理。被拦时返回 429，`error` 里是给人看的一句话。

**已知取舍**：统计的是「请求」不是「成功投递」，SES 报错时用户重试也会计入 IP 窗口（20 次足够宽）；全局日闸触顶只写 `console.error`，没有额外告警。

## 本地跑

```bash
cd serverless/jp-auth
npx wrangler d1 execute jp-auth --local --file=schema.sql
npx wrangler dev --port 8787
```

`.dev.vars` 里放 `AUTH_SECRET`（本地随便写，别提交）。dev 模式下 `request-code` 会把验证码直接返回，方便自测。

## 部署

```bash
# 新库：先 schema.sql，再按顺序跑增量迁移（含 ALTER 的只跑一次；顺序见 CLAUDE.md / contracts）
npx wrangler d1 execute jp-auth --remote --file=schema.sql
# npx wrangler d1 execute jp-auth --remote --file=migrate-m0.sql  ... 其余 migrate-*.sql
npx wrangler secret put AUTH_SECRET        # 至少 32 位随机串
npx wrangler secret put ADMIN_KEY
npx wrangler secret put DASHSCOPE_API_KEY
npx wrangler secret put ARK_API_KEY
npx wrangler secret put TURNSTILE_SECRET
npx wrangler secret put RESEND_KEY
npx wrangler secret put TENCENT_SECRET_ID
npx wrangler secret put TENCENT_SECRET_KEY
npx wrangler deploy
```

> 线上变更、迁移顺序与 Worker 版本以 `CLAUDE.md` 与 `reports/` 发布记录为准；新迁移先在远程 `wrangler d1 execute ... --file=migrate-*.sql` 跑完再部署。R2 预签名另需 `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_ACCOUNT_ID`（未配时 `/ingest-sign` 返 503 并回退 `/ingest` 流式）。

部署后配发信。三家都支持，由 `MAIL_MODE` 切换：

| MAIL_MODE | 说明 |
|---|---|
| `dev` | 验证码直接写在接口响应里，**只能本地/临时用** |
| `ses` | 腾讯云 SES（当前生产用） |
| `resend` | Resend |

`MAIL_MODE=ses` 时按收件域名分流：国内邮箱（qq.com、foxmail.com、163.com、126.com、yeah.net、sina.com/cn、sohu.com、aliyun.com、139.com、189.cn、21cn.com）走腾讯云；其余（Gmail、iCloud、Outlook、日本运营商等）走 Resend——腾讯云发 Gmail 会被 `550 5.7.1` 按域名信誉拒收。没配 `RESEND_KEY` 时全部走腾讯云。

### Resend（Gmail 通道）

```bash
npx wrangler secret put RESEND_KEY
```

`[vars]` 里的 `RESEND_FROM` 必须是 Resend 后台验证过的域名下的地址（例如 `no-reply@hcpthanks.com`）。域名验证在 Resend 控制台完成，按它给的记录加到 Cloudflare DNS。

### 腾讯云 SES（当前方案）

```bash
npx wrangler secret put TENCENT_SECRET_ID
npx wrangler secret put TENCENT_SECRET_KEY
```

`[vars]` 里需要 `SES_REGION`、`MAIL_FROM`，模板审核通过后再填 `SES_TEMPLATE_ID`。

三个坑：

1. **默认没有自定义发送权限**，不填 `SES_TEMPLATE_ID` 会报 `FailedOperation.WithOutPermission`。必须在控制台建模板并审核通过。
2. `Simple.Text` / `Simple.Html` 必须是 **Base64**（UTF-8），传明文报 `InvalidParameterValue.EmailContentIsWrong`。
3. 从控制台复制密钥常带上 `SecretId ` / `SecretKey ` 前缀，代码里 `cleanSecret()` 会自动剥掉。

香港地域不需要域名备案；中国大陆地域要求发信域名有 ICP 备案。

## 前端接入要点

1. `index.js` 的 `ALLOWED_ORIGINS` 要包含实际站点域名（现在已含 `hcpthanks.com`、`www`、`github.io` 和本地预览端口）。
2. 阅读页每 15 秒 `POST /heartbeat`，页面隐藏时停，回到前台立刻补一次。
3. 登录态存 `localStorage`，首屏用缓存的 `state` 先渲染，拿到接口结论再更正。
4. 心跳失败（断网）时按本地缓存继续，恢复后自动重试；断网期间规则会偏松，这是已知取舍。
5. 30 分钟付费提醒由前端按本次会话累计时长触发，服务端不参与。

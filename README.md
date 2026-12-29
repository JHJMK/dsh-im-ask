# dsh-im-ask

A local DSH bundle that turns one WeChat chat into the question / notification
channel for **every** DeepSeek Harness session.

It is a companion to [`@xmanrui/dsh-im`](https://github.com/xmanrui/dsh-im),
not a fork of it. `dsh-im` keeps owning the WeChat iLink login, send targets,
and bot connection. This bundle adds:

- **Cross-session `ask_user_question` relay.** Any session that calls
  `ask_user_question` sends a numbered prompt (`#Q1`, `#Q2`, …) to one WeChat
  chat. You answer in WeChat with `#Q1 your answer`; the original session
  resumes with that answer.
- **First answer wins.** The DSH Web/Desktop question card and WeChat both
  show the question. Whichever side answers first completes
  `ask_user_question`; the other side stops waiting and its UI is withdrawn.
- **`notify_user` tool.** Any agent can send a short, non-blocking
  notification to the same WeChat chat.

> Community plugin. Compatible with **DSH Desktop 0.4.0-rc.1** and
> **`@xmanrui/dsh-im@5.14.1`** on macOS. Not an official DSH plugin. It uses
> DSH host extension points and copies the `standard` preset declaration from
> that version, so check the notes below before installing on another version.

## For DSH agents: install checklist

Read this section first; it is written for the agent doing the installation.

1. **Check prerequisites.** `@xmanrui/dsh-im@5.14.1` is installed and its
   WeChat bot is bound and online. The user has sent the bot at least one
   WeChat message. (iLink needs that message's `context_token` before the bot
   can send anything proactively.)
2. **Install the bundle** with the DSH tool (or the matching CLI command):

   - DSH tool: `plugin_manager` → `action: "install_bundle"` →
     `target: "github:JHJMK/dsh-im-ask"`.
   - CLI: `dsh plugin --profile desktop add -w github:JHJMK/dsh-im-ask`
     (use `--profile web` for a web profile).
   - Or clone the repo and pass its absolute directory to `install_bundle`.
   - Confirm the result says `application: "applied"`. If it does not, read
     its `warnings`; a restart of DSH may be required.
3. **Prepare the inbox.** The WeChat chat's current DSH session is the inbox.
   If the chat was never bound, send the bot a message such as `你好`; dsh-im
   creates the session. Copy this repo's `inbox-AGENTS.md` into that session's
   workspace as `AGENTS.md` (usually `~/.dsh/im/AGENTS.md`). Merge, rather than
   overwrite, an existing file. It tells the inbox model to reply only `✓` to
   `#Q` messages instead of inventing an answer.
4. **Use a new session.** Existing sessions keep the `ask_user_question` tool
   definition they started with. Start a **new session in standard mode** to
   get the timed version that supports first-answer-wins withdraw.
5. **Verify** by calling `ask_user_question` from a new standard session.
   The user should receive a `#Q… · 会话「…」` message in WeChat. If they
   answer there, the local question card should close and the tool should
   return that answer.

Do not edit the profile's `package.json`, `cordis.patch.yml`, or preset rows
by hand; let `plugin_manager` install the bundle. Never commit bot tokens,
`context_token`s, qr codes, or `~/.dsh` credential files to this repo.

## Requirements

| Component | Tested version | Notes |
|---|---|---|
| DSH (Desktop profile) | 0.4.0-rc.1 | Host-side only; no custom client bundle |
| `@xmanrui/dsh-im` | 5.14.1 | Must be installed and its WeChat bot bound |
| Node | 22+ | Provided by DSH Desktop |
| WeChat | Me / ClawBot (iLink) | A direct chat with the bound bot |

Only the `standard` agent preset is modified by this bundle. `ptc`, `chat`,
`minimal`, and `cordis` are left alone. Questions from other presets still get
the WeChat relay, but a WeChat-first answer will not auto-withdraw their local
legacy question card. Ask the user before extending the preset override to
another preset.

## Install

### DSH agent — `plugin_manager`

Call the DSH plugin manager tool:

```json
{
  "action": "install_bundle",
  "target": "github:JHJMK/dsh-im-ask"
}
```

`install_bundle` persists the bundle in the profile and applies it. A result
with `application: "applied"` means no restart is needed; otherwise follow its
`nextStep`. The tool is also available as `plugin_manager` from other DSH
sessions in the same profile.

### DSH CLI

```sh
dsh plugin --profile desktop add -w github:JHJMK/dsh-im-ask
# or, for a Web profile:
dsh plugin --profile web add -w github:JHJMK/dsh-im-ask
```

Restart the DSH host after a CLI install if the plugin manager says a restart
is needed.

### From a local clone

```sh
git clone git@github.com:JHJMK/dsh-im-ask.git
```

Then use `plugin_manager` → `install_bundle` with the **absolute directory**
of the clone as `target`. A linked local directory means edits take effect after
the next profile recomposition / DSH restart.

### Uninstall

Use `plugin_manager` → `remove_bundle` with target `@local/dsh-im-ask`.
The extra permissions of the bundle are all in its patch row; removing it
removes the `notify_user` tool and the question relay. The delivery target
`dsh-im-ask-replies` may stay in `dsh-weixin/workspaces.json`; remove it from
the dsh-im UI if you like. The inbox `AGENTS.md` is a normal user file and is
left in place.

## First-time setup details

### WeChat bot and delivery target

This bundle finds the first `weixin` bot through dsh-im's host service
`ctx.dshIm.listBots()`. If the bot has no saved delivery target, it reads
`ownerUserId` from `~/.dsh/integrations/dsh-weixin/config.json` and creates a
saved target:

- targetId: `dsh-im-ask-replies`
- name: `微信提醒`
- kind: `user`
- route: the scanning user's WeChat id

You can instead create a target in the dsh-im settings UI
(`IM机器人 → bot → 新建目标`) and/or set `targetId` in this plugin's config.
The target is used only for sending numbered questions and acknowledgements.

### Inbox session

The WeChat direct chat must be bound to a DSH session so that your `#Q…`
replies become `user/message` events the plugin can read. Either:

- send the bot a normal message (e.g. `你好`) — dsh-im creates a new session in
  `~/.dsh/im` and binds it, or
- in WeChat: `/session <existing inbox session ID>`.

You do **not** need to `/session` each asking session. The plugin reads
`#Q…` replies only from WeChat-originated `user/message` events (the source's
`rpcId` starts with `weixin-`) and routes them by number. A normal DSH session
message that merely quotes `#Q2` is ignored.

Copy `inbox-AGENTS.md` to the inbox workspace's `AGENTS.md`:

```sh
mkdir -p ~/.dsh/im
cat inbox-AGENTS.md >> ~/.dsh/im/AGENTS.md   # or merge manually if it exists
```

Without it, the inbox session's own model also sees your `#Q…` reply and can
send its own confusing AI answer to WeChat.

### Start a new session

The bundle patches the shipped `preset-standard` declaration to set:

```yaml
- id: tool-ask-user
  name: '@deepseek-ai/dsh-tool-ask-user'
  config:
    mode: timed
    timeout: 120 # seconds: foreground wait; after it the tool returns pending
```

Timed mode gives each question a `wait.callId` so the Web/Desktop question card
can be withdrawn when WeChat answers first. Sessions created before the patch
keep their old legacy tool. Open a **new standard-mode session** after
installing.

## Usage

Any agent just calls `ask_user_question` normally. No special syntax is
required from the model.

### What you see in WeChat

```
#Q7 · 会话「部署 k8s」
--------
生产库的账号和密码是什么？
--------
回复：#Q7 你的答案
```

With options (exact layout, 8 hyphens as the divider):

```
#Q2 · 会话「Kafka 控制台功能测试与问题记录」
--------
【确认修复】
MR29/31 这两处新增代码问题按此方案修复？
A. 按方案修并推送（Recommended）：1269 统一 brokerId 入口 + 1298 锁 fd 修复，测试后推送
B. 修完先不推：先修不推
--------
回复：#Q2 一个选项字母；也可直接写自定义答案。
```

With options, they are labelled `A. …`, `B. …` and the footer says to reply
with one letter (or `A,C` for multi-select). With several questions in one
`ask_user_question` call, answers use `1=A 2=B` (or `1=自定义文字 2=…`).
Free text goes after the number, e.g. `#Q1 root / secret`.

- The number is generated by the plugin: use the number in the **latest
  WeChat message**, not a number quoted in the question text.
- Prefixes `#Q1`, `＃Q1`, `@Q1`, `＠Q1`, or a leading `Q1` are accepted.
- An old / unknown number gets a warning, never a wrong-session answer.
- The reply grammar is implemented for single questions (free text and option
  letters). Multiple-question syntax (`1=A 2=B`) is implemented but not
  exercised in a live test yet.

### First answer wins

- **Local answer first:** the local `ask_user_question` result returns to the
  agent and the plugin drops the WeChat number. A later WeChat reply gets a
  “no pending question” notice.
- **WeChat answer first:** the plugin resolves the waiting
  `ask_user_question`; DSH's timed wait ends and the local question card is
  automatically withdrawn. The original session continues.
- **Still undecided after 120 s (default):** timed `ask_user_question` returns
  a `{ pending: true, callId }`-style result to the agent while leaving the
  question answerable. The plugin keeps the number. A later WeChat reply tries
  `ctx.userQuestions.answer(agent, callId, answer)` to steer the late answer
  into the session. This timeout → late-answer path is implemented but not
  yet covered by a live test.

### Proactive notification — `notify_user`

The bundle registers one global tool:

```text
notify_user({ message: string })
```

It sends:

```
📣 会话「<session title>」
<message>
```

and returns `通知已发送到微信。`. It does not wait for a reply; ask for an
answer with `ask_user_question` instead. This was tested by an independent
subagent: the message appeared in WeChat.

## What the bundle changes

- Adds profile bundle `@local/dsh-im-ask` (host plugin only).
- Its patch inserts the plugin row (`dsh-im-ask`) and overrides the
  `preset-standard` declaration from the shipped `@deepseek-ai/dsh-web-app`
  0.4.0-rc.1 preset. The override is a full copy of that preset plus the
  timed `tool-ask-user` config shown above. If you upgrade DSH, compare the
  shipped standard preset with the copy in `cordis.patch.yml` before updating.
- May create the saved WeChat target described above.

## Configuration

All fields are optional. They go in the `dsh-im-ask` bundle row config (or the
same row in the profile's patch layer); do not edit the preset when changing
these.

| Field | Default | Meaning |
|---|---|---|
| `botId` | first `weixin` bot | dsh-im bot to use |
| `targetId` | `dsh-im-ask-replies` | dsh-im delivery target id to reuse; auto-created if absent |
| `toUserId` | `ownerUserId` from dsh-weixin config | route used when auto-creating the target |
| `maxPending` | `25` | more concurrent questions than this fall back to local-only |
| `debugLog` | empty (off) | path for a metadata-only debug log; never logs question/answer text |

Example profile override:

```yaml
- id: dsh-im-ask
  config:
    debugLog: /tmp/dsh-im-ask.log
```

## Verified / not verified

Verified on 2026-12-29 with DSH Desktop 0.4.0-rc.1 and
`@xmanrui/dsh-im@5.14.1`:

- Bundle 0.1.3 installs and activates; `preset-standard` stays active and
  `notify_user` is registered.
- The standard preset copy in `cordis.patch.yml` matches the shipped 0.4.0-rc.1
  preset except for the intentional timed `tool-ask-user` configuration.

The WeChat flows above were verified on 2026-12-23 with DSH Desktop 0.3.0-rc.4
and `@xmanrui/dsh-im@5.14.1`:

- New **standard** session called `ask_user_question`; WeChat got the numbered
  prompt; answering `#Q1 收到` returned `收到` to that session.
- With timed mode, after a WeChat-first answer the local question card no longer
  shows `输入你的答案 / 跳过 / 提交` — it was automatically withdrawn.
- `notify_user` sent a proactive message from another session.
- Earlier legacy-mode tests confirmed the WeChat-number routing and the ACK
  path; a local-first answer clears the WeChat number.

Not verified yet:

- live WeChat question / notification roundtrip on DSH 0.4.0-rc.1 (host loading
  and tool registration were re-checked, but the end-to-end flows above were
  last verified on 0.3.0-rc.4);
- option replies (`A` / `B`), multi-question replies (`1=A 2=B`), concurrent
  questions, abort/timeout → late-answer path;
- presets other than `standard`;
- DSH versions other than 0.4.0-rc.1, or platforms other than macOS.

## Limitations

- Only `user-questions/request` (used by `ask_user_question`, and by the same
  seam for plan-review / approval-style questions) is relayed. Normal tool
  permission approvals (`approval/request`) are **not** covered.
- WeChat iLink has active-window and send-quota limits. If the bot is offline
  or the `context_token` is missing, the bridge falls back to local asking.
- Pending numbers live only in memory and are lost after a DSH restart.
- `dsh-im` and DSH 0.4 internals are used directly; this is not an official
  stable API. Re-test after upgrading either.
- No custom Client UI; the question is shown by DSH's built-in question card.

## Files

- `index.js` — host plugin: question relay, reply parsing, `notify_user`.
- `cordis.patch.yml` — the bundle patch + the `standard` preset override.
- `locale/*.json`, `icon.svg` — plugin-manager metadata.
- `inbox-AGENTS.md` — copy to the inbox session workspace.
- `AGENTS.md` — short instructions for a DSH agent opening this repo.

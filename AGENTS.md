# Instructions for a DSH agent opening this repository

This repository is a **DSH plugin bundle** (`@local/dsh-im-ask`), not a skill.
It adds a WeChat relay for `ask_user_question` and a `notify_user` tool.
The full, authoritative instructions are in `README.md`.

If the user asks you to install and use it:

1. Confirm `@xmanrui/dsh-im` (tested 5.14.1) is installed in this DSH profile
   and its WeChat bot is bound. Ask the user to send that bot one WeChat message
   first if they have not done so (`context_token` is required for proactive
   sends).
2. Install the bundle with the DSH `plugin_manager` tool:
   `action: "install_bundle"`, `target: "github:JHJMK/dsh-im-ask"`.
   Check that `application` is `"applied"`. If `plugin_manager` is unavailable,
   see the CLI and local-clone options in `README.md`.
3. The WeChat DM is bound to an "inbox" DSH session (run a normal message such
   as `你好` there, or `/session <inbox id>` in WeChat). Copy this repo's
   `inbox-AGENTS.md` into that session workspace as `AGENTS.md`; the default is
   `~/.dsh/im/AGENTS.md`. Merge with an existing file rather than clobbering it.
4. Open a **new standard-mode session** after installing. The bundle patches
   the `standard` preset to make `ask_user_question` use timed mode so that a
   WeChat-first answer automatically withdraws the local question card.
   Existing sessions keep their original tool definition.
5. Test with a gentle question through `ask_user_question`: the user should get
   a `🔔 需要你回答 #Q…` WeChat message and be able to reply `#Q1 answer`.
   `notify_user({ message })` sends a one-way notification.

Do not edit the profile's `package.json`, `cordis.patch.yml`, or preset rows by
hand; let `plugin_manager` do it. Do not commit credentials, bot tokens,
`context_token`s, QR codes, or files from `~/.dsh`.

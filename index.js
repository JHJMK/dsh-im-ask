/**
 * dsh-im-ask — a host-only companion for @xmanrui/dsh-im.
 *
 * It relays ask_user_question requests from ALL sessions to one saved
 * WeChat delivery target through dsh-im's own host service, accepts numbered
 * replies from the bound "inbox" conversation, and exposes a notify_user
 * tool for proactive text messages.
 */
import { appendFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const name = 'dsh-im-ask';
export const inject = ['tools', 'dshIm', 'sessions', 'sessionTitle', 'userQuestions'];

const DEFAULT_TARGET_ID = 'dsh-im-ask-replies';

function letterOf(index) {
  return String.fromCharCode(65 + index);
}

function clip(value, max) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function optionIndex(question, token) {
  const options = Array.isArray(question?.options) ? question.options : [];
  if (options.length === 0) return -1;
  const value = String(token ?? '').trim();
  if (/^[A-Za-z]$/.test(value)) {
    const index = value.toUpperCase().charCodeAt(0) - 65;
    if (index >= 0 && index < options.length) return index;
  }
  if (/^\d+$/.test(value)) {
    const index = Number(value) - 1;
    if (index >= 0 && index < options.length) return index;
  }
  return options.findIndex((option) => typeof option?.label === 'string' && option.label.trim() === value);
}

/** Build one AskUserQuestionAnswerItem's body from free text. */
function choiceFor(question, raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  const options = Array.isArray(question?.options) ? question.options : [];
  if (options.length === 0) return { selected: [], custom: value };

  const parts = value.split(/[,，、]/).map((part) => part.trim()).filter(Boolean);
  if (parts.length > 0) {
    const indices = parts.map((part) => optionIndex(question, part));
    if (indices.every((index) => index >= 0)) {
      if (question.multiSelect === true || indices.length === 1) {
        return { selected: indices.map((index) => options[index].label) };
      }
    }
  }
  const index = optionIndex(question, value);
  if (index >= 0) return { selected: [options[index].label] };
  return { selected: [], custom: value };
}

/**
 * Parse "1=A 2=B" (also accepts = / : / ：) into one answer value per question.
 * Returns null unless every question number appears exactly once.
 */
function parseNumbered(text, count) {
  const matches = [...text.matchAll(/(?:^|\s)(\d+)\s*[=:：]\s*/g)];
  if (matches.length === 0) return null;
  const values = new Array(count);
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const number = Number(match[1]);
    if (!Number.isInteger(number) || number < 1 || number > count) return null;
    if (values[number - 1] !== undefined) return null;
    const start = match.index + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index : text.length;
    const value = text.slice(start, end).trim();
    if (!value) return null;
    values[number - 1] = value;
  }
  return values.every((value) => value !== undefined) ? values : null;
}

/** Returns { answer } or { error } — answer is an AskUserQuestionAnswer. */
function parseAnswerQuestions(questions, rest) {
  if (questions.length === 1) {
    const choice = choiceFor(questions[0], rest);
    if (!choice) return { error: 'empty' };
    return { answer: { answers: [{ id: questions[0].id, ...choice }] } };
  }

  let values = parseNumbered(rest, questions.length);
  if (!values && rest.includes('|')) {
    const parts = rest.split('|').map((part) => part.trim());
    if (parts.length === questions.length && parts.every(Boolean)) values = parts;
  }
  if (!values) return { error: 'format' };

  const answers = [];
  for (let index = 0; index < questions.length; index += 1) {
    const choice = choiceFor(questions[index], values[index]);
    if (!choice) return { error: 'format' };
    answers.push({ id: questions[index].id, ...choice });
  }
  return { answer: { answers } };
}

/** Accept "#Q1 answer", "＃Q1: answer" or a leading "Q1 answer". */
function extractReply(text) {
  const source = String(text ?? '');
  // Accept the full-width forms and the common @Q1 typo (WeChat).
  let match = /(?:^|[\s:：,，、])[#＃@＠]\s*(Q\d+)\b\s*[:：,，、-]?\s*([\s\S]*)$/i.exec(source);
  if (!match) match = /^\s*(Q\d+)\b\s*[:：,，、-]?\s*([\s\S]*)$/i.exec(source);
  if (!match) return null;
  return { token: match[1].toUpperCase(), rest: match[2].trim() };
}

function formatQuestionMessage(token, label, questions) {
  const divider = '--------';
  const lines = [`#${token} · 会话「${label}」`, divider];

  if (questions.length === 1) {
    const question = questions[0];
    if (question.header) lines.push(`【${clip(question.header, 80)}】`);
    lines.push(clip(question.question, 500));
    if (question.detail) lines.push(clip(question.detail, 300));
    const options = Array.isArray(question.options) ? question.options : [];
    options.slice(0, 10).forEach((option, index) => {
      const description = option.description ? `：${clip(option.description, 120)}` : '';
      lines.push(`${letterOf(index)}. ${clip(option.label, 80)}${description}`);
    });
    lines.push(divider);
    if (options.length > 0) {
      lines.push(question.multiSelect === true
        ? `回复：#${token} 选项字母，多选用逗号（如 A,C）；也可直接写自定义答案。`
        : `回复：#${token} 一个选项字母；也可直接写自定义答案。`);
    } else {
      lines.push(`回复：#${token} 你的答案`);
    }
  } else {
    lines.push(`共 ${questions.length} 题：`);
    const shown = Math.min(questions.length, 8);
    for (let index = 0; index < shown; index += 1) {
      const question = questions[index];
      lines.push(`${index + 1}. ${clip(question.question, 350)}`);
      if (question.detail) lines.push(`   ${clip(question.detail, 200)}`);
      const options = Array.isArray(question.options) ? question.options : [];
      options.slice(0, 8).forEach((option, optionNumber) => {
        const description = option.description ? `：${clip(option.description, 80)}` : '';
        lines.push(`   ${letterOf(optionNumber)}. ${clip(option.label, 60)}${description}`);
      });
    }
    if (questions.length > shown) lines.push(`…还有 ${questions.length - shown} 题，请到 DSH 查看。`);
    lines.push(divider);
    lines.push(`一起回复：#${token} 1=A 2=B（选项可写字母或原文字；自定义答案写在等号后）`);
  }

  const text = lines.join('\n');
  return text.length > 1750 ? `${text.slice(0, 1685)}\n…（已截断，请到 DSH 查看完整内容）` : text;
}

export function apply(ctx, config = {}) {
  const cfg = config && typeof config === 'object' ? config : {};
  const options = {
    botId: typeof cfg.botId === 'string' ? cfg.botId.trim() : '',
    targetId: typeof cfg.targetId === 'string' ? cfg.targetId.trim() : '',
    toUserId: typeof cfg.toUserId === 'string' ? cfg.toUserId.trim() : '',
    maxPending: Number.isInteger(cfg.maxPending) && cfg.maxPending > 0 ? cfg.maxPending : 25,
    debugLog: typeof cfg.debugLog === 'string' ? cfg.debugLog : '',
  };

  const pending = new Map();
  let sequence = 0;
  let route = null;
  let routeAttempt = null;

  function dbg(...parts) {
    if (!options.debugLog) return;
    try {
      const line = parts.map((part) => {
        if (typeof part === 'string') return part;
        return part?.stack ?? part?.message ?? part?.code ?? String(part);
      }).join(' ');
      appendFileSync(options.debugLog, `${new Date().toISOString()} ${line}\n`);
    } catch {
      // Diagnostics must never affect relay behaviour.
    }
  }

  function sessionIdOf(agentLike) {
    return agentLike?.session?.id ?? agentLike?.id ?? agentLike?.sessionId ?? null;
  }

  function sessionLabel(sessionId) {
    if (!sessionId) return '未命名会话';
    try {
      const session = ctx.sessions?.get?.(sessionId);
      if (session) {
        const title = ctx.sessionTitle?.get?.(session)?.title;
        if (title) return clip(String(title).replace(/\s+/g, ' ').trim(), 48);
        const cwd = session.header?.cwd;
        if (cwd) return clip(String(cwd).split(/[\\/]/).filter(Boolean).pop() || String(cwd), 48);
      }
    } catch {
      // Fall through to the session id.
    }
    return clip(String(sessionId), 48);
  }

  async function readOwnerUserId(botId) {
    const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
    const file = join(home, 'integrations', 'dsh-weixin', 'config.json');
    try {
      const data = JSON.parse(await readFile(file, 'utf8'));
      const accounts = Array.isArray(data?.accounts) ? data.accounts : [];
      const account = accounts.find((entry) => entry?.botId === botId) ?? accounts[0];
      return typeof account?.ownerUserId === 'string' ? account.ownerUserId : '';
    } catch (error) {
      dbg('read weixin owner failed:', error);
      return '';
    }
  }

  async function discoverRoute() {
    const bots = (await ctx.dshIm.listBots()) ?? [];
    const wechatBots = Array.isArray(bots) ? bots.filter((bot) => bot?.channel === 'weixin') : [];
    const bot = options.botId
      ? wechatBots.find((entry) => entry.botId === options.botId)
      : wechatBots[0];
    if (!bot) {
      dbg('no weixin bot found');
      return null;
    }

    const wantedId = options.targetId || DEFAULT_TARGET_ID;
    const targets = (await ctx.dshIm.listTargets(bot.botId)) ?? [];
    let target = Array.isArray(targets) ? targets.find((entry) => entry?.targetId === wantedId) : null;
    if (!target && !options.targetId && Array.isArray(targets)) {
      target = targets.find((entry) => entry?.kind === 'user');
    }
    if (!target) {
      const toUserId = options.toUserId || await readOwnerUserId(bot.botId);
      if (!toUserId) {
        dbg('no toUserId; create a dsh-im delivery target first');
        return null;
      }
      try {
        await ctx.dshIm.createTarget(bot.botId, {
          targetId: wantedId,
          kind: 'user',
          route: { toUserId },
          name: '微信提醒',
        });
        target = { targetId: wantedId };
      } catch (error) {
        dbg('createTarget failed:', error);
        const again = (await ctx.dshIm.listTargets(bot.botId).catch(() => [])) ?? [];
        target = Array.isArray(again) ? again.find((entry) => entry?.targetId === wantedId) : null;
        if (!target) throw error;
      }
    }
    dbg('route resolved', bot.botId, target.targetId);
    return { botId: bot.botId, targetId: target.targetId };
  }

  function ensureRoute() {
    if (route) return Promise.resolve(route);
    if (!routeAttempt) {
      routeAttempt = discoverRoute()
        .then((found) => {
          if (found) route = found;
          return found;
        })
        .catch((error) => {
          dbg('discover route failed:', error);
          return null;
        })
        .finally(() => {
          routeAttempt = null;
        });
    }
    return routeAttempt;
  }

  async function sendText(text) {
    const bound = await ensureRoute();
    if (!bound) throw new Error('没有可用的微信投递目标（确认 dsh-im 的微信机器人已绑定，且已给它发过一条消息）');
    let result;
    try {
      result = await ctx.dshIm.send(bound.botId, bound.targetId, text);
    } catch (error) {
      dbg('wechat send failed:', error);
      throw error;
    }
    if (result && result.sent === false) throw new Error('dsh-im 没有接受这次微信投递');
    return result;
  }

  function release(record) {
    if (!record || record.done) return;
    record.done = true;
    pending.delete(record.token);
    try {
      record.cleanup?.();
    } catch {
      // Ignore cleanup failures.
    }
  }

  function finish(record, answers) {
    if (!record || record.done) return false;
    record.done = true;
    pending.delete(record.token);
    try {
      record.cleanup?.();
    } catch {
      // Ignore cleanup failures.
    }
    record.resolve(answers);
    return true;
  }

  async function handleQuestionRequest(request, next) {
    if (!request || !Array.isArray(request.questions) || request.questions.length === 0) {
      return next();
    }
    const waitKind = request.wait?.callId
      ? (request.wait.timed === true ? 'timed' : 'wait-only')
      : 'none';
    dbg('question request', 'questions=' + request.questions.length,
      'session=' + sessionIdOf(request.agent), 'wait=' + waitKind);
    if (pending.size >= options.maxPending) {
      dbg('maxPending reached; delegating');
      return next();
    }
    const bound = await ensureRoute();
    if (!bound) return next();
    if (request.signal?.aborted) return next();

    const token = `Q${++sequence}`;
    const sessionId = sessionIdOf(request.agent);
    const label = sessionLabel(sessionId);
    let resolveRecord;
    let rejectRecord;
    const promise = new Promise((resolve, reject) => {
      resolveRecord = resolve;
      rejectRecord = reject;
    });
    promise.catch(() => {});
    const record = {
      token,
      request,
      sessionId,
      label,
      agent: request.agent,
      callId: request.wait?.callId,
      timed: request.wait?.timed === true,
      continued: false,
      done: false,
      promise,
      resolve: resolveRecord,
      reject: rejectRecord,
      cleanup: null,
    };
    pending.set(token, record);

    const onAbort = () => {
      if (record.done) return;
      const reason = request.signal?.reason;
      // A timed question's foreground wait expired. The question is still
      // answerable as a "continued" question through userQuestions.answer();
      // keep the number around for a late WeChat reply.
      if (record.callId && record.timed && reason?.code === 'ASK_TIMED_OUT') {
        record.continued = true;
        try {
          record.cleanup?.();
        } catch {
          // Ignore cleanup failures.
        }
        record.reject(reason);
        dbg('question timed out; waiting for late reply', token, 'callId=' + record.callId);
        return;
      }
      record.done = true;
      pending.delete(token);
      try {
        record.cleanup?.();
      } catch {
        // Ignore cleanup failures.
      }
      record.reject(reason ?? new Error('The user question was cancelled'));
    };
    request.signal?.addEventListener('abort', onAbort, { once: true });
    record.cleanup = () => request.signal?.removeEventListener('abort', onAbort);

    // Let the ordinary local answerers (Web/Desktop UI) compete with WeChat.
    const local = Promise.resolve()
      .then(() => next())
      .then(
        (value) => (value && Array.isArray(value.answers))
          ? { kind: 'local', answer: value }
          : { kind: 'error', error: new Error('No local user-question answerer is available') },
        (error) => ({ kind: 'error', error }),
      );

    // Send the numbered prompt through dsh-im's verified proactive delivery.
    try {
      await sendText(formatQuestionMessage(token, label, request.questions));
      dbg('question sent', token, 'questions=' + request.questions.length);
    } catch (error) {
      dbg('question send failed:', error);
      release(record);
      const fallback = await local;
      if (fallback.kind === 'local') return fallback.answer;
      throw fallback.error;
    }

    const first = await Promise.race([
      record.promise.then((answer) => ({ kind: 'wechat', answer })),
      local,
    ]);
    if (first.kind === 'wechat') {
      dbg('answered via wechat', token);
      return first.answer;
    }
    if (first.kind === 'local') {
      release(record);
      dbg('answered locally', token);
      return first.answer;
    }
    // With no local answerer, wait for the WeChat reply (or the request's abort).
    dbg('no local answerer; waiting for wechat', token, 'local error:', first.error);
    return record.promise;
  }

  function handleReply(parsed) {
    const record = pending.get(parsed.token);
    if (!record) {
      void sendText(`⚠️ #${parsed.token} 没有待回答的提问（可能已回答或已超时）。`).catch((error) => dbg('stale notice failed:', error));
      return;
    }
    if (record.done) return;
    if (!parsed.rest) {
      void sendText(`⚠️ #${record.token} 还没有答案，请按提示格式回复。`).catch((error) => dbg('empty reply notice failed:', error));
      return;
    }
    const result = parseAnswerQuestions(record.request.questions, parsed.rest);
    if (result.error) {
      void sendText(`⚠️ 没看懂这条回复。请按提示格式回复 #${record.token}，或到 DSH 里回答。`).catch((error) => dbg('parse notice failed:', error));
      return;
    }
    if (record.continued) {
      if (!record.callId || !record.agent) {
        void sendText(`⚠️ #${record.token} 的提问已超时且无法接收迟到回答。`).catch((error) => dbg('late notice failed:', error));
        return;
      }
      // The foreground wait ended but the question stays answerable. Use the
      // native "continued question" path so the reply is admitted as a steer.
      let handled;
      try {
        handled = ctx.userQuestions.answer(record.agent, record.callId, result.answer);
      } catch (error) {
        dbg('late answer threw:', error);
        handled = Promise.reject(error);
      }
      Promise.resolve(handled).then(
        (accepted) => {
          record.done = true;
          pending.delete(record.token);
          dbg('late reply accepted', record.token, 'accepted=' + String(accepted));
          if (accepted === true) {
            void sendText(`✅ #${record.token} 已收到（迟到回答），交给「${record.label}」继续。`).catch((error) => dbg('late ack failed:', error));
          } else {
            void sendText(`⚠️ #${record.token} 已经结束或已被回答，这条回复没有采用。`).catch((error) => dbg('late stale failed:', error));
          }
        },
        (error) => {
          dbg('late reply rejected:', error);
          const code = error?.code ? `（${error.code}）` : '';
          void sendText(`⚠️ #${record.token} 的迟到回答没有被采用${code}。`).catch((err) => dbg('late reject notice failed:', err));
        },
      );
      return;
    }
    if (!finish(record, result.answer)) return;
    dbg('reply accepted', record.token);
    void sendText(`✅ #${record.token} 已收到，回填给「${record.label}」。`).catch((error) => dbg('ack failed:', error));
  }

  function onSessionEvent(_session, event) {
    try {
      if (event?.type !== 'user/message') return;
      if (event.surfaceOp !== 'append') return;
      const sourceKind = event.data?.source?.kind;
      if (sourceKind && sourceKind !== 'user') return;
      // Only WeChat-originated messages may answer a #Q number. Other DSH
      // sessions may quote "#Q2" in ordinary conversation; those are not replies.
      const rpcId = event.data?.source?.rpcId;
      if (typeof rpcId !== 'string' || !rpcId.startsWith('weixin-')) return;

      const parsed = extractReply(contentText(event.data?.content));
      if (!parsed) return;
      dbg('reply text matched', parsed.token, 'id=' + String(event.data?.id ?? '?'));
      handleReply(parsed);
    } catch (error) {
      dbg('session event handler failed:', error);
    }
  }

  const notifyTool = {
    name: 'notify_user',
    description: 'Send a short proactive notification to the user on WeChat (the chat configured for dsh-im-ask). Use this for important status updates or alerts when the user is away; it does not wait for a reply. To ask a question that needs an answer, use ask_user_question instead — it is relayed to the same WeChat chat automatically.',
    parameters: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          description: 'Plain-text notification to send. Keep it concise.',
        },
      },
      required: ['message'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value) }];
      },
    },
    async execute(args, exec) {
      const message = typeof args?.message === 'string' ? args.message.trim() : '';
      if (!message) throw new Error('通知内容不能为空。');
      const label = sessionLabel(sessionIdOf(exec?.agent));
      await sendText(`📣 会话「${label}」\n${message}`);
      return '通知已发送到微信。';
    },
  };

  // Must run before the ordinary local answerer: in a waterfall the answerer
  // that returns an answer ends the chain, so a late listener never sees it.
  const offQuestion = ctx.on('user-questions/request', handleQuestionRequest, { global: true, prepend: true });
  const offSessionEvent = ctx.on('session/event', onSessionEvent, { global: true });
  const offTool = ctx.tools.register(notifyTool);

  dbg('plugin loaded');

  return () => {
    try {
      offQuestion?.();
    } catch { /* ignore */ }
    try {
      offSessionEvent?.();
    } catch { /* ignore */ }
    try {
      offTool?.();
    } catch { /* ignore */ }
    for (const record of pending.values()) {
      record.done = true;
      try {
        record.cleanup?.();
      } catch { /* ignore */ }
    }
    pending.clear();
  };
}

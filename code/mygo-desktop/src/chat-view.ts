import type { AccountDto, ChatMessageDto } from "./dto";
import type { Preferences } from "./app-state";
import { isMention, validateChatText, validateImageFile, type ChatPermission } from "./u07-chat-model";

interface ChatCommonModule {
  renderRichChatBody(body: HTMLElement, text: string, token?: string): void;
  copySourceButton(text: string): HTMLButtonElement;
}

interface ChatImagesModule {
  displayImage(image: HTMLImageElement, headers: Record<string, string>): Promise<boolean>;
}

interface EmojiModule {
  openEmojiPicker(anchor: HTMLElement, emit: (emoji: string) => void): void;
  closeEmojiPicker(): void;
}

const CHAT_COMMON = "/chat-common.js";
const CHAT_IMAGES = "/chat-images.js";
const EMOJI_PICKER = "/emoji-picker.js";

let commonPromise: Promise<ChatCommonModule> | null = null;
let imagesPromise: Promise<ChatImagesModule> | null = null;
let emojiPromise: Promise<EmojiModule> | null = null;

function once<T>(path: string): Promise<T> {
  return import(/* @vite-ignore */ path) as Promise<T>;
}

function commonModule(): Promise<ChatCommonModule> {
  commonPromise ??= once<ChatCommonModule>(CHAT_COMMON);
  return commonPromise;
}

function imagesModule(): Promise<ChatImagesModule> {
  imagesPromise ??= once<ChatImagesModule>(CHAT_IMAGES);
  return imagesPromise;
}

function emojiModule(): Promise<EmojiModule> {
  emojiPromise ??= once<EmojiModule>(EMOJI_PICKER);
  return emojiPromise;
}

export interface ChatViewOptions {
  scope: string;
  messages: readonly ChatMessageDto[];
  account: AccountDto | null;
  preferences: Preferences;
  permission: ChatPermission;
  draft: string;
  onDraft(text: string): void;
  onSend(text: string): Promise<void>;
  onUploadImage(scope: string, data: string): Promise<{ url: string }>;
  onEmoji(emoji: string): void;
  onError(message: string): void;
}

export interface ChatViewHandle {
  element: HTMLElement;
  readonly scope: string;
  /** 增量追加新消息，不重建输入框，从而保留草稿、焦点与光标。 */
  updateMessages(messages: readonly ChatMessageDto[]): void;
  destroy(): void;
}

interface ImageDraft {
  file: File;
  url: string;
  row: HTMLElement;
}

/** destroy 时未发送的图片草稿由这里暂存，object URL 继续属于草稿，不提前撤销。 */
const retainedDrafts = new Map<string, ImageDraft[]>();

export function clearRetainedDrafts(scope?: string): void {
  for (const [key, drafts] of Array.from(retainedDrafts)) {
    if (scope && key !== scope) continue;
    for (const draft of drafts) URL.revokeObjectURL(draft.url);
    retainedDrafts.delete(key);
  }
}

function messageId(message: ChatMessageDto): string {
  // 撤回只改 text/recalled，id 不变；行必须按稳定 id 对账，否则同一条消息会出现两行。
  return message.id || `${message.name}:${message.time}`;
}

function messageKey(message: ChatMessageDto): string {
  return `${message.id || `${message.name}:${message.time}:${message.text}`}|${message.recalled ? "r" : "a"}`;
}

function createButton(label: string, className: string, title = ""): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  if (title) node.title = title;
  return node;
}

export function renderChat(host: HTMLElement, options: ChatViewOptions): ChatViewHandle {
  host.replaceChildren();
  const drafts = retainedDrafts.get(options.scope) ?? [];
  retainedDrafts.delete(options.scope);
  const renderedRows = new Map<string, { row: HTMLElement; key: string }>();
  let destroyed = false;

  const root = document.createElement("section");
  root.className = "chat-panel";
  const heading = document.createElement("h2");
  heading.textContent = options.scope === "lobby" ? "大厅聊天" : `房间聊天 ${options.scope}`;
  root.append(heading);

  const list = document.createElement("div");
  list.className = "chat-list";
  list.setAttribute("role", "log");
  root.append(list);

  const renderMessage = async (message: ChatMessageDto): Promise<void> => {
    if (destroyed) return;
    const id = messageId(message);
    const key = messageKey(message);
    if (renderedRows.get(id)?.key === key) return;
    const row = document.createElement("article");
    row.className = "chat-message";
    if (options.account && isMention(message, options.account.username)) row.classList.add("chat-mention");
    if (message.recalled) row.classList.add("chat-recalled");
    const header = document.createElement("div");
    header.className = "chat-message-header";
    const name = document.createElement("strong");
    name.textContent = message.name || message.id || "匿名";
    header.append(name);
    if (message.admin) header.append(createButton("管理", "chat-badge"));
    if (message.blocked || message.globallyMuted) header.append(createButton("禁言", "chat-badge"));
    const time = document.createElement("time");
    time.textContent = new Date(message.time || Date.now()).toLocaleTimeString();
    header.append(time);
    row.append(header);

    const body = document.createElement("div");
    body.className = "chat-body";
    try {
      const common = await commonModule();
      common.renderRichChatBody(body, message.text ?? "", options.account?.token);
    } catch {
      body.textContent = message.text ?? "";
    }
    if (destroyed) return;
    for (const image of body.querySelectorAll<HTMLImageElement>("img[data-image-url]")) {
      void imagesModule().then((module) => module.displayImage(image, options.account?.token ? { Authorization: `Bearer ${options.account.token}` } : {})).catch(() => { image.alt = "图片加载失败"; });
    }
    row.append(body);

    const actions = document.createElement("div");
    actions.className = "chat-actions";
    try {
      const common = await commonModule();
      actions.append(common.copySourceButton(message.text ?? ""));
    } catch {
      const copy = createButton("复制", "chat-recall", "复制原始文本");
      copy.onclick = () => { void navigator.clipboard?.writeText(message.text ?? ""); };
      actions.append(copy);
    }
    const prior = renderedRows.get(id);
    if (prior?.key === key) return;
    if (prior) prior.row.replaceWith(row);
    else list.append(row);
    renderedRows.set(id, { row, key });
  };

  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  list.replaceChildren();
  const messages = options.messages.slice(-100);
  void Promise.all(messages.map((message) => renderMessage(message))).then(() => {
    if (!destroyed && nearBottom) list.scrollTop = list.scrollHeight;
  });

  function updateMessages(incoming: readonly ChatMessageDto[]): void {
    if (destroyed) return;
    const changed = incoming.filter((message) => renderedRows.get(messageId(message))?.key !== messageKey(message)).slice(-100);
    if (!changed.length) return;
    const shouldScroll = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    void Promise.all(changed.map((message) => renderMessage(message))).then(() => {
      if (!destroyed && shouldScroll) list.scrollTop = list.scrollHeight;
    });
  }

  const preview = document.createElement("div");
  preview.className = "image-drafts";
  for (const draft of drafts) preview.append(draft.row);
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.multiple = true;
  fileInput.accept = "image/png,image/jpeg,image/gif,image/webp";
  fileInput.setAttribute("aria-label", "添加聊天图片");

  function addFiles(files: FileList | null): void {
    if (!files) return;
    for (const file of Array.from(files)) {
      const error = validateImageFile(file);
      if (error) { options.onError(error); continue; }
      if (drafts.length >= 4) { options.onError("每次最多 4 张图片"); break; }
      const url = URL.createObjectURL(file);
      const row = document.createElement("span");
      row.className = "image-draft";
      const image = document.createElement("img");
      image.src = url;
      image.alt = file.name;
      const remove = createButton("移除", "chat-recall");
      remove.onclick = () => {
        const index = drafts.findIndex((item) => item.url === url);
        if (index >= 0) drafts.splice(index, 1);
        URL.revokeObjectURL(url);
        row.remove();
      };
      row.append(image, remove);
      preview.append(row);
      drafts.push({ file, url, row });
    }
    fileInput.value = "";
  }

  fileInput.onchange = () => addFiles(fileInput.files);
  const textarea = document.createElement("textarea");
  textarea.className = "chat-input";
  textarea.rows = 3;
  textarea.maxLength = 8000;
  textarea.placeholder = options.permission.reason ?? "输入消息，Enter 发送，Shift+Enter 换行";
  textarea.disabled = !options.permission.canSend;
  textarea.value = options.draft;
  textarea.oninput = () => options.onDraft(textarea.value);
  textarea.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  const emojiButton = createButton("表情", "action subtle", "选择表情");
  emojiButton.disabled = !options.permission.canSend;
  emojiButton.onclick = () => {
    void emojiModule().then((module) => module.openEmojiPicker(emojiButton, (emoji) => {
      textarea.value += emoji;
      options.onDraft(textarea.value);
      options.onEmoji(emoji);
      textarea.focus();
    })).catch(() => options.onError("表情面板暂不可用"));
  };

  const sendButton = createButton("发送", "action primary");
  sendButton.disabled = !options.permission.canSend;
  sendButton.onclick = () => { void send(); };

  async function send(): Promise<void> {
    if (!options.permission.canSend || destroyed) return;
    try {
      const upload = options.onUploadImage;
      const urls: string[] = [];
      for (const draft of drafts) {
        if (!upload) throw new Error("当前适配器不支持图片上传");
        const bytes = new Uint8Array(await draft.file.arrayBuffer());
        let binary = "";
        for (let index = 0; index < bytes.length; index += 32768) binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
        const result = await upload(options.scope, btoa(binary));
        urls.push(`![](${result.url})`);
      }
      const text = [textarea.value.trim(), ...urls].filter(Boolean).join("\n");
      const error = validateChatText(text, drafts.length);
      if (error) { options.onError(error); return; }
      await options.onSend(text);
      textarea.value = "";
      options.onDraft("");
      for (const draft of drafts) URL.revokeObjectURL(draft.url);
      drafts.splice(0);
      retainedDrafts.delete(options.scope);
      preview.replaceChildren();
    } catch (error) {
      options.onError(error instanceof Error ? error.message : String(error));
    }
  }

  const form = document.createElement("form");
  form.className = "chat-compose";
  form.onsubmit = (event) => { event.preventDefault(); void send(); };
  form.append(textarea, preview, fileInput, emojiButton, sendButton);
  if (!options.permission.canSend) {
    const reason = document.createElement("p");
    reason.className = "muted";
    reason.textContent = options.permission.reason ?? "当前不能发言";
    form.append(reason);
  }
  root.append(form);
  host.append(root);

  return {
    element: root,
    scope: options.scope,
    updateMessages,
    destroy: () => {
      destroyed = true;
      void emojiModule().then((module) => module.closeEmojiPicker()).catch(() => {});
      if (drafts.length) retainedDrafts.set(options.scope, drafts);
      root.remove();
    },
  };
}

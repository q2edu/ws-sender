import { Client, LocalAuth, MessageMedia } from 'whatsapp-web.js';
import { extractNameViaLLM } from './llmParser';
import qrcode from 'qrcode';
import { existsSync } from 'node:fs';

export interface QueueItem {
  chatId: string;
  message: string;
  mediaFiles?: { data: string; mimetype: string; filename: string }[];
  delayConfig?: { mode: 'random' | 'fixed'; min: number; max: number; fixed: number };
}

declare global {
  var waClient: Client | undefined;
  var waQR: string | null;
  var waStatus: 'DISCONNECTED' | 'AUTHENTICATING' | 'READY';
  var waClientStartedAt: number | undefined;
  var waQueue: QueueItem[];
  var isProcessingQueue: boolean;
  var waLogs: { time: number; type: 'info' | 'sent' | 'error' | 'pending'; msg: string }[];
  var waRawContactsCache: unknown;
}

if (!global.waQueue) {
  global.waQueue = [];
  global.isProcessingQueue = false;
}

if (!global.waLogs) {
  global.waLogs = [{ time: Date.now(), type: 'info', msg: '系统初始化完成。' }];
}

if (!global.waStatus) {
  global.waStatus = 'DISCONNECTED';
}

if (global.waQR === undefined) {
  global.waQR = null;
}

const addLog = (type: 'info' | 'sent' | 'error' | 'pending', msg: string) => {
  global.waLogs.unshift({ time: Date.now(), type, msg });
  if (global.waLogs.length > 50) global.waLogs.pop();
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const getErrorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

const QR_STARTUP_TIMEOUT_MS = 45000;

const resetClient = async () => {
  const client = global.waClient;
  global.waClient = undefined;
  global.waClientStartedAt = undefined;
  global.waStatus = 'DISCONNECTED';
  global.waQR = null;
  global.waRawContactsCache = undefined;

  if (client) {
    try {
      await client.destroy();
    } catch (error) {
      console.warn('Failed to destroy stale WhatsApp client', error);
    }
  }
};

const browserCandidates = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter((path): path is string => Boolean(path));

const getBrowserExecutablePath = () => browserCandidates.find((path) => existsSync(path));
const resolveDelayMs = (delayConfig: QueueItem['delayConfig']) => {
  if (!delayConfig) {
    return Math.floor(Math.random() * 5000) + 5000;
  }

  if (delayConfig.mode === 'random') {
    const min = Math.max(1, Math.floor(delayConfig.min)) * 1000;
    const max = Math.max(min, Math.floor(delayConfig.max) * 1000);
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  return Math.max(1, Math.floor(delayConfig.fixed)) * 1000;
};

async function processQueue() {
  if (global.isProcessingQueue) return;
  global.isProcessingQueue = true;

  try {
    while (global.waQueue.length > 0) {
      const item = global.waQueue.shift()!;

      try {
        const client = global.waClient;
        if (global.waStatus !== 'READY' || !client) {
          global.waQueue.unshift(item);
          addLog('error', '客户端未就绪，队列已暂停，等待重新连接后继续。');
          break;
        }

        let finalMessage = item.message;
        if (finalMessage && finalMessage.includes('{学生名字}')) {
          try {
            const chat = await client.getChatById(item.chatId);
            const name = chat.name || ' ';
            const parsedName = await extractNameViaLLM(name);
            finalMessage = finalMessage.replace(/{学生名字}/g, parsedName);
          } catch (error) {
            console.error('Failed to fetch chat for name replacement', error);
            finalMessage = finalMessage.replace(/{学生名字}/g, ' ');
          }
        }

        let sentSomething = false;
        if (item.mediaFiles && item.mediaFiles.length > 0) {
          for (let i = 0; i < item.mediaFiles.length; i++) {
            const mf = item.mediaFiles[i];
            const media = new MessageMedia(mf.mimetype, mf.data, mf.filename);
            const options = (i === 0 && finalMessage) ? { caption: finalMessage } : {};

            await client.sendMessage(item.chatId, media, options);
            sentSomething = true;
            await sleep(500);
          }
        } else if (finalMessage) {
          await client.sendMessage(item.chatId, finalMessage);
          sentSomething = true;
        }

        if (sentSomething) {
          addLog('sent', `已成功发送至: ${item.chatId.split('@')[0]}`);
        } else {
          addLog('error', `发送内容为空，已跳过: ${item.chatId}`);
        }
      } catch (error) {
        addLog('error', `发送失败: ${item.chatId} (${getErrorMessage(error)})`);
      }

      if (global.waQueue.length > 0 && global.waStatus === 'READY') {
        const delayMs = resolveDelayMs(item.delayConfig);
        addLog('pending', `防封控制: 等待 ${(delayMs / 1000).toFixed(1)}秒 后继续... (剩余 ${global.waQueue.length} 条)`);
        await sleep(delayMs);
      }
    }

    if (global.waQueue.length === 0) {
      addLog('info', '队列内所有群发任务已处理完毕。');
    }
  } finally {
    global.isProcessingQueue = false;
  }
}

export const initClient = () => {
  if (
    global.waClient &&
    global.waStatus !== 'READY' &&
    !global.waQR &&
    global.waClientStartedAt &&
    Date.now() - global.waClientStartedAt > QR_STARTUP_TIMEOUT_MS
  ) {
    addLog('error', '二维码生成超时，正在自动重启 WhatsApp 客户端...');
    const staleClient = global.waClient;
    global.waClient = undefined;
    global.waClientStartedAt = undefined;
    global.waStatus = 'DISCONNECTED';
    staleClient.destroy()
      .catch((error) => console.warn('Failed to destroy stale WhatsApp client', error))
      .finally(() => initClient());
    return;
  }

  if (!global.waClient) {
    global.waQR = null;
    global.waStatus = 'AUTHENTICATING';
    global.waClientStartedAt = Date.now();

    addLog('info', '正在启动 WhatsApp 客户端并生成登录二维码...');
    global.waClient = new Client({
      authStrategy: new LocalAuth(),
      puppeteer: {
        executablePath: getBrowserExecutablePath(),
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-extensions'],
      }
    });

    global.waClient.on('qr', async (qr) => {
      addLog('info', '登录二维码已生成，等待扫码...');
      global.waStatus = 'AUTHENTICATING';
      try {
        global.waQR = await qrcode.toDataURL(qr);
      } catch (error) {
        console.error('Failed to generate QR', error);
      }
    });

    global.waClient.on('ready', () => {
      global.waStatus = 'READY';
      global.waQR = null;
      global.waClientStartedAt = undefined;
      addLog('info', 'WhatsApp 客户端已就绪并完成同步！');
      if (global.waQueue.length > 0) {
        processQueue().catch((error) => {
          addLog('error', `队列处理异常: ${getErrorMessage(error)}`);
        });
      }
    });

    global.waClient.on('disconnected', () => {
      global.waStatus = 'DISCONNECTED';
      global.waQR = null;
      global.waClientStartedAt = Date.now();
      global.waRawContactsCache = undefined;
      addLog('error', 'WhatsApp 客户端已断开连接！');
      global.waClient?.initialize().catch(console.error);
    });

    global.waClient.on('auth_failure', (msg) => {
      addLog('error', `账号验证失败: ${msg}`);
      resetClient()
        .then(() => setTimeout(() => initClient(), 1000))
        .catch((error) => addLog('error', `重置 WhatsApp 客户端失败: ${getErrorMessage(error)}`));
    });

    global.waClient.initialize().catch((error) => {
      addLog('error', `WhatsApp 客户端启动失败: ${getErrorMessage(error)}`);
      global.waClient = undefined;
      global.waClientStartedAt = undefined;
      global.waStatus = 'DISCONNECTED';
      global.waQR = null;
    });
  }
};

export const logoutClient = async () => {
  if (global.waClient) {
    try {
      addLog('info', '正在执行退出登录...');
      await global.waClient.logout();
      addLog('info', '账号已退出。');
    } catch(err: unknown) {
      addLog('error', `登出过程出现错误 (但将强制重置): ${getErrorMessage(err)}`);
    } finally {
      try { await global.waClient.destroy(); } catch {}
      global.waClient = undefined;
      global.waClientStartedAt = undefined;
      global.waStatus = 'DISCONNECTED';
      global.waQR = null;
      global.waRawContactsCache = undefined;

      setTimeout(() => initClient(), 1000);
    }
  }
};


export const getWAClient = () => global.waClient!;
export const getWAStatus = () => global.waStatus;
export const getWAQR = () => global.waQR;
export const getWALogs = () => global.waLogs;
export const getWAQueueLength = () => global.waQueue.length;

export const queueMessages = (
  targets: string[],
  message: string,
  mediaFiles?: { data: string, mimetype: string, filename: string }[],
  delayConfig?: { mode: 'random' | 'fixed'; min: number; max: number; fixed: number }
) => {
  targets.forEach(chatId => {
    global.waQueue.push({ chatId, message, mediaFiles, delayConfig });
  });

  addLog('info', `已将 ${targets.length} 条消息加入发送队列。`);
  processQueue().catch((error) => {
    addLog('error', `队列处理异常: ${getErrorMessage(error)}`);
  });
};






// 下载流源 adapter — DownloadSession.openStream 的生产实现 (R29 C1)。
//
// fetch (Node 22 全局) + undici Agent (allowInsecureSSL 场景跳过证书校验)。
// R25: axios → fetch 化, 消除 axios 漏洞链; undici 随 electron 依赖安装,
// fetch 的 dispatcher 选项接受 undici Agent (不兼容 https.Agent)。
//
// 测试: DownloadSession 注入脚本流替代本 adapter; 本文件另有 mock global.fetch 的直测。

const { Agent: UndiciAgent } = require('undici');

/**
 * 构建 fetch dispatcher: allowInsecureSSL 时跳过证书校验, 否则 undefined (默认校验)。
 * R26 P3-1: httpsAgent 参数语义 — fetch 化后仅作"是否跳过证书校验"布尔开关
 * (原 https.Agent 类型不兼容 fetch dispatcher, 由 undici Agent 承担实际连接)。
 * @param {object|undefined} httpsAgent - 非空 = allowInsecureSSL (跳过证书校验)
 * @returns {import('undici').Agent|undefined}
 */
function buildFetchDispatcher(httpsAgent) {
  return httpsAgent ? new UndiciAgent({ connect: { rejectUnauthorized: false } }) : undefined;
}

/**
 * 下载流源 factory: 返回 openStream(url, signal) → { totalLength, reader }。
 * @param {object|undefined} httpsAgent
 * @returns {(downloadUrl: string, signal: AbortSignal) => Promise<{totalLength: number, reader: object}>}
 */
const defaultStreamSourceFactory = (httpsAgent) => async (downloadUrl, signal) => {
  const dispatcher = buildFetchDispatcher(httpsAgent);
  const headers = {
    Accept: 'application/octet-stream',
    'User-Agent': 'XKAutoTester-Update-Checker',
  };
  // 公开 repo 下载不需 token；env 配置 token 时携带以提升 GitHub API 速率限制
  const githubToken = process.env.GITHUB_TOKEN;
  if (githubToken) {
    headers['Authorization'] = `Bearer ${githubToken}`;
  }

  const response = await fetch(downloadUrl, {
    headers,
    signal,
    ...(dispatcher ? { dispatcher } : {}),
  });
  if (!response.ok || !response.body) {
    throw new Error(`下载请求失败: HTTP ${response.status}`);
  }
  const totalLength = parseInt(response.headers.get('content-length') || '0', 10);
  return { totalLength, reader: response.body.getReader() };
};

module.exports = { buildFetchDispatcher, defaultStreamSourceFactory };

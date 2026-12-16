import { CONFIG } from "./config.js";
import { base64ToBytes, bytesToBase64 } from "./crypto.js";

const TOKEN_KEY = "xinghong-kb.githubToken";

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token.trim());
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

function apiUrl(pathAndQuery) {
  if (pathAndQuery.startsWith("https://")) return pathAndQuery;
  return "https://api.github.com" + pathAndQuery;
}

async function gh(pathAndQuery, { method = "GET", token = "", body } = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = "Bearer " + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(apiUrl(pathAndQuery), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.slice(0, 180) };
    }
  }
  if (!response.ok) {
    const error = new Error((data && data.message) || response.statusText || "GitHub 請求失敗");
    error.status = response.status;
    throw error;
  }
  return { data, headers: response.headers };
}

function nextLink(header) {
  if (!header) return "";
  for (const part of header.split(",")) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) return match[1];
  }
  return "";
}

export async function fetchContent(path, { ref = "", token = "" } = {}) {
  const query = new URLSearchParams();
  if (ref) query.set("ref", ref);
  const suffix = query.toString() ? "?" + query.toString() : "";
  const run = async (useToken) => {
    const { data } = await gh(
      `/repos/${CONFIG.owner}/${CONFIG.repo}/contents/${path}${suffix}`,
      { token: useToken },
    );
    let text;
    if (data.content) {
      text = new TextDecoder().decode(base64ToBytes(data.content));
    } else if (data.download_url) {
      const response = await fetch(data.download_url, { cache: "no-store" });
      if (!response.ok) {
        const error = new Error("無法下載資料檔");
        error.status = response.status;
        throw error;
      }
      text = await response.text();
    } else {
      const error = new Error("資料檔沒有內容");
      error.status = 404;
      throw error;
    }
    return { sha: data.sha, json: JSON.parse(text), text };
  };
  try {
    return await run(token);
  } catch (error) {
    if (token && (error.status === 401 || error.status === 403)) return run("");
    throw error;
  }
}

export async function putJsonFile(path, value, { token, sha, message }) {
  const text = JSON.stringify(value, null, 2) + "\n";
  const content = bytesToBase64(new TextEncoder().encode(text));
  const { data } = await gh(`/repos/${CONFIG.owner}/${CONFIG.repo}/contents/${path}`, {
    method: "PUT",
    token,
    body: { message, content, sha, branch: CONFIG.branch },
  });
  return data;
}

export async function listDataCommits(token = "") {
  async function list(path) {
    const query = new URLSearchParams({ path, per_page: "100" });
    let url = `/repos/${CONFIG.owner}/${CONFIG.repo}/commits?${query.toString()}`;
    const all = [];
    for (let page = 0; page < 5 && url; page++) {
      const { data, headers } = await gh(url, { token });
      if (!Array.isArray(data)) break;
      all.push(...data);
      url = nextLink(headers.get("link"));
    }
    return all;
  }
  const run = async (useToken) => {
    const [kb, inbox] = await Promise.all([
      list(CONFIG.kbPath),
      list(CONFIG.inboxPath),
    ]);
    const map = new Map();
    for (const commit of [...kb, ...inbox]) map.set(commit.sha, commit);
    return [...map.values()].sort((a, b) => {
      const da = a.commit?.author?.date || "";
      const db = b.commit?.author?.date || "";
      return da < db ? 1 : da > db ? -1 : 0;
    });
  };
  try {
    return await run(token);
  } catch (error) {
    if (token && (error.status === 401 || error.status === 403)) return run("");
    throw error;
  }
}

export async function testToken(token) {
  let login = "";
  try {
    const { data } = await gh("/user", { token });
    login = data.login || "";
  } catch {
    login = "";
  }
  const { data } = await gh(`/repos/${CONFIG.owner}/${CONFIG.repo}`, { token });
  const push = data.permissions ? !!data.permissions.push : null;
  return { login, private: !!data.private, push, fullName: data.full_name || "" };
}

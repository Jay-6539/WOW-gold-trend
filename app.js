const CONFIG = {
  apiUrl: "https://gw.7881.com/goods-service-api/api/goods/list",
  gameId: "G6211",
  gtid: "100001",
  groupId: "G6211P001",
  serverId: "G6211P001005",
  camp: "联盟",
  pageSize: 50,
  pages: 2,
  refreshMs: 60000,
  pubKey: "5c2c538a3937c6db2d04bce3d03bbe88bl",
};

const PROXY_BUILDERS = [
  (url) => `https://cors.isomorphic-git.org/${url}`,
  (url) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
];

const REQUEST_TIMEOUT_MS = 12000;

const dom = {
  avgPrice: document.getElementById("avgPrice"),
  minPrice: document.getElementById("minPrice"),
  medianPrice: document.getElementById("medianPrice"),
  updatedAt: document.getElementById("updatedAt"),
  sampleCount: document.getElementById("sampleCount"),
  sampleList: document.getElementById("sampleList"),
  statusText: document.getElementById("statusText"),
  errorText: document.getElementById("errorText"),
  refreshBtn: document.getElementById("refreshBtn"),
};

function md5(value) {
  return CryptoJS.MD5(value).toString();
}

function buildPayload(pageNum) {
  return {
    marketRequestSource: "search",
    sellerType: "C",
    gameId: CONFIG.gameId,
    gtid: CONFIG.gtid,
    groupId: CONFIG.groupId,
    serverId: CONFIG.serverId,
    pageNum,
    pageSize: CONFIG.pageSize,
  };
}

function buildHeaders(payload) {
  const delayTime = localStorage.getItem("lb-delay-time");
  let timestamp = Date.now();
  if (delayTime && delayTime !== "0") {
    timestamp += Number(delayTime);
  }

  const pubKey = md5(CONFIG.pubKey.split("").reverse().join("") + timestamp);
  const sign = md5(pubKey + JSON.stringify(payload));

  return { timestamp, sign };
}

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchPage(pageNum) {
  const payload = buildPayload(pageNum);
  const headers = buildHeaders(payload);

  let lastError = null;
  for (let i = 0; i < PROXY_BUILDERS.length; i += 1) {
    const proxyUrl = PROXY_BUILDERS[i](CONFIG.apiUrl);
    try {
      const response = await fetchWithTimeout(proxyUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "lb-timestamp": String(headers.timestamp),
          "lb-sign": headers.sign,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`接口请求失败 (${response.status})`);
      }

      const data = await response.json();
      if (data.code !== 0) {
        throw new Error(data.msg || "接口返回异常");
      }

      return data.body?.results ?? [];
    } catch (error) {
      lastError = error;
      updateStatus(`代理 ${i + 1} 请求失败，正在切换...`);
    }
  }

  throw lastError || new Error("接口请求失败");
}

function toPricePerTenThousand(item) {
  const unitPrice = Number(item.priceOfUnit || item.price / item.pernum);
  if (!Number.isFinite(unitPrice)) {
    return null;
  }
  return unitPrice * 10000;
}

function computeStats(items) {
  const prices = items
    .map(toPricePerTenThousand)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);

  if (prices.length === 0) {
    return null;
  }

  const sum = prices.reduce((total, value) => total + value, 0);
  const avg = sum / prices.length;
  const min = prices[0];
  const mid = Math.floor(prices.length / 2);
  const median =
    prices.length % 2 === 0
      ? (prices[mid - 1] + prices[mid]) / 2
      : prices[mid];

  return { avg, min, median };
}

function renderSamples(items) {
  const formatted = items
    .map((item) => ({
      ...item,
      pricePerTenThousand: toPricePerTenThousand(item),
    }))
    .filter((item) => Number.isFinite(item.pricePerTenThousand))
    .sort((a, b) => a.pricePerTenThousand - b.pricePerTenThousand)
    .slice(0, 5);

  dom.sampleList.innerHTML = formatted
    .map(
      (item) => `
      <li>
        <p class="sample-title">${item.title}</p>
        <p class="sample-meta">
          价格：${Number(item.price).toFixed(2)} 元 /
          ${item.pernum} ${item.unit} ｜ 折算 1万金：
          ${item.pricePerTenThousand.toFixed(2)} 元
        </p>
      </li>
    `
    )
    .join("");
}

function updateStatus(message, isError = false) {
  dom.statusText.textContent = message;
  dom.errorText.textContent = isError ? message : "";
}

async function loadPrices() {
  dom.refreshBtn.disabled = true;
  updateStatus("正在拉取数据...");

  try {
    const pages = Array.from({ length: CONFIG.pages }, (_, index) => index + 1);
    const results = (await Promise.all(pages.map(fetchPage))).flat();
    const filtered = results.filter((item) => item.camp === CONFIG.camp);

    if (filtered.length === 0) {
      throw new Error("未获取到联盟阵营样本");
    }

    const stats = computeStats(filtered);
    if (!stats) {
      throw new Error("样本价格解析失败");
    }

    dom.avgPrice.textContent = `${stats.avg.toFixed(2)} 元`;
    dom.minPrice.textContent = `${stats.min.toFixed(2)} 元`;
    dom.medianPrice.textContent = `${stats.median.toFixed(2)} 元`;
    dom.updatedAt.textContent = new Date().toLocaleString("zh-CN");
    dom.sampleCount.textContent = String(filtered.length);

    renderSamples(filtered);
    updateStatus("已更新");
  } catch (error) {
    updateStatus(error.message || "更新失败", true);
  } finally {
    dom.refreshBtn.disabled = false;
  }
}

dom.refreshBtn.addEventListener("click", loadPrices);

loadPrices();
setInterval(loadPrices, CONFIG.refreshMs);

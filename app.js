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

const WORKER_PROXY_URL = "https://purple-truth-c862.jie6539.workers.dev/proxy";

const REQUEST_TIMEOUT_MS = 12000;
const HISTORY_KEY = "wow_gold_trend_history";
const HISTORY_LIMIT = 120;

let trendChart = null;

const dom = {
  avgPrice: document.getElementById("avgPrice"),
  minPrice: document.getElementById("minPrice"),
  medianPrice: document.getElementById("medianPrice"),
  updatedAt: document.getElementById("updatedAt"),
  sampleCount: document.getElementById("sampleCount"),
  sampleList: document.getElementById("sampleList"),
  trendChart: document.getElementById("trendChart"),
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

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) {
      return [];
    }
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    return [];
  }
}

function saveHistory(history) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-HISTORY_LIMIT)));
}

function upsertHistoryEntry(avgPrice) {
  const history = loadHistory();
  history.push({
    time: Date.now(),
    avgPrice,
  });
  saveHistory(history);
  return history;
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

  const response = await fetchWithTimeout(WORKER_PROXY_URL, {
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
        <div class="sample-grid">
          <p class="sample-meta">
            价格：${Number(item.price).toFixed(2)} 元 / ${item.pernum} ${item.unit}
          </p>
          <p class="sample-meta">
            折算 1万金：${item.pricePerTenThousand.toFixed(2)} 元
          </p>
        </div>
      </li>
    `
    )
    .join("");
}

function renderTrendChart(history) {
  if (!dom.trendChart) {
    return;
  }

  const labels = history.map((item) =>
    new Date(item.time).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    })
  );
  const values = history.map((item) => Number(item.avgPrice.toFixed(2)));

  if (!trendChart) {
    trendChart = new Chart(dom.trendChart, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "均价（1万金）",
            data: values,
            borderColor: "#2563eb",
            backgroundColor: "rgba(37, 99, 235, 0.15)",
            fill: true,
            tension: 0.3,
            pointRadius: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            ticks: {
              callback: (value) => `${value}元`,
            },
          },
        },
      },
    });
    return;
  }

  trendChart.data.labels = labels;
  trendChart.data.datasets[0].data = values;
  trendChart.update();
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
    const history = upsertHistoryEntry(stats.avg);
    renderTrendChart(history);
    updateStatus("已更新");
  } catch (error) {
    updateStatus(error.message || "更新失败", true);
  } finally {
    dom.refreshBtn.disabled = false;
  }
}

dom.refreshBtn.addEventListener("click", loadPrices);

renderTrendChart(loadHistory());
loadPrices();
setInterval(loadPrices, CONFIG.refreshMs);

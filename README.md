# 猜線圖

用真實歷史日K線練習「看完前面，猜後面」。畫面會先藏起股票名稱和日期，你選 **買進**、**賣出／放空** 或 **觀望**，再揭曉後面大約 20 個交易日。

線上版：https://pmebruce.github.io/chart-guess/

僅供練習，不是投資建議。

## 玩法

- 每題隨機抽一檔台股或美股，以及一個歷史截止日（不會用到最近 20 個交易日）。
- 先看大約 120 根日K，再做選擇。
- 揭曉後會顯示股票名稱、代號、日期區間，以及這一題的命中與假設報酬。
- 觀望在這段漲跌幅不到 4% 時算命中；觀望的假設報酬是 0%。
- 練習紀錄存在瀏覽器的 localStorage，沒有登入、沒有後端。

設定裡可以切換：

- 台股／美股／混合
- 成交量、均線（5／20／60）、KD 或 RSI
- 漲跌顏色：預設台股紅漲綠跌，也可改成美股綠漲紅跌

## 資料

內建 34 檔股票、大約 2014 年起的日線 OHLCV（上市較晚的股票從上市日開始），以 gzip JSON 放在 `data/`。

- 台股例如：台積電 2330、聯發科 2454、台達電 2308、國巨 2327、鴻海 2317、元大台灣50 0050，以及聯電、中華電、金融股與部分中型股。
- 美股例如：NVDA、TSLA、GOOG、AAPL、MSFT、AMZN、META、PLTR、AMD、AVGO。

主要來源是 Yahoo Finance 的公開 chart API。若失敗，會改試 FinMind；台股再失敗時改試證交所 `STOCK_DAY`。價格在來源有提供時會用還原權值，避免分割造成假跳空。

手動更新：

```bash
python3 scripts/fetch_data.py
```

GitHub Action `Refresh market data` 每週日台北時間上午 10:00 會重抓一次，有變更就提交回 `main`。

## 本機預覽

這是純靜態網站，任何靜態伺服器都可以：

```bash
python3 -m http.server 8080
```

然後打開 http://127.0.0.1:8080/

## 部署

網站要放在 GitHub Pages：

https://pmebruce.github.io/chart-guess/

第一次需要在這個 repo 打開 Pages（這個步驟要有 repo 管理員權限）：

1. 打開 https://github.com/pmebruce/chart-guess/settings/pages
2. Build and deployment 的 Source 選 **GitHub Actions**
3. 到 Actions 裡重跑 **Deploy GitHub Pages**，或再推一次 `main`

也可以改選 **Deploy from a branch**，分支用 `main`、資料夾用 `/ (root)`。

`main` 更新後，`Deploy GitHub Pages` workflow 會再發布一次。

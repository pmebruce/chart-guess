# 猜線圖

用真實歷史日K線練習「看完前面，猜後面」。畫面會先藏起股票名稱和日期，你選 **買進**、**賣出／放空** 或 **觀望**，再揭曉後面大約 20 個交易日。

線上版：https://pmebruce.github.io/chart-guess/

僅供練習，不是投資建議。

## 玩法

- 每題抽一檔台股或美股，以及一個歷史截止日（不會用到最近 20 個交易日）。
- 先看大約 120 根日K，再做選擇。
- 出題會先把候選區間分成上漲、下跌、盤整，再大致平均抽出，避免一直買進就很容易贏。
- 20 日漲跌幅若落在盤整門檻內（至少 ±3%，並依該股近期波動放寬，最多 ±8%），觀望才算命中；買進／賣出只在明顯上漲或下跌時算命中。
- 揭曉後會顯示股票名稱、代號、日期區間、假設報酬，以及同期 0050（台股）或 SPY（美股）的報酬與超額報酬。
- 練習紀錄存在瀏覽器的 localStorage。規則改版後會改用新的紀錄鍵，舊分數不會沿用。

設定裡可以切換：

- 台股／美股／混合
- 成交量、均線（5／20／60）、KD 或 RSI
- 漲跌顏色：預設台股紅漲綠跌，也可改成美股綠漲紅跌

## 資料

內建五十多檔股票、大約 2014 年起的日線 OHLCV（上市較晚或已下市的股票用實際有資料的區間），以 gzip JSON 放在 `data/`。題庫同時包含長期走強與曾經大跌、長期疲弱的股票，降低倖存者偏差。

- 台股例如：台積電 2330、聯發科 2454、元大台灣50 0050，以及宏達電 2498、友達 2409、群創 3481、華航 2610、大立光 3008、聯合再生 3576、茂迪 6244、億光 2393。
- 美股例如：NVDA、AAPL、MSFT，以及 INTC、BA、PYPL、NKE、DIS、PFE、F、GE、CCL。若免費來源仍有歷史，也會納入如第一共和銀行 FRCB 這類後來崩跌的股票。
- 比較基準：台股用 0050，美股用 SPY。SPY 只當基準，不出成題目。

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

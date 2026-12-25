# 教學影片製作導演台

在自己的電腦上，和 AI 一起把講稿做成 YouTube 影片。從講稿、分鏡、60 秒樣片到導出成片，每一步都由你審核；AI 只提出建議，不會自動修改。

適合專業知識教學、工作宣導與系統操作教學。畫面以程式動畫為主，可以加入螢幕錄影與圖片。

## 系統需求

| 項目 | 需求 |
|---|---|
| 作業系統 | Windows 11（x64） |
| 不支援 | Windows 10、ARM 電腦、Mac；在這些系統上無法安裝 |
| 管理員權限 | 不需要 |
| 需自行安裝的軟體 | [Google Chrome](https://www.google.com/chrome/)。Node.js、Python、FFmpeg 都不需要 |
| 獨立顯卡 | 非必要；只有選用本機 TTS 時才可能需要 |
| 網路與帳號 | 使用 AI 協助或雲端 TTS 時，需要網路與你自己的帳號或 API KEY |
| 記憶體 | 建議 8 GB 以上 |
| 硬碟空間 | 至少 1 GB 可用空間。專案、影片與選用的本機模型另計 |

**不支援 Windows 10、ARM 電腦與 Mac，在這些系統上無法安裝。**

查看系統：

- Windows 11：設定 > 系統 > 系統資訊
- Windows 10：設定 > 系統 > 關於

查看「Windows 規格」的版本，以及「裝置規格」的系統類型。系統類型要顯示「x64 型處理器」。

公司或學校若以政策封鎖未核准的程式，仍可能無法執行，請洽資訊人員。

## 下載與安裝

1. 到 [Releases](../../releases/latest) 下載 `DirectorDesk-Setup-版本.exe`。不要下載「Source code」，那是給開發者的原始碼。
2. 在下載資料夾開啟終端機，核對檔案的 SHA-256 是否和 Release 頁公布的相同：

   ```powershell
   Get-FileHash .\DirectorDesk-Setup-*.exe
   ```

3. 執行安裝檔，按「安裝」。

安裝檔沒有數位簽章，Windows 或瀏覽器可能顯示安全警告。請先確認檔案來自本專案的 Release 頁，而且 SHA-256 相同。

更新時直接安裝新版，專案、設定、模型與 API KEY 都會保留。解除安裝時可以選擇保留或刪除資料；API KEY 一律清除。

## AI 連線與資料

- 使用你自己的 Claude API KEY（依用量計費），或電腦上的 Ollama 模型。沒有設定 AI 時，其他功能照常運作。Claude 的月租方案不能用在這裡。
- 設計分鏡與撰寫動畫建議使用 Claude；只有本機模型時也能製作，但畫面品質較差。
- 第一次使用 Claude API 前，會先顯示預估費用並請你同意；沒有同意就不會送出。每個人請使用自己的 API KEY，不要共用。
- API KEY 存在 Windows 認證管理員，不會寫進專案、範本或紀錄檔。
- 專案存在你的電腦。使用雲端 AI 或雲端 TTS 時，畫面會標示要送出的內容；專案也可以設定「素材不得上傳雲端」。

## 開發

需要 Windows 11（x64）、[Node.js](https://nodejs.org/) 26.14、Google Chrome，以及 PATH 中的 FFmpeg。

```powershell
cd app
npm ci
npm run build
npm start
```

執行測試：

```powershell
npm test
```

### 自行打包

1. 下載 [ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-9.1.zip](https://github.com/BtbN/FFmpeg-Builds/releases/tag/autobuild-2026-11-30-12-45)，SHA-256 為 `b6542fbb6d391bab3c52f77210e2403b3804b90241c3099f8497d8f4ca772536`。
2. 解壓縮，把 `bin` 資料夾放到 `app/pack/vendor/ff/bin`。
3. 在 `app` 執行 `npm run pack`，結果在 `app/release`。Node.js 版本必須和 `app/licenses/index.json` 相同。

設計說明見[設計規格書](docs/導演台設計規格書.md)。

## 授權

教學影片製作導演台採用 [MIT 授權](LICENSE)。隨附元件各有自己的授權：Node.js、FFmpeg（LGPL 3.0 以上）、Noto Sans TC（SIL OFL 1.1）、React、Vite。完整清單與全文在 [app/licenses](app/licenses)，也可以在程式內「設定 → 關於與授權」閱讀。

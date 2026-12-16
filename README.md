# 星鴻知識庫

社會住宅包租代管的客服知識庫後台，是一個靜態網站，放在 GitHub Pages。

網站：<https://dahwork123-hash.github.io/xinghong-kb/>

儲存庫：<https://github.com/dahwork123-hash/xinghong-kb>

若網站顯示 404，到這個儲存庫的 Settings → Pages，Build and deployment 的 Source 選 **GitHub Actions**，再到 Actions 把「Deploy GitHub Pages」重新跑一次。這台自動化帳號沒有 Pages 的寫入權限，沒辦法代為打開。

## 登入

打開網站會先看到「請輸入管理密碼」。密碼只在瀏覽器裡用來解密，不會寫進這個儲存庫，也不要寫進提交訊息。管理密碼由管理員另外保管，不在這個檔案裡。

右上角「登出」會清掉這個分頁記住的密碼。

## 管理修改

只瀏覽、搜尋，不需要 GitHub 權杖。新增、修改、刪除、改狀態、未收錄問題，以及還原舊版本，要先按「管理登入」，貼上 fine-grained personal access token。權杖只存在這台瀏覽器的 localStorage，不會提交到儲存庫。

每次儲存都會用同一個管理密碼重新加密，再提交加密檔。提交訊息只寫動作和編號，不要寫問答內容。

### 建立權杖

1. 打開 GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token。
2. Resource owner 選 `dahwork123-hash`。
3. Repository access 選 Only select repositories，只勾 `xinghong-kb`。
4. Repository permissions 的 Contents 設為 Read and write。
5. 產生後複製權杖，到網站按「管理登入」貼上並測試連線。

權杖可以改這個儲存庫的資料，請不要貼到別的網站。

## 資料是加密的

`data/kb.enc.json` 和 `data/unanswered.enc.json` 不是明文。儲存庫和 Git 歷史裡都沒有問答原文，也沒有來源 Word 檔。

每個檔案是一個 JSON 信封：

| 欄位 | 意義 |
| --- | --- |
| `format` | `xinghong-kb-enc-v1` |
| `kdf` / `hash` | PBKDF2、SHA-256 |
| `iterations` | PBKDF2 迭代次數 |
| `cipher` | AES-GCM（256 位元金鑰） |
| `salt` | Base64，16 bytes |
| `iv` | Base64，12 bytes |
| `ciphertext` | Base64。WebCrypto 的 AES-GCM 輸出，認證標籤接在密文後面 |

金鑰由管理密碼以 PBKDF2-HMAC-SHA-256 衍生。沒有 additional authenticated data。每次儲存都會換新的 salt 和 IV，所以 GitHub 上的 diff 看不出明文。

### 給以後的客服機器人

原始 JSON 網址不再是公開明文。機器人必須自己持有管理密碼，在本地解密，例如：

```bash
export XINGHONG_KB_PASSWORD='管理密碼'
node scripts/decrypt.mjs --stats data/kb.enc.json
node scripts/decrypt.mjs data/kb.enc.json > /tmp/kb.json
```

解密結果不要提交回這個儲存庫。

知識庫明文是一個物件：`meta`、`preamble`、`entries`。每一筆有 `id`（Q1…）、`category`、`question`、`answer`、`sources`、`sourceText`、`status`（確認或待確認）、`updatedAt`。未收錄問題是 `{ items: [...] }`，每一筆有 `id`、`createdAt`、`question`、`note`、`status`（未處理、已補進知識庫、不用補）。

若要寫回，請在本地重新加密成上面的信封，再用 Contents API 提交。網站本身的「管理登入」會做這件事。

## 版本紀錄

「版本紀錄」讀取這兩個資料檔的 Git 提交歷史。檢視會用目前的管理密碼解密；還原會把該版本的內容重新加密後再提交。

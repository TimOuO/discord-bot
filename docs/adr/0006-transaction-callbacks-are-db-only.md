# `$transaction` 的 callback 內只能 await `tx` 的查詢

`prisma.$transaction(async (tx) => { ... })` 的 callback 裡只能 await `tx` 上的查詢。不能用全域的 `prisma`，不能呼叫 Discord API，也不能有計時器或網路請求。需要的外部資料在交易開始前查好，通知在交易結束後再送。

原因是目前驅動（`@prisma/adapter-better-sqlite3`）的兩個性質：

- **全程共用一條連線。** 互動式交易開著的時候，用全域 `prisma` 發出的查詢會跑在同一條連線上，變成那個交易的一部分。交易 rollback 時那些寫入會一起被撤銷，但呼叫端已經拿到「成功」。這個行為由 `src/services/dbService.test.ts` 釘住。
- **驅動是同步的。** 每個查詢都在 microtask 內完成，一串只 await 資料庫的程式不會讓出事件迴圈，別的指令插不進來。

所以只要 callback 裡都是 `tx` 的查詢，交易從開始到結束都不會被打斷，是安全的。一旦有人在裡面等了別的東西，事件迴圈就會去處理其他玩家的指令，他們的寫入會掉進這個交易裡，然後跟著某個「材料不夠」的 rollback 一起消失，而且沒有任何錯誤訊息。

同一個性質也讓連點兩下之類的併發競態目前不會真的發生，以及讓優雅關閉（`src/index.ts`）不會把一串寫入從中間切斷。但這些都是驅動的實作細節，不是可以依賴的保證：**換成非同步的資料庫（libSQL、Postgres）之後兩個性質都會消失**，屆時 [ADR 0003](0003-cooldown-and-resource-races-use-conditional-updates.md) 的 conditional update 才是唯一的防線，所以那些條件不能因為「現在用不到」就拿掉。

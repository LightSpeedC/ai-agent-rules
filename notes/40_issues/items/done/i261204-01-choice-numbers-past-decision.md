---
schema: 1
id: i261204-01
title: Stop フック「選択肢の番号を確かめ中」が、前に決まった決定を引いただけの応答を止める
group: Claude フック（#1383 起票、2026-10-08）
created: 2026-12-04
closed: 2026-12-17 07:18
from: file-manager
confirmed: true
refs: m261204-0b
---

file-manager の依頼 (m261204-0b、2026/12/04 21:08)。check-choice-numbers.ts (tools/80_ops/claude-hooks) が、課題の本文にだけ書かれた古い決定 (例: 1148-A。decisions/ にも issue choice next にも無い) を引いた応答を、「予約にも決定にもありません」と止める。同じ番号で 7 回止まった。ほしい形: (1) 番号の直前が「前に決まった決定」「決定」のような過去を指す語なら通す、または (2) notes/40_issues/items/ の課題の本文に番号が文として書かれていれば既存の決定として扱う。確かめ方: 課題の本文に番号を書いた状態で引く応答を出して止まらないこと。issue choice next で取っていない新しい番号を案として出したものは、今までどおり止まること。

## やること
- [済] 直して file-manager へ確認を依頼した (b6c9285)。返信待ち
- [済] file-manager が確かめて OK (m261217-03、2026/12/17 07:18)

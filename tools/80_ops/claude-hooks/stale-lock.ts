// Obsidian Vault に残った .git/index.lock を片付ける（課題 i261227-03）。sync-obsidian-vault.ts から呼ぶ。
// 同期のプロセスが子孫ごと強制終了されると、git add の途中の 0 バイトの index.lock が残り、以後の同期が全部失敗する（試験用のリポジトリで再現）。
// 消すのは、10 分より古く、0 バイトで、rebase の途中の状態が無く、持ち主になりうる git が動いていないときだけ。どれかが外れたら消さない。
// 消した日時は、Vault の .git/index-lock-removed.log に 1 行ずつ残す（Git の管理外）。
// node でも bun でも動くよう、標準モジュールだけで書く。
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, type Stats, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { jstNow } from './jst.ts';

const STALE_MS = 10 * 60 * 1000;
// psls は、PC が重いと十数秒かかる。フックの上限（30 秒）の中で終わる長さにする
const PSLS_TIMEOUT_MS = 20_000;
// psls の開始時刻は秒までなので、その分だけ広く見る
const SLACK_MS = 1000;

export type StaleLock = { removed: boolean; message: string };

function lockStat(path: string): Stats | null {
	try {
		return statSync(path);
	} catch {
		return null;
	}
}

// psls --json の出力から、git の開始時刻（ミリ秒）を取る。読めなければ null。
// 開始時刻の無い git は 0（前から動いている）とみなす。fsmonitor の常駐は index.lock を持たないので除く
export function gitStarts(json: string): number[] | null {
	try {
		const rows = JSON.parse(json) as Array<{ name: string | null; creation: string | null; cmdline: string | null }>;
		// 0 件は、一覧を取れなかったとき。正常なら、psls 自身と呼び元の行 (引数に git を含む) が必ず入る
		if (!Array.isArray(rows) || rows.length === 0) return null;
		return rows
			.filter((p) => /^git(\.exe)?$/i.test(p.name ?? '') && !/fsmonitor--daemon/.test(p.cmdline ?? ''))
			.map((p) => Date.parse(p.creation ?? '') || 0);
	} catch {
		return null;
	}
}

// 動いている git の開始時刻。調べられなければ null
function runningGits(): number[] | null {
	const r = spawnSync('psls --json git', { shell: true, encoding: 'utf8', timeout: PSLS_TIMEOUT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
	return r.error || r.status !== 0 ? null : gitStarts(r.stdout);
}

// 残ったロックを片付ける。調べる対象が無ければ null。調べたときは必ず結果を返し、知らせることが無ければ message を空にする
export function clearStaleIndexLock(vault: string, gits: () => number[] | null = runningGits): StaleLock | null {
	const lock = join(vault, '.git', 'index.lock');
	const found = lockStat(lock);
	if (!found || found.size !== 0 || Date.now() - found.mtimeMs <= STALE_MS) return null;
	const since = jstNow(found.mtimeMs).slice(5, 16);
	const kept = (why: string): StaleLock => ({ removed: false, message: `⚠️ Obsidian Vault に ${since} の .git/index.lock が残っている。${why}ため、消していない（同期は止まったまま）` });

	// rebase の途中の状態が残ったままロックだけを消すと、次の同期の commit の後に safe-push が rebase --abort を流し、
	// ブランチが止まる前の commit へ戻って、書いたノートが作業フォルダから消える（ai-agent-tools が試験用のリポジトリで再現）
	const keptByRebase = (): StaleLock | null => {
		const rebase = ['rebase-merge', 'rebase-apply'].find((dir) => existsSync(join(vault, '.git', dir)));
		if (!rebase) return null;
		const r = kept(`取り込みの途中の状態（.git/${rebase}）も残っている`);
		// 手で git rebase --abort を流すと、commit していない変更も消える（試験用のリポジトリで確認）
		return { ...r, message: `${r.message}。手で直す前に、書いたノートを Vault の外へ控えて` };
	};
	const before = keptByRebase();
	if (before) return before;

	const starts = gits();
	if (starts === null) return kept('git が動いているかを調べられなかった');
	// 持ち主は、ロックより前に始まっている。git は、ほかの git のロックを待たずに失敗するので、後から始まったものは持ち主ではない
	if (starts.some((at) => at <= found.mtimeMs + SLACK_MS)) return kept('そのときから動いている git がある');

	// 調べている間に rebase が始まっていたら消さない
	const during = keptByRebase();
	if (during) return during;
	// 調べている間に取り直されたロックは消さない。null は返さない (呼ぶ側が続けて同期すると、フックの上限を超えうる)
	const now = lockStat(lock);
	if (!now || now.ino !== found.ino || now.mtimeMs !== found.mtimeMs || now.size !== 0) return { removed: false, message: '' };
	try {
		unlinkSync(lock);
	} catch (e) {
		return kept(`消すのに失敗した（${(e as NodeJS.ErrnoException).code ?? '原因不明'}）`);
	}
	const line = `${since} の 0 バイトの .git/index.lock を消した`;
	try {
		appendFileSync(join(vault, '.git', 'index-lock-removed.log'), `${jstNow().slice(0, 19)} ${line}\n`);
	} catch {
		// ログを書けなくても、消したことは表示で知らせる
	}
	return { removed: true, message: `🧹 Obsidian Vault に残っていた ${line}。同期は次の応答で行う` };
}

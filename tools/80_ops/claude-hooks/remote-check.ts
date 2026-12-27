// 再開（resume）・compact で、前回の応答から 12 時間を超えていたら、git fetch してリモートより遅れた件数を知らせる（決定 509-A）。入口は session-start.ts。
// 取り込み（rebase）はしない。取り込む手順は共通ルール「リモートより遅れていたら取り込む」に従う。
// 前回の作業の時刻は、会話の記録（transcript_path）の最後の応答（type=assistant）の timestamp とする。
// ファイルの更新時刻は使わない（再開や compact で、フックより前に記録へ追記されると、直前になるため）。記録が無ければ、確かめない。
// 失敗してもセッションを止めない。フックの上限（45 秒）の中で終わるよう、git は短い上限で打ち切り、認証の入力待ちをしない。
import { spawnSync } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { type HookInput, masked } from './vault.ts';

const GAP_MS = 12 * 60 * 60 * 1000;
// git の 1 回ごとの上限（ミリ秒）。試験は、PC の重さに左右されないよう、引数で変える
const LIMITS = { local: 3_000, fetch: 10_000 };
// 記録は大きくなるので、末尾だけを読む
const TAIL_BYTES = 4 * 1024 * 1024;

// 時間切れは status が null になり、ただの失敗（管理外・追跡ブランチなし）と見分けがつかない。投げて、呼ぶ側で 1 つの文にする（課題 i261221-02）
class GitTimeout extends Error {}

function git(cwd: string, args: string[], timeout: number) {
	const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
	const r = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
	if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') throw new GitTimeout(args[0]);
	return r;
}

// 記録の末尾から、最後の応答の時刻（ミリ秒）を探す。無ければ null
function lastReplyAt(path: string): number | null {
	let text: string;
	try {
		const fd = openSync(path, 'r');
		try {
			const size = fstatSync(fd).size;
			const buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
			const length = readSync(fd, buffer, 0, buffer.length, size - buffer.length);
			text = buffer.toString('utf8', 0, length);
		} finally {
			closeSync(fd);
		}
	} catch {
		return null;
	}
	const lines = text.split('\n');
	for (let i = lines.length - 1; i >= 0; i--) {
		try {
			const entry = JSON.parse(lines[i] ?? '') as { type?: string; timestamp?: string };
			const at = entry.type === 'assistant' ? Date.parse(entry.timestamp ?? '') : NaN;
			if (!Number.isNaN(at)) return at;
		} catch {
			// 空の行・末尾で切れた行は飛ばす
		}
	}
	return null;
}

export function remoteCheck(input: HookInput, limits: { local: number; fetch: number } = LIMITS): { message: string } | null {
	try {
		return check(input, limits);
	} catch (e) {
		if (!(e instanceof GitTimeout)) throw e;
		return { message: `⚠️ git が時間切れになり（git ${e.message}）、リモートとの遅れを確かめられなかった` };
	}
}

function check(input: HookInput, limits: { local: number; fetch: number }): { message: string } | null {
	if (input.source !== 'resume' && input.source !== 'compact') return null;
	const cwd = input.cwd;
	if (!cwd || !input.transcript_path) return null;
	const at = lastReplyAt(input.transcript_path);
	if (at === null || Date.now() - at <= GAP_MS) return null;
	// git の管理外は、対象外
	if (git(cwd, ['rev-parse', '--is-inside-work-tree'], limits.local).status !== 0) return null;
	if (git(cwd, ['rev-parse', '--abbrev-ref', '@{u}'], limits.local).status !== 0) return { message: '⚠️ 追跡ブランチが無いため、リモートとの遅れを数えていない' };

	// リモート名は付けない（追跡先が origin でないことがある）
	const fetched = git(cwd, ['fetch', '--quiet'], limits.fetch);
	if (fetched.status !== 0) {
		const lines = (fetched.stderr || fetched.error?.message || '').trim().split('\n');
		const why = lines.find((line) => line.startsWith('fatal:')) ?? lines[0] ?? '';
		return { message: `⚠️ リモートの fetch に失敗した（遅れは確かめていない）: ${masked(why.trim())}` };
	}
	const counted = git(cwd, ['rev-list', '--count', 'HEAD..@{u}'], limits.local);
	if (counted.status !== 0) return { message: '⚠️ リモートとの遅れを数えられなかった' };
	const behind = Number(counted.stdout.trim());
	if (behind === 0) return { message: '✅ リモートより遅れていない（fetch 済み）' };
	return { message: `🔄 リモートより ${behind} 件遅れ（取り込みは未実施。共通ルール「リモートより遅れていたら取り込む」）` };
}

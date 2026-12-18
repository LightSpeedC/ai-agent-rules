// PreToolUse の止めるフックが、同じ型を止めた直後の再試行かを調べる (課題 i261218-01、決定 i261105-01-d14 の 503-A)。
// 調査 r261218-01: 止めた後も、同じ応答で 2 回続けて同じ型を打つ例があった。拒否の理由を読む前に繰り返している。
// 型 (kind) ごとに、直前に止めた時刻を、会話ログ (transcript_path) 単位で一時フォルダに残す。止める条件は変えない。
// 会話ログの場所が無い・状態を読み書きできないときは、再試行とみなさない (文を変えないだけ)。
// node でも bun でも動くよう、標準モジュールだけで書く。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export const REPEAT_WINDOW_MS = 3 * 60 * 1000;

export const REPEAT_PREFIX = '直前にも止めた。同じ操作をもう一度打たず、下の案内に従って直してから打つ。';

function stateDir(): string {
	return process.env.CLAUDE_REPEAT_GUARD_DIR || join(tmpdir(), 'claude-repeat-guard');
}

// kind を止めるときに呼ぶ。直前 (REPEAT_WINDOW_MS 以内) にも同じ kind を止めていれば true。呼んだ時刻を残す
export function repeatedRecently(kind: string, transcriptPath: string | undefined, now: number = Date.now()): boolean {
	if (!transcriptPath) return false;
	const file = join(stateDir(), basename(transcriptPath) + '.json');
	let state: Record<string, number> = {};
	try {
		state = JSON.parse(readFileSync(file, 'utf8')) ?? {};
	} catch {
		state = {};
	}
	const last = state[kind];
	const repeated = typeof last === 'number' && now - last <= REPEAT_WINDOW_MS && now >= last;
	try {
		mkdirSync(stateDir(), { recursive: true });
		state[kind] = now;
		writeFileSync(file, JSON.stringify(state));
	} catch {
		// 残せないだけ
	}
	return repeated;
}

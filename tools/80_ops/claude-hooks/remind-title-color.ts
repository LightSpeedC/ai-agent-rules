// UserPromptSubmit フック: 発言を受けるたびに、セッションのタイトルの状態の色を付け替えるよう 1 行で促す (課題 i261114-01、決定 422-A)。
// 共通ルール「セッションのタイトルに状態の色を付ける」の文だけでは、状態の変わり目で付け替えを忘れやすい。
// 色を付けるのは AI が呼ぶ set_session_title で、フックからは付けられない。止めずに促すだけにする。
// 入力が読めないとき・prompt が無いときは何も出さない。
// node でも bun でも動くよう、標準モジュールだけで書く。
import { argv } from 'node:process';

// 2026-12-19: 毎回の発言に差し込む分を減らすため、色の意味と呼び先だけにした。細則 (利用者のタイトルは変えない・役割の色) は共通ルールにある。
export const CONTEXT = 'タイトルの先頭に状態の色を付ける (set_session_title、self): 🟢作業中 🔴答え待ち 🟡結果待ち 🔵待機。';

async function readStdin(): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const c of process.stdin) chunks.push(c as Buffer);
	return Buffer.concat(chunks).toString('utf8');
}

const isMain = (import.meta as { main?: boolean }).main ?? (argv[1] ?? '').replaceAll('\\', '/').endsWith('remind-title-color.ts');
if (isMain) {
	let input: { prompt?: unknown };
	try {
		input = JSON.parse(await readStdin());
	} catch {
		process.exit(0);
	}
	if (typeof input?.prompt === 'string') {
		process.stdout.write(JSON.stringify({
			hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: CONTEXT },
		}));
	}
}

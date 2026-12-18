// UserPromptSubmit フック: 発言を受けるたびに、予約済み・決定済みの選択肢の番号の最大を 1 行で差し込む (課題 i261218-02、決定 i261105-01-d15 の 504-A)。
// 調査 r261218-01: 選択肢の番号が issue choice next の予約に無いという Stop の差し戻しが 19 回あった。記憶から番号を振ると、古い番号を引く。
// 番号は予約しない。予約は issue choice next だけが行う (フックが予約すると、発言のたびに番号を使い捨てる)。
// issue を使っていないプロジェクト (project-uuid.txt が無い)・cwd が無い・prompt が無い・入力が読めないときは、何も出さない。
// node でも bun でも動くよう、標準モジュールだけで書く。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { knownNumbers, reservedNumbers } from './check-choice-numbers.ts';

export function contextFor(max: number): string {
	return `選択肢の番号: このプロジェクトの予約済み・決定済みの最大は ${max}。選択肢を出すなら、issue choice next で取った番号だけを使う。記憶から振った番号は、予約に無いと Stop で差し戻される (共通ルール「複数の解決案がある場合の対応」)。`;
}

async function readStdin(): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const c of process.stdin) chunks.push(c as Buffer);
	return Buffer.concat(chunks).toString('utf8');
}

const isMain = (import.meta as { main?: boolean }).main ?? (argv[1] ?? '').replaceAll('\\', '/').endsWith('remind-choice-number.ts');
if (isMain) {
	try {
		const input = JSON.parse(await readStdin()) as { prompt?: unknown; cwd?: unknown };
		if (typeof input?.prompt === 'string' && typeof input.cwd === 'string') {
			let uuid: string | undefined;
			try {
				uuid = readFileSync(join(input.cwd, 'notes/40_issues/items/project-uuid.txt'), 'utf8').match(/^project_uuid: *(\w+)/m)?.[1];
			} catch {
				uuid = undefined;
			}
			if (uuid) {
				// 予約した番号があれば、その最大。決定に残る旧い連番は、issue choice next が返す番号とずれるため使わない
				const reserved = [...reservedNumbers(uuid)].map(Number).filter((n) => Number.isFinite(n));
				const numbers = reserved.length > 0 ? reserved : [...knownNumbers(input.cwd, uuid)].map(Number).filter((n) => Number.isFinite(n));
				if (numbers.length > 0) {
					process.stdout.write(JSON.stringify({
						hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: contextFor(Math.max(...numbers)) },
					}));
				}
			}
		}
	} catch {
		// 何も出さない
	}
}

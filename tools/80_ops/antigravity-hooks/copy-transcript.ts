// Stop / PostInvocation フック: Antigravity の会話ログ (transcript*.jsonl) を
// プロジェクト直下の etc/history/jsonl/ へコピーする。
// サイズと更新日時が同じファイルはスキップする。失敗してもセッションを止めない。
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allow, findBase, masked, readHookInput, type AntigravityHookInput } from './common.ts';

export function copyTranscript(input: AntigravityHookInput): { copied: number; error?: string } {
	try {
		const transcriptPath = input.transcriptPath;
		if (!transcriptPath || !existsSync(transcriptPath)) {
			return { copied: 0 };
		}

		const baseDir = findBase(input.workspacePaths);
		if (!baseDir) {
			return { copied: 0 };
		}

		const sourceDir = dirname(transcriptPath);
		const destDir = join(baseDir, 'etc', 'history', 'jsonl');
		mkdirSync(destDir, { recursive: true });

		const convPrefix = input.conversationId ? `${input.conversationId}-` : '';
		let copied = 0;

		for (const name of readdirSync(sourceDir)) {
			if (!name.endsWith('.jsonl')) continue;
			const src = join(sourceDir, name);
			const srcStat = statSync(src);
			if (!srcStat.isFile()) continue;

			const dst = join(destDir, `${convPrefix}${name}`);
			if (existsSync(dst)) {
				const dstStat = statSync(dst);
				if (dstStat.size === srcStat.size && Math.abs(dstStat.mtimeMs - srcStat.mtimeMs) < 1) {
					continue;
				}
			}

			copyFileSync(src, dst);
			utimesSync(dst, srcStat.atime, srcStat.mtime);
			copied++;
		}

		return { copied };
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		return { copied: 0, error: masked(msg) };
	}
}

async function main(): Promise<void> {
	const input = await readHookInput();
	if (!input) {
		allow();
		return;
	}
	const result = copyTranscript(input);
	if (result.error) {
		allow(`会話ログのコピーに失敗した: ${result.error}`);
		return;
	}
	allow();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	void main();
}
